from __future__ import annotations

import secrets
import uuid

from fastapi import status
from pydantic import BaseModel
from sqlalchemy import delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.core.security import hash_password
from app.modules.academics.models import Section, Staff, Teacher
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.auth.models import User
from app.modules.auth.service import revoke_all_sessions
from app.modules.rbac.catalog import ensure_rbac_catalog
from app.modules.rbac.models import Role, UserRole


class ToggleAdminRoleRequest(BaseModel):
    make_admin: bool


def is_super_admin_principal(principal: AuthPrincipal) -> bool:
    return bool(
        principal.user.is_platform_admin or principal.user.primary_role == "super_admin"
    )


def assert_strict_admin_or_superadmin(principal: AuthPrincipal) -> None:
    """Allow strictly School Administrators and Super Administrators (never teachers/principals)."""
    if is_super_admin_principal(principal) or principal.user.primary_role == "school_admin":
        return
    raise AppError(
        status_code=status.HTTP_403_FORBIDDEN,
        title="Permission Denied",
        detail="Only Administrators can grant or revoke Administrator privileges.",
        error_type="https://scholaos.dev/errors/permission-denied",
    )


async def _get_system_role(session: AsyncSession, slug: str) -> Role:
    await ensure_rbac_catalog(session)
    role_row = (
        (
            await session.execute(
                select(Role).where(Role.slug == slug, Role.school_id.is_(None))
            )
        )
        .scalars()
        .first()
    )
    if role_row is None:
        raise AppError(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            title="Role Configuration Error",
            detail=f"System role '{slug}' is missing.",
        )
    return role_row


async def set_user_admin_privilege(
    session: AsyncSession,
    *,
    principal: AuthPrincipal,
    school_id: uuid.UUID,
    target_user: User,
    make_admin: bool,
) -> dict[str, str | bool]:
    """Promote a teacher/staff user to school_admin or restore their teacher/staff role."""
    assert_strict_admin_or_superadmin(principal)

    if target_user.is_platform_admin or target_user.primary_role == "super_admin":
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="User Not Found",
            detail="User not found in this school.",
            error_type="https://scholaos.dev/errors/not-found",
        )

    if not make_admin and target_user.id == principal.user.id:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="Invalid Operation",
            detail="You cannot remove Administrator privileges from your own active account.",
            error_type="https://scholaos.dev/errors/invalid-operation",
        )

    admin_role = await _get_system_role(session, "school_admin")
    previous_role = target_user.primary_role

    if make_admin:
        target_user.primary_role = "school_admin"
        existing_ur = (
            await session.execute(
                select(UserRole).where(
                    UserRole.user_id == target_user.id,
                    UserRole.role_id == admin_role.id,
                )
            )
        ).scalar_one_or_none()
        if existing_ur is None:
            session.add(
                UserRole(
                    school_id=school_id,
                    user_id=target_user.id,
                    role_id=admin_role.id,
                    assigned_by=principal.user.id,
                )
            )
        await session.flush()
        return {
            "user_id": str(target_user.id),
            "email": target_user.email,
            "previous_role": previous_role,
            "primary_role": "school_admin",
            "is_admin": True,
        }

    # Removing Admin privilege -> determine underlying Teacher / Class Teacher / Staff role
    teacher_row = (
        await session.execute(
            select(Teacher).where(
                Teacher.school_id == school_id,
                Teacher.user_id == target_user.id,
            )
        )
    ).scalar_one_or_none()

    if teacher_row is not None:
        incharge_sec = (
            await session.execute(
                select(Section.id)
                .where(
                    Section.school_id == school_id,
                    Section.class_teacher_id == teacher_row.id,
                )
                .limit(1)
            )
        ).scalar_one_or_none()
        restored_slug = "class_teacher" if incharge_sec is not None else "teacher"
    else:
        restored_slug = "teacher"

    restored_role = await _get_system_role(session, restored_slug)

    # Remove school_admin UserRole binding
    await session.execute(
        delete(UserRole).where(
            UserRole.user_id == target_user.id,
            UserRole.role_id == admin_role.id,
        )
    )

    # Ensure restored teacher/class_teacher UserRole binding exists
    existing_restored = (
        await session.execute(
            select(UserRole).where(
                UserRole.user_id == target_user.id,
                UserRole.role_id == restored_role.id,
            )
        )
    ).scalar_one_or_none()
    if existing_restored is None:
        session.add(
            UserRole(
                school_id=school_id,
                user_id=target_user.id,
                role_id=restored_role.id,
                assigned_by=principal.user.id,
            )
        )

    target_user.primary_role = restored_slug
    await revoke_all_sessions(
        session,
        user_id=target_user.id,
        reason="admin_privilege_revoked",
        revoked_by=principal.user.id,
    )
    await session.flush()

    return {
        "user_id": str(target_user.id),
        "email": target_user.email,
        "previous_role": previous_role,
        "primary_role": restored_slug,
        "is_admin": False,
    }


async def set_staff_member_admin_privilege(
    session: AsyncSession,
    *,
    principal: AuthPrincipal,
    school_id: uuid.UUID,
    staff_id: uuid.UUID,
    make_admin: bool,
) -> dict[str, str | bool]:
    """Toggle school_admin privilege for a Staff/Teacher record, provisioning login if missing."""
    assert_strict_admin_or_superadmin(principal)

    staff_row = (
        await session.execute(
            select(Staff).where(Staff.school_id == school_id, Staff.id == staff_id)
        )
    ).scalar_one_or_none()
    if staff_row is None:
        raise AppError(status_code=404, title="Not Found", detail="Staff member not found.")

    target_user: User | None = None
    if staff_row.user_id is not None:
        target_user = (
            await session.execute(select(User).where(User.id == staff_row.user_id))
        ).scalar_one_or_none()

    if target_user is None:
        # Auto-provision linked school user account if staff had no user row yet
        slug_base = (
            "".join(ch.lower() if ch.isalnum() else "." for ch in staff_row.full_name)
            .strip(".")
            .replace("..", ".")
            or "faculty"
        )
        candidate_email = f"{slug_base}.{staff_row.employee_code.lower()}@school.local"
        collision = (
            await session.execute(
                select(User.id).where(
                    or_(
                        User.email.ilike(candidate_email),
                        (User.school_id == school_id) & User.email.ilike(candidate_email),
                    )
                )
            )
        ).scalar_one_or_none()
        if collision is not None:
            candidate_email = f"{slug_base}.{secrets.token_hex(2)}@school.local"

        target_user = User(
            school_id=school_id,
            email=candidate_email,
            password_hash=hash_password(f"Schola#{secrets.token_urlsafe(10)}9A"),
            full_name=staff_row.full_name,
            phone=staff_row.phone,
            primary_role="teacher",
            is_platform_admin=False,
            is_active=True,
        )
        session.add(target_user)
        await session.flush()
        staff_row.user_id = target_user.id

        teacher_row = (
            await session.execute(
                select(Teacher).where(
                    Teacher.school_id == school_id, Teacher.staff_id == staff_row.id
                )
            )
        ).scalar_one_or_none()
        if teacher_row is not None and teacher_row.user_id is None:
            teacher_row.user_id = target_user.id
        await session.flush()

    return await set_user_admin_privilege(
        session,
        principal=principal,
        school_id=school_id,
        target_user=target_user,
        make_admin=make_admin,
    )
