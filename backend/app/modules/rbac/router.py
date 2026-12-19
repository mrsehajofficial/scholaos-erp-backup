from __future__ import annotations

import uuid
from datetime import UTC, datetime

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy import delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.exceptions import AppError
from app.modules.audit.service import record_audit_event
from app.modules.auth.dependencies import AuthPrincipal, get_current_principal
from app.modules.auth.models import User
from app.modules.rbac.catalog import ensure_rbac_catalog
from app.modules.rbac.evaluator import EffectiveAccess, require_permission
from app.modules.rbac.models import (
    DelegatedPermission,
    Permission,
    Role,
    RolePermission,
    UserPermissionOverride,
    UserRole,
    UserRoleScope,
)
from app.modules.rbac.schemas import (
    AssignRoleRequest,
    CustomRoleCreateRequest,
    DelegationCreateRequest,
    DelegationItem,
    OverrideCreateRequest,
    OverrideItem,
    PermissionItem,
    RoleItem,
    RolePermissionsUpdateRequest,
)

router = APIRouter(prefix="/rbac", tags=["RBAC & Permissions"])


async def _load_role_item(session: AsyncSession, role: Role) -> RoleItem:
    perm_codes = list(
        (
            await session.execute(
                select(Permission.code)
                .join(RolePermission, RolePermission.permission_id == Permission.id)
                .where(RolePermission.role_id == role.id)
                .order_by(Permission.code)
            )
        )
        .scalars()
        .all()
    )
    return RoleItem(
        id=role.id,
        school_id=role.school_id,
        slug=role.slug,
        name=role.name,
        description=role.description,
        workspace_type=role.workspace_type,
        is_system=role.is_system,
        is_active=role.is_active,
        permissions=perm_codes,
    )


@router.get("/permissions", response_model=list[PermissionItem])
async def list_permissions(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[PermissionItem]:
    """Return the catalog of atomic RBAC permissions visible to the caller."""
    await ensure_rbac_catalog(session)
    stmt = select(Permission)
    if not principal.user.is_platform_admin and principal.user.primary_role != "super_admin":
        stmt = stmt.where(
            Permission.domain != "platform",
            ~Permission.code.like("platform.%"),
        )
    rows = (
        (await session.execute(stmt.order_by(Permission.domain, Permission.code))).scalars().all()
    )
    return [
        PermissionItem(
            id=p.id,
            code=p.code,
            domain=p.domain,
            description=p.description,
            supports_scope=p.supports_scope,
        )
        for p in rows
    ]


@router.get("/roles", response_model=list[RoleItem])
async def list_roles(
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("roles.manage")),
    session: AsyncSession = Depends(get_db),
) -> list[RoleItem]:
    """Return system role templates and custom roles belonging to the caller's school."""
    principal, _ = auth
    await ensure_rbac_catalog(session)
    roles = (
        (
            await session.execute(
                select(Role)
                .where(
                    or_(Role.school_id.is_(None), Role.school_id == principal.school_id),
                    Role.slug != "super_admin",
                )
                .order_by(Role.is_system.desc(), Role.name.asc())
            )
        )
        .scalars()
        .all()
    )
    return [await _load_role_item(session, role) for role in roles]


@router.post("/roles", response_model=RoleItem, status_code=status.HTTP_201_CREATED)
async def create_custom_role(
    payload: CustomRoleCreateRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("roles.manage")),
    session: AsyncSession = Depends(get_db),
) -> RoleItem:
    """Create a custom school-defined role with arbitrary permissions without code changes."""
    principal, _ = auth
    school_id = principal.school_id
    if school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="School Context Required",
            detail="Custom roles must belong to a school tenant.",
            error_type="https://scholaos.dev/errors/invalid-context",
        )

    await ensure_rbac_catalog(session)
    if any(code.startswith("platform.") for code in payload.permission_codes):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Forbidden Permission",
            detail="School custom roles cannot include platform-level permissions.",
            error_type="https://scholaos.dev/errors/forbidden",
        )

    existing = (
        await session.execute(
            select(Role).where(
                Role.slug == payload.slug,
                or_(Role.school_id == school_id, Role.school_id.is_(None)),
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            title="Role Slug Conflict",
            detail=f"Role slug '{payload.slug}' already exists.",
            error_type="https://scholaos.dev/errors/role-conflict",
        )

    perms = (
        (
            await session.execute(
                select(Permission).where(Permission.code.in_(payload.permission_codes))
            )
        )
        .scalars()
        .all()
    )
    if len(perms) != len(set(payload.permission_codes)):
        raise AppError(
            status_code=422,
            title="Unknown Permission",
            detail="One or more permission codes do not exist.",
            error_type="https://scholaos.dev/errors/invalid-permission",
        )

    role = Role(
        school_id=school_id,
        slug=payload.slug,
        name=payload.name.strip(),
        description=payload.description.strip(),
        workspace_type=payload.workspace_type,
        is_system=False,
        is_active=True,
    )
    session.add(role)
    await session.flush()

    for perm in perms:
        session.add(RolePermission(role_id=role.id, permission_id=perm.id))
    await session.flush()

    await record_audit_event(
        session,
        actor=principal.user,
        action="rbac.role.create",
        resource_type="role",
        resource_id=role.id,
        school_id=school_id,
        after_state={"slug": role.slug, "permissions": payload.permission_codes},
        request=request,
    )
    return await _load_role_item(session, role)


@router.put("/roles/{role_id}/permissions", response_model=RoleItem)
async def update_custom_role_permissions(
    role_id: uuid.UUID,
    payload: RolePermissionsUpdateRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("roles.manage")),
    session: AsyncSession = Depends(get_db),
) -> RoleItem:
    """Replace permissions on a custom school role (system roles are protected)."""
    principal, _ = auth
    role = (await session.execute(select(Role).where(Role.id == role_id))).scalar_one_or_none()
    if role is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Role Not Found",
            detail="Role does not exist.",
            error_type="https://scholaos.dev/errors/not-found",
        )
    if role.is_system or role.school_id != principal.school_id:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Immutable Role",
            detail="System role templates and other schools' roles cannot be modified.",
            error_type="https://scholaos.dev/errors/forbidden",
        )
    if any(code.startswith("platform.") for code in payload.permission_codes):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Forbidden Permission",
            detail="School roles cannot include platform permissions.",
            error_type="https://scholaos.dev/errors/forbidden",
        )

    perms = (
        (
            await session.execute(
                select(Permission).where(Permission.code.in_(payload.permission_codes))
            )
        )
        .scalars()
        .all()
    )
    if len(perms) != len(set(payload.permission_codes)):
        raise AppError(
            status_code=422,
            title="Unknown Permission",
            detail="One or more permission codes do not exist.",
            error_type="https://scholaos.dev/errors/invalid-permission",
        )

    await session.execute(delete(RolePermission).where(RolePermission.role_id == role.id))
    for perm in perms:
        session.add(RolePermission(role_id=role.id, permission_id=perm.id))
    await session.flush()

    await record_audit_event(
        session,
        actor=principal.user,
        action="rbac.role.permissions_update",
        resource_type="role",
        resource_id=role.id,
        school_id=principal.school_id,
        after_state={"permissions": payload.permission_codes},
        request=request,
    )
    return await _load_role_item(session, role)


@router.delete("/roles/{role_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_custom_role(
    role_id: uuid.UUID,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("roles.manage")),
    session: AsyncSession = Depends(get_db),
) -> None:
    principal, _ = auth
    role = (await session.execute(select(Role).where(Role.id == role_id))).scalar_one_or_none()
    if role is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Role Not Found",
            detail="Role does not exist.",
            error_type="https://scholaos.dev/errors/not-found",
        )
    if role.is_system or role.school_id != principal.school_id:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Immutable Role",
            detail="System role templates and other schools' roles cannot be deleted.",
            error_type="https://scholaos.dev/errors/forbidden",
        )
    await session.delete(role)
    await record_audit_event(
        session,
        actor=principal.user,
        action="rbac.role.delete",
        resource_type="role",
        resource_id=role_id,
        school_id=principal.school_id,
        before_state={"slug": role.slug},
        request=request,
    )


@router.post("/users/{user_id}/roles", status_code=status.HTTP_201_CREATED)
async def assign_role_to_user(
    user_id: uuid.UUID,
    payload: AssignRoleRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("roles.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    principal, _ = auth
    school_id = principal.school_id
    target_user = (
        await session.execute(select(User).where(User.id == user_id, User.school_id == school_id))
    ).scalar_one_or_none()
    if target_user is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="User Not Found",
            detail="User not found in your school.",
            error_type="https://scholaos.dev/errors/not-found",
        )
    role = (
        await session.execute(
            select(Role).where(
                Role.id == payload.role_id,
                or_(Role.school_id.is_(None), Role.school_id == school_id),
                Role.slug != "super_admin",
            )
        )
    ).scalar_one_or_none()
    if role is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Role Not Found",
            detail="Role not available for this school.",
            error_type="https://scholaos.dev/errors/not-found",
        )

    existing_ur = (
        await session.execute(
            select(UserRole).where(UserRole.user_id == target_user.id, UserRole.role_id == role.id)
        )
    ).scalar_one_or_none()
    if existing_ur is None:
        existing_ur = UserRole(
            school_id=school_id,
            user_id=target_user.id,
            role_id=role.id,
            assigned_by=principal.user.id,
        )
        session.add(existing_ur)
        await session.flush()

    for scope in payload.scopes:
        session.add(
            UserRoleScope(
                school_id=school_id,
                user_role_id=existing_ur.id,
                scope_type=scope.scope_type,
                scope_id=scope.scope_id,
            )
        )
    await session.flush()

    await record_audit_event(
        session,
        actor=principal.user,
        action="rbac.user_role.assign",
        resource_type="user_role",
        resource_id=existing_ur.id,
        school_id=school_id,
        after_state={"user_id": str(user_id), "role_slug": role.slug},
        request=request,
    )
    return {"message": f"Role '{role.slug}' assigned."}


@router.post(
    "/users/{user_id}/overrides",
    response_model=OverrideItem,
    status_code=status.HTTP_201_CREATED,
)
async def create_permission_override(
    user_id: uuid.UUID,
    payload: OverrideCreateRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("roles.manage")),
    session: AsyncSession = Depends(get_db),
) -> OverrideItem:
    principal, _ = auth
    school_id = principal.school_id
    if school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="School Context Required",
            detail="Overrides require school context.",
            error_type="https://scholaos.dev/errors/invalid-context",
        )

    target_user = (
        await session.execute(select(User).where(User.id == user_id, User.school_id == school_id))
    ).scalar_one_or_none()
    if target_user is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="User Not Found",
            detail="User not found in your school.",
            error_type="https://scholaos.dev/errors/not-found",
        )

    perm = (
        await session.execute(select(Permission).where(Permission.code == payload.permission_code))
    ).scalar_one_or_none()
    if perm is None or perm.code.startswith("platform."):
        raise AppError(
            status_code=422,
            title="Invalid Permission",
            detail="Permission code is invalid or restricted.",
            error_type="https://scholaos.dev/errors/invalid-permission",
        )

    override = UserPermissionOverride(
        school_id=school_id,
        user_id=target_user.id,
        permission_id=perm.id,
        effect=payload.effect,
        scope_type=payload.scope_type,
        scope_id=payload.scope_id,
        reason=payload.reason,
        granted_by=principal.user.id,
        expires_at=payload.expires_at,
    )
    session.add(override)
    await session.flush()

    await record_audit_event(
        session,
        actor=principal.user,
        action="rbac.override.create",
        resource_type="user_permission_override",
        resource_id=override.id,
        school_id=school_id,
        after_state={
            "user_id": str(user_id),
            "permission_code": perm.code,
            "effect": payload.effect,
        },
        request=request,
    )
    return OverrideItem(
        id=override.id,
        user_id=override.user_id,
        permission_code=perm.code,
        effect=override.effect,
        scope_type=override.scope_type,
        scope_id=override.scope_id,
        reason=override.reason,
        expires_at=override.expires_at,
        created_at=override.created_at,
    )


@router.post("/delegations", response_model=DelegationItem, status_code=status.HTTP_201_CREATED)
async def create_delegation(
    payload: DelegationCreateRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("roles.manage")),
    session: AsyncSession = Depends(get_db),
) -> DelegationItem:
    principal, _ = auth
    school_id = principal.school_id
    if school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="School Context Required",
            detail="Delegations require school context.",
            error_type="https://scholaos.dev/errors/invalid-context",
        )
    if payload.expires_at <= payload.starts_at:
        raise AppError(
            status_code=422,
            title="Invalid Delegation Window",
            detail="expires_at must be strictly after starts_at.",
            error_type="https://scholaos.dev/errors/validation-error",
        )

    grantee = (
        await session.execute(
            select(User).where(User.id == payload.grantee_user_id, User.school_id == school_id)
        )
    ).scalar_one_or_none()
    if grantee is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Grantee Not Found",
            detail="Target user not found in your school.",
            error_type="https://scholaos.dev/errors/not-found",
        )

    perm = (
        await session.execute(select(Permission).where(Permission.code == payload.permission_code))
    ).scalar_one_or_none()
    if perm is None or perm.code.startswith("platform."):
        raise AppError(
            status_code=422,
            title="Invalid Permission",
            detail="Permission code is invalid or restricted.",
            error_type="https://scholaos.dev/errors/invalid-permission",
        )

    deleg = DelegatedPermission(
        school_id=school_id,
        grantor_user_id=principal.user.id,
        grantee_user_id=grantee.id,
        permission_id=perm.id,
        scope_type=payload.scope_type,
        scope_id=payload.scope_id,
        starts_at=payload.starts_at,
        expires_at=payload.expires_at,
        reason=payload.reason,
    )
    session.add(deleg)
    await session.flush()

    await record_audit_event(
        session,
        actor=principal.user,
        action="rbac.delegation.create",
        resource_type="delegated_permission",
        resource_id=deleg.id,
        school_id=school_id,
        after_state={"grantee_user_id": str(grantee.id), "permission_code": perm.code},
        request=request,
    )
    return DelegationItem(
        id=deleg.id,
        grantor_user_id=deleg.grantor_user_id,
        grantee_user_id=deleg.grantee_user_id,
        permission_code=perm.code,
        scope_type=deleg.scope_type,
        scope_id=deleg.scope_id,
        starts_at=deleg.starts_at,
        expires_at=deleg.expires_at,
        revoked_at=deleg.revoked_at,
        reason=deleg.reason,
    )


@router.post("/delegations/{delegation_id}/revoke", response_model=DelegationItem)
async def revoke_delegation(
    delegation_id: uuid.UUID,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("roles.manage")),
    session: AsyncSession = Depends(get_db),
) -> DelegationItem:
    principal, _ = auth
    deleg = (
        await session.execute(
            select(DelegatedPermission).where(
                DelegatedPermission.id == delegation_id,
                DelegatedPermission.school_id == principal.school_id,
            )
        )
    ).scalar_one_or_none()
    if deleg is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Delegation Not Found",
            detail="Delegation not found in this school.",
            error_type="https://scholaos.dev/errors/not-found",
        )
    deleg.revoked_at = datetime.now(UTC)
    await session.flush()

    perm = (
        await session.execute(select(Permission).where(Permission.id == deleg.permission_id))
    ).scalar_one()

    await record_audit_event(
        session,
        actor=principal.user,
        action="rbac.delegation.revoke",
        resource_type="delegated_permission",
        resource_id=deleg.id,
        school_id=principal.school_id,
        after_state={"revoked_at": deleg.revoked_at.isoformat()},
        request=request,
    )
    return DelegationItem(
        id=deleg.id,
        grantor_user_id=deleg.grantor_user_id,
        grantee_user_id=deleg.grantee_user_id,
        permission_code=perm.code,
        scope_type=deleg.scope_type,
        scope_id=deleg.scope_id,
        starts_at=deleg.starts_at,
        expires_at=deleg.expires_at,
        revoked_at=deleg.revoked_at,
        reason=deleg.reason,
    )
