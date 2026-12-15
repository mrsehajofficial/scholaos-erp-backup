from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.exceptions import AppError
from app.core.security import hash_password, validate_password_strength
from app.modules.audit.service import record_audit_event
from app.modules.auth.dependencies import AuthPrincipal, get_current_principal
from app.modules.auth.models import User
from app.modules.rbac.catalog import ensure_rbac_catalog
from app.modules.rbac.evaluator import EffectiveAccess, require_permission
from app.modules.rbac.models import Role, UserRole, UserRoleScope
from app.modules.users.admin_role_service import (
    ToggleAdminRoleRequest,
    is_super_admin_principal,
    set_user_admin_privilege,
)
from app.modules.users.schemas import (
    UserCreateRequest,
    UserListItem,
    UserListResponse,
    UserUpdateRequest,
)

router = APIRouter(prefix="/users", tags=["School Users"])


def _is_hidden_superadmin(principal: AuthPrincipal, target_user: User | None) -> bool:
    if target_user is None:
        return True
    return not is_super_admin_principal(principal) and (
        target_user.is_platform_admin or target_user.primary_role == "super_admin"
    )


@router.get("", response_model=UserListResponse)
async def list_school_users(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    role: str | None = Query(default=None),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("users.manage")),
    session: AsyncSession = Depends(get_db),
) -> UserListResponse:
    """List users within the authenticated school tenant."""
    principal, _ = auth
    if principal.school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="School Context Required",
            detail="Use /platform/schools for platform-level management.",
            error_type="https://scholaos.dev/errors/invalid-context",
        )

    stmt = select(User).where(User.school_id == principal.school_id)
    count_stmt = (
        select(func.count()).select_from(User).where(User.school_id == principal.school_id)
    )
    if not is_super_admin_principal(principal):
        stealth_filter = (User.is_platform_admin.is_(False)) & (User.primary_role != "super_admin")
        stmt = stmt.where(stealth_filter)
        count_stmt = count_stmt.where(stealth_filter)
    if role:
        stmt = stmt.where(User.primary_role == role.strip())
        count_stmt = count_stmt.where(User.primary_role == role.strip())

    total = int((await session.execute(count_stmt)).scalar_one())
    users = (
        (
            await session.execute(
                stmt.order_by(User.created_at.desc())
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        )
        .scalars()
        .all()
    )

    user_ids = [u.id for u in users]
    role_map: dict[uuid.UUID, list[str]] = {}
    if user_ids:
        ur_rows = (
            await session.execute(
                select(UserRole.user_id, Role.slug)
                .join(Role, Role.id == UserRole.role_id)
                .where(UserRole.user_id.in_(user_ids))
            )
        ).all()
        for uid, slug in ur_rows:
            role_map.setdefault(uid, []).append(slug)

    return UserListResponse(
        items=[
            UserListItem(
                id=u.id,
                school_id=u.school_id,
                email=u.email,
                full_name=u.full_name,
                phone=u.phone,
                primary_role=u.primary_role,
                roles=role_map.get(u.id) or [u.primary_role],
                is_active=u.is_active,
                last_login_at=u.last_login_at,
                created_at=u.created_at,
            )
            for u in users
        ],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.post("", response_model=UserListItem, status_code=status.HTTP_201_CREATED)
async def create_school_user(
    payload: UserCreateRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("users.manage")),
    session: AsyncSession = Depends(get_db),
) -> UserListItem:
    """Create a user inside the caller's school and attach their role & scopes."""
    principal, _ = auth
    school_id = principal.school_id
    if school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="School Context Required",
            detail="Cannot create school user without school context.",
            error_type="https://scholaos.dev/errors/invalid-context",
        )

    if payload.role_slug == "super_admin":
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Invalid Role Assignment",
            detail="The requested role is not available.",
            error_type="https://scholaos.dev/errors/forbidden",
        )

    pw_errors = validate_password_strength(payload.password)
    if pw_errors:
        raise AppError(
            status_code=422,
            title="Weak Password",
            detail="Password does not meet security policy requirements.",
            error_type="https://scholaos.dev/errors/weak-password",
            extra={"errors": pw_errors},
        )

    await ensure_rbac_catalog(session)

    normalized_email = payload.email.strip().lower()
    existing = (
        await session.execute(
            select(User).where(User.school_id == school_id, User.email.ilike(normalized_email))
        )
    ).scalar_one_or_none()
    if existing is not None:
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            title="Email Already Registered",
            detail="A user with this email already exists in this school.",
            error_type="https://scholaos.dev/errors/user-conflict",
        )

    role_row = (
        (
            await session.execute(
                select(Role).where(
                    Role.slug == payload.role_slug.strip(),
                    or_(Role.school_id == school_id, Role.school_id.is_(None)),
                    Role.is_active.is_(True),
                )
            )
        )
        .scalars()
        .first()
    )
    if role_row is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Role Not Found",
            detail=f"Role '{payload.role_slug}' does not exist for this school.",
            error_type="https://scholaos.dev/errors/not-found",
        )

    user = User(
        school_id=school_id,
        email=normalized_email,
        password_hash=hash_password(payload.password),
        full_name=payload.full_name.strip(),
        phone=payload.phone,
        primary_role=role_row.workspace_type,
        is_platform_admin=False,
        is_active=True,
    )
    session.add(user)
    await session.flush()

    user_role = UserRole(
        school_id=school_id,
        user_id=user.id,
        role_id=role_row.id,
        assigned_by=principal.user.id,
    )
    session.add(user_role)
    await session.flush()

    for scope in payload.scopes:
        session.add(
            UserRoleScope(
                school_id=school_id,
                user_role_id=user_role.id,
                scope_type=scope.scope_type,
                scope_id=scope.scope_id,
            )
        )

    await record_audit_event(
        session,
        actor=principal.user,
        action="school.user.create",
        resource_type="user",
        resource_id=user.id,
        school_id=school_id,
        after_state={
            "email": user.email,
            "full_name": user.full_name,
            "role_slug": role_row.slug,
        },
        request=request,
    )

    return UserListItem(
        id=user.id,
        school_id=user.school_id,
        email=user.email,
        full_name=user.full_name,
        phone=user.phone,
        primary_role=user.primary_role,
        roles=[role_row.slug],
        is_active=user.is_active,
        last_login_at=user.last_login_at,
        created_at=user.created_at,
    )


@router.patch("/{user_id}", response_model=UserListItem)
async def update_school_user(
    user_id: uuid.UUID,
    payload: UserUpdateRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("users.manage")),
    session: AsyncSession = Depends(get_db),
) -> UserListItem:
    """Update a user's profile or activation state within the caller's school."""
    principal, _ = auth
    user = (
        await session.execute(
            select(User).where(User.id == user_id, User.school_id == principal.school_id)
        )
    ).scalar_one_or_none()
    if user is None or _is_hidden_superadmin(principal, user):
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="User Not Found",
            detail="User not found in this school.",
            error_type="https://scholaos.dev/errors/not-found",
        )

    if user.id == principal.user.id and payload.is_active is False:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="Invalid Operation",
            detail="You cannot deactivate your own active session account.",
            error_type="https://scholaos.dev/errors/invalid-operation",
        )

    before = {"full_name": user.full_name, "phone": user.phone, "is_active": user.is_active}
    if payload.full_name is not None:
        user.full_name = payload.full_name.strip()
    if payload.phone is not None:
        user.phone = payload.phone
    if payload.is_active is not None:
        user.is_active = payload.is_active
    await session.flush()
    await session.refresh(user)

    await record_audit_event(
        session,
        actor=principal.user,
        action="school.user.update",
        resource_type="user",
        resource_id=user.id,
        school_id=user.school_id,
        before_state=before,
        after_state={
            "full_name": user.full_name,
            "phone": user.phone,
            "is_active": user.is_active,
        },
        request=request,
    )

    roles = list(
        (
            await session.execute(
                select(Role.slug)
                .join(UserRole, UserRole.role_id == Role.id)
                .where(UserRole.user_id == user.id)
            )
        )
        .scalars()
        .all()
    )

    return UserListItem(
        id=user.id,
        school_id=user.school_id,
        email=user.email,
        full_name=user.full_name,
        phone=user.phone,
        primary_role=user.primary_role,
        roles=roles or [user.primary_role],
        is_active=user.is_active,
        last_login_at=user.last_login_at,
        created_at=user.created_at,
    )


@router.get("/{user_id}/sessions")
async def admin_list_user_sessions(
    user_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("users.manage")),
    session: AsyncSession = Depends(get_db),
) -> list[dict]:
    """List server-side sessions for a user within the caller's school."""
    from app.modules.auth.models import UserSession

    principal, _ = auth
    target_user = (
        await session.execute(
            select(User).where(User.id == user_id, User.school_id == principal.school_id)
        )
    ).scalar_one_or_none()
    if target_user is None or _is_hidden_superadmin(principal, target_user):
        raise AppError(status_code=404, title="Not Found", detail="User not found in this school.")
    rows = (
        (
            await session.execute(
                select(UserSession)
                .where(
                    UserSession.user_id == user_id,
                    UserSession.school_id == principal.school_id,
                )
                .order_by(UserSession.created_at.desc())
                .limit(50)
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": str(r.id),
            "user_id": str(r.user_id),
            "client_type": r.client_type,
            "device_info": r.device_info,
            "origin_ip": r.origin_ip,
            "last_ip": r.last_ip,
            "ip_change_count": r.ip_change_count,
            "risk_level": r.risk_level,
            "last_seen_at": r.last_seen_at.isoformat(),
            "expires_at": r.expires_at.isoformat(),
            "revoked_at": r.revoked_at.isoformat() if r.revoked_at else None,
            "revoked_reason": r.revoked_reason,
        }
        for r in rows
    ]


@router.delete("/{user_id}/sessions/{session_id}")
async def admin_revoke_user_session(
    user_id: uuid.UUID,
    session_id: uuid.UUID,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("users.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict:
    """Admin-triggered individual session revocation within the caller's school."""
    from app.modules.auth.service import revoke_session_by_id

    principal, _ = auth
    target_user = (
        await session.execute(
            select(User).where(User.id == user_id, User.school_id == principal.school_id)
        )
    ).scalar_one_or_none()
    if target_user is None or _is_hidden_superadmin(principal, target_user):
        raise AppError(status_code=404, title="Not Found", detail="User not found in this school.")

    await revoke_session_by_id(
        session,
        target_session_id=session_id,
        target_user_id=user_id,
        revoked_by=principal.user.id,
        reason="admin_revoked",
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="admin.session.revoke",
        resource_type="user_session",
        resource_id=session_id,
        school_id=principal.school_id,
        after_state={"target_user_id": str(user_id)},
        request=request,
    )
    return {"message": "Session revoked."}


@router.post("/{user_id}/sessions/revoke-all")
async def admin_revoke_all_user_sessions(
    user_id: uuid.UUID,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("users.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict:
    """Admin-triggered global session revocation for a user account."""
    from app.modules.auth.service import revoke_all_sessions

    principal, _ = auth
    target_user = (
        await session.execute(
            select(User).where(User.id == user_id, User.school_id == principal.school_id)
        )
    ).scalar_one_or_none()
    if target_user is None or _is_hidden_superadmin(principal, target_user):
        raise AppError(status_code=404, title="Not Found", detail="User not found in this school.")

    count = await revoke_all_sessions(
        session,
        user_id=user_id,
        reason="admin_revoked_all",
        revoked_by=principal.user.id,
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="admin.session.revoke_all",
        resource_type="user",
        resource_id=user_id,
        school_id=principal.school_id,
        after_state={"revoked_sessions": count},
        request=request,
    )
    return {"message": "All user sessions revoked.", "revoked_count": count}


class AdminResetPasswordRequest(BaseModel):
    new_password: str = Field(min_length=10, max_length=256)


@router.post("/{user_id}/reset-password")
async def admin_reset_user_password(
    user_id: uuid.UUID,
    payload: AdminResetPasswordRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("users.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict:
    """Admin-triggered password reset that validates strength and revokes all user sessions."""
    from datetime import UTC, datetime

    from app.core.security import hash_password, validate_password_strength
    from app.modules.auth.service import revoke_all_sessions

    principal, _ = auth
    target_user = (
        await session.execute(
            select(User).where(User.id == user_id, User.school_id == principal.school_id)
        )
    ).scalar_one_or_none()
    if target_user is None or _is_hidden_superadmin(principal, target_user):
        raise AppError(status_code=404, title="Not Found", detail="User not found in this school.")

    errs = validate_password_strength(payload.new_password)
    if errs:
        raise AppError(
            status_code=422,
            title="Weak Password",
            detail="; ".join(errs),
        )

    target_user.password_hash = hash_password(payload.new_password)
    target_user.password_changed_at = datetime.now(UTC)
    target_user.failed_login_attempts = 0
    target_user.locked_until = None
    revoked_count = await revoke_all_sessions(
        session,
        user_id=target_user.id,
        reason="admin_password_reset",
        revoked_by=principal.user.id,
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="admin.user.password_reset",
        resource_type="user",
        resource_id=target_user.id,
        school_id=principal.school_id,
        after_state={"revoked_sessions": revoked_count},
        request=request,
    )
    return {
        "message": "Password reset and active sessions revoked.",
        "revoked_sessions": revoked_count,
    }


@router.delete("/{user_id}")
async def delete_school_user(
    user_id: uuid.UUID,
    request: Request,
    delete_linked_staff: bool = Query(default=True),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("users.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    """Permanently delete a school user account, revoke sessions, and log a forensic event."""
    from app.modules.academics.models import ProfileFieldValue, Staff
    from app.modules.auth.service import revoke_all_sessions

    principal, _ = auth
    if user_id == principal.user.id:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="Invalid Operation",
            detail="You cannot delete your own active session account.",
            error_type="https://scholaos.dev/errors/invalid-operation",
        )

    target_user = (
        await session.execute(
            select(User).where(User.id == user_id, User.school_id == principal.school_id)
        )
    ).scalar_one_or_none()
    if target_user is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="User Not Found",
            detail="User not found in this school.",
            error_type="https://scholaos.dev/errors/not-found",
        )

    if target_user.is_platform_admin or target_user.primary_role == "super_admin":
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="User Not Found",
            detail="User not found in this school.",
            error_type="https://scholaos.dev/errors/not-found",
        )

    before_snapshot = {
        "email": target_user.email,
        "full_name": target_user.full_name,
        "primary_role": target_user.primary_role,
        "is_active": target_user.is_active,
    }

    await revoke_all_sessions(
        session,
        user_id=target_user.id,
        reason="admin_user_deleted",
        revoked_by=principal.user.id,
    )

    if delete_linked_staff and principal.school_id is not None:
        staff_rows = (
            (
                await session.execute(
                    select(Staff).where(
                        Staff.school_id == principal.school_id,
                        Staff.user_id == target_user.id,
                    )
                )
            )
            .scalars()
            .all()
        )
        for stf in staff_rows:
            await session.execute(
                delete(ProfileFieldValue).where(
                    ProfileFieldValue.school_id == principal.school_id,
                    ProfileFieldValue.entity_type == "teacher",
                    ProfileFieldValue.entity_id == stf.id,
                )
            )
            await session.delete(stf)

    await record_audit_event(
        session,
        actor=principal.user,
        action="school.user.delete",
        resource_type="user",
        resource_id=target_user.id,
        school_id=principal.school_id,
        before_state=before_snapshot,
        after_state={"deleted": True},
        request=request,
    )
    await session.delete(target_user)
    await session.commit()
    return {"message": f"Deleted user '{before_snapshot['email']}'."}


@router.post("/{user_id}/admin-role")
async def toggle_school_user_admin_role(
    user_id: uuid.UUID,
    payload: ToggleAdminRoleRequest,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, str | bool]:
    """Grant or revoke school_admin role on a school user (strictly Admin & Super Admin only)."""
    school_id = principal.school_id
    if school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="School Context Required",
            detail="School context is required.",
        )

    target_user = (
        await session.execute(
            select(User).where(User.id == user_id, User.school_id == school_id)
        )
    ).scalar_one_or_none()
    if target_user is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="User Not Found",
            detail="User not found in this school.",
            error_type="https://scholaos.dev/errors/not-found",
        )

    res = await set_user_admin_privilege(
        session,
        principal=principal,
        school_id=school_id,
        target_user=target_user,
        make_admin=payload.make_admin,
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="school.user.grant_admin" if payload.make_admin else "school.user.revoke_admin",
        resource_type="user",
        resource_id=target_user.id,
        school_id=school_id,
        after_state=res,
        request=request,
    )
    return res
