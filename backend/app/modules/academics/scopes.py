from __future__ import annotations

import uuid

from fastapi import status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.modules.academics.models import (
    ClassSubject,
    Enrollment,
    Parent,
    Section,
    Student,
    StudentParentLink,
    Teacher,
)
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.rbac.evaluator import EffectiveAccess


async def get_teacher_profile(
    session: AsyncSession, school_id: uuid.UUID, user_id: uuid.UUID
) -> Teacher | None:
    return (
        await session.execute(
            select(Teacher).where(Teacher.school_id == school_id, Teacher.user_id == user_id)
        )
    ).scalar_one_or_none()


async def get_teacher_assigned_section_ids(
    session: AsyncSession, school_id: uuid.UUID, user_id: uuid.UUID
) -> set[uuid.UUID]:
    teacher = await get_teacher_profile(session, school_id, user_id)
    if teacher is None:
        return set()
    homeroom_ids = set(
        (
            await session.execute(
                select(Section.id).where(
                    Section.school_id == school_id, Section.class_teacher_id == teacher.id
                )
            )
        )
        .scalars()
        .all()
    )
    subject_ids = set(
        (
            await session.execute(
                select(ClassSubject.section_id).where(
                    ClassSubject.school_id == school_id, ClassSubject.teacher_id == teacher.id
                )
            )
        )
        .scalars()
        .all()
    )
    return homeroom_ids | subject_ids


async def get_parent_linked_student_ids(
    session: AsyncSession, school_id: uuid.UUID, user_id: uuid.UUID
) -> set[uuid.UUID]:
    parent = (
        await session.execute(
            select(Parent).where(Parent.school_id == school_id, Parent.user_id == user_id)
        )
    ).scalar_one_or_none()
    if parent is None:
        return set()
    return set(
        (
            await session.execute(
                select(StudentParentLink.student_id).where(
                    StudentParentLink.school_id == school_id,
                    StudentParentLink.parent_id == parent.id,
                )
            )
        )
        .scalars()
        .all()
    )


async def get_student_self_id(
    session: AsyncSession, school_id: uuid.UUID, user_id: uuid.UUID
) -> uuid.UUID | None:
    return (
        await session.execute(
            select(Student.id).where(Student.school_id == school_id, Student.user_id == user_id)
        )
    ).scalar_one_or_none()


def _is_school_wide_academic_role(principal: AuthPrincipal, access: EffectiveAccess) -> bool:
    return (
        principal.user.is_platform_admin
        or principal.user.primary_role
        in {
            "super_admin",
            "school_admin",
            "principal",
            "vice_principal",
            "exam_controller",
            "receptionist",
        }
        or access.has_permission("attendance.student.override")
    )


async def assert_can_access_section(
    session: AsyncSession,
    principal: AuthPrincipal,
    access: EffectiveAccess,
    section_id: uuid.UUID,
    *,
    class_subject_id: uuid.UUID | None = None,
    allow_all_teachers: bool = False,
) -> None:
    school_id = principal.school_id
    if school_id is None:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Forbidden",
            detail="School tenant context required.",
        )

    if _is_school_wide_academic_role(principal, access):
        return

    if principal.user.primary_role in {"teacher", "class_teacher"}:
        if allow_all_teachers and class_subject_id is None:
            sec_exists = (
                await session.execute(
                    select(Section.id).where(
                        Section.id == section_id,
                        Section.school_id == school_id,
                    )
                )
            ).scalar_one_or_none()
            if sec_exists is not None:
                return
            raise AppError(
                status_code=status.HTTP_404_NOT_FOUND,
                title="Section Not Found",
                detail="Section does not exist in this school.",
            )
        teacher = await get_teacher_profile(session, school_id, principal.user.id)
        if teacher is None:
            raise AppError(
                status_code=status.HTTP_403_FORBIDDEN,
                title="Teacher Profile Required",
                detail="No teacher profile linked to this account.",
            )
        if class_subject_id is not None:
            cs = (
                await session.execute(
                    select(ClassSubject).where(
                        ClassSubject.id == class_subject_id,
                        ClassSubject.school_id == school_id,
                        ClassSubject.section_id == section_id,
                        ClassSubject.teacher_id == teacher.id,
                    )
                )
            ).scalar_one_or_none()
            if cs is not None:
                return
        assigned_sections = await get_teacher_assigned_section_ids(
            session, school_id, principal.user.id
        )
        if class_subject_id is None and section_id in assigned_sections:
            return

    raise AppError(
        status_code=status.HTTP_403_FORBIDDEN,
        title="Section Access Denied",
        detail="You are not assigned to this class or section.",
        error_type="https://scholaos.dev/errors/scope-denied",
    )


async def assert_can_access_student(
    session: AsyncSession,
    principal: AuthPrincipal,
    access: EffectiveAccess,
    student_id: uuid.UUID,
    *,
    allow_all_teachers: bool = False,
) -> None:
    school_id = principal.school_id
    if school_id is None:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Forbidden",
            detail="School tenant context required.",
        )

    if (
        _is_school_wide_academic_role(principal, access)
        or principal.user.primary_role == "accountant"
    ):
        return

    role = principal.user.primary_role
    if role == "student":
        own_id = await get_student_self_id(session, school_id, principal.user.id)
        if own_id == student_id:
            return
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Student Access Denied",
            detail="Students may only access their own academic and attendance records.",
            error_type="https://scholaos.dev/errors/scope-denied",
        )

    if role == "parent":
        linked_ids = await get_parent_linked_student_ids(session, school_id, principal.user.id)
        if student_id in linked_ids:
            return
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Parent Access Denied",
            detail="Parents may only access records of their linked children.",
            error_type="https://scholaos.dev/errors/scope-denied",
        )

    if role in {"teacher", "class_teacher"}:
        if allow_all_teachers:
            st_exists = (
                await session.execute(
                    select(Student.id).where(
                        Student.id == student_id,
                        Student.school_id == school_id,
                    )
                )
            ).scalar_one_or_none()
            if st_exists is not None:
                return
            raise AppError(
                status_code=status.HTTP_404_NOT_FOUND,
                title="Student Not Found",
                detail="Student does not exist in this school.",
            )
        assigned_sections = await get_teacher_assigned_section_ids(
            session, school_id, principal.user.id
        )
        if assigned_sections:
            enrolled = (
                await session.execute(
                    select(Enrollment.id).where(
                        Enrollment.school_id == school_id,
                        Enrollment.student_id == student_id,
                        Enrollment.section_id.in_(assigned_sections),
                        or_(Enrollment.status == "active", Enrollment.status == "promoted"),
                    )
                )
            ).scalar_one_or_none()
            if enrolled is not None:
                return
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Student Scope Denied",
            detail="Teacher is not assigned to any class containing this student.",
            error_type="https://scholaos.dev/errors/scope-denied",
        )

    raise AppError(
        status_code=status.HTTP_403_FORBIDDEN,
        title="Access Denied",
        detail="Insufficient scope to view this student.",
        error_type="https://scholaos.dev/errors/scope-denied",
    )
