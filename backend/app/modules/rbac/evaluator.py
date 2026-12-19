from __future__ import annotations

import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime

from fastapi import Depends, status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.exceptions import AppError
from app.modules.auth.dependencies import AuthPrincipal, get_current_principal
from app.modules.auth.models import User
from app.modules.rbac.catalog import SYSTEM_ROLE_DEFINITIONS
from app.modules.rbac.models import (
    DelegatedPermission,
    Permission,
    Role,
    RolePermission,
    UserPermissionOverride,
    UserRole,
    UserRoleScope,
)


@dataclass
class ScopeGrant:
    scope_type: str
    scope_id: uuid.UUID | None


@dataclass
class EffectiveAccess:
    """Resolved permissions and scopes for a single authenticated user."""

    permissions: set[str] = field(default_factory=set)
    denied_permissions: set[str] = field(default_factory=set)
    scopes_by_permission: dict[str, list[ScopeGrant]] = field(default_factory=dict)

    def has_permission(
        self,
        code: str,
        *,
        scope_type: str | None = None,
        scope_id: uuid.UUID | None = None,
    ) -> bool:
        if code in self.denied_permissions:
            return False
        if code not in self.permissions:
            return False
        if scope_type is None:
            return True
        grants = self.scopes_by_permission.get(code, [])
        if not grants:
            return True
        for grant in grants:
            if grant.scope_type == "school":
                return True
            if grant.scope_type == scope_type and (
                grant.scope_id is None or grant.scope_id == scope_id
            ):
                return True
        return False


async def compute_effective_access(session: AsyncSession, user: User) -> EffectiveAccess:
    """Resolve user permissions using precedence: DENY > ALLOW > Delegation > Role."""
    now = datetime.now(UTC)
    access = EffectiveAccess()

    # 1. Role permissions from assigned UserRole rows
    user_roles = (
        (await session.execute(select(UserRole).where(UserRole.user_id == user.id))).scalars().all()
    )

    if user_roles:
        role_ids = [ur.role_id for ur in user_roles]
        ur_ids = [ur.id for ur in user_roles]

        scope_rows = (
            (
                await session.execute(
                    select(UserRoleScope).where(UserRoleScope.user_role_id.in_(ur_ids))
                )
            )
            .scalars()
            .all()
        )
        scopes_by_ur: dict[uuid.UUID, list[ScopeGrant]] = {}
        for sr in scope_rows:
            scopes_by_ur.setdefault(sr.user_role_id, []).append(
                ScopeGrant(scope_type=sr.scope_type, scope_id=sr.scope_id)
            )

        role_perm_rows = (
            await session.execute(
                select(RolePermission.role_id, Permission.code)
                .join(Permission, Permission.id == RolePermission.permission_id)
                .join(Role, Role.id == RolePermission.role_id)
                .where(RolePermission.role_id.in_(role_ids), Role.is_active.is_(True))
            )
        ).all()

        ur_by_role: dict[uuid.UUID, list[uuid.UUID]] = {}
        for ur in user_roles:
            ur_by_role.setdefault(ur.role_id, []).append(ur.id)

        for role_id, perm_code in role_perm_rows:
            access.permissions.add(perm_code)
            for ur_id in ur_by_role.get(role_id, []):
                for grant in scopes_by_ur.get(ur_id, []):
                    access.scopes_by_permission.setdefault(perm_code, []).append(grant)
    else:
        # Fallback to primary_role template in DB or static catalog
        role_row = (
            (
                await session.execute(
                    select(Role).where(
                        Role.slug == user.primary_role,
                        or_(Role.school_id == user.school_id, Role.school_id.is_(None)),
                        Role.is_active.is_(True),
                    )
                )
            )
            .scalars()
            .first()
        )
        if role_row is not None:
            perm_codes = (
                (
                    await session.execute(
                        select(Permission.code)
                        .join(RolePermission, RolePermission.permission_id == Permission.id)
                        .where(RolePermission.role_id == role_row.id)
                    )
                )
                .scalars()
                .all()
            )
            access.permissions.update(perm_codes)
        elif user.primary_role in SYSTEM_ROLE_DEFINITIONS:
            access.permissions.update(SYSTEM_ROLE_DEFINITIONS[user.primary_role][2])

    # 2. Active non-revoked delegations
    if user.school_id is not None:
        delegation_rows = (
            await session.execute(
                select(DelegatedPermission, Permission.code)
                .join(Permission, Permission.id == DelegatedPermission.permission_id)
                .where(
                    DelegatedPermission.grantee_user_id == user.id,
                    DelegatedPermission.revoked_at.is_(None),
                    DelegatedPermission.starts_at <= now,
                    DelegatedPermission.expires_at > now,
                )
            )
        ).all()
        for deleg, perm_code in delegation_rows:
            access.permissions.add(perm_code)
            if deleg.scope_type:
                access.scopes_by_permission.setdefault(perm_code, []).append(
                    ScopeGrant(scope_type=deleg.scope_type, scope_id=deleg.scope_id)
                )

        # 3. Explicit per-user ALLOW / DENY overrides
        override_rows = (
            await session.execute(
                select(UserPermissionOverride, Permission.code)
                .join(Permission, Permission.id == UserPermissionOverride.permission_id)
                .where(
                    UserPermissionOverride.user_id == user.id,
                    or_(
                        UserPermissionOverride.expires_at.is_(None),
                        UserPermissionOverride.expires_at > now,
                    ),
                )
            )
        ).all()
        for ov, perm_code in override_rows:
            if ov.effect == "deny":
                access.denied_permissions.add(perm_code)
                access.permissions.discard(perm_code)
            elif ov.effect == "allow" and perm_code not in access.denied_permissions:
                access.permissions.add(perm_code)
                if ov.scope_type:
                    access.scopes_by_permission.setdefault(perm_code, []).append(
                        ScopeGrant(scope_type=ov.scope_type, scope_id=ov.scope_id)
                    )

    return access


async def require_platform_admin(
    principal: AuthPrincipal = Depends(get_current_principal),
) -> AuthPrincipal:
    """Restrict endpoint strictly to platform-level administrators."""
    if not principal.user.is_platform_admin:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Access Denied",
            detail="You are not authorized to access this resource.",
            error_type="https://scholaos.dev/errors/forbidden",
        )
    return principal


def require_permission(permission_code: str):
    """FastAPI dependency enforcing an atomic RBAC permission on the backend."""

    async def _dependency(
        principal: AuthPrincipal = Depends(get_current_principal),
        session: AsyncSession = Depends(get_db),
    ) -> tuple[AuthPrincipal, EffectiveAccess]:
        access = await compute_effective_access(session, principal.user)
        if not access.has_permission(permission_code):
            raise AppError(
                status_code=status.HTTP_403_FORBIDDEN,
                title="Permission Denied",
                detail=f"Missing required permission: {permission_code}.",
                error_type="https://scholaos.dev/errors/permission-denied",
            )
        return principal, access

    return _dependency
