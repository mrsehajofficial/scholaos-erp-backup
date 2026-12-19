from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Query, Request, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.database import get_db, set_tenant_context
from app.core.exceptions import AppError
from app.core.redis import check_rate_limit
from app.core.security import extract_client_ip, generate_csrf_token
from app.modules.audit.service import record_audit_event
from app.modules.auth.dependencies import AuthPrincipal, get_current_principal
from app.modules.auth.models import LoginEvent, UserSession
from app.modules.auth.schemas import (
    AuthenticatedUserSchema,
    LoginEventItem,
    LoginRequest,
    LogoutRequest,
    MessageResponse,
    MfaDisableRequest,
    MfaLoginVerifyRequest,
    MfaSetupResponse,
    MfaVerifyCodeRequest,
    PasswordChangeRequest,
    RefreshRequest,
    TokenPairResponse,
    UserSessionItem,
)
from app.modules.auth.service import (
    authenticate_user,
    build_user_schema,
    change_user_password,
    disable_user_mfa,
    enable_user_mfa,
    revoke_all_sessions,
    revoke_session,
    revoke_session_by_id,
    rotate_refresh_token,
    setup_user_mfa,
    verify_mfa_challenge_login,
)
from app.modules.rbac.evaluator import compute_effective_access
from app.modules.tenancy.models import School

router = APIRouter(prefix="/auth", tags=["Authentication"])


def _set_auth_cookies(response: Response, token_pair: TokenPairResponse) -> None:
    settings = get_settings()
    secure = settings.environment == "production"
    response.set_cookie(
        key="scholaos_access",
        value=token_pair.access_token,
        httponly=True,
        secure=secure,
        samesite="lax",
        max_age=settings.access_token_expire_minutes * 60,
        path="/",
    )
    response.set_cookie(
        key="scholaos_refresh",
        value=token_pair.refresh_token,
        httponly=True,
        secure=secure,
        samesite="lax",
        max_age=settings.refresh_token_expire_days * 86400,
        path=f"{settings.api_v1_prefix}/auth",
    )
    response.set_cookie(
        key="scholaos_csrf",
        value=generate_csrf_token(),
        httponly=False,
        secure=secure,
        samesite="lax",
        max_age=settings.refresh_token_expire_days * 86400,
        path="/",
    )


def _clear_auth_cookies(response: Response) -> None:
    settings = get_settings()
    response.delete_cookie("scholaos_access", path="/")
    response.delete_cookie("scholaos_refresh", path=f"{settings.api_v1_prefix}/auth")
    response.delete_cookie("scholaos_csrf", path="/")


@router.post("/login", response_model=TokenPairResponse, status_code=status.HTTP_200_OK)
async def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    session: AsyncSession = Depends(get_db),
) -> TokenPairResponse:
    """Authenticate a school user or platform Super Admin and issue rotating tokens."""
    settings = get_settings()
    client_ip = extract_client_ip(request)
    ua = request.headers.get("User-Agent")
    rate_key = f"auth:login:{client_ip}:{payload.email.lower()}"
    allowed, retry_after = await check_rate_limit(
        rate_key,
        limit=settings.login_rate_limit_requests,
        window_seconds=settings.login_rate_limit_window_seconds,
    )
    if not allowed:
        raise AppError(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            title="Too Many Login Attempts",
            detail="Rate limit exceeded for login requests. Please try again shortly.",
            error_type="https://scholaos.dev/errors/rate-limited",
            headers={"Retry-After": str(retry_after)},
        )

    result = await authenticate_user(
        session,
        email=payload.email,
        password=payload.password,
        school_slug=payload.school_slug,
        device_info=payload.device_info or ua,
        ip_address=client_ip,
        client_type=payload.client_type,
        user_agent=ua,
    )
    if payload.client_type == "web" and not result.mfa_required:
        _set_auth_cookies(response, result)
        result.refresh_token = ""
    return result


@router.post("/refresh", response_model=TokenPairResponse, status_code=status.HTTP_200_OK)
async def refresh_tokens(
    payload: RefreshRequest,
    request: Request,
    response: Response,
    session: AsyncSession = Depends(get_db),
) -> TokenPairResponse:
    """Rotate a refresh token (JSON body or HttpOnly cookie) with reuse detection."""
    client_ip = extract_client_ip(request)
    cookie_refresh = request.cookies.get("scholaos_refresh")
    raw_refresh = payload.refresh_token or cookie_refresh
    if not raw_refresh:
        raise AppError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            title="Missing Refresh Token",
            detail="Refresh token is required.",
        )
    result = await rotate_refresh_token(
        session,
        raw_refresh_token=raw_refresh,
        ip_address=client_ip,
    )
    if cookie_refresh and not payload.refresh_token:
        _set_auth_cookies(response, result)
        result.refresh_token = ""
    return result


@router.post("/logout", response_model=MessageResponse, status_code=status.HTTP_200_OK)
async def logout(
    payload: LogoutRequest,
    request: Request,
    response: Response,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> MessageResponse:
    """Revoke the current access token JTI, UserSession, and optional refresh token."""
    raw_refresh = payload.refresh_token or request.cookies.get("scholaos_refresh")
    await revoke_session(
        session,
        user_id=principal.user.id,
        access_jti=principal.jti,
        access_exp=principal.exp,
        raw_refresh_token=raw_refresh,
        session_id=principal.session_id,
    )
    _clear_auth_cookies(response)
    return MessageResponse(message="Signed out successfully.")


@router.post("/logout-all", response_model=MessageResponse, status_code=status.HTTP_200_OK)
async def logout_all(
    response: Response,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> MessageResponse:
    """Revoke all active refresh tokens for the authenticated user."""
    await revoke_all_sessions(
        session,
        user_id=principal.user.id,
        access_jti=principal.jti,
        access_exp=principal.exp,
    )
    _clear_auth_cookies(response)
    return MessageResponse(message="All active sessions have been revoked.")


@router.get("/me", response_model=AuthenticatedUserSchema, status_code=status.HTTP_200_OK)
async def get_me(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> AuthenticatedUserSchema:
    """Return current user, tenant context, role workspace, and effective permissions."""
    access = await compute_effective_access(session, principal.user)
    return build_user_schema(
        principal.user,
        sorted(access.permissions),
        fallback_school=principal.school,
    )


@router.post("/password/change", response_model=MessageResponse, status_code=status.HTTP_200_OK)
async def change_password(
    payload: PasswordChangeRequest,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> MessageResponse:
    """Change user password and invalidate active refresh sessions."""
    await change_user_password(
        session,
        user=principal.user,
        current_password=payload.current_password,
        new_password=payload.new_password,
        access_jti=principal.jti,
        access_exp=principal.exp,
    )
    return MessageResponse(message="Password updated and active sessions revoked.")


@router.get("/sessions", response_model=list[UserSessionItem])
async def list_my_sessions(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[UserSessionItem]:
    """List server-side sessions for the currently authenticated user."""
    rows = (
        (
            await session.execute(
                select(UserSession)
                .where(UserSession.user_id == principal.user.id)
                .order_by(UserSession.created_at.desc())
                .limit(50)
            )
        )
        .scalars()
        .all()
    )
    return [
        UserSessionItem(
            id=r.id,
            user_id=r.user_id,
            client_type=r.client_type,
            device_info=r.device_info,
            origin_ip=r.origin_ip,
            last_ip=r.last_ip,
            ip_change_count=r.ip_change_count,
            risk_level=r.risk_level,
            mfa_verified=r.mfa_verified,
            next_daily_refresh_at=r.next_daily_refresh_at,
            last_seen_at=r.last_seen_at,
            expires_at=r.expires_at,
            revoked_at=r.revoked_at,
            revoked_reason=r.revoked_reason,
            created_at=r.created_at,
        )
        for r in rows
    ]


@router.delete("/sessions/{session_id}", response_model=MessageResponse)
async def revoke_my_session(
    session_id: uuid.UUID,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> MessageResponse:
    """Revoke a specific session belonging to the authenticated user."""
    await revoke_session_by_id(
        session,
        target_session_id=session_id,
        target_user_id=principal.user.id,
        revoked_by=principal.user.id,
        reason="user_revoked",
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="auth.session.revoked_self",
        resource_type="user_session",
        resource_id=session_id,
        school_id=principal.user.school_id,
        request=request,
    )
    return MessageResponse(message="Session revoked.")


@router.get("/login-history", response_model=list[LoginEventItem])
async def list_my_login_history(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[LoginEventItem]:
    """Return recent login history for the authenticated user."""
    rows = (
        (
            await session.execute(
                select(LoginEvent)
                .where(LoginEvent.user_id == principal.user.id)
                .order_by(LoginEvent.created_at.desc())
                .limit(50)
            )
        )
        .scalars()
        .all()
    )
    return [
        LoginEventItem(
            id=r.id,
            email=r.email,
            outcome=r.outcome,
            ip_address=r.ip_address,
            user_agent=r.user_agent,
            session_id=r.session_id,
            risk_flags=list(r.risk_flags or []),
            created_at=r.created_at,
        )
        for r in rows
    ]


@router.post("/mfa/setup", response_model=MfaSetupResponse)
async def mfa_setup(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> MfaSetupResponse:
    secret, uri, backup_codes = await setup_user_mfa(session, user=principal.user)
    return MfaSetupResponse(secret=secret, otpauth_uri=uri, backup_codes=backup_codes)


@router.post("/mfa/enable", response_model=MessageResponse)
async def mfa_enable(
    payload: MfaVerifyCodeRequest,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> MessageResponse:
    await enable_user_mfa(session, user=principal.user, code=payload.code)
    return MessageResponse(message="Two-factor authentication enabled.")


@router.post("/mfa/disable", response_model=MessageResponse)
async def mfa_disable(
    payload: MfaDisableRequest,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> MessageResponse:
    await disable_user_mfa(
        session, user=principal.user, password=payload.password, code=payload.code
    )
    return MessageResponse(message="Two-factor authentication disabled.")


@router.post("/mfa/verify", response_model=TokenPairResponse)
async def mfa_verify_login(
    payload: MfaLoginVerifyRequest,
    request: Request,
    response: Response,
    session: AsyncSession = Depends(get_db),
) -> TokenPairResponse:
    client_ip = extract_client_ip(request)
    ua = request.headers.get("User-Agent")
    result = await verify_mfa_challenge_login(
        session,
        challenge_token=payload.challenge_token,
        code=payload.code,
        ip_address=client_ip,
        user_agent=ua,
        client_type=payload.client_type,
    )
    if payload.client_type == "web":
        _set_auth_cookies(response, result)
        result.refresh_token = ""
    return result


@router.get("/school-info")
async def public_school_info(
    request: Request,
    slug: str = Query(min_length=2, max_length=80),
    session: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    """Public, minimal school identity for the login page (name, logo, colour only)."""
    settings = get_settings()
    allowed, retry_after = await check_rate_limit(
        f"auth:school-info:{extract_client_ip(request)}",
        limit=max(settings.login_rate_limit_requests, 30),
        window_seconds=settings.login_rate_limit_window_seconds,
    )
    if not allowed:
        raise AppError(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            title="Too Many Requests",
            detail="Please try again shortly.",
            headers={"Retry-After": str(retry_after)},
        )
    await set_tenant_context(session, school_id=None, is_platform_admin=True)
    school = (
        await session.execute(
            select(School).where(School.slug == slug.strip().lower(), School.status == "active")
        )
    ).scalar_one_or_none()
    if school is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="School Not Found",
            detail="No active school uses this code.",
        )
    b = school.branding_json or {}
    return {
        "slug": school.slug,
        "name": school.name,
        "tagline": str(b.get("tagline", "")),
        "primary_color": str(b.get("primary_color", "")),
        "logo_data_url": str(b.get("logo_data_url", "")),
    }
