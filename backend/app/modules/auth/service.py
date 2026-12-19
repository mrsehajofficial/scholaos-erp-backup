from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

from fastapi import status
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import set_tenant_context
from app.core.exceptions import AppError
from app.core.redis import blocklist_access_jti
from app.core.security import (
    create_access_token,
    generate_refresh_token,
    hash_password,
    hash_refresh_token,
    validate_password_strength,
    verify_password,
)
from app.modules.audit.service import record_audit_event
from app.modules.auth.mfa import (
    build_otpauth_uri,
    create_mfa_challenge_token,
    decode_mfa_challenge_token,
    decrypt_totp_secret,
    encrypt_totp_secret,
    generate_backup_codes,
    generate_totp_secret,
    hash_backup_code,
    verify_totp_code,
)
from app.modules.auth.models import LoginEvent, RefreshToken, User, UserMfaConfig, UserSession
from app.modules.auth.role_workspaces import get_role_workspace
from app.modules.auth.schemas import (
    AuthenticatedUserSchema,
    RoleWorkspaceSchema,
    SchoolSummary,
    TokenPairResponse,
)
from app.modules.auth.session_policy import (
    PRIVILEGED_ROLES,
    compute_next_daily_refresh,
    evaluate_ip_change,
    is_ip_allowed_for_admin,
    should_enforce_daily_relogin,
)
from app.modules.rbac.evaluator import compute_effective_access
from app.modules.tenancy.models import School, SchoolSettings


def build_user_schema(
    user: User,
    permissions: list[str] | None = None,
    *,
    fallback_school: School | None = None,
) -> AuthenticatedUserSchema:
    workspace = get_role_workspace(user.primary_role)
    school_obj = user.school or fallback_school
    school_summary: SchoolSummary | None = None
    if school_obj is not None:
        school_summary = SchoolSummary(
            id=school_obj.id,
            name=school_obj.name,
            slug=school_obj.slug,
            code=school_obj.code,
            status=school_obj.status,
            currency_code=school_obj.currency_code,
            timezone=school_obj.timezone,
            branding_json=school_obj.branding_json or {},
        )
    return AuthenticatedUserSchema(
        id=user.id,
        school_id=user.school_id or (school_obj.id if school_obj else None),
        email=user.email,
        full_name=user.full_name,
        primary_role=user.primary_role,
        is_platform_admin=user.is_platform_admin,
        is_active=user.is_active,
        last_login_at=user.last_login_at,
        school=school_summary,
        workspace=RoleWorkspaceSchema(
            role=workspace.role,
            display_name=workspace.display_name,
            workspace_route=workspace.workspace_route,
            accent_token=workspace.accent_token,
            headline=workspace.headline,
            navigation_modules=list(workspace.navigation_modules),
        ),
        permissions=permissions or [],
    )


async def _get_school_security_policy(
    session: AsyncSession, school_id: uuid.UUID | None
) -> tuple[dict, str]:
    settings = get_settings()
    if school_id is None:
        return {}, settings.default_timezone
    row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    school = (
        await session.execute(select(School).where(School.id == school_id))
    ).scalar_one_or_none()
    tz = school.timezone if school is not None else settings.default_timezone
    policy = (row.security_policy_json or {}) if row is not None else {}
    return policy, tz


async def _record_login_event(
    session: AsyncSession,
    *,
    school_id: uuid.UUID | None,
    user_id: uuid.UUID | None,
    email: str,
    outcome: str,
    ip_address: str | None,
    user_agent: str | None,
    session_id: uuid.UUID | None = None,
    risk_flags: list[str] | None = None,
) -> None:
    session.add(
        LoginEvent(
            school_id=school_id,
            user_id=user_id,
            email=email,
            outcome=outcome,
            ip_address=ip_address,
            user_agent=user_agent[:512] if user_agent else None,
            session_id=session_id,
            risk_flags=risk_flags or [],
        )
    )


async def _issue_token_pair(
    session: AsyncSession,
    *,
    user: User,
    session_id: uuid.UUID,
    family_id: uuid.UUID | None = None,
    device_info: str | None = None,
    ip_address: str | None = None,
) -> TokenPairResponse:
    settings = get_settings()
    access_token, _, expires_in = create_access_token(
        user_id=user.id,
        school_id=user.school_id,
        role=user.primary_role,
        is_platform_admin=user.is_platform_admin,
        session_id=session_id,
    )
    raw_refresh, token_hash = generate_refresh_token()
    now = datetime.now(UTC)
    refresh_record = RefreshToken(
        user_id=user.id,
        school_id=user.school_id,
        session_id=session_id,
        family_id=family_id or uuid.uuid4(),
        token_hash=token_hash,
        device_info=device_info,
        ip_address=ip_address,
        expires_at=now + timedelta(days=settings.refresh_token_expire_days),
    )
    session.add(refresh_record)
    await session.flush()

    effective = await compute_effective_access(session, user)
    return TokenPairResponse(
        access_token=access_token,
        refresh_token=raw_refresh,
        expires_in=expires_in,
        session_id=session_id,
        user=build_user_schema(user, sorted(effective.permissions)),
    )


async def authenticate_user(
    session: AsyncSession,
    *,
    email: str,
    password: str,
    school_slug: str | None,
    device_info: str | None,
    ip_address: str | None,
    client_type: str = "web",
    user_agent: str | None = None,
) -> TokenPairResponse:
    settings = get_settings()
    normalized_email = email.strip().lower()
    now = datetime.now(UTC)

    if school_slug:
        await set_tenant_context(session, school_id=None, is_platform_admin=True)
        platform_user = (
            await session.execute(
                select(User).where(
                    User.school_id.is_(None),
                    User.is_platform_admin.is_(True),
                    User.email.ilike(normalized_email),
                )
            )
        ).scalar_one_or_none()
        if platform_user is not None:
            user_stmt = None
            user = platform_user
        else:
            school_stmt = select(School).where(School.slug == school_slug.strip().lower())
            school = (await session.execute(school_stmt)).scalar_one_or_none()
            if school is None:
                raise AppError(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    title="Authentication Failed",
                    detail="Invalid credentials or school identifier.",
                    error_type="https://scholaos.dev/errors/invalid-credentials",
                )
            if school.status != "active":
                raise AppError(
                    status_code=status.HTTP_403_FORBIDDEN,
                    title="School Inactive",
                    detail=f"School account is currently {school.status}.",
                    error_type="https://scholaos.dev/errors/school-inactive",
                )
            await set_tenant_context(session, school_id=school.id, is_platform_admin=False)
            user_stmt = select(User).where(
                User.school_id == school.id, User.email.ilike(normalized_email)
            )
    else:
        await set_tenant_context(session, school_id=None, is_platform_admin=True)
        user_stmt = select(User).where(
            User.school_id.is_(None),
            User.is_platform_admin.is_(True),
            User.email.ilike(normalized_email),
        )
        platform_user = (await session.execute(user_stmt)).scalar_one_or_none()
        if platform_user is not None:
            user_stmt = None  # already resolved
            user = platform_user
        else:
            # No school code given: find the school from the e-mail address.
            # One matching account -> use it (normal failed-login/lockout rules still apply).
            # Several schools share the e-mail -> the password decides; if the password also
            # matches in more than one school the user must enter a school code.
            candidates = list(
                (
                    await session.execute(
                        select(User)
                        .join(School, School.id == User.school_id)
                        .where(User.email.ilike(normalized_email), School.status == "active")
                        .limit(6)
                    )
                )
                .scalars()
                .all()
            )
            user_stmt = None
            user = None
            if len(candidates) == 1:
                user = candidates[0]
            elif len(candidates) > 1:
                matched = [c for c in candidates if verify_password(password, c.password_hash)[0]]
                if len(matched) == 1:
                    user = matched[0]
                elif len(matched) > 1:
                    raise AppError(
                        status_code=status.HTTP_409_CONFLICT,
                        title="School Code Required",
                        detail=(
                            "This e-mail is registered with more than one school. "
                            "Enter your school code to sign in."
                        ),
                        error_type="https://scholaos.dev/errors/school-code-required",
                    )
            if user is not None:
                await set_tenant_context(session, school_id=user.school_id, is_platform_admin=False)

    if user_stmt is not None:
        user = (await session.execute(user_stmt)).scalar_one_or_none()
    if user is None:
        raise AppError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            title="Authentication Failed",
            detail="Invalid email or password.",
            error_type="https://scholaos.dev/errors/invalid-credentials",
        )

    if not user.is_active:
        await _record_login_event(
            session,
            school_id=user.school_id,
            user_id=user.id,
            email=normalized_email,
            outcome="disabled",
            ip_address=ip_address,
            user_agent=user_agent,
        )
        await session.commit()
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Account Disabled",
            detail="Your user account has been deactivated.",
            error_type="https://scholaos.dev/errors/account-disabled",
        )

    if user.locked_until is not None and user.locked_until > now:
        await _record_login_event(
            session,
            school_id=user.school_id,
            user_id=user.id,
            email=normalized_email,
            outcome="locked",
            ip_address=ip_address,
            user_agent=user_agent,
        )
        await session.commit()
        raise AppError(
            status_code=status.HTTP_423_LOCKED,
            title="Account Temporarily Locked",
            detail="Too many failed login attempts. Try again later.",
            error_type="https://scholaos.dev/errors/account-locked",
        )

    valid, needs_rehash = verify_password(password, user.password_hash)
    if not valid:
        user.failed_login_attempts += 1
        if user.failed_login_attempts >= settings.max_failed_login_attempts:
            user.locked_until = now + timedelta(minutes=settings.account_lockout_minutes)
        await _record_login_event(
            session,
            school_id=user.school_id,
            user_id=user.id,
            email=normalized_email,
            outcome="failed",
            ip_address=ip_address,
            user_agent=user_agent,
        )
        await session.commit()
        raise AppError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            title="Authentication Failed",
            detail="Invalid email or password.",
            error_type="https://scholaos.dev/errors/invalid-credentials",
        )

    policy, tz_name = await _get_school_security_policy(session, user.school_id)
    if user.primary_role in PRIVILEGED_ROLES:
        allowed_cidrs = policy.get("admin_allowed_cidrs")
        if not is_ip_allowed_for_admin(ip_address, allowed_cidrs):
            await _record_login_event(
                session,
                school_id=user.school_id,
                user_id=user.id,
                email=normalized_email,
                outcome="blocked_ip",
                ip_address=ip_address,
                user_agent=user_agent,
                risk_flags=["ip_outside_admin_cidr"],
            )
            await record_audit_event(
                session,
                actor=user,
                action="auth.login.blocked_ip",
                resource_type="user_session",
                resource_id=user.id,
                school_id=user.school_id,
                after_state={"ip_address": ip_address},
                ip_address=ip_address,
            )
            await session.commit()
            raise AppError(
                status_code=status.HTTP_403_FORBIDDEN,
                title="IP Restricted",
                detail="Login from this IP address is not permitted by school security policy.",
                error_type="https://scholaos.dev/errors/ip-restricted",
            )

    user.failed_login_attempts = 0
    user.locked_until = None
    if needs_rehash:
        user.password_hash = hash_password(password)

    mfa_cfg = (
        await session.execute(select(UserMfaConfig).where(UserMfaConfig.user_id == user.id))
    ).scalar_one_or_none()
    if mfa_cfg is not None and mfa_cfg.is_enabled:
        await session.flush()
        challenge = create_mfa_challenge_token(
            user_id=user.id,
            school_id=user.school_id,
            client_type=client_type,
            device_info=device_info,
            ip_address=ip_address,
        )
        return TokenPairResponse(mfa_required=True, challenge_token=challenge)

    user.last_login_at = now

    session_id = uuid.uuid4()
    user_sess = UserSession(
        id=session_id,
        user_id=user.id,
        school_id=user.school_id,
        client_type=client_type,
        device_info=device_info[:255] if device_info else None,
        user_agent=user_agent[:512] if user_agent else None,
        origin_ip=ip_address,
        last_ip=ip_address,
        ip_change_count=0,
        risk_level="low",
        mfa_verified=False,
        next_daily_refresh_at=compute_next_daily_refresh(
            now,
            timezone_name=tz_name,
            session_id=session_id,
            jitter_max_minutes=int(policy.get("daily_refresh_jitter_minutes", 15)),
        ),
        last_seen_at=now,
        expires_at=now + timedelta(days=settings.refresh_token_expire_days),
    )
    session.add(user_sess)
    await session.flush()

    await _record_login_event(
        session,
        school_id=user.school_id,
        user_id=user.id,
        email=normalized_email,
        outcome="success",
        ip_address=ip_address,
        user_agent=user_agent,
        session_id=session_id,
    )
    await record_audit_event(
        session,
        actor=user,
        action="auth.login.success",
        resource_type="user_session",
        resource_id=session_id,
        school_id=user.school_id,
        after_state={"client_type": client_type, "origin_ip": ip_address},
        ip_address=ip_address,
    )

    return await _issue_token_pair(
        session,
        user=user,
        session_id=session_id,
        device_info=device_info,
        ip_address=ip_address,
    )


async def rotate_refresh_token(
    session: AsyncSession,
    *,
    raw_refresh_token: str,
    ip_address: str | None,
) -> TokenPairResponse:
    now = datetime.now(UTC)
    token_hash = hash_refresh_token(raw_refresh_token)
    token_stmt = select(RefreshToken).where(RefreshToken.token_hash == token_hash)
    record = (await session.execute(token_stmt)).scalar_one_or_none()

    if record is None:
        raise AppError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            title="Invalid Refresh Token",
            detail="Refresh token is invalid or unrecognized.",
            error_type="https://scholaos.dev/errors/invalid-refresh-token",
        )

    # Reuse detection: rotated/revoked token triggers family + session revocation.
    if record.rotated_at is not None or record.revoked_at is not None:
        await session.execute(
            update(RefreshToken)
            .where(
                RefreshToken.family_id == record.family_id,
                RefreshToken.revoked_at.is_(None),
            )
            .values(revoked_at=now, revoked_reason="token_reuse_detected")
        )
        if record.session_id is not None:
            await session.execute(
                update(UserSession)
                .where(UserSession.id == record.session_id, UserSession.revoked_at.is_(None))
                .values(revoked_at=now, revoked_reason="token_reuse_detected")
            )
        await session.commit()
        raise AppError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            title="Session Revoked",
            detail="Refresh token reuse detected. Session family has been revoked.",
            error_type="https://scholaos.dev/errors/token-reuse-detected",
        )

    if record.expires_at <= now:
        record.revoked_at = now
        record.revoked_reason = "expired"
        await session.commit()
        raise AppError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            title="Refresh Token Expired",
            detail="Refresh token has expired. Please sign in again.",
            error_type="https://scholaos.dev/errors/refresh-token-expired",
        )

    await set_tenant_context(
        session,
        school_id=record.school_id,
        is_platform_admin=(record.school_id is None),
    )
    user = (
        await session.execute(select(User).where(User.id == record.user_id))
    ).scalar_one_or_none()
    if user is None or not user.is_active:
        raise AppError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            title="Account Unavailable",
            detail="User account is missing or inactive.",
            error_type="https://scholaos.dev/errors/account-disabled",
        )

    if user.school is not None and user.school.status != "active":
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="School Inactive",
            detail=f"School account is currently {user.school.status}.",
            error_type="https://scholaos.dev/errors/school-inactive",
        )

    policy, tz_name = await _get_school_security_policy(session, user.school_id)
    session_id = record.session_id
    if session_id is not None:
        user_sess = (
            await session.execute(select(UserSession).where(UserSession.id == session_id))
        ).scalar_one_or_none()
        if user_sess is None or user_sess.revoked_at is not None or user_sess.expires_at <= now:
            raise AppError(
                status_code=status.HTTP_401_UNAUTHORIZED,
                title="Session Revoked",
                detail="This session has expired or been revoked.",
                error_type="https://scholaos.dev/errors/session-revoked",
            )
        if should_enforce_daily_relogin(
            next_daily_refresh_at=user_sess.next_daily_refresh_at,
            now_utc=now,
            policy=policy,
        ):
            user_sess.revoked_at = now
            user_sess.revoked_reason = "daily_security_refresh_required"
            await session.commit()
            raise AppError(
                status_code=status.HTTP_401_UNAUTHORIZED,
                title="Daily Security Refresh Required",
                detail="Your session requires daily re-authentication per school policy.",
                error_type="https://scholaos.dev/errors/daily-refresh-required",
            )
        risk_level, _, should_revoke = evaluate_ip_change(
            origin_ip=user_sess.origin_ip,
            current_ip=ip_address,
            policy=policy,
            is_privileged=(user.primary_role in PRIVILEGED_ROLES),
        )
        if ip_address and user_sess.last_ip != ip_address:
            user_sess.ip_change_count += 1
            user_sess.last_ip = ip_address
            user_sess.risk_level = risk_level
            await record_audit_event(
                session,
                actor=user,
                action="auth.session.ip_changed",
                resource_type="user_session",
                resource_id=user_sess.id,
                school_id=user.school_id,
                after_state={
                    "origin_ip": user_sess.origin_ip,
                    "new_ip": ip_address,
                    "risk_level": risk_level,
                },
                ip_address=ip_address,
            )
        if should_revoke:
            user_sess.revoked_at = now
            user_sess.revoked_reason = "ip_change_policy_violation"
            await session.execute(
                update(RefreshToken)
                .where(
                    RefreshToken.session_id == user_sess.id,
                    RefreshToken.revoked_at.is_(None),
                )
                .values(revoked_at=now)
            )
            await session.commit()
            raise AppError(
                status_code=status.HTTP_401_UNAUTHORIZED,
                title="Session Revoked (IP Change)",
                detail="Session revoked due to IP address change under school security policy.",
                error_type="https://scholaos.dev/errors/ip-change-revoked",
            )
        user_sess.last_seen_at = now
        if user_sess.next_daily_refresh_at and now >= user_sess.next_daily_refresh_at:
            user_sess.next_daily_refresh_at = compute_next_daily_refresh(
                now,
                timezone_name=tz_name,
                session_id=user_sess.id,
                jitter_max_minutes=int(policy.get("daily_refresh_jitter_minutes", 15)),
            )
    else:
        # Backward compatibility for pre-0010 refresh tokens without a linked UserSession
        session_id = uuid.uuid4()
        session.add(
            UserSession(
                id=session_id,
                user_id=user.id,
                school_id=user.school_id,
                client_type="api",
                device_info=record.device_info,
                origin_ip=record.ip_address or ip_address,
                last_ip=ip_address,
                next_daily_refresh_at=compute_next_daily_refresh(
                    now, timezone_name=tz_name, session_id=session_id
                ),
                last_seen_at=now,
                expires_at=record.expires_at,
            )
        )
        await session.flush()

    record.rotated_at = now
    return await _issue_token_pair(
        session,
        user=user,
        session_id=session_id,
        family_id=record.family_id,
        device_info=record.device_info,
        ip_address=ip_address,
    )


async def revoke_session(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    access_jti: str,
    access_exp: int,
    raw_refresh_token: str | None,
    session_id: uuid.UUID | None = None,
) -> None:
    now = datetime.now(UTC)
    ttl = max(access_exp - int(now.timestamp()), 1)
    await blocklist_access_jti(access_jti, ttl)

    if session_id is not None:
        await session.execute(
            update(UserSession)
            .where(
                UserSession.id == session_id,
                UserSession.user_id == user_id,
                UserSession.revoked_at.is_(None),
            )
            .values(revoked_at=now, revoked_reason="logout")
        )
        await session.execute(
            update(RefreshToken)
            .where(
                RefreshToken.session_id == session_id,
                RefreshToken.user_id == user_id,
                RefreshToken.revoked_at.is_(None),
            )
            .values(revoked_at=now, revoked_reason="logout")
        )

    if raw_refresh_token:
        token_hash = hash_refresh_token(raw_refresh_token)
        await session.execute(
            update(RefreshToken)
            .where(
                RefreshToken.token_hash == token_hash,
                RefreshToken.user_id == user_id,
                RefreshToken.revoked_at.is_(None),
            )
            .values(revoked_at=now, revoked_reason="logout")
        )
    await session.flush()


async def revoke_all_sessions(
    session: AsyncSession,
    *,
    user_id: uuid.UUID,
    access_jti: str | None = None,
    access_exp: int | None = None,
    reason: str = "logout_all",
    revoked_by: uuid.UUID | None = None,
) -> int:
    now = datetime.now(UTC)
    if access_jti and access_exp:
        ttl = max(access_exp - int(now.timestamp()), 1)
        await blocklist_access_jti(access_jti, ttl)

    res = await session.execute(
        update(UserSession)
        .where(UserSession.user_id == user_id, UserSession.revoked_at.is_(None))
        .values(revoked_at=now, revoked_by=revoked_by, revoked_reason=reason)
    )
    await session.execute(
        update(RefreshToken)
        .where(RefreshToken.user_id == user_id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=now, revoked_reason=reason)
    )
    await session.flush()
    return int(res.rowcount or 0)


async def revoke_session_by_id(
    session: AsyncSession,
    *,
    target_session_id: uuid.UUID,
    target_user_id: uuid.UUID,
    revoked_by: uuid.UUID,
    reason: str = "admin_revoked",
) -> UserSession:
    now = datetime.now(UTC)
    user_sess = (
        await session.execute(
            select(UserSession).where(
                UserSession.id == target_session_id,
                UserSession.user_id == target_user_id,
            )
        )
    ).scalar_one_or_none()
    if user_sess is None:
        raise AppError(status_code=404, title="Not Found", detail="Session not found.")
    if user_sess.revoked_at is None:
        user_sess.revoked_at = now
        user_sess.revoked_by = revoked_by
        user_sess.revoked_reason = reason
    await session.execute(
        update(RefreshToken)
        .where(RefreshToken.session_id == target_session_id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=now, revoked_reason=reason)
    )
    await session.flush()
    return user_sess


async def change_user_password(
    session: AsyncSession,
    *,
    user: User,
    current_password: str,
    new_password: str,
    access_jti: str,
    access_exp: int,
) -> None:
    valid, _ = verify_password(current_password, user.password_hash)
    if not valid:
        raise AppError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            title="Invalid Current Password",
            detail="The current password is incorrect.",
            error_type="https://scholaos.dev/errors/invalid-credentials",
        )

    policy_errors = validate_password_strength(new_password)
    if policy_errors:
        raise AppError(
            status_code=422,
            title="Weak Password",
            detail="New password does not meet security policy requirements.",
            error_type="https://scholaos.dev/errors/weak-password",
            extra={"errors": policy_errors},
        )

    user.password_hash = hash_password(new_password)
    user.password_changed_at = datetime.now(UTC)
    await revoke_all_sessions(
        session,
        user_id=user.id,
        access_jti=access_jti,
        access_exp=access_exp,
        reason="password_changed",
    )


async def setup_user_mfa(
    session: AsyncSession,
    *,
    user: User,
) -> tuple[str, str, list[str]]:
    secret = generate_totp_secret()
    plain_codes, hashed_codes = generate_backup_codes(8)
    encrypted = encrypt_totp_secret(secret)

    cfg = (
        await session.execute(select(UserMfaConfig).where(UserMfaConfig.user_id == user.id))
    ).scalar_one_or_none()
    if cfg is None:
        cfg = UserMfaConfig(
            user_id=user.id,
            school_id=user.school_id,
            totp_secret_encrypted=encrypted,
            is_enabled=False,
            backup_codes_hashes=hashed_codes,
        )
        session.add(cfg)
    else:
        cfg.totp_secret_encrypted = encrypted
        cfg.is_enabled = False
        cfg.backup_codes_hashes = hashed_codes
    await session.flush()
    uri = build_otpauth_uri(secret=secret, email=user.email)
    return secret, uri, plain_codes


async def enable_user_mfa(
    session: AsyncSession,
    *,
    user: User,
    code: str,
) -> None:
    cfg = (
        await session.execute(select(UserMfaConfig).where(UserMfaConfig.user_id == user.id))
    ).scalar_one_or_none()
    if cfg is None or not cfg.totp_secret_encrypted:
        raise AppError(status_code=400, title="MFA Not Initialized", detail="Run MFA setup first.")
    secret = decrypt_totp_secret(cfg.totp_secret_encrypted)
    if not verify_totp_code(secret, code):
        raise AppError(status_code=400, title="Invalid MFA Code", detail="Invalid TOTP code.")
    now = datetime.now(UTC)
    cfg.is_enabled = True
    cfg.enrolled_at = now
    cfg.last_used_at = now
    await record_audit_event(
        session,
        actor=user,
        action="auth.mfa.enabled",
        resource_type="user",
        resource_id=user.id,
        school_id=user.school_id,
    )
    await session.flush()


async def disable_user_mfa(
    session: AsyncSession,
    *,
    user: User,
    password: str,
    code: str,
) -> None:
    valid, _ = verify_password(password, user.password_hash)
    if not valid:
        raise AppError(status_code=401, title="Invalid Password", detail="Incorrect password.")
    cfg = (
        await session.execute(select(UserMfaConfig).where(UserMfaConfig.user_id == user.id))
    ).scalar_one_or_none()
    if cfg is None or not cfg.is_enabled or not cfg.totp_secret_encrypted:
        raise AppError(status_code=400, title="MFA Not Enabled", detail="MFA is not active.")
    secret = decrypt_totp_secret(cfg.totp_secret_encrypted)
    if not verify_totp_code(secret, code):
        raise AppError(status_code=400, title="Invalid MFA Code", detail="Invalid TOTP code.")
    cfg.is_enabled = False
    cfg.totp_secret_encrypted = None
    cfg.backup_codes_hashes = []
    await record_audit_event(
        session,
        actor=user,
        action="auth.mfa.disabled",
        resource_type="user",
        resource_id=user.id,
        school_id=user.school_id,
    )
    await session.flush()


async def verify_mfa_challenge_login(
    session: AsyncSession,
    *,
    challenge_token: str,
    code: str,
    ip_address: str | None,
    user_agent: str | None,
    client_type: str | None = None,
) -> TokenPairResponse:
    import jwt as pyjwt

    try:
        payload = decode_mfa_challenge_token(challenge_token)
    except pyjwt.InvalidTokenError as exc:
        raise AppError(
            status_code=401,
            title="Invalid Challenge",
            detail="MFA challenge has expired or is invalid.",
        ) from exc

    user_id = uuid.UUID(str(payload["sub"]))
    raw_tid = payload.get("tid")
    school_id = uuid.UUID(str(raw_tid)) if raw_tid else None
    await set_tenant_context(session, school_id=school_id, is_platform_admin=(school_id is None))

    user = (await session.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if user is None or not user.is_active:
        raise AppError(status_code=401, title="Account Unavailable", detail="User is inactive.")

    cfg = (
        await session.execute(select(UserMfaConfig).where(UserMfaConfig.user_id == user.id))
    ).scalar_one_or_none()
    if cfg is None or not cfg.is_enabled or not cfg.totp_secret_encrypted:
        raise AppError(status_code=400, title="MFA Unavailable", detail="MFA is not configured.")

    secret = decrypt_totp_secret(cfg.totp_secret_encrypted)
    ok = verify_totp_code(secret, code)
    if not ok:
        # Check single-use backup codes
        code_h = hash_backup_code(code)
        hashes = list(cfg.backup_codes_hashes or [])
        if code_h in hashes:
            hashes.remove(code_h)
            cfg.backup_codes_hashes = hashes
            ok = True

    if not ok:
        await _record_login_event(
            session,
            school_id=user.school_id,
            user_id=user.id,
            email=user.email,
            outcome="mfa_failed",
            ip_address=ip_address,
            user_agent=user_agent,
            risk_flags=["mfa_invalid_code"],
        )
        await session.commit()
        raise AppError(
            status_code=401, title="Invalid MFA Code", detail="Invalid verification code."
        )

    now = datetime.now(UTC)
    cfg.last_used_at = now
    user.last_login_at = now
    policy, tz_name = await _get_school_security_policy(session, user.school_id)
    eff_client_type = client_type or str(payload.get("ct") or "api")
    session_id = uuid.uuid4()
    user_sess = UserSession(
        id=session_id,
        user_id=user.id,
        school_id=user.school_id,
        client_type=eff_client_type,
        device_info=payload.get("dev"),
        user_agent=user_agent[:512] if user_agent else None,
        origin_ip=ip_address,
        last_ip=ip_address,
        ip_change_count=0,
        risk_level="low",
        mfa_verified=True,
        next_daily_refresh_at=compute_next_daily_refresh(
            now,
            timezone_name=tz_name,
            session_id=session_id,
            jitter_max_minutes=int(policy.get("daily_refresh_jitter_minutes", 15)),
        ),
        last_seen_at=now,
        expires_at=now + timedelta(days=get_settings().refresh_token_expire_days),
    )
    session.add(user_sess)
    await session.flush()

    await _record_login_event(
        session,
        school_id=user.school_id,
        user_id=user.id,
        email=user.email,
        outcome="success",
        ip_address=ip_address,
        user_agent=user_agent,
        session_id=session_id,
        risk_flags=["mfa_verified"],
    )
    await record_audit_event(
        session,
        actor=user,
        action="auth.login.mfa_success",
        resource_type="user_session",
        resource_id=session_id,
        school_id=user.school_id,
        after_state={"origin_ip": ip_address},
        ip_address=ip_address,
    )
    return await _issue_token_pair(
        session,
        user=user,
        session_id=session_id,
        device_info=payload.get("dev"),
        ip_address=ip_address,
    )
