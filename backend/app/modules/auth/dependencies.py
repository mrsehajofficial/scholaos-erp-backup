from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, datetime

import jwt
from fastapi import Depends, Request, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db, set_tenant_context
from app.core.exceptions import AppError
from app.core.redis import is_access_jti_blocklisted
from app.core.security import decode_access_token, extract_client_ip
from app.modules.audit.service import record_audit_event
from app.modules.auth.models import RefreshToken, User, UserSession
from app.modules.tenancy.models import School

_bearer_scheme = HTTPBearer(auto_error=False)


@dataclass
class AuthPrincipal:
    user: User
    jti: str
    exp: int
    session_id: uuid.UUID | None = None
    effective_school_id: uuid.UUID | None = None
    effective_school: School | None = None

    @property
    def school_id(self) -> uuid.UUID | None:
        return self.user.school_id or self.effective_school_id

    @property
    def school(self) -> School | None:
        return self.user.school or self.effective_school


async def get_current_principal(
    request: Request,
    credentials: HTTPAuthorizationCredentials | None = Depends(_bearer_scheme),
    session: AsyncSession = Depends(get_db),
) -> AuthPrincipal:
    """Validate Bearer JWT (or HttpOnly access cookie), bind RLS, check blocklist & UserSession."""
    raw_token: str | None = None
    if credentials is not None and credentials.scheme.lower() == "bearer":
        raw_token = credentials.credentials
    elif request.cookies.get("scholaos_access"):
        raw_token = request.cookies.get("scholaos_access")

    if not raw_token:
        raise AppError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            title="Authentication Required",
            detail="Missing or invalid Authorization credentials.",
            error_type="https://scholaos.dev/errors/unauthorized",
        )

    try:
        payload = decode_access_token(raw_token)
    except jwt.ExpiredSignatureError as exc:
        raise AppError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            title="Token Expired",
            detail="Access token has expired.",
            error_type="https://scholaos.dev/errors/token-expired",
        ) from exc
    except jwt.InvalidTokenError as exc:
        raise AppError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            title="Invalid Token",
            detail="Access token could not be verified.",
            error_type="https://scholaos.dev/errors/invalid-token",
        ) from exc

    jti = str(payload["jti"])
    if await is_access_jti_blocklisted(jti):
        raise AppError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            title="Token Revoked",
            detail="This session has been logged out or revoked.",
            error_type="https://scholaos.dev/errors/token-revoked",
        )

    try:
        user_id = uuid.UUID(str(payload["sub"]))
        raw_tid = payload.get("tid")
        token_school_id = uuid.UUID(str(raw_tid)) if raw_tid else None
        raw_sid = payload.get("sid")
        token_session_id = uuid.UUID(str(raw_sid)) if raw_sid else None
    except ValueError as exc:
        raise AppError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            title="Invalid Token Subject",
            detail="Access token claims are malformed.",
            error_type="https://scholaos.dev/errors/invalid-token",
        ) from exc

    token_is_platform_admin = bool(payload.get("adm", False))

    # Bind PostgreSQL RLS context BEFORE querying the RLS-protected users table.
    await set_tenant_context(
        session,
        school_id=token_school_id,
        is_platform_admin=token_is_platform_admin,
    )

    if token_session_id is not None:
        user_sess = (
            await session.execute(select(UserSession).where(UserSession.id == token_session_id))
        ).scalar_one_or_none()
        now = datetime.now(UTC)
        if user_sess is None or user_sess.revoked_at is not None or user_sess.expires_at <= now:
            raise AppError(
                status_code=status.HTTP_401_UNAUTHORIZED,
                title="Session Revoked",
                detail="This session has expired or been revoked.",
                error_type="https://scholaos.dev/errors/session-revoked",
            )
        current_ip = extract_client_ip(request)
        if (
            user_sess.origin_ip
            and user_sess.origin_ip != "unknown"
            and current_ip
            and current_ip != "unknown"
            and user_sess.origin_ip != current_ip
        ):
            origin_ip = user_sess.origin_ip
            user_sess.revoked_at = now
            user_sess.revoked_reason = "ip_change_policy_violation"
            user_sess.last_ip = current_ip
            user_sess.ip_change_count += 1
            user_sess.risk_level = "high"
            await session.execute(
                update(RefreshToken)
                .where(
                    RefreshToken.session_id == user_sess.id,
                    RefreshToken.revoked_at.is_(None),
                )
                .values(revoked_at=now)
            )
            actor_user = (
                await session.execute(select(User).where(User.id == user_id))
            ).scalar_one_or_none()
            await record_audit_event(
                session,
                actor=actor_user,
                action="auth.session.ip_mismatch_revoked",
                resource_type="user_session",
                resource_id=user_sess.id,
                school_id=token_school_id,
                after_state={
                    "origin_ip": origin_ip,
                    "current_ip": current_ip,
                    "revoked_reason": "ip_change_policy_violation",
                },
                ip_address=current_ip,
                request=request,
            )
            await session.commit()
            raise AppError(
                status_code=status.HTTP_401_UNAUTHORIZED,
                title="Session Revoked (IP Mismatch)",
                detail=(
                    "Session IP mismatch detected. All devices on this session have been "
                    "logged out. Please log in again."
                ),
                error_type="https://scholaos.dev/errors/ip-change-revoked",
            )

    user = (await session.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if (
        user is None
        or not user.is_active
        or user.school_id != token_school_id
        or user.is_platform_admin != token_is_platform_admin
    ):
        raise AppError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            title="Account Inactive",
            detail="Authenticated user does not exist or is inactive.",
            error_type="https://scholaos.dev/errors/account-disabled",
        )

    if user.school is not None and user.school.status != "active":
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="School Inactive",
            detail=f"School account is currently {user.school.status}.",
            error_type="https://scholaos.dev/errors/school-inactive",
        )

    eff_school: School | None = user.school
    if eff_school is None and user.is_platform_admin:
        hdr_school_id = request.headers.get("X-School-Id", "").strip()
        hdr_school_slug = request.headers.get("X-School-Slug", "").strip().lower()
        if hdr_school_id:
            try:
                sid = uuid.UUID(hdr_school_id)
                eff_school = (
                    await session.execute(select(School).where(School.id == sid))
                ).scalar_one_or_none()
            except ValueError:
                eff_school = None
        elif hdr_school_slug:
            eff_school = (
                await session.execute(select(School).where(School.slug == hdr_school_slug))
            ).scalar_one_or_none()

        if eff_school is None:
            eff_school = (
                (
                    await session.execute(
                        select(School)
                        .where(School.status == "active")
                        .order_by(School.created_at.asc())
                        .limit(1)
                    )
                )
                .scalars()
                .first()
            )

    if user.school_id is not None:
        from app.modules.billing.service import enforce_subscription

        await enforce_subscription(session, request, user.school_id)

    if user.is_platform_admin and eff_school is not None:
        from app.modules.tenancy.support_access import enforce_super_admin_support_access

        await enforce_super_admin_support_access(session, request, eff_school.id)

    return AuthPrincipal(
        user=user,
        jti=jti,
        exp=int(payload["exp"]),
        session_id=token_session_id,
        effective_school_id=eff_school.id if eff_school else None,
        effective_school=eff_school,
    )
