from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select, text, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.exceptions import AppError
from app.modules.academics.behaviour_service import (
    BehaviourBatchCreateRequest,
    BehaviourCreateRequest,
    _can_record_behaviour,
    _is_admin_or_leadership,
    batch_create_behaviour_entries,
    build_enriched_student_360_details,
    create_behaviour_entry,
    delete_behaviour_entry,
    get_behaviour_overview_data,
)
from app.modules.academics.models import (
    AcademicSession,
    ClassCurriculumSubject,
    ClassSubject,
    Designation,
    Enrollment,
    Homework,
    LearningMaterial,
    Parent,
    ProfileFieldDefinition,
    ProfileFieldValue,
    SchoolClass,
    Section,
    Staff,
    Student,
    StudentParentLink,
    Subject,
    SyllabusMarkRequest,
    SyllabusSemesterSchedule,
    SyllabusTopic,
    SyllabusTopicSectionProgress,
    Teacher,
    TimetableSlot,
)
from app.modules.academics.schemas import (
    AllocationCreateRequest,
    AllocationItem,
    ClassCreateRequest,
    ClassItem,
    DesignationCreateRequest,
    DesignationItem,
    HomeworkCreateRequest,
    HomeworkItem,
    LearningMaterialCreateRequest,
    LearningMaterialItem,
    ParentCreateRequest,
    ParentLinkRequest,
    ProfileFieldCreateRequest,
    ProfileFieldItem,
    ProfileFieldUpdateRequest,
    SectionCreateRequest,
    SectionItem,
    SessionCreateRequest,
    SessionItem,
    StaffCreateRequest,
    StaffItem,
    StaffUpdateRequest,
    StudentCreateRequest,
    StudentItem,
    SubjectCreateRequest,
    SubjectItem,
    SyllabusAllowedPair,
    SyllabusAllowedSectionTriple,
    SyllabusAssignedTeacherItem,
    SyllabusAssignTeacherRequest,
    SyllabusBulkCreateRequest,
    SyllabusChapterDetailItem,
    SyllabusClassSubjectProgressItem,
    SyllabusClassSubjectsUpsertRequest,
    SyllabusMarkRequestItem,
    SyllabusMarkReviewRequest,
    SyllabusMarkSettings,
    SyllabusOverviewResponse,
    SyllabusSectionMilestoneState,
    SyllabusSectionOption,
    SyllabusSectionSubjectProgressItem,
    SyllabusSemesterScheduleResponse,
    SyllabusSemesterScheduleUpsertRequest,
    SyllabusStatusUpdateRequest,
    SyllabusSummaryMetrics,
    SyllabusTeacherOption,
    SyllabusTopicCreateRequest,
    SyllabusTopicItem,
    TimetableSlotCreateRequest,
    TimetableSlotItem,
)
from app.modules.academics.scopes import (
    assert_can_access_student,
    get_parent_linked_student_ids,
    get_student_self_id,
    get_teacher_assigned_section_ids,
    get_teacher_profile,
)
from app.modules.academics.staff_import import (
    bulk_import_or_update_staff,
    load_teacher_incharge_labels,
)
from app.modules.academics.student_import import (
    bulk_import_or_update_students,
    compute_family_sibling_key,
)
from app.modules.academics.teacher_adjustments import (
    TeacherAdjustmentCreateRequest,
    create_or_update_adjustment,
    delete_adjustment,
    find_free_teachers_for_window,
    get_teacher_adjustments_board,
)
from app.modules.audit.service import record_audit_event
from app.modules.auth.dependencies import AuthPrincipal, get_current_principal
from app.modules.billing.service import assert_student_capacity
from app.modules.migrations.adapters import parse_legacy_payload
from app.modules.rbac.evaluator import (
    EffectiveAccess,
    compute_effective_access,
    require_permission,
)
from app.modules.tenancy.models import SchoolSettings

router = APIRouter(prefix="/academics", tags=["Academics & People"])


def _require_school(principal: AuthPrincipal) -> uuid.UUID:
    if principal.school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="School Context Required",
            detail="Academic operations require a school-scoped user.",
        )
    return principal.school_id


@router.get("/sessions", response_model=list[SessionItem])
async def list_sessions(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[SessionItem]:
    school_id = _require_school(principal)
    rows = (
        (
            await session.execute(
                select(AcademicSession)
                .where(AcademicSession.school_id == school_id)
                .order_by(AcademicSession.start_date.desc())
            )
        )
        .scalars()
        .all()
    )
    return [
        SessionItem(
            id=r.id,
            name=r.name,
            start_date=r.start_date,
            end_date=r.end_date,
            is_active=r.is_active,
        )
        for r in rows
    ]


@router.post("/sessions", response_model=SessionItem, status_code=status.HTTP_201_CREATED)
async def create_session(
    payload: SessionCreateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("academics.sessions.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> SessionItem:
    principal, _ = auth
    school_id = _require_school(principal)
    if payload.end_date <= payload.start_date:
        raise AppError(
            status_code=422,
            title="Invalid Session Dates",
            detail="end_date must be after start_date.",
        )
    if payload.is_active:
        await session.execute(
            update(AcademicSession)
            .where(AcademicSession.school_id == school_id, AcademicSession.is_active.is_(True))
            .values(is_active=False)
        )
    row = AcademicSession(
        school_id=school_id,
        name=payload.name.strip(),
        start_date=payload.start_date,
        end_date=payload.end_date,
        is_active=payload.is_active,
    )
    session.add(row)
    await session.flush()
    return SessionItem(
        id=row.id,
        name=row.name,
        start_date=row.start_date,
        end_date=row.end_date,
        is_active=row.is_active,
    )


@router.get("/classes", response_model=list[ClassItem])
async def list_classes(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[ClassItem]:
    school_id = _require_school(principal)
    rows = (
        (
            await session.execute(
                select(SchoolClass)
                .where(SchoolClass.school_id == school_id)
                .order_by(SchoolClass.numeric_order, SchoolClass.name)
            )
        )
        .scalars()
        .all()
    )
    return [ClassItem(id=r.id, name=r.name, numeric_order=r.numeric_order) for r in rows]


@router.post("/classes", response_model=ClassItem, status_code=status.HTTP_201_CREATED)
async def create_class(
    payload: ClassCreateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("academics.classes.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> ClassItem:
    principal, _ = auth
    school_id = _require_school(principal)
    row = SchoolClass(
        school_id=school_id, name=payload.name.strip(), numeric_order=payload.numeric_order
    )
    session.add(row)
    await session.flush()
    return ClassItem(id=row.id, name=row.name, numeric_order=row.numeric_order)


@router.get("/sections", response_model=list[SectionItem])
async def list_sections(
    include_all: bool = Query(default=False),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[SectionItem]:
    school_id = _require_school(principal)
    stmt = (
        select(Section, SchoolClass.name)
        .join(SchoolClass, SchoolClass.id == Section.class_id)
        .where(Section.school_id == school_id)
        .order_by(SchoolClass.numeric_order, Section.name)
    )
    if principal.user.primary_role in {"teacher", "class_teacher"} and not include_all:
        assigned = await get_teacher_assigned_section_ids(session, school_id, principal.user.id)
        if not assigned:
            return []
        stmt = stmt.where(Section.id.in_(assigned))
    rows = (await session.execute(stmt)).all()
    return [
        SectionItem(
            id=sec.id,
            class_id=sec.class_id,
            class_name=cls_name,
            name=sec.name,
            class_teacher_id=sec.class_teacher_id,
            capacity=sec.capacity,
        )
        for sec, cls_name in rows
    ]


@router.post("/sections", response_model=SectionItem, status_code=status.HTTP_201_CREATED)
async def create_section(
    payload: SectionCreateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("academics.classes.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> SectionItem:
    principal, _ = auth
    school_id = _require_school(principal)
    cls = (
        await session.execute(
            select(SchoolClass).where(
                SchoolClass.id == payload.class_id, SchoolClass.school_id == school_id
            )
        )
    ).scalar_one_or_none()
    if cls is None:
        raise AppError(status_code=404, title="Class Not Found", detail="Class does not exist.")
    row = Section(
        school_id=school_id,
        class_id=cls.id,
        name=payload.name.strip(),
        class_teacher_id=payload.class_teacher_id,
        capacity=payload.capacity,
    )
    session.add(row)
    await session.flush()
    return SectionItem(
        id=row.id,
        class_id=row.class_id,
        class_name=cls.name,
        name=row.name,
        class_teacher_id=row.class_teacher_id,
        capacity=row.capacity,
    )


@router.get("/subjects", response_model=list[SubjectItem])
async def list_subjects(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[SubjectItem]:
    school_id = _require_school(principal)
    rows = (
        (
            await session.execute(
                select(Subject).where(Subject.school_id == school_id).order_by(Subject.name)
            )
        )
        .scalars()
        .all()
    )
    return [
        SubjectItem(id=r.id, code=r.code, name=r.name, subject_type=r.subject_type) for r in rows
    ]


def _assert_admin_or_superadmin(principal: AuthPrincipal) -> None:
    if not principal.user.is_platform_admin and principal.user.primary_role not in {
        "school_admin",
        "super_admin",
    }:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Admin Access Required",
            detail="Only Administrators are authorized to add or delete subjects.",
        )


def _auto_subject_code(name: str, existing_codes: set[str]) -> str:
    import re

    cleaned = re.sub(r"[^A-Z0-9]+", "_", name.strip().upper()).strip("_")
    base = (cleaned[:16] if cleaned else "SUBJ") or "SUBJ"
    if len(base) < 2:
        base = f"{base}_SUB"
    candidate = base
    seq = 2
    while candidate in existing_codes:
        suffix = f"_{seq}"
        candidate = f"{base[: 32 - len(suffix)]}{suffix}"
        seq += 1
    return candidate


@router.post("/subjects", response_model=SubjectItem, status_code=status.HTTP_201_CREATED)
async def create_subject(
    payload: SubjectCreateRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("academics.subjects.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> SubjectItem:
    principal, _ = auth
    _assert_admin_or_superadmin(principal)
    school_id = _require_school(principal)

    clean_name = payload.name.strip()
    existing_subjects = list(
        (await session.execute(select(Subject).where(Subject.school_id == school_id)))
        .scalars()
        .all()
    )
    for ex in existing_subjects:
        if ex.name.strip().lower() == clean_name.lower():
            raise AppError(
                status_code=status.HTTP_409_CONFLICT,
                title="Duplicate Subject",
                detail=f"Subject '{ex.name}' already exists.",
            )

    existing_codes = {ex.code.strip().upper() for ex in existing_subjects}
    raw_code = (payload.code or "").strip().upper()
    if raw_code:
        if raw_code in existing_codes:
            raise AppError(
                status_code=status.HTTP_409_CONFLICT,
                title="Duplicate Subject Code",
                detail=f"Subject code '{raw_code}' is already in use.",
            )
        final_code = raw_code
    else:
        final_code = _auto_subject_code(clean_name, existing_codes)

    row = Subject(
        school_id=school_id,
        code=final_code,
        name=clean_name,
        subject_type=payload.subject_type,
    )
    session.add(row)
    await session.flush()

    await record_audit_event(
        session,
        actor=principal.user,
        action="academics.subject.create",
        resource_type="subject",
        resource_id=row.id,
        school_id=school_id,
        after_state={"name": row.name, "code": row.code, "subject_type": row.subject_type},
        request=request,
    )
    await session.commit()
    return SubjectItem(id=row.id, code=row.code, name=row.name, subject_type=row.subject_type)


@router.delete("/subjects/{subject_id}")
async def delete_subject(
    subject_id: uuid.UUID,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("academics.subjects.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    """Delete a school subject (Admin & Super Admin only). Protects published exam records."""
    from app.modules.examinations.models import Assessment

    principal, _ = auth
    _assert_admin_or_superadmin(principal)
    school_id = _require_school(principal)

    subj = (
        await session.execute(
            select(Subject).where(Subject.school_id == school_id, Subject.id == subject_id)
        )
    ).scalar_one_or_none()
    if subj is None:
        raise AppError(status_code=404, title="Not Found", detail="Subject not found.")

    pub_count = (
        await session.execute(
            select(func.count(Assessment.id)).where(
                Assessment.school_id == school_id,
                Assessment.subject_id == subject_id,
                Assessment.status == "published",
            )
        )
    ).scalar_one()
    if pub_count > 0:
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            title="Subject Has Published Results",
            detail=(
                f"Cannot delete '{subj.name}' because {pub_count} published examination "
                "paper(s) reference it."
            ),
        )

    before = {"name": subj.name, "code": subj.code, "subject_type": subj.subject_type}
    await session.delete(subj)
    await session.flush()

    await record_audit_event(
        session,
        actor=principal.user,
        action="academics.subject.delete",
        resource_type="subject",
        resource_id=subject_id,
        school_id=school_id,
        before_state=before,
        after_state={"deleted": True},
        request=request,
    )
    await session.commit()
    return {"message": f"Deleted subject {before['name']} ({before['code']})."}


@router.get("/allocations", response_model=list[AllocationItem])
async def list_allocations(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[AllocationItem]:
    school_id = _require_school(principal)
    stmt = (
        select(
            ClassSubject,
            SchoolClass.name,
            Section.name,
            Subject.name,
            Staff.full_name,
        )
        .join(Section, Section.id == ClassSubject.section_id)
        .join(SchoolClass, SchoolClass.id == Section.class_id)
        .join(Subject, Subject.id == ClassSubject.subject_id)
        .join(Teacher, Teacher.id == ClassSubject.teacher_id)
        .join(Staff, Staff.id == Teacher.staff_id)
        .where(ClassSubject.school_id == school_id)
    )
    if principal.user.primary_role in {"teacher", "class_teacher"}:
        teacher = await get_teacher_profile(session, school_id, principal.user.id)
        if teacher is None:
            return []
        stmt = stmt.where(ClassSubject.teacher_id == teacher.id)
    rows = (await session.execute(stmt)).all()
    return [
        AllocationItem(
            id=cs.id,
            academic_session_id=cs.academic_session_id,
            section_id=cs.section_id,
            section_label=f"{cls_name} - {sec_name}",
            subject_id=cs.subject_id,
            subject_name=subj_name,
            teacher_id=cs.teacher_id,
            teacher_name=teacher_name,
            weekly_periods=cs.weekly_periods,
        )
        for cs, cls_name, sec_name, subj_name, teacher_name in rows
    ]


@router.post("/allocations", response_model=AllocationItem, status_code=status.HTTP_201_CREATED)
async def create_allocation(
    payload: AllocationCreateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("academics.subjects.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> AllocationItem:
    principal, _ = auth
    school_id = _require_school(principal)
    row = ClassSubject(
        school_id=school_id,
        academic_session_id=payload.academic_session_id,
        section_id=payload.section_id,
        subject_id=payload.subject_id,
        teacher_id=payload.teacher_id,
        weekly_periods=payload.weekly_periods,
    )
    session.add(row)
    await session.flush()

    sec_row = (
        await session.execute(
            select(SchoolClass.name, Section.name)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(Section.id == row.section_id)
        )
    ).one()
    subj_name = (
        await session.execute(select(Subject.name).where(Subject.id == row.subject_id))
    ).scalar_one()
    t_name = (
        await session.execute(
            select(Staff.full_name)
            .join(Teacher, Teacher.staff_id == Staff.id)
            .where(Teacher.id == row.teacher_id)
        )
    ).scalar_one()
    return AllocationItem(
        id=row.id,
        academic_session_id=row.academic_session_id,
        section_id=row.section_id,
        section_label=f"{sec_row[0]} - {sec_row[1]}",
        subject_id=row.subject_id,
        subject_name=subj_name,
        teacher_id=row.teacher_id,
        teacher_name=t_name,
        weekly_periods=row.weekly_periods,
    )


class AllocationUpdateRequest(BaseModel):
    subject_id: uuid.UUID | None = None
    teacher_id: uuid.UUID | None = None
    weekly_periods: int | None = Field(default=None, ge=1, le=60)


@router.patch("/allocations/{allocation_id}", response_model=AllocationItem)
async def update_allocation(
    allocation_id: uuid.UUID,
    payload: AllocationUpdateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("academics.subjects.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> AllocationItem:
    principal, _ = auth
    school_id = _require_school(principal)
    row = (
        await session.execute(
            select(ClassSubject).where(
                ClassSubject.id == allocation_id,
                ClassSubject.school_id == school_id,
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise AppError(
            status_code=404,
            title="Allocation Not Found",
            detail="Allocation not found.",
        )

    if payload.subject_id is not None and payload.subject_id != row.subject_id:
        conflict = (
            await session.execute(
                select(ClassSubject.id).where(
                    ClassSubject.school_id == school_id,
                    ClassSubject.academic_session_id == row.academic_session_id,
                    ClassSubject.section_id == row.section_id,
                    ClassSubject.subject_id == payload.subject_id,
                    ClassSubject.id != row.id,
                )
            )
        ).scalar_one_or_none()
        if conflict is not None:
            raise AppError(
                status_code=409,
                title="Duplicate Subject Allocation",
                detail="This section already has an allocation for that subject.",
            )
        row.subject_id = payload.subject_id

    if payload.teacher_id is not None:
        row.teacher_id = payload.teacher_id
    if payload.weekly_periods is not None:
        row.weekly_periods = payload.weekly_periods

    await session.flush()

    sec_row = (
        await session.execute(
            select(SchoolClass.name, Section.name)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(Section.id == row.section_id)
        )
    ).one()
    subj_name = (
        await session.execute(select(Subject.name).where(Subject.id == row.subject_id))
    ).scalar_one()
    t_name = (
        await session.execute(
            select(Staff.full_name)
            .join(Teacher, Teacher.staff_id == Staff.id)
            .where(Teacher.id == row.teacher_id)
        )
    ).scalar_one()
    return AllocationItem(
        id=row.id,
        academic_session_id=row.academic_session_id,
        section_id=row.section_id,
        section_label=f"{sec_row[0]} - {sec_row[1]}",
        subject_id=row.subject_id,
        subject_name=subj_name,
        teacher_id=row.teacher_id,
        teacher_name=t_name,
        weekly_periods=row.weekly_periods,
    )


@router.delete("/allocations/{allocation_id}")
async def delete_allocation(
    allocation_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("academics.subjects.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    row = (
        await session.execute(
            select(ClassSubject).where(
                ClassSubject.id == allocation_id,
                ClassSubject.school_id == school_id,
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise AppError(
            status_code=404,
            title="Allocation Not Found",
            detail="Allocation not found.",
        )
    await session.delete(row)
    await session.flush()
    return {"deleted": True, "id": str(allocation_id)}


class MyAllocationCreateRequest(BaseModel):
    section_id: uuid.UUID
    subject_id: uuid.UUID
    weekly_periods: int = Field(default=5, ge=1, le=60)


class MyInchargeSectionRequest(BaseModel):
    section_id: uuid.UUID | None = None


async def _resolve_my_teacher_id(
    session: AsyncSession, school_id: uuid.UUID, user_id: uuid.UUID
) -> uuid.UUID:
    t_id = (
        await session.execute(
            select(Teacher.id).where(
                Teacher.school_id == school_id,
                Teacher.user_id == user_id,
            )
        )
    ).scalar_one_or_none()
    if t_id is None:
        raise AppError(
            status_code=404,
            title="Teacher Profile Not Found",
            detail="No teacher profile is linked to your login account.",
        )
    return t_id


@router.get("/my-allocations")
async def get_my_allocations(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school_id = _require_school(principal)
    teacher_id = await _resolve_my_teacher_id(session, school_id, principal.user.id)

    sess = (
        await session.execute(
            select(AcademicSession)
            .where(AcademicSession.school_id == school_id, AcademicSession.is_active.is_(True))
            .limit(1)
        )
    ).scalar_one_or_none()
    if sess is None:
        sess = (
            await session.execute(
                select(AcademicSession)
                .where(AcademicSession.school_id == school_id)
                .order_by(AcademicSession.start_date.desc())
                .limit(1)
            )
        ).scalar_one_or_none()

    sec_rows = (
        await session.execute(
            select(Section, SchoolClass.name)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(Section.school_id == school_id)
            .order_by(SchoolClass.numeric_order, SchoolClass.name, Section.name)
        )
    ).all()
    sections_out = [
        {
            "id": str(sec.id),
            "label": f"{cls_name} - {sec.name}",
            "class_name": cls_name,
            "name": sec.name,
            "is_my_incharge": sec.class_teacher_id == teacher_id,
        }
        for sec, cls_name in sec_rows
    ]
    incharge_ids = [str(sec.id) for sec, _ in sec_rows if sec.class_teacher_id == teacher_id]

    subj_rows = (
        await session.execute(
            select(Subject)
            .where(Subject.school_id == school_id)
            .order_by(Subject.name)
        )
    ).scalars().all()
    subjects_out = [{"id": str(s.id), "name": s.name, "code": s.code} for s in subj_rows]

    alloc_rows = (
        await session.execute(
            select(ClassSubject, SchoolClass.name, Section.name, Subject.name)
            .join(Section, Section.id == ClassSubject.section_id)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .join(Subject, Subject.id == ClassSubject.subject_id)
            .where(
                ClassSubject.school_id == school_id,
                ClassSubject.teacher_id == teacher_id,
            )
            .order_by(SchoolClass.numeric_order, SchoolClass.name, Section.name, Subject.name)
        )
    ).all()
    allocs_out = [
        {
            "id": str(cs.id),
            "section_id": str(cs.section_id),
            "section_label": f"{cls_name} - {sec_name}",
            "subject_id": str(cs.subject_id),
            "subject_name": subj_name,
            "weekly_periods": cs.weekly_periods,
        }
        for cs, cls_name, sec_name, subj_name in alloc_rows
    ]

    return {
        "teacher_id": str(teacher_id),
        "current_session_id": str(sess.id) if sess else None,
        "current_session_name": sess.name if sess else "",
        "incharge_section_ids": incharge_ids,
        "sections": sections_out,
        "subjects": subjects_out,
        "allocations": allocs_out,
    }


@router.post("/my-allocations", status_code=status.HTTP_201_CREATED)
async def add_my_allocation(
    payload: MyAllocationCreateRequest,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school_id = _require_school(principal)
    teacher_id = await _resolve_my_teacher_id(session, school_id, principal.user.id)

    sess = (
        await session.execute(
            select(AcademicSession)
            .where(AcademicSession.school_id == school_id, AcademicSession.is_active.is_(True))
            .limit(1)
        )
    ).scalar_one_or_none()
    if sess is None:
        raise AppError(
            status_code=400,
            title="No Active Session",
            detail="No active academic session is configured yet.",
        )

    existing = (
        await session.execute(
            select(ClassSubject).where(
                ClassSubject.school_id == school_id,
                ClassSubject.academic_session_id == sess.id,
                ClassSubject.section_id == payload.section_id,
                ClassSubject.subject_id == payload.subject_id,
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        if existing.teacher_id == teacher_id:
            return {"id": str(existing.id), "already_assigned": True}
        other_name = (
            await session.execute(
                select(Staff.full_name)
                .join(Teacher, Teacher.staff_id == Staff.id)
                .where(Teacher.id == existing.teacher_id)
            )
        ).scalar_one_or_none()
        raise AppError(
            status_code=409,
            title="Already Assigned",
            detail=(
                f"This class-subject is already assigned to {other_name or 'another teacher'}. "
                "Ask Admin to reassign if needed."
            ),
        )

    row = ClassSubject(
        school_id=school_id,
        academic_session_id=sess.id,
        section_id=payload.section_id,
        subject_id=payload.subject_id,
        teacher_id=teacher_id,
        weekly_periods=payload.weekly_periods,
    )
    session.add(row)
    await session.flush()
    return {"id": str(row.id), "created": True}


@router.delete("/my-allocations/{allocation_id}")
async def delete_my_allocation(
    allocation_id: uuid.UUID,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school_id = _require_school(principal)
    teacher_id = await _resolve_my_teacher_id(session, school_id, principal.user.id)
    row = (
        await session.execute(
            select(ClassSubject).where(
                ClassSubject.id == allocation_id,
                ClassSubject.school_id == school_id,
                ClassSubject.teacher_id == teacher_id,
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise AppError(
            status_code=404,
            title="Allocation Not Found",
            detail="Allocation not found or does not belong to you.",
        )
    await session.delete(row)
    await session.flush()
    return {"deleted": True, "id": str(allocation_id)}


@router.put("/my-incharge-section")
async def set_my_incharge_section(
    payload: MyInchargeSectionRequest,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school_id = _require_school(principal)
    teacher_id = await _resolve_my_teacher_id(session, school_id, principal.user.id)

    # Clear previous incharge section(s) owned by this teacher
    prev_secs = (
        await session.execute(
            select(Section).where(
                Section.school_id == school_id,
                Section.class_teacher_id == teacher_id,
            )
        )
    ).scalars().all()
    for s in prev_secs:
        s.class_teacher_id = None

    if payload.section_id is not None:
        sec = (
            await session.execute(
                select(Section).where(
                    Section.school_id == school_id,
                    Section.id == payload.section_id,
                )
            )
        ).scalar_one_or_none()
        if sec is None:
            raise AppError(status_code=404, title="Not Found", detail="Section not found.")
        sec.class_teacher_id = teacher_id

    await session.flush()
    return {"section_id": str(payload.section_id) if payload.section_id else None}


@router.post(
    "/my-timetables",
    response_model=TimetableSlotItem,
    status_code=status.HTTP_201_CREATED,
)
async def create_my_timetable_slot(
    payload: TimetableSlotCreateRequest,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> TimetableSlotItem:
    school_id = _require_school(principal)
    teacher_id = await _resolve_my_teacher_id(session, school_id, principal.user.id)

    cs = (
        await session.execute(
            select(ClassSubject).where(
                ClassSubject.id == payload.class_subject_id,
                ClassSubject.school_id == school_id,
                ClassSubject.teacher_id == teacher_id,
            )
        )
    ).scalar_one_or_none()
    if cs is None:
        raise AppError(
            status_code=403,
            title="Subject Not Assigned",
            detail="Add this class & subject under My Subjects & Classes first.",
        )

    slot = TimetableSlot(
        school_id=school_id,
        class_subject_id=cs.id,
        day_of_week=payload.day_of_week,
        start_time=payload.start_time,
        end_time=payload.end_time,
        room_label=payload.room_label,
    )
    session.add(slot)
    await session.flush()

    info = (
        await session.execute(
            select(SchoolClass.name, Section.name, Subject.name, Staff.full_name)
            .join(ClassSubject, ClassSubject.section_id == Section.id)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .join(Subject, Subject.id == ClassSubject.subject_id)
            .join(Teacher, Teacher.id == ClassSubject.teacher_id)
            .join(Staff, Staff.id == Teacher.staff_id)
            .where(ClassSubject.id == cs.id)
        )
    ).one()
    return TimetableSlotItem(
        id=slot.id,
        class_subject_id=slot.class_subject_id,
        section_label=f"{info[0]} - {info[1]}",
        subject_name=info[2],
        teacher_name=info[3],
        day_of_week=slot.day_of_week,
        start_time=slot.start_time,
        end_time=slot.end_time,
        room_label=slot.room_label,
    )


@router.delete("/my-timetables/{slot_id}")
async def delete_my_timetable_slot(
    slot_id: uuid.UUID,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school_id = _require_school(principal)
    teacher_id = await _resolve_my_teacher_id(session, school_id, principal.user.id)

    row = (
        await session.execute(
            select(TimetableSlot)
            .join(ClassSubject, ClassSubject.id == TimetableSlot.class_subject_id)
            .where(
                TimetableSlot.id == slot_id,
                TimetableSlot.school_id == school_id,
                ClassSubject.teacher_id == teacher_id,
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise AppError(
            status_code=404,
            title="Period Not Found",
            detail="Timetable period not found or does not belong to you.",
        )
    await session.delete(row)
    await session.flush()
    return {"deleted": True, "id": str(slot_id)}


@router.get("/staff", response_model=list[StaffItem])
async def list_staff(
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("staff.view")),
    session: AsyncSession = Depends(get_db),
) -> list[StaffItem]:
    principal, _ = auth
    school_id = _require_school(principal)
    from app.modules.auth.models import User

    is_super = bool(
        principal.user.is_platform_admin or principal.user.primary_role == "super_admin"
    )
    incharge_by_teacher = await load_teacher_incharge_labels(session, school_id)
    stmt = (
        select(
            Staff,
            Teacher,
            Designation,
            User.email,
            User.primary_role,
            User.is_platform_admin,
        )
        .select_from(Staff)
        .outerjoin(Teacher, Teacher.staff_id == Staff.id)
        .outerjoin(Designation, Designation.id == Staff.designation_id)
        .outerjoin(User, User.id == Staff.user_id)
        .where(Staff.school_id == school_id)
        .order_by(Staff.full_name)
    )
    rows = (await session.execute(stmt)).all()
    items: list[StaffItem] = []
    for st, t, des, u_email, u_role, u_is_plat in rows:
        if not is_super and (u_is_plat or u_role == "super_admin"):
            continue
        items.append(
            StaffItem(
                id=st.id,
                user_id=st.user_id,
                teacher_id=t.id if t else None,
                employee_code=st.employee_code,
                full_name=st.full_name,
                email=u_email,
                department=st.department,
                designation=des.name if des else st.designation,
                designation_id=st.designation_id,
                designation_category=des.category if des else ("teacher" if t else "non_teacher"),
                phone=st.phone,
                gender=st.gender,
                state=st.state,
                city=st.city,
                address=st.address,
                category=st.category,
                financial_status=st.financial_status,
                qualification=t.qualification if t else None,
                specialization=t.specialization if t else None,
                class_incharge=incharge_by_teacher.get(t.id) if t else None,
                joining_date=st.joining_date,
                employment_status=st.employment_status,
                base_salary=str(st.base_salary),
                primary_role=u_role,
                is_admin=bool(u_role == "school_admin"),
            )
        )
    return items


@router.post("/staff/{staff_id}/admin-access")
async def toggle_staff_admin_access(
    staff_id: uuid.UUID,
    request: Request,
    payload: dict[str, Any],
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.modules.users.admin_role_service import (
        ToggleAdminRoleRequest,
        set_staff_member_admin_privilege,
    )

    school_id = _require_school(principal)
    parsed = ToggleAdminRoleRequest.model_validate(payload)
    res = await set_staff_member_admin_privilege(
        session,
        principal=principal,
        school_id=school_id,
        staff_id=staff_id,
        make_admin=parsed.make_admin,
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action=(
            "academics.staff.grant_admin" if parsed.make_admin else "academics.staff.revoke_admin"
        ),
        resource_type="staff",
        resource_id=staff_id,
        school_id=school_id,
        after_state=res,
        request=request,
    )
    return res


@router.post("/staff", response_model=StaffItem, status_code=status.HTTP_201_CREATED)
async def create_staff(
    payload: StaffCreateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("staff.manage")),
    session: AsyncSession = Depends(get_db),
) -> StaffItem:
    principal, _ = auth
    school_id = _require_school(principal)

    norm_emp_code = payload.employee_code.strip().upper()
    existing_emp = (
        await session.execute(
            select(Staff.id, Staff.full_name).where(
                Staff.school_id == school_id,
                Staff.employee_code == norm_emp_code,
            )
        )
    ).first()
    if existing_emp is not None:
        raise AppError(
            status_code=409,
            title="Duplicate Employee Code",
            detail=(
                f"Employee code '{norm_emp_code}' is already assigned to "
                f"{existing_emp.full_name}. Please use a unique employee code."
            ),
            error_type="duplicate_employee_code",
        )

    resolved_user_id = payload.user_id
    if resolved_user_id is None and payload.email:
        from app.core.security import hash_password
        from app.modules.auth.models import User
        from app.modules.rbac.models import Role, UserRole

        norm_email = payload.email.strip().lower()
        existing_u = (
            await session.execute(
                select(User).where(User.school_id == school_id, User.email.ilike(norm_email))
            )
        ).scalar_one_or_none()
        if existing_u is not None:
            resolved_user_id = existing_u.id
        else:
            from app.modules.register.teacher_registration_service import (
                _generate_temp_password,
            )

            role_slug = "teacher" if payload.is_teacher else "receptionist"
            default_pw = _generate_temp_password(payload.full_name)
            new_u = User(
                school_id=school_id,
                email=norm_email,
                password_hash=hash_password(payload.password or default_pw),
                full_name=payload.full_name.strip(),
                primary_role=role_slug,
                is_platform_admin=False,
                is_active=True,
            )
            session.add(new_u)
            await session.flush()
            role_row = (
                await session.execute(
                    select(Role).where(Role.school_id.is_(None), Role.slug == role_slug)
                )
            ).scalar_one_or_none()
            if role_row is not None:
                session.add(
                    UserRole(
                        school_id=school_id,
                        user_id=new_u.id,
                        role_id=role_row.id,
                        assigned_by=principal.user.id,
                    )
                )
            resolved_user_id = new_u.id

    if payload.is_teacher and resolved_user_id is None:
        raise AppError(
            status_code=422,
            title="User Required",
            detail="Provide a teacher email (to create their login) or link an existing user_id.",
        )

    resolved_des_name = payload.designation.strip()
    resolved_des_cat: str | None = "teacher" if payload.is_teacher else "non_teacher"
    resolved_des_id = payload.designation_id
    if resolved_des_id is not None:
        des_row = (
            await session.execute(
                select(Designation).where(
                    Designation.school_id == school_id,
                    Designation.id == resolved_des_id,
                )
            )
        ).scalar_one_or_none()
        if des_row is None:
            raise AppError(status_code=404, title="Not Found", detail="Designation not found.")
        resolved_des_name = des_row.name
        resolved_des_cat = des_row.category
    elif resolved_des_name:
        matched_des = (
            await session.execute(
                select(Designation).where(
                    Designation.school_id == school_id,
                    Designation.name.ilike(resolved_des_name),
                    Designation.category == resolved_des_cat,
                )
            )
        ).scalar_one_or_none()
        if matched_des is None:
            matched_des = Designation(
                school_id=school_id,
                name=resolved_des_name,
                category=resolved_des_cat or "non_teacher",
            )
            session.add(matched_des)
            await session.flush()
        resolved_des_id = matched_des.id
        resolved_des_name = matched_des.name

    st = Staff(
        school_id=school_id,
        user_id=resolved_user_id,
        designation_id=resolved_des_id,
        employee_code=norm_emp_code,
        full_name=payload.full_name.strip(),
        department=payload.department.strip(),
        designation=resolved_des_name,
        phone=payload.phone,
        gender=payload.gender,
        state=payload.state,
        city=payload.city,
        address=payload.address,
        category=payload.category,
        financial_status=payload.financial_status,
        joining_date=payload.joining_date,
        base_salary=payload.base_salary,
    )
    session.add(st)
    await session.flush()

    t_id: uuid.UUID | None = None
    if payload.is_teacher and resolved_user_id is not None:
        teacher = Teacher(
            school_id=school_id,
            staff_id=st.id,
            user_id=resolved_user_id,
            qualification=payload.qualification,
            specialization=payload.specialization,
        )
        session.add(teacher)
        await session.flush()
        t_id = teacher.id

    if payload.custom_fields:
        await _save_custom_field_values(session, school_id, "teacher", st.id, payload.custom_fields)

    return StaffItem(
        id=st.id,
        user_id=st.user_id,
        teacher_id=t_id,
        employee_code=st.employee_code,
        full_name=st.full_name,
        email=payload.email.strip().lower() if payload.email else None,
        department=st.department,
        designation=st.designation,
        designation_id=st.designation_id,
        designation_category=resolved_des_cat,
        phone=st.phone,
        gender=st.gender,
        state=st.state,
        city=st.city,
        address=st.address,
        category=st.category,
        financial_status=st.financial_status,
        qualification=payload.qualification or None,
        specialization=payload.specialization or None,
        joining_date=st.joining_date,
        employment_status=st.employment_status,
        base_salary=str(st.base_salary),
    )


@router.get("/students", response_model=list[StudentItem])
async def list_students(
    section_id: uuid.UUID | None = Query(default=None),
    include_all: bool = Query(default=False),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("students.view")),
    session: AsyncSession = Depends(get_db),
) -> list[StudentItem]:
    principal, _ = auth
    school_id = _require_school(principal)

    stmt = (
        select(
            Student,
            Enrollment.section_id,
            Enrollment.roll_number,
            SchoolClass.name,
            Section.name,
        )
        .outerjoin(
            Enrollment,
            (Enrollment.student_id == Student.id) & (Enrollment.status == "active"),
        )
        .outerjoin(Section, Section.id == Enrollment.section_id)
        .outerjoin(SchoolClass, SchoolClass.id == Section.class_id)
        .where(Student.school_id == school_id)
    )

    role = principal.user.primary_role
    if role == "student":
        own_id = await get_student_self_id(session, school_id, principal.user.id)
        if own_id is None:
            return []
        stmt = stmt.where(Student.id == own_id)
    elif role == "parent":
        child_ids = await get_parent_linked_student_ids(session, school_id, principal.user.id)
        if not child_ids:
            return []
        stmt = stmt.where(Student.id.in_(child_ids))
    elif role in {"teacher", "class_teacher"} and not include_all:
        assigned = await get_teacher_assigned_section_ids(session, school_id, principal.user.id)
        if not assigned:
            return []
        stmt = stmt.where(Enrollment.section_id.in_(assigned))

    if section_id is not None:
        stmt = stmt.where(Enrollment.section_id == section_id)

    rows = (await session.execute(stmt.order_by(Student.full_name))).all()
    return [
        StudentItem(
            id=st.id,
            user_id=st.user_id,
            admission_no=st.admission_no,
            full_name=st.full_name,
            father_name=st.father_name,
            mother_name=st.mother_name,
            phone=st.phone,
            state=st.state,
            city=st.city,
            address=st.address,
            category=st.category,
            financial_status=st.financial_status,
            date_of_birth=st.date_of_birth,
            gender=st.gender,
            guardian_emergency_phone=st.guardian_emergency_phone,
            admission_date=st.admission_date,
            status=st.status,
            section_id=sec_id,
            section_label=f"{cls_name} - {sec_name}" if cls_name and sec_name else None,
            roll_number=roll_no,
        )
        for st, sec_id, roll_no, cls_name, sec_name in rows
    ]


class StudentCsvImportRequest(BaseModel):
    csv_text: str | None = None
    content: str | None = None
    xlsx_base64: str | None = None
    file_format: Literal["csv", "xlsx", "json"] = "csv"
    mode: Literal["upsert", "create_only"] = "upsert"
    overwrite_blanks: bool = False
    academic_session_id: uuid.UUID | None = None
    section_id: uuid.UUID | None = None


class SiblingLinkRequest(BaseModel):
    student_ids: list[uuid.UUID] = Field(min_length=2)


async def _build_siblings_payload(
    session: AsyncSession,
    school_id: uuid.UUID,
    mode: Literal["auto", "verified_only", "all"] = "auto",
) -> dict[str, Any]:
    rows = (
        await session.execute(
            select(
                Student,
                SchoolClass.name,
                Section.name,
                Enrollment.roll_number,
            )
            .outerjoin(
                Enrollment,
                (Enrollment.student_id == Student.id) & (Enrollment.status == "active"),
            )
            .outerjoin(Section, Section.id == Enrollment.section_id)
            .outerjoin(SchoolClass, SchoolClass.id == Section.class_id)
            .where(Student.school_id == school_id)
            .order_by(Student.father_name, Student.full_name)
        )
    ).all()

    verified_buckets: dict[str, list[dict[str, Any]]] = {}
    auto_buckets: dict[str, list[dict[str, Any]]] = {}

    for st, cls_name, sec_name, roll_no in rows:
        item = {
            "id": str(st.id),
            "admission_no": st.admission_no,
            "full_name": st.full_name,
            "father_name": st.father_name or "",
            "mother_name": st.mother_name or "",
            "class_name": cls_name or "",
            "section_name": sec_name or "",
            "section_label": f"{cls_name} - {sec_name}" if cls_name and sec_name else "",
            "roll_number": roll_no,
            "gender": st.gender or "",
            "category": st.category or "",
            "financial_status": st.financial_status or "",
            "status": st.status,
            "phone": st.phone or st.guardian_emergency_phone or "",
            "sibling_group_key": st.sibling_group_key,
        }
        if st.sibling_group_key == "unlinked":
            continue
        if st.sibling_group_key:
            verified_buckets.setdefault(st.sibling_group_key, []).append(item)
        elif st.father_name and st.father_name.strip():
            auto_key = compute_family_sibling_key(st.father_name, st.mother_name)
            if auto_key:
                auto_buckets.setdefault(auto_key, []).append(item)

    # If an unverified student shares the exact family key of an existing verified family,
    # keep them available under auto_buckets unless verified_only is requested.
    verified_families: list[dict[str, Any]] = []
    for g_key, members in verified_buckets.items():
        if len(members) < 2:
            continue
        first = members[0]
        verified_families.append(
            {
                "group_key": g_key,
                "source": "verified",
                "father_name": first["father_name"],
                "mother_name": first["mother_name"],
                "phone": next((m["phone"] for m in members if m["phone"]), ""),
                "member_count": len(members),
                "members": members,
            }
        )

    auto_families: list[dict[str, Any]] = []
    for g_key, members in auto_buckets.items():
        if len(members) < 2:
            continue
        first = members[0]
        auto_families.append(
            {
                "group_key": g_key,
                "source": "auto_detected",
                "father_name": first["father_name"],
                "mother_name": first["mother_name"],
                "phone": next((m["phone"] for m in members if m["phone"]), ""),
                "member_count": len(members),
                "members": members,
            }
        )

    verified_students_count = sum(f["member_count"] for f in verified_families)
    auto_detected_students_count = sum(f["member_count"] for f in auto_families)

    if mode == "verified_only":
        selected_families = verified_families
    elif mode == "all":
        selected_families = verified_families + auto_families
    else:
        selected_families = verified_families if verified_families else auto_families

    selected_families.sort(
        key=lambda f: (
            (f["father_name"] or "").lower(),
            (f["mother_name"] or "").lower(),
            f["group_key"],
        )
    )

    flat_students: list[dict[str, Any]] = []
    sr = 1
    for fam in selected_families:
        for m in fam["members"]:
            flat_students.append(
                {
                    **m,
                    "sr_no": sr,
                    "group_key": fam["group_key"],
                    "source": fam["source"],
                    "sibling_count": fam["member_count"],
                }
            )
            sr += 1

    return {
        "mode": mode,
        "effective_source": (
            "verified"
            if (selected_families and selected_families == verified_families)
            else (
                "mixed"
                if mode == "all" and verified_families and auto_families
                else "auto_detected"
            )
        )
        if selected_families
        else "none",
        "total_sibling_students": len(flat_students),
        "total_families": len(selected_families),
        "verified_students_count": verified_students_count,
        "verified_families_count": len(verified_families),
        "auto_detected_students_count": auto_detected_students_count,
        "auto_detected_families_count": len(auto_families),
        "three_plus_families_count": sum(1 for f in selected_families if f["member_count"] >= 3),
        "families": selected_families,
        "students": flat_students,
    }


@router.get("/students/siblings")
async def list_student_siblings(
    mode: Literal["auto", "verified_only", "all"] = Query(default="auto"),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("students.view")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return school-wide sibling families and flat Gurukul-compatible Sibling Report dataset."""
    principal, _ = auth
    school_id = _require_school(principal)
    return await _build_siblings_payload(session, school_id, mode=mode)


@router.post("/students/siblings/import")
async def import_student_siblings(
    payload: StudentCsvImportRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("students.create")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Import/upsert Gurukul Sibling Report (.xlsx or .csv) and tag sibling family groups."""
    principal, access = auth
    school_id = _require_school(principal)

    if payload.mode == "upsert" and "students.update" not in access.permissions:
        raise AppError(
            status_code=403,
            title="Forbidden",
            detail="Missing required permission: students.update.",
        )

    fmt = payload.file_format
    raw_content = payload.content
    if payload.xlsx_base64:
        fmt = "xlsx"
        raw_content = payload.xlsx_base64
    elif raw_content is None and payload.csv_text is not None:
        raw_content = payload.csv_text

    if not raw_content or len(raw_content.strip()) < 3:
        raise AppError(
            status_code=422,
            title="Validation Error",
            detail="Provide non-empty csv_text, xlsx_base64, or content.",
        )

    try:
        raw_rows = parse_legacy_payload(fmt, raw_content)
    except Exception as exc:
        raise AppError(
            status_code=422,
            title="Import Parse Error",
            detail=f"Unable to parse {fmt.upper()} sibling report: {exc}",
        ) from exc

    summary = await bulk_import_or_update_students(
        session,
        school_id=school_id,
        raw_rows=raw_rows,
        mode=payload.mode,
        overwrite_blanks=payload.overwrite_blanks,
        mark_as_siblings=True,
        academic_session_id=payload.academic_session_id,
        fallback_section_id=payload.section_id,
    )

    await record_audit_event(
        session,
        actor=principal.user,
        action="academics.student.siblings_import",
        resource_type="student",
        resource_id=None,
        school_id=school_id,
        after_state={
            "file_format": fmt,
            "mode": payload.mode,
            "created_count": summary["created_count"],
            "updated_count": summary["updated_count"],
            "error_count": summary["error_count"],
        },
        request=request,
    )
    await session.commit()
    return summary


@router.post("/students/siblings/link")
async def link_student_siblings(
    payload: SiblingLinkRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("students.update")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Manually link 2 or more students into a verified sibling group."""
    principal, _ = auth
    school_id = _require_school(principal)
    unique_ids = list(dict.fromkeys(payload.student_ids))
    if len(unique_ids) < 2:
        raise AppError(
            status_code=422,
            title="Validation Error",
            detail="Select at least two distinct students to link as siblings.",
        )

    students = (
        (
            await session.execute(
                select(Student).where(
                    Student.school_id == school_id,
                    Student.id.in_(unique_ids),
                )
            )
        )
        .scalars()
        .all()
    )
    if len(students) != len(unique_ids):
        raise AppError(status_code=404, title="Not Found", detail="One or more students not found.")

    existing_key = next(
        (
            s.sibling_group_key
            for s in students
            if s.sibling_group_key and s.sibling_group_key != "unlinked"
        ),
        None,
    )
    group_key = existing_key or f"manual:{uuid.uuid4().hex[:16]}"
    for s in students:
        s.sibling_group_key = group_key
    await session.flush()

    await record_audit_event(
        session,
        actor=principal.user,
        action="academics.student.siblings_link",
        resource_type="student",
        resource_id=students[0].id,
        school_id=school_id,
        after_state={
            "group_key": group_key,
            "student_ids": [str(s.id) for s in students],
            "admission_nos": [s.admission_no for s in students],
        },
        request=request,
    )
    await session.commit()
    return {
        "group_key": group_key,
        "linked_count": len(students),
        "message": f"Linked {len(students)} students as siblings.",
    }


@router.post("/students/{student_id}/siblings/unlink")
async def unlink_student_sibling(
    student_id: uuid.UUID,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("students.update")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    """Unlink a student from verified or auto-detected sibling grouping."""
    principal, _ = auth
    school_id = _require_school(principal)
    st = (
        await session.execute(
            select(Student).where(Student.school_id == school_id, Student.id == student_id)
        )
    ).scalar_one_or_none()
    if st is None:
        raise AppError(status_code=404, title="Not Found", detail="Student not found.")

    prev_key = st.sibling_group_key
    st.sibling_group_key = "unlinked"
    await session.flush()

    await record_audit_event(
        session,
        actor=principal.user,
        action="academics.student.siblings_unlink",
        resource_type="student",
        resource_id=student_id,
        school_id=school_id,
        before_state={"sibling_group_key": prev_key},
        after_state={"sibling_group_key": "unlinked"},
        request=request,
    )
    await session.commit()
    return {"message": f"Unlinked {st.full_name} ({st.admission_no}) from sibling group."}


@router.get("/students/{student_id}", response_model=StudentItem)
async def get_student(
    student_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("students.view")),
    session: AsyncSession = Depends(get_db),
) -> StudentItem:
    principal, access = auth
    school_id = _require_school(principal)
    await assert_can_access_student(
        session, principal, access, student_id, allow_all_teachers=True
    )
    row = (
        await session.execute(
            select(
                Student,
                Enrollment.section_id,
                Enrollment.roll_number,
                SchoolClass.name,
                Section.name,
            )
            .outerjoin(
                Enrollment,
                (Enrollment.student_id == Student.id) & (Enrollment.status == "active"),
            )
            .outerjoin(Section, Section.id == Enrollment.section_id)
            .outerjoin(SchoolClass, SchoolClass.id == Section.class_id)
            .where(Student.id == student_id, Student.school_id == school_id)
        )
    ).first()
    if row is None:
        raise AppError(status_code=404, title="Not Found", detail="Student not found.")
    st, sec_id, roll_no, cls_name, sec_name = row
    return StudentItem(
        id=st.id,
        user_id=st.user_id,
        admission_no=st.admission_no,
        full_name=st.full_name,
        father_name=st.father_name,
        mother_name=st.mother_name,
        phone=st.phone,
        state=st.state,
        city=st.city,
        address=st.address,
        category=st.category,
        financial_status=st.financial_status,
        date_of_birth=st.date_of_birth,
        gender=st.gender,
        guardian_emergency_phone=st.guardian_emergency_phone,
        admission_date=st.admission_date,
        status=st.status,
        section_id=sec_id,
        section_label=f"{cls_name} - {sec_name}" if cls_name and sec_name else None,
        roll_number=roll_no,
    )


@router.post("/students", response_model=StudentItem, status_code=status.HTTP_201_CREATED)
async def admit_student(
    payload: StudentCreateRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("students.create")),
    session: AsyncSession = Depends(get_db),
) -> StudentItem:
    principal, _ = auth
    school_id = _require_school(principal)
    await assert_student_capacity(session, school_id)
    st = Student(
        school_id=school_id,
        user_id=payload.user_id,
        admission_no=payload.admission_no.strip().upper(),
        full_name=payload.full_name.strip(),
        father_name=payload.father_name,
        mother_name=payload.mother_name,
        phone=payload.phone,
        state=payload.state,
        city=payload.city,
        address=payload.address,
        category=payload.category,
        financial_status=payload.financial_status,
        date_of_birth=payload.date_of_birth,
        gender=payload.gender,
        guardian_emergency_phone=payload.guardian_emergency_phone,
        admission_date=payload.admission_date,
    )
    session.add(st)
    await session.flush()

    if payload.custom_fields:
        await _save_custom_field_values(session, school_id, "student", st.id, payload.custom_fields)

    sec_label: str | None = None
    if payload.section_id is not None and payload.academic_session_id is not None:
        session.add(
            Enrollment(
                school_id=school_id,
                academic_session_id=payload.academic_session_id,
                student_id=st.id,
                section_id=payload.section_id,
                roll_number=payload.roll_number,
                status="active",
            )
        )
        sec_info = (
            await session.execute(
                select(SchoolClass.name, Section.name)
                .join(SchoolClass, SchoolClass.id == Section.class_id)
                .where(Section.id == payload.section_id)
            )
        ).first()
        if sec_info:
            sec_label = f"{sec_info[0]} - {sec_info[1]}"

    await record_audit_event(
        session,
        actor=principal.user,
        action="academics.student.admit",
        resource_type="student",
        resource_id=st.id,
        school_id=school_id,
        after_state={"admission_no": st.admission_no, "full_name": st.full_name},
        request=request,
    )
    return StudentItem(
        id=st.id,
        user_id=st.user_id,
        admission_no=st.admission_no,
        full_name=st.full_name,
        father_name=st.father_name,
        mother_name=st.mother_name,
        phone=st.phone,
        state=st.state,
        city=st.city,
        address=st.address,
        category=st.category,
        financial_status=st.financial_status,
        date_of_birth=st.date_of_birth,
        gender=st.gender,
        guardian_emergency_phone=st.guardian_emergency_phone,
        admission_date=st.admission_date,
        status=st.status,
        section_id=payload.section_id,
        section_label=sec_label,
        roll_number=payload.roll_number,
    )


class StudentUpdateRequest(BaseModel):
    admission_no: str | None = Field(default=None, min_length=1, max_length=48)
    full_name: str | None = Field(default=None, min_length=1, max_length=160)
    father_name: str | None = Field(default=None, max_length=160)
    mother_name: str | None = Field(default=None, max_length=160)
    phone: str | None = Field(default=None, max_length=32)
    state: str | None = Field(default=None, max_length=80)
    city: str | None = Field(default=None, max_length=80)
    address: str | None = None
    category: str | None = Field(default=None, max_length=48)
    financial_status: str | None = Field(default=None, max_length=48)
    date_of_birth: date | None = None
    admission_date: date | None = None
    gender: str | None = Field(default=None, max_length=24)
    guardian_emergency_phone: str | None = Field(default=None, max_length=40)
    status: str | None = Field(default=None, pattern="^(active|transferred|withdrawn|archived)$")
    custom_fields: dict[str, str] | None = None


class StudentEnrollRequest(BaseModel):
    academic_session_id: uuid.UUID
    section_id: uuid.UUID
    roll_number: int | None = Field(default=None, ge=1)


@router.patch("/students/{student_id}", response_model=StudentItem)
async def update_student(
    student_id: uuid.UUID,
    payload: StudentUpdateRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("students.update")),
    session: AsyncSession = Depends(get_db),
) -> StudentItem:
    principal, _ = auth
    school_id = _require_school(principal)
    st = (
        await session.execute(
            select(Student).where(Student.school_id == school_id, Student.id == student_id)
        )
    ).scalar_one_or_none()
    if st is None:
        raise AppError(status_code=404, title="Not Found", detail="Student not found.")

    before = {"admission_no": st.admission_no, "full_name": st.full_name, "status": st.status}
    if payload.admission_no is not None and payload.admission_no.strip().upper() != st.admission_no:
        new_adm = payload.admission_no.strip().upper()
        dup = (
            await session.execute(
                select(Student.id).where(
                    Student.school_id == school_id,
                    Student.admission_no == new_adm,
                    Student.id != st.id,
                )
            )
        ).scalar_one_or_none()
        if dup is not None:
            raise AppError(
                status_code=409,
                title="Conflict",
                detail=f"Admission number '{new_adm}' is already in use.",
            )
        st.admission_no = new_adm
    if payload.full_name is not None:
        st.full_name = payload.full_name.strip()
    if payload.father_name is not None:
        st.father_name = payload.father_name
    if payload.mother_name is not None:
        st.mother_name = payload.mother_name
    if payload.phone is not None:
        st.phone = payload.phone
    if payload.state is not None:
        st.state = payload.state
    if payload.city is not None:
        st.city = payload.city
    if payload.address is not None:
        st.address = payload.address
    if payload.category is not None:
        st.category = payload.category
    if payload.financial_status is not None:
        st.financial_status = payload.financial_status
    if payload.date_of_birth is not None:
        st.date_of_birth = payload.date_of_birth
    if payload.admission_date is not None:
        st.admission_date = payload.admission_date
    if payload.gender is not None:
        st.gender = payload.gender
    if payload.guardian_emergency_phone is not None:
        st.guardian_emergency_phone = payload.guardian_emergency_phone
    if payload.status is not None:
        st.status = payload.status
    await session.flush()

    if payload.custom_fields:
        await _save_custom_field_values(session, school_id, "student", st.id, payload.custom_fields)

    await record_audit_event(
        session,
        actor=principal.user,
        action="academics.student.update",
        resource_type="student",
        resource_id=st.id,
        school_id=school_id,
        before_state=before,
        after_state={"full_name": st.full_name, "status": st.status},
        request=request,
    )
    return await get_student(student_id=st.id, auth=auth, session=session)


@router.delete("/students/{student_id}")
async def delete_student(
    student_id: uuid.UUID,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("students.delete")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    """Permanently delete a student record and cascaded enrollments with forensic audit."""
    from app.modules.auth.models import User
    from app.modules.auth.service import revoke_all_sessions

    principal, _ = auth
    school_id = _require_school(principal)
    st = (
        await session.execute(
            select(Student).where(Student.school_id == school_id, Student.id == student_id)
        )
    ).scalar_one_or_none()
    if st is None:
        raise AppError(status_code=404, title="Not Found", detail="Student not found.")

    before = {
        "admission_no": st.admission_no,
        "full_name": st.full_name,
        "father_name": st.father_name,
        "status": st.status,
    }
    linked_uid = st.user_id

    await session.execute(text("SELECT set_config('app.allow_mark_amendment', 'true', true)"))
    await session.execute(
        delete(ProfileFieldValue).where(
            ProfileFieldValue.school_id == school_id,
            ProfileFieldValue.entity_type == "student",
            ProfileFieldValue.entity_id == st.id,
        )
    )
    await session.delete(st)

    if linked_uid is not None and linked_uid != principal.user.id:
        u_row = (
            await session.execute(
                select(User).where(
                    User.id == linked_uid,
                    User.school_id == school_id,
                    User.primary_role == "student",
                )
            )
        ).scalar_one_or_none()
        if u_row is not None:
            await revoke_all_sessions(
                session,
                user_id=u_row.id,
                reason="student_deleted",
                revoked_by=principal.user.id,
            )
            await session.delete(u_row)

    await record_audit_event(
        session,
        actor=principal.user,
        action="academics.student.delete",
        resource_type="student",
        resource_id=student_id,
        school_id=school_id,
        before_state=before,
        after_state={"deleted": True},
        request=request,
    )
    await session.commit()
    return {"message": f"Deleted student {before['full_name']} ({before['admission_no']})."}


@router.post("/students/{student_id}/enroll", response_model=StudentItem)
async def enroll_or_promote_student(
    student_id: uuid.UUID,
    payload: StudentEnrollRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("students.update")),
    session: AsyncSession = Depends(get_db),
) -> StudentItem:
    principal, _ = auth
    school_id = _require_school(principal)
    st = (
        await session.execute(
            select(Student).where(Student.school_id == school_id, Student.id == student_id)
        )
    ).scalar_one_or_none()
    if st is None:
        raise AppError(status_code=404, title="Not Found", detail="Student not found.")

    existing_same_sess = (
        await session.execute(
            select(Enrollment).where(
                Enrollment.school_id == school_id,
                Enrollment.academic_session_id == payload.academic_session_id,
                Enrollment.student_id == student_id,
            )
        )
    ).scalar_one_or_none()

    if existing_same_sess is not None:
        existing_same_sess.section_id = payload.section_id
        existing_same_sess.roll_number = payload.roll_number
        existing_same_sess.status = "active"
    else:
        await session.execute(
            update(Enrollment)
            .where(
                Enrollment.school_id == school_id,
                Enrollment.student_id == student_id,
                Enrollment.status == "active",
            )
            .values(status="completed")
        )
        session.add(
            Enrollment(
                school_id=school_id,
                academic_session_id=payload.academic_session_id,
                student_id=student_id,
                section_id=payload.section_id,
                roll_number=payload.roll_number,
                status="active",
            )
        )
    await session.flush()
    await record_audit_event(
        session,
        actor=principal.user,
        action="academics.student.enroll",
        resource_type="student",
        resource_id=student_id,
        school_id=school_id,
        after_state={"section_id": str(payload.section_id), "roll_number": payload.roll_number},
        request=request,
    )
    return await get_student(student_id=student_id, auth=auth, session=session)


@router.get("/students/{student_id}/profile")
async def get_student_360_profile(
    student_id: uuid.UUID,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Complete 360 student record (demographics, parents, attendance, marks, behaviour, fees)."""
    school_id = _require_school(principal)
    access = await compute_effective_access(session, principal.user)
    if not (
        access.has_permission("students.view")
        or principal.user.primary_role in {"teacher", "class_teacher", "student", "parent"}
    ):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Permission Denied",
            detail="Missing required permission: students.view.",
            error_type="https://scholaos.dev/errors/permission-denied",
        )
    await assert_can_access_student(
        session, principal, access, student_id, allow_all_teachers=True
    )

    st = (
        await session.execute(
            select(Student).where(Student.school_id == school_id, Student.id == student_id)
        )
    ).scalar_one_or_none()
    if st is None:
        raise AppError(status_code=404, title="Not Found", detail="Student not found.")

    enroll_rows = (
        await session.execute(
            select(Enrollment, AcademicSession.name, SchoolClass.name, Section.name)
            .join(AcademicSession, AcademicSession.id == Enrollment.academic_session_id)
            .join(Section, Section.id == Enrollment.section_id)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(Enrollment.school_id == school_id, Enrollment.student_id == student_id)
            .order_by(AcademicSession.start_date.desc())
        )
    ).all()

    parent_rows = (
        await session.execute(
            select(Parent, StudentParentLink.relationship)
            .join(StudentParentLink, StudentParentLink.parent_id == Parent.id)
            .where(
                StudentParentLink.school_id == school_id, StudentParentLink.student_id == student_id
            )
        )
    ).all()

    from app.modules.attendance.models import StudentAttendanceRecord
    from app.modules.examinations.models import Assessment, Mark
    from app.modules.finance.ledger_crud import is_misc_invoice_line
    from app.modules.finance.models import FeeHead, Invoice, InvoiceLine

    att_rows = (
        (
            await session.execute(
                select(StudentAttendanceRecord.status).where(
                    StudentAttendanceRecord.school_id == school_id,
                    StudentAttendanceRecord.student_id == student_id,
                )
            )
        )
        .scalars()
        .all()
    )
    att_total = len(att_rows)
    att_present = sum(1 for s in att_rows if s in {"present", "late"})

    marks_rows = (
        await session.execute(
            select(
                Assessment.name,
                Subject.name,
                Mark.marks_obtained,
                Assessment.max_marks,
                Mark.status,
            )
            .join(Assessment, Assessment.id == Mark.assessment_id)
            .join(Subject, Subject.id == Assessment.subject_id)
            .where(
                Mark.school_id == school_id,
                Mark.student_id == student_id,
                Assessment.status == "published",
            )
            .order_by(Assessment.assessment_date.desc())
            .limit(10)
        )
    ).all()

    invoices_data: list[dict[str, Any]] = []
    finance_summary: dict[str, str] | None = None
    can_see_fees = "fees.view" in access.permissions or principal.user.primary_role in {
        "student",
        "parent",
    }
    if can_see_fees:
        invs = (
            (
                await session.execute(
                    select(Invoice)
                    .where(Invoice.school_id == school_id, Invoice.student_id == student_id)
                    .order_by(Invoice.issue_date.desc())
                )
            )
            .scalars()
            .all()
        )
        misc_head_ids = set(
            (
                await session.execute(
                    select(FeeHead.id).where(
                        FeeHead.school_id == school_id,
                        FeeHead.code == "MISC",
                    )
                )
            )
            .scalars()
            .all()
        )
        inv_ids = [i.id for i in invs]
        inv_lines = (
            (
                await session.execute(
                    select(InvoiceLine).where(
                        InvoiceLine.school_id == school_id,
                        InvoiceLine.invoice_id.in_(inv_ids),
                    )
                )
            )
            .scalars()
            .all()
            if inv_ids
            else []
        )
        misc_by_inv: dict[uuid.UUID, Decimal] = {}
        for ln in inv_lines:
            if is_misc_invoice_line(ln, misc_head_ids):
                misc_by_inv[ln.invoice_id] = (
                    misc_by_inv.get(ln.invoice_id, Decimal("0.00")) + ln.amount
                )

        tot_billed = sum((i.net_amount for i in invs), Decimal("0.00"))
        tot_paid = sum((i.paid_amount for i in invs), Decimal("0.00"))
        tot_misc = sum((misc_by_inv.get(i.id, Decimal("0.00")) for i in invs), Decimal("0.00"))
        finance_summary = {
            "total_billed": str(tot_billed),
            "total_misc": str(tot_misc),
            "total_paid": str(tot_paid),
            "total_outstanding": str(tot_billed - tot_paid),
        }
        invoices_data = [
            {
                "id": str(i.id),
                "invoice_number": i.invoice_number,
                "due_date": i.due_date.isoformat(),
                "net_amount": str(i.net_amount),
                "misc_amount": str(misc_by_inv.get(i.id, Decimal("0.00"))),
                "paid_amount": str(i.paid_amount),
                "balance": str(i.net_amount - i.paid_amount),
                "status": i.status,
            }
            for i in invs
        ]

    siblings_data: list[dict[str, Any]] = []
    if st.sibling_group_key != "unlinked":
        sib_stmt = (
            select(Student, SchoolClass.name, Section.name)
            .outerjoin(
                Enrollment,
                (Enrollment.student_id == Student.id) & (Enrollment.status == "active"),
            )
            .outerjoin(Section, Section.id == Enrollment.section_id)
            .outerjoin(SchoolClass, SchoolClass.id == Section.class_id)
            .where(Student.school_id == school_id, Student.id != st.id)
        )
        if st.sibling_group_key:
            sib_rows = (
                await session.execute(
                    sib_stmt.where(Student.sibling_group_key == st.sibling_group_key).order_by(
                        Student.full_name
                    )
                )
            ).all()
            sib_source = "verified"
        elif st.father_name and st.father_name.strip():
            fn_low = " ".join(st.father_name.strip().lower().split())
            mn_low = " ".join((st.mother_name or "").strip().lower().split())
            cand_rows = (
                await session.execute(
                    sib_stmt.where(
                        Student.father_name.is_not(None),
                        (Student.sibling_group_key.is_(None))
                        | (Student.sibling_group_key != "unlinked"),
                    ).order_by(Student.full_name)
                )
            ).all()
            sib_rows = [
                (cand, c_cls, c_sec)
                for cand, c_cls, c_sec in cand_rows
                if " ".join((cand.father_name or "").strip().lower().split()) == fn_low
                and " ".join((cand.mother_name or "").strip().lower().split()) == mn_low
            ]
            sib_source = "auto_detected"
        else:
            sib_rows = []
            sib_source = "none"

        siblings_data = [
            {
                "id": str(sib.id),
                "admission_no": sib.admission_no,
                "full_name": sib.full_name,
                "section_label": f"{c_cls} - {c_sec}" if c_cls and c_sec else None,
                "gender": sib.gender,
                "phone": sib.phone or sib.guardian_emergency_phone,
                "status": sib.status,
                "source": sib_source,
            }
            for sib, c_cls, c_sec in sib_rows
        ]

    enriched = await build_enriched_student_360_details(
        session=session,
        school_id=school_id,
        student_id=student_id,
        can_record_behaviour_flag=_can_record_behaviour(principal, access),
    )

    return {
        "can_edit_profile": _is_admin_or_leadership(principal, access),
        "student": {
            "id": str(st.id),
            "admission_no": st.admission_no,
            "full_name": st.full_name,
            "father_name": st.father_name,
            "mother_name": st.mother_name,
            "phone": st.phone,
            "state": st.state,
            "city": st.city,
            "address": st.address,
            "category": st.category,
            "financial_status": st.financial_status,
            "date_of_birth": st.date_of_birth.isoformat() if st.date_of_birth else None,
            "gender": st.gender,
            "guardian_emergency_phone": st.guardian_emergency_phone,
            "admission_date": st.admission_date.isoformat(),
            "status": st.status,
            "sibling_group_key": st.sibling_group_key,
        },
        "siblings": siblings_data,
        "enrollments": [
            {
                "id": str(e.id),
                "session": sess_name,
                "section_label": f"{cls_name} - {sec_name}",
                "roll_number": e.roll_number,
                "status": e.status,
            }
            for e, sess_name, cls_name, sec_name in enroll_rows
        ],
        "parents": [
            {
                "id": str(p.id),
                "full_name": p.full_name,
                "email": p.email,
                "phone": p.phone,
                "relationship": rel,
            }
            for p, rel in parent_rows
        ],
        "attendance": {
            "total_records": att_total,
            "present_count": att_present,
            "attendance_pct": round((att_present / att_total) * 100.0, 1) if att_total else None,
        },
        "recent_marks": [
            {
                "assessment": a_name,
                "subject": subj_name,
                "marks_obtained": str(m_val) if m_val is not None else None,
                "max_marks": str(max_m),
                "status": m_status,
            }
            for a_name, subj_name, m_val, max_m, m_status in marks_rows
        ],
        "invoices": invoices_data,
        "finance_summary": finance_summary,
        **enriched,
    }


@router.post("/students/import-csv")
async def import_students_csv(
    payload: StudentCsvImportRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("students.create")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Bulk student add & update (upsert) from Excel (.xlsx), CSV, or JSON rows."""
    principal, access = auth
    school_id = _require_school(principal)
    await assert_student_capacity(session, school_id)

    if payload.mode == "upsert" and "students.update" not in access.permissions:
        raise AppError(
            status_code=403,
            title="Forbidden",
            detail="Missing required permission: students.update.",
        )

    fmt = payload.file_format
    raw_content = payload.content
    if payload.xlsx_base64:
        fmt = "xlsx"
        raw_content = payload.xlsx_base64
    elif raw_content is None and payload.csv_text is not None:
        raw_content = payload.csv_text

    if not raw_content or len(raw_content.strip()) < 3:
        raise AppError(
            status_code=422,
            title="Validation Error",
            detail="Provide non-empty csv_text, xlsx_base64, or content.",
        )

    try:
        raw_rows = parse_legacy_payload(fmt, raw_content)
    except Exception as exc:
        raise AppError(
            status_code=422,
            title="Import Parse Error",
            detail=f"Unable to parse {fmt.upper()} student sheet: {exc}",
        ) from exc

    summary = await bulk_import_or_update_students(
        session,
        school_id=school_id,
        raw_rows=raw_rows,
        mode=payload.mode,
        overwrite_blanks=payload.overwrite_blanks,
        academic_session_id=payload.academic_session_id,
        fallback_section_id=payload.section_id,
    )

    await record_audit_event(
        session,
        actor=principal.user,
        action="academics.student.bulk_import",
        resource_type="student",
        resource_id=None,
        school_id=school_id,
        after_state={
            "file_format": fmt,
            "mode": payload.mode,
            "created_count": summary["created_count"],
            "updated_count": summary["updated_count"],
            "error_count": summary["error_count"],
        },
        request=request,
    )
    await session.commit()
    return summary


@router.post("/parents", status_code=status.HTTP_201_CREATED)
async def create_parent(
    payload: ParentCreateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("parents.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    principal, _ = auth
    school_id = _require_school(principal)
    parent = Parent(
        school_id=school_id,
        user_id=payload.user_id,
        full_name=payload.full_name.strip(),
        email=payload.email.strip().lower(),
        phone=payload.phone,
        occupation=payload.occupation,
    )
    session.add(parent)
    await session.flush()
    return {"id": str(parent.id), "full_name": parent.full_name}


@router.post("/parents/links", status_code=status.HTTP_201_CREATED)
async def link_parent_student(
    payload: ParentLinkRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("parents.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    principal, _ = auth
    school_id = _require_school(principal)
    link = StudentParentLink(
        school_id=school_id,
        student_id=payload.student_id,
        parent_id=payload.parent_id,
        relationship=payload.relationship,
        is_primary_contact=payload.is_primary_contact,
    )
    session.add(link)
    await session.flush()
    return {"id": str(link.id)}


@router.get("/parents/me/children", response_model=list[StudentItem])
async def list_my_linked_children(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[StudentItem]:
    """Return linked child profiles for the authenticated parent switcher."""
    school_id = _require_school(principal)
    child_ids = await get_parent_linked_student_ids(session, school_id, principal.user.id)
    if not child_ids:
        return []
    rows = (
        await session.execute(
            select(
                Student,
                Enrollment.section_id,
                Enrollment.roll_number,
                SchoolClass.name,
                Section.name,
            )
            .outerjoin(
                Enrollment,
                (Enrollment.student_id == Student.id) & (Enrollment.status == "active"),
            )
            .outerjoin(Section, Section.id == Enrollment.section_id)
            .outerjoin(SchoolClass, SchoolClass.id == Section.class_id)
            .where(Student.school_id == school_id, Student.id.in_(child_ids))
            .order_by(Student.full_name)
        )
    ).all()
    return [
        StudentItem(
            id=st.id,
            user_id=st.user_id,
            admission_no=st.admission_no,
            full_name=st.full_name,
            date_of_birth=st.date_of_birth,
            gender=st.gender,
            admission_date=st.admission_date,
            status=st.status,
            section_id=sec_id,
            section_label=f"{cls_name} - {sec_name}" if cls_name and sec_name else None,
            roll_number=roll_no,
        )
        for st, sec_id, roll_no, cls_name, sec_name in rows
    ]


@router.get("/timetables", response_model=list[TimetableSlotItem])
async def list_timetable_slots(
    section_id: uuid.UUID | None = Query(default=None),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[TimetableSlotItem]:
    school_id = _require_school(principal)
    stmt = (
        select(TimetableSlot, SchoolClass.name, Section.name, Subject.name, Staff.full_name)
        .join(ClassSubject, ClassSubject.id == TimetableSlot.class_subject_id)
        .join(Section, Section.id == ClassSubject.section_id)
        .join(SchoolClass, SchoolClass.id == Section.class_id)
        .join(Subject, Subject.id == ClassSubject.subject_id)
        .join(Teacher, Teacher.id == ClassSubject.teacher_id)
        .join(Staff, Staff.id == Teacher.staff_id)
        .where(TimetableSlot.school_id == school_id)
    )
    if section_id:
        stmt = stmt.where(ClassSubject.section_id == section_id)
    rows = (
        await session.execute(stmt.order_by(TimetableSlot.day_of_week, TimetableSlot.start_time))
    ).all()
    return [
        TimetableSlotItem(
            id=slot.id,
            class_subject_id=slot.class_subject_id,
            section_label=f"{cls_name} - {sec_name}",
            subject_name=subj_name,
            teacher_name=t_name,
            day_of_week=slot.day_of_week,
            start_time=slot.start_time,
            end_time=slot.end_time,
            room_label=slot.room_label,
        )
        for slot, cls_name, sec_name, subj_name, t_name in rows
    ]


@router.post("/timetables", response_model=TimetableSlotItem, status_code=status.HTTP_201_CREATED)
async def create_timetable_slot(
    payload: TimetableSlotCreateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("academics.timetables.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> TimetableSlotItem:
    principal, _ = auth
    school_id = _require_school(principal)
    slot = TimetableSlot(
        school_id=school_id,
        class_subject_id=payload.class_subject_id,
        day_of_week=payload.day_of_week,
        start_time=payload.start_time,
        end_time=payload.end_time,
        room_label=payload.room_label,
    )
    session.add(slot)
    await session.flush()

    info = (
        await session.execute(
            select(SchoolClass.name, Section.name, Subject.name, Staff.full_name)
            .join(ClassSubject, ClassSubject.section_id == Section.id)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .join(Subject, Subject.id == ClassSubject.subject_id)
            .join(Teacher, Teacher.id == ClassSubject.teacher_id)
            .join(Staff, Staff.id == Teacher.staff_id)
            .where(ClassSubject.id == slot.class_subject_id)
        )
    ).one()
    return TimetableSlotItem(
        id=slot.id,
        class_subject_id=slot.class_subject_id,
        section_label=f"{info[0]} - {info[1]}",
        subject_name=info[2],
        teacher_name=info[3],
        day_of_week=slot.day_of_week,
        start_time=slot.start_time,
        end_time=slot.end_time,
        room_label=slot.room_label,
    )


@router.delete("/timetables/{slot_id}")
async def delete_timetable_slot(
    slot_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("academics.timetables.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    row = (
        await session.execute(
            select(TimetableSlot).where(
                TimetableSlot.id == slot_id,
                TimetableSlot.school_id == school_id,
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise AppError(
            status_code=404,
            title="Timetable Slot Not Found",
            detail="Timetable period not found.",
        )
    await session.delete(row)
    await session.flush()
    return {"deleted": True, "id": str(slot_id)}


DEFAULT_BELL_SCHEDULE: list[dict[str, Any]] = [
    {"label": "Assembly", "start_time": "09:10", "end_time": "09:50", "is_break": True},
    {"label": "Test", "start_time": "09:50", "end_time": "10:20", "is_break": False},
    {"label": "I Lecture", "start_time": "10:20", "end_time": "10:50", "is_break": False},
    {"label": "II Lecture", "start_time": "10:50", "end_time": "11:20", "is_break": False},
    {"label": "III Lecture", "start_time": "11:20", "end_time": "11:50", "is_break": False},
    {"label": "Recess", "start_time": "11:50", "end_time": "12:05", "is_break": True},
    {"label": "IV Lecture", "start_time": "12:05", "end_time": "12:35", "is_break": False},
    {"label": "V Lecture", "start_time": "12:35", "end_time": "13:05", "is_break": False},
    {"label": "VI Lecture", "start_time": "13:05", "end_time": "13:35", "is_break": False},
    {"label": "VII Lecture", "start_time": "13:35", "end_time": "14:05", "is_break": False},
    {"label": "Diary Lecture", "start_time": "14:05", "end_time": "14:10", "is_break": False},
    {"label": "VIII Lecture", "start_time": "14:10", "end_time": "14:35", "is_break": False},
]


class BellPeriodItem(BaseModel):
    label: str = Field(min_length=1, max_length=40)
    start_time: str = Field(min_length=4, max_length=8)
    end_time: str = Field(min_length=4, max_length=8)
    is_break: bool = False


class BellScheduleUpdateRequest(BaseModel):
    periods: list[BellPeriodItem] = Field(min_length=1, max_length=25)


@router.get("/bell-schedule")
async def get_bell_schedule(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.modules.schools.models import SchoolSettings

    school_id = _require_school(principal)
    s_row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    nd = dict((s_row.notification_defaults if s_row else None) or {})
    saved = nd.get("bell_schedule")
    periods = saved if isinstance(saved, list) and len(saved) > 0 else DEFAULT_BELL_SCHEDULE
    return {"periods": periods, "is_default": not (isinstance(saved, list) and len(saved) > 0)}


@router.put("/bell-schedule")
async def update_bell_schedule(
    payload: BellScheduleUpdateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("academics.timetables.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from sqlalchemy.orm.attributes import flag_modified

    from app.modules.schools.models import SchoolSettings

    principal, _ = auth
    school_id = _require_school(principal)
    s_row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    if s_row is None:
        s_row = SchoolSettings(school_id=school_id, notification_defaults={})
        session.add(s_row)
        await session.flush()

    cleaned = [
        {
            "label": p.label.strip(),
            "start_time": p.start_time.strip()[:5],
            "end_time": p.end_time.strip()[:5],
            "is_break": bool(p.is_break),
        }
        for p in payload.periods
    ]
    nd = dict(s_row.notification_defaults or {})
    nd["bell_schedule"] = cleaned
    s_row.notification_defaults = nd
    flag_modified(s_row, "notification_defaults")
    await session.flush()
    return {"periods": cleaned, "is_default": False}


def _derive_syllabus_milestones(
    *,
    reading_completed: bool,
    notebook_completed: bool,
    test_completed: bool,
    unit_test_completed: bool,
) -> tuple[str, Literal["completed", "pending"], bool, list[str], int]:
    checks = [
        (reading_completed, "Reading & Teaching"),
        (notebook_completed, "Notes & Exercises"),
        (test_completed, "Chapter Test"),
        (unit_test_completed, "Unit Test"),
    ]
    missing = [label for done, label in checks if not done]
    done_count = 4 - len(missing)
    if done_count == 4:
        return "completed", "completed", True, [], 4
    db_status = "in_progress" if done_count > 0 else "not_started"
    return db_status, "pending", False, missing, done_count


def _build_syllabus_topic_item(
    r: SyllabusTopic,
    section_prog: SyllabusTopicSectionProgress | None = None,
    updater_names: dict[uuid.UUID, str] | None = None,
) -> SyllabusTopicItem:
    src = section_prog if section_prog is not None else r
    sec_id = section_prog.section_id if section_prog is not None else None
    upd_uid = src.updated_by_user_id
    upd_name = updater_names.get(upd_uid) if (updater_names and upd_uid) else None
    _, status_label, is_completed, missing, done_count = _derive_syllabus_milestones(
        reading_completed=bool(src.reading_completed),
        notebook_completed=bool(src.notebook_completed),
        test_completed=bool(src.test_completed),
        unit_test_completed=bool(src.unit_test_completed),
    )
    # Backward compatibility if an existing DB row had completion_status='completed' prior to 0015
    if src.completion_status == "completed" and done_count == 0:
        return SyllabusTopicItem(
            id=r.id,
            academic_session_id=r.academic_session_id,
            class_id=r.class_id,
            subject_id=r.subject_id,
            section_id=sec_id,
            semester=r.semester,
            chapter_number=r.chapter_number,
            unit_code=r.unit_code,
            title=r.title,
            description=r.description or "",
            planned_hours=r.planned_hours,
            custom_start_date=r.custom_start_date,
            custom_end_date=r.custom_end_date,
            reading_completed=True,
            notebook_completed=True,
            test_completed=True,
            unit_test_completed=True,
            status_label="completed",
            is_completed=True,
            missing_milestones=[],
            completed_milestones_count=4,
            total_milestones_count=4,
            chapter_completion_pct=100.0,
            completion_status="completed",
            completed_at=src.completed_at,
            updated_by_name=upd_name,
            updated_at=src.updated_at,
        )
    return SyllabusTopicItem(
        id=r.id,
        academic_session_id=r.academic_session_id,
        class_id=r.class_id,
        subject_id=r.subject_id,
        section_id=sec_id,
        semester=r.semester,
        chapter_number=r.chapter_number,
        unit_code=r.unit_code,
        title=r.title,
        description=r.description or "",
        planned_hours=r.planned_hours,
        custom_start_date=r.custom_start_date,
        custom_end_date=r.custom_end_date,
        reading_completed=bool(src.reading_completed),
        notebook_completed=bool(src.notebook_completed),
        test_completed=bool(src.test_completed),
        unit_test_completed=bool(src.unit_test_completed),
        status_label=status_label,
        is_completed=is_completed,
        missing_milestones=missing,
        completed_milestones_count=done_count,
        total_milestones_count=4,
        chapter_completion_pct=round((done_count / 4) * 100.0, 1),
        completion_status=src.completion_status,
        completed_at=src.completed_at,
        updated_by_name=upd_name,
        updated_at=src.updated_at,
    )


async def _get_syllabus_school_today(session: AsyncSession, school_id: uuid.UUID) -> date:
    from app.modules.tenancy.models import School

    tz_name = (
        await session.execute(select(School.timezone).where(School.id == school_id))
    ).scalar_one_or_none() or "Asia/Kolkata"
    try:
        tz = ZoneInfo(tz_name)
    except ZoneInfoNotFoundError:
        tz = ZoneInfo("Asia/Kolkata")
    return datetime.now(tz).date()


async def _resolve_syllabus_session(
    session: AsyncSession,
    school_id: uuid.UUID,
    academic_session_id: uuid.UUID | None,
) -> AcademicSession:
    if academic_session_id is not None:
        sess = (
            await session.execute(
                select(AcademicSession).where(
                    AcademicSession.school_id == school_id,
                    AcademicSession.id == academic_session_id,
                )
            )
        ).scalar_one_or_none()
        if sess is None:
            raise AppError(
                status_code=404,
                title="Session Not Found",
                detail="Requested academic session does not exist in this school.",
            )
        return sess

    sess = (
        await session.execute(
            select(AcademicSession)
            .where(AcademicSession.school_id == school_id)
            .order_by(AcademicSession.is_active.desc(), AcademicSession.start_date.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if sess is None:
        raise AppError(
            status_code=400,
            title="No Academic Session",
            detail="Create an academic session before configuring syllabus tracking.",
        )
    return sess


def _format_semester_schedule(
    *,
    acad_session: AcademicSession,
    today_date: date,
    s1_start: date,
    s1_end: date,
    s2_start: date,
    s2_end: date,
    is_customized: bool,
    scope_level: Literal["default", "school", "class", "class_subject"],
    class_id: uuid.UUID | None = None,
    subject_id: uuid.UUID | None = None,
) -> SyllabusSemesterScheduleResponse:
    s1_days = max(1, (s1_end - s1_start).days + 1)
    s2_days = max(1, (s2_end - s2_start).days + 1)
    current_sem: Literal[1, 2] = 1 if today_date <= s1_end else 2
    return SyllabusSemesterScheduleResponse(
        academic_session_id=acad_session.id,
        class_id=class_id,
        subject_id=subject_id,
        scope_level=scope_level,
        session_name=acad_session.name,
        session_start_date=acad_session.start_date,
        session_end_date=acad_session.end_date,
        sem1_start_date=s1_start,
        sem1_end_date=s1_end,
        sem2_start_date=s2_start,
        sem2_end_date=s2_end,
        sem1_total_days=s1_days,
        sem2_total_days=s2_days,
        current_semester=current_sem,
        today=today_date,
        is_customized=is_customized,
    )


async def _load_all_session_schedules(
    session: AsyncSession,
    school_id: uuid.UUID,
    acad_session: AcademicSession,
    today_date: date,
) -> tuple[
    dict[tuple[uuid.UUID | None, uuid.UUID | None], SyllabusSemesterScheduleResponse],
    SyllabusSemesterScheduleResponse,
]:
    rows = list(
        (
            await session.execute(
                select(SyllabusSemesterSchedule).where(
                    SyllabusSemesterSchedule.school_id == school_id,
                    SyllabusSemesterSchedule.academic_session_id == acad_session.id,
                )
            )
        )
        .scalars()
        .all()
    )
    by_scope: dict[tuple[uuid.UUID | None, uuid.UUID | None], SyllabusSemesterScheduleResponse] = {}
    for r in rows:
        lvl: Literal["default", "school", "class", "class_subject"]
        if r.class_id is not None and r.subject_id is not None:
            lvl = "class_subject"
        elif r.class_id is not None:
            lvl = "class"
        else:
            lvl = "school"
        by_scope[(r.class_id, r.subject_id)] = _format_semester_schedule(
            acad_session=acad_session,
            today_date=today_date,
            s1_start=r.sem1_start_date,
            s1_end=r.sem1_end_date,
            s2_start=r.sem2_start_date,
            s2_end=r.sem2_end_date,
            is_customized=True,
            scope_level=lvl,
            class_id=r.class_id,
            subject_id=r.subject_id,
        )

    span_days = max(2, (acad_session.end_date - acad_session.start_date).days)
    def_s1_start = acad_session.start_date
    def_s1_end = acad_session.start_date + timedelta(days=span_days // 2)
    def_s2_start = min(acad_session.end_date, def_s1_end + timedelta(days=1))
    def_s2_end = acad_session.end_date
    fallback = _format_semester_schedule(
        acad_session=acad_session,
        today_date=today_date,
        s1_start=def_s1_start,
        s1_end=def_s1_end,
        s2_start=def_s2_start,
        s2_end=def_s2_end,
        is_customized=False,
        scope_level="default",
    )
    return by_scope, by_scope.get((None, None), fallback)


def _resolve_scoped_schedule(
    by_scope: dict[tuple[uuid.UUID | None, uuid.UUID | None], SyllabusSemesterScheduleResponse],
    school_default: SyllabusSemesterScheduleResponse,
    class_id: uuid.UUID | None,
    subject_id: uuid.UUID | None,
) -> SyllabusSemesterScheduleResponse:
    if class_id is not None and subject_id is not None and (class_id, subject_id) in by_scope:
        return by_scope[(class_id, subject_id)]
    if class_id is not None and (class_id, None) in by_scope:
        return by_scope[(class_id, None)]
    return school_default


def _compute_semester_chapter_windows(
    chapters_sorted: list[SyllabusTopic],
    sem_start: date,
    sem_end: date,
) -> dict[uuid.UUID, tuple[date, date, int, bool]]:
    total = len(chapters_sorted)
    if total == 0:
        return {}
    total_days = max(1, (sem_end - sem_start).days + 1)
    weights = [max(1, int(ch.planned_hours or 1)) for ch in chapters_sorted]
    total_weight = sum(weights)

    windows: dict[uuid.UUID, tuple[date, date, int, bool]] = {}
    cum_w = 0
    for idx, ch in enumerate(chapters_sorted):
        w = weights[idx]
        if ch.custom_start_date is not None and ch.custom_end_date is not None:
            c_start = ch.custom_start_date
            c_end = max(c_start, ch.custom_end_date)
            c_days = max(1, (c_end - c_start).days + 1)
            windows[ch.id] = (c_start, c_end, c_days, True)
            cum_w += w
            continue

        start_offset = (cum_w * total_days) // total_weight
        next_offset = ((cum_w + w) * total_days) // total_weight
        alloc_start = min(sem_end, sem_start + timedelta(days=start_offset))
        if idx == total - 1:
            alloc_end = sem_end
        else:
            end_offset = max(start_offset, next_offset - 1)
            alloc_end = min(sem_end, sem_start + timedelta(days=end_offset))
        alloc_days = max(1, (alloc_end - alloc_start).days + 1)
        windows[ch.id] = (alloc_start, alloc_end, alloc_days, False)
        cum_w += w
    return windows


async def _resolve_syllabus_scope_full(
    session: AsyncSession,
    principal: AuthPrincipal,
    school_id: uuid.UUID,
) -> tuple[
    bool,
    bool,
    bool,
    set[uuid.UUID] | None,
    set[tuple[uuid.UUID, uuid.UUID]] | None,
    set[uuid.UUID] | None,
    set[tuple[uuid.UUID, uuid.UUID, uuid.UUID]] | None,
]:
    """Return schedule/chapter edit flags, teacher-scope flag, and class/section/subject scopes."""
    role = principal.user.primary_role
    if principal.user.is_platform_admin or role in {
        "super_admin",
        "school_admin",
        "principal",
        "vice_principal",
        "exam_controller",
    }:
        return True, True, False, None, None, None, None

    if role in {"teacher", "class_teacher"}:
        teacher = await get_teacher_profile(session, school_id, principal.user.id)
        if teacher is None:
            return False, False, True, set(), set(), set(), set()

        alloc_rows = (
            await session.execute(
                select(Section.class_id, Section.id, ClassSubject.subject_id)
                .join(Section, Section.id == ClassSubject.section_id)
                .where(
                    ClassSubject.school_id == school_id,
                    ClassSubject.teacher_id == teacher.id,
                )
            )
        ).all()
        pairs: set[tuple[uuid.UUID, uuid.UUID]] = set()
        sec_ids: set[uuid.UUID] = set()
        triples: set[tuple[uuid.UUID, uuid.UUID, uuid.UUID]] = set()
        for cid, sec_id, sid in alloc_rows:
            pairs.add((cid, sid))
            sec_ids.add(sec_id)
            triples.add((cid, sec_id, sid))

        homeroom_rows = (
            await session.execute(
                select(Section.class_id, Section.id).where(
                    Section.school_id == school_id,
                    Section.class_teacher_id == teacher.id,
                )
            )
        ).all()
        if homeroom_rows and (teacher.specialization or "").strip():
            other_allocs = set(
                (
                    await session.execute(
                        select(ClassSubject.section_id, ClassSubject.subject_id).where(
                            ClassSubject.school_id == school_id,
                            ClassSubject.teacher_id != teacher.id,
                        )
                    )
                ).all()
            )
            all_subjs = (
                (await session.execute(select(Subject).where(Subject.school_id == school_id)))
                .scalars()
                .all()
            )
            matching_subj_ids = [
                sub.id
                for sub in all_subjs
                if _subject_matches_specialization(sub.name, sub.code, teacher.specialization or "")
            ]
            for h_cid, h_sec_id in homeroom_rows:
                for s_id in matching_subj_ids:
                    if (h_sec_id, s_id) in other_allocs:
                        continue
                    sec_ids.add(h_sec_id)
                    pairs.add((h_cid, s_id))
                    triples.add((h_cid, h_sec_id, s_id))

        allowed_class_ids = {cid for cid, _ in pairs}
        return False, True, True, allowed_class_ids, pairs, sec_ids, triples

    if role == "student":
        st_id = await get_student_self_id(session, school_id, principal.user.id)
        if st_id is None:
            return False, False, False, set(), None, set(), None
        enr_rows = (
            await session.execute(
                select(Section.class_id, Section.id)
                .join(Enrollment, Enrollment.section_id == Section.id)
                .where(
                    Enrollment.school_id == school_id,
                    Enrollment.student_id == st_id,
                    Enrollment.status == "active",
                )
            )
        ).all()
        cids = {cid for cid, _ in enr_rows}
        sids = {sec_id for _, sec_id in enr_rows}
        return False, False, False, cids, None, sids, None

    if role == "parent":
        child_ids = await get_parent_linked_student_ids(session, school_id, principal.user.id)
        if not child_ids:
            return False, False, False, set(), None, set(), None
        enr_rows = (
            await session.execute(
                select(Section.class_id, Section.id)
                .join(Enrollment, Enrollment.section_id == Section.id)
                .where(
                    Enrollment.school_id == school_id,
                    Enrollment.student_id.in_(child_ids),
                    Enrollment.status == "active",
                )
            )
        ).all()
        cids = {cid for cid, _ in enr_rows}
        sids = {sec_id for _, sec_id in enr_rows}
        return False, False, False, cids, None, sids, None

    return False, False, False, None, None, None, None


async def _resolve_syllabus_scope(
    session: AsyncSession,
    principal: AuthPrincipal,
    school_id: uuid.UUID,
) -> tuple[bool, bool, bool, set[uuid.UUID] | None, set[tuple[uuid.UUID, uuid.UUID]] | None]:
    can_manage, can_edit, is_t_scoped, cids, pairs, _, _ = await _resolve_syllabus_scope_full(
        session, principal, school_id
    )
    return can_manage, can_edit, is_t_scoped, cids, pairs


async def _assert_can_edit_class_subject_syllabus(
    session: AsyncSession,
    principal: AuthPrincipal,
    school_id: uuid.UUID,
    class_id: uuid.UUID,
    subject_id: uuid.UUID,
    section_id: uuid.UUID | None = None,
) -> tuple[bool, set[uuid.UUID] | None]:
    (
        _,
        can_edit,
        is_teacher_scoped,
        _,
        allowed_pairs,
        allowed_sec_ids,
        allowed_triples,
    ) = await _resolve_syllabus_scope_full(session, principal, school_id)
    if not can_edit:
        raise AppError(
            status_code=403,
            title="Permission Denied",
            detail="Your role is not authorized to modify syllabus records.",
        )
    if is_teacher_scoped:
        if allowed_pairs is None or (class_id, subject_id) not in allowed_pairs:
            raise AppError(
                status_code=403,
                title="Scope Violation",
                detail=(
                    "You can only manage syllabus chapters for your assigned classes and subjects."
                ),
            )
        if section_id is not None and (
            allowed_triples is None or (class_id, section_id, subject_id) not in allowed_triples
        ):
            raise AppError(
                status_code=403,
                title="Section Scope Violation",
                detail="You can only update syllabus progress for your assigned section(s).",
            )
    return is_teacher_scoped, allowed_sec_ids


@router.get("/syllabus/semester-schedule", response_model=SyllabusSemesterScheduleResponse)
async def get_syllabus_semester_schedule(
    academic_session_id: uuid.UUID | None = Query(default=None),
    class_id: uuid.UUID | None = Query(default=None),
    subject_id: uuid.UUID | None = Query(default=None),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> SyllabusSemesterScheduleResponse:
    school_id = _require_school(principal)
    today_date = await _get_syllabus_school_today(session, school_id)
    acad_session = await _resolve_syllabus_session(session, school_id, academic_session_id)
    by_scope, school_default = await _load_all_session_schedules(
        session, school_id, acad_session, today_date
    )
    return _resolve_scoped_schedule(by_scope, school_default, class_id, subject_id)


@router.put("/syllabus/semester-schedule", response_model=SyllabusSemesterScheduleResponse)
async def upsert_syllabus_semester_schedule(
    payload: SyllabusSemesterScheduleUpsertRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("academics.syllabus.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> SyllabusSemesterScheduleResponse:
    principal, _ = auth
    school_id = _require_school(principal)
    can_manage_sched, _, _, _, _ = await _resolve_syllabus_scope(session, principal, school_id)
    if not can_manage_sched:
        raise AppError(
            status_code=403,
            title="Admin Permission Required",
            detail="Only School Administrators or Principals can change syllabus duration dates.",
        )

    if payload.subject_id is not None and payload.class_id is None:
        raise AppError(
            status_code=400,
            title="Invalid Timing Scope",
            detail="class_id is required when setting a subject-specific syllabus schedule.",
        )

    acad_session = await _resolve_syllabus_session(session, school_id, payload.academic_session_id)
    s1_start = payload.sem1_start_date
    s1_end = payload.sem1_end_date
    s2_start = payload.sem2_start_date or (s1_end + timedelta(days=1))
    s2_end = payload.sem2_end_date

    if s1_end < s1_start:
        raise AppError(
            status_code=400,
            title="Invalid Semester 1 Dates",
            detail="Semester 1 cutoff date must be on or after Semester 1 start date.",
        )
    if s2_start < s1_end:
        raise AppError(
            status_code=400,
            title="Invalid Semester Transition",
            detail="Semester 2 start date must be on or after Semester 1 cutoff date.",
        )
    if s2_end < s2_start:
        raise AppError(
            status_code=400,
            title="Invalid Semester 2 Dates",
            detail="Semester 2 end date must be on or after Semester 2 start date.",
        )

    stmt = select(SyllabusSemesterSchedule).where(
        SyllabusSemesterSchedule.school_id == school_id,
        SyllabusSemesterSchedule.academic_session_id == acad_session.id,
    )
    if payload.class_id is None:
        stmt = stmt.where(SyllabusSemesterSchedule.class_id.is_(None))
    else:
        stmt = stmt.where(SyllabusSemesterSchedule.class_id == payload.class_id)
    if payload.subject_id is None:
        stmt = stmt.where(SyllabusSemesterSchedule.subject_id.is_(None))
    else:
        stmt = stmt.where(SyllabusSemesterSchedule.subject_id == payload.subject_id)

    existing = (await session.execute(stmt)).scalar_one_or_none()
    if existing is None:
        existing = SyllabusSemesterSchedule(
            school_id=school_id,
            academic_session_id=acad_session.id,
            class_id=payload.class_id,
            subject_id=payload.subject_id,
            sem1_start_date=s1_start,
            sem1_end_date=s1_end,
            sem2_start_date=s2_start,
            sem2_end_date=s2_end,
            updated_by_user_id=principal.user.id,
        )
        session.add(existing)
    else:
        existing.sem1_start_date = s1_start
        existing.sem1_end_date = s1_end
        existing.sem2_start_date = s2_start
        existing.sem2_end_date = s2_end
        existing.updated_by_user_id = principal.user.id

    await session.flush()
    today_date = await _get_syllabus_school_today(session, school_id)
    by_scope, school_default = await _load_all_session_schedules(
        session, school_id, acad_session, today_date
    )
    return _resolve_scoped_schedule(by_scope, school_default, payload.class_id, payload.subject_id)


@router.delete("/syllabus/semester-schedule")
async def reset_scoped_syllabus_semester_schedule(
    academic_session_id: uuid.UUID = Query(...),
    class_id: uuid.UUID | None = Query(default=None),
    subject_id: uuid.UUID | None = Query(default=None),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("academics.syllabus.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    principal, _ = auth
    school_id = _require_school(principal)
    can_manage_sched, _, _, _, _ = await _resolve_syllabus_scope(session, principal, school_id)
    if not can_manage_sched:
        raise AppError(
            status_code=403,
            title="Admin Permission Required",
            detail="Only School Administrators or Principals can reset syllabus schedules.",
        )

    stmt = delete(SyllabusSemesterSchedule).where(
        SyllabusSemesterSchedule.school_id == school_id,
        SyllabusSemesterSchedule.academic_session_id == academic_session_id,
    )
    if class_id is None:
        stmt = stmt.where(SyllabusSemesterSchedule.class_id.is_(None))
    else:
        stmt = stmt.where(SyllabusSemesterSchedule.class_id == class_id)
    if subject_id is None:
        stmt = stmt.where(SyllabusSemesterSchedule.subject_id.is_(None))
    else:
        stmt = stmt.where(SyllabusSemesterSchedule.subject_id == subject_id)
    await session.execute(stmt)
    await session.flush()
    return {"message": "Reset syllabus duration schedule to parent default."}


@router.put("/syllabus/class-subjects")
async def upsert_class_curriculum_subjects(
    payload: SyllabusClassSubjectsUpsertRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("academics.syllabus.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Configure the exact number and set of subjects taught in a Class (or group of Classes)."""
    principal, _ = auth
    school_id = _require_school(principal)
    can_manage_sched, _, _, _, _ = await _resolve_syllabus_scope(session, principal, school_id)
    if not can_manage_sched:
        raise AppError(
            status_code=403,
            title="Admin Permission Required",
            detail="Only School Administrators or Principals can configure class subject counts.",
        )

    target_cids = list(dict.fromkeys([payload.class_id, *payload.also_apply_to_class_ids]))
    classes_found = list(
        (
            await session.execute(
                select(SchoolClass).where(
                    SchoolClass.school_id == school_id,
                    SchoolClass.id.in_(target_cids),
                )
            )
        )
        .scalars()
        .all()
    )
    if not classes_found:
        raise AppError(status_code=404, title="Not Found", detail="Target class not found.")

    valid_subject_ids: list[uuid.UUID] = []
    if payload.subject_ids:
        found_sids = set(
            (
                await session.execute(
                    select(Subject.id).where(
                        Subject.school_id == school_id,
                        Subject.id.in_(payload.subject_ids),
                    )
                )
            )
            .scalars()
            .all()
        )
        valid_subject_ids = [sid for sid in dict.fromkeys(payload.subject_ids) if sid in found_sids]

    for cls_obj in classes_found:
        await session.execute(
            delete(ClassCurriculumSubject).where(
                ClassCurriculumSubject.school_id == school_id,
                ClassCurriculumSubject.class_id == cls_obj.id,
            )
        )
        if payload.reset_to_default:
            cls_obj.has_custom_curriculum = False
        else:
            cls_obj.has_custom_curriculum = True
            for sid in valid_subject_ids:
                session.add(
                    ClassCurriculumSubject(
                        school_id=school_id,
                        class_id=cls_obj.id,
                        subject_id=sid,
                    )
                )

    await session.flush()
    return {
        "updated_classes": len(classes_found),
        "subject_count": len(valid_subject_ids),
        "subject_ids": [str(sid) for sid in valid_subject_ids],
        "has_custom_curriculum": not payload.reset_to_default,
    }


_SUBJECT_ALIAS_GROUPS: tuple[frozenset[str], ...] = (
    frozenset({"math", "maths", "mathematics"}),
    frozenset({"math oral", "maths oral", "mathematics oral"}),
    frozenset({"eng", "english"}),
    frozenset({"eng oral", "english oral"}),
    frozenset({"hi", "hin", "hindi"}),
    frozenset({"hi oral", "hin oral", "hindi oral"}),
    frozenset({"sci", "science"}),
    frozenset({"sst", "social science", "social studies"}),
    frozenset({"evs", "environmental studies"}),
    frozenset({"evs oral", "environmental studies oral"}),
    frozenset({"comp", "computer", "computer science", "computers"}),
)


def _canonical_subject_tokens(label: str) -> set[str]:
    clean = " ".join(label.strip().lower().replace("_", " ").split())
    if not clean:
        return set()
    for grp in _SUBJECT_ALIAS_GROUPS:
        if clean in grp:
            return set(grp)
    return {clean}


def _subject_matches_specialization(
    subject_name: str, subject_code: str, specialization: str
) -> bool:
    if not specialization or not specialization.strip():
        return False
    target_tokens = _canonical_subject_tokens(subject_name) | _canonical_subject_tokens(
        subject_code
    )
    for part in specialization.split(","):
        p_tokens = _canonical_subject_tokens(part)
        if p_tokens and (p_tokens & target_tokens):
            return True
    return False


@router.put("/syllabus/assign-teacher")
async def assign_syllabus_subject_teacher(
    payload: SyllabusAssignTeacherRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("academics.syllabus.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Assign or update the teacher who teaches a subject to a class (all sections or 1 section)."""
    principal, _ = auth
    school_id = _require_school(principal)
    can_manage_sched, _, _, _, _ = await _resolve_syllabus_scope(session, principal, school_id)
    if not can_manage_sched:
        raise AppError(
            status_code=403,
            title="Admin Permission Required",
            detail="Only School Administrators or Principals can assign subject teachers.",
        )

    teacher_row = (
        await session.execute(
            select(Teacher, Staff.full_name)
            .join(Staff, Staff.id == Teacher.staff_id)
            .where(Teacher.school_id == school_id, Teacher.id == payload.teacher_id)
        )
    ).first()
    if teacher_row is None:
        raise AppError(status_code=404, title="Not Found", detail="Teacher not found.")
    _, teacher_name = teacher_row

    sec_stmt = select(Section).where(
        Section.school_id == school_id,
        Section.class_id == payload.class_id,
    )
    if payload.section_id is not None:
        sec_stmt = sec_stmt.where(Section.id == payload.section_id)
    target_sections = list((await session.execute(sec_stmt.order_by(Section.name))).scalars().all())
    if not target_sections:
        raise AppError(
            status_code=400,
            title="No Sections in Class",
            detail="Create at least one section in this class before assigning a subject teacher.",
        )

    upserted = 0
    for sec in target_sections:
        existing_cs = (
            await session.execute(
                select(ClassSubject).where(
                    ClassSubject.school_id == school_id,
                    ClassSubject.academic_session_id == payload.academic_session_id,
                    ClassSubject.section_id == sec.id,
                    ClassSubject.subject_id == payload.subject_id,
                )
            )
        ).scalar_one_or_none()
        if existing_cs is not None:
            existing_cs.teacher_id = payload.teacher_id
        else:
            session.add(
                ClassSubject(
                    school_id=school_id,
                    academic_session_id=payload.academic_session_id,
                    section_id=sec.id,
                    subject_id=payload.subject_id,
                    teacher_id=payload.teacher_id,
                    weekly_periods=5,
                )
            )
        upserted += 1

    await session.flush()
    return {
        "teacher_id": str(payload.teacher_id),
        "teacher_name": teacher_name,
        "sections_updated": upserted,
    }


@router.get("/syllabus/overview", response_model=SyllabusOverviewResponse)
async def get_syllabus_overview(
    academic_session_id: uuid.UUID | None = Query(default=None),
    class_id: uuid.UUID | None = Query(default=None),
    section_id: uuid.UUID | None = Query(default=None),
    subject_id: uuid.UUID | None = Query(default=None),
    semester: int | None = Query(default=None, ge=1, le=2),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> SyllabusOverviewResponse:
    school_id = _require_school(principal)
    today_date = await _get_syllabus_school_today(session, school_id)
    acad_session = await _resolve_syllabus_session(session, school_id, academic_session_id)
    schedules_by_scope, school_default_schedule = await _load_all_session_schedules(
        session, school_id, acad_session, today_date
    )
    schedule = _resolve_scoped_schedule(
        schedules_by_scope, school_default_schedule, class_id, subject_id
    )

    (
        can_manage_sched,
        can_edit,
        is_teacher_scoped,
        allowed_cids,
        allowed_pairs,
        allowed_sec_ids,
        allowed_triples,
    ) = await _resolve_syllabus_scope_full(session, principal, school_id)

    all_classes = (
        (
            await session.execute(
                select(SchoolClass)
                .where(SchoolClass.school_id == school_id)
                .order_by(SchoolClass.numeric_order, SchoolClass.name)
            )
        )
        .scalars()
        .all()
    )
    all_subjects = (
        (
            await session.execute(
                select(Subject).where(Subject.school_id == school_id).order_by(Subject.name)
            )
        )
        .scalars()
        .all()
    )

    visible_classes = [c for c in all_classes if allowed_cids is None or c.id in allowed_cids]
    allowed_sids = {sid for _, sid in allowed_pairs} if allowed_pairs is not None else None
    visible_subjects = [s for s in all_subjects if allowed_sids is None or s.id in allowed_sids]
    classes_map = {c.id: c for c in visible_classes}
    subjects_map = {s.id: s for s in visible_subjects}

    # Load sections (filtered by user's visible section scope if student/parent/teacher)
    section_rows = list(
        (
            await session.execute(
                select(Section).where(Section.school_id == school_id).order_by(Section.name)
            )
        )
        .scalars()
        .all()
    )
    sections_by_class: dict[uuid.UUID, list[Section]] = {}
    for sec in section_rows:
        if allowed_sec_ids is not None and sec.id not in allowed_sec_ids:
            continue
        sections_by_class.setdefault(sec.class_id, []).append(sec)

    teacher_rows = (
        await session.execute(
            select(Teacher, Staff.full_name, Staff.designation)
            .join(Staff, Staff.id == Teacher.staff_id)
            .where(Teacher.school_id == school_id)
            .order_by(Staff.full_name)
        )
    ).all()
    teacher_info_by_id: dict[uuid.UUID, tuple[str, str, str]] = {
        t.id: (full_name, desig or "Teacher", t.specialization or "")
        for t, full_name, desig in teacher_rows
    }

    alloc_rows_full = (
        await session.execute(
            select(
                Section.class_id,
                Section.id,
                Section.name,
                ClassSubject.subject_id,
                ClassSubject.teacher_id,
                ClassSubject.academic_session_id,
            )
            .join(Section, Section.id == ClassSubject.section_id)
            .where(ClassSubject.school_id == school_id)
            .order_by(Section.name)
        )
    ).all()
    allocated_class_subjs: set[tuple[uuid.UUID, uuid.UUID]] = {
        (cid, sid) for cid, _, _, sid, _, _ in alloc_rows_full
    }

    # Prefer allocations in the selected academic session, falling back to other sessions
    sec_subj_alloc_teacher: dict[tuple[uuid.UUID, uuid.UUID], uuid.UUID] = {}
    for _, sec_id, _, sid, tid, sess_id in alloc_rows_full:
        key = (sec_id, sid)
        if sess_id == acad_session.id or key not in sec_subj_alloc_teacher:
            sec_subj_alloc_teacher[key] = tid

    def visible_sections_for_pair(cid: uuid.UUID, sid: uuid.UUID) -> list[Section]:
        cls_secs = sections_by_class.get(cid, [])
        if allowed_triples is not None:
            cls_secs = [s for s in cls_secs if (cid, s.id, sid) in allowed_triples]
        if section_id is not None:
            cls_secs = [s for s in cls_secs if s.id == section_id]
        return cls_secs

    def resolve_single_section_teacher(
        sec: Section, sid: uuid.UUID
    ) -> tuple[str, list[SyllabusAssignedTeacherItem]]:
        subj_obj = subjects_map.get(sid)
        if subj_obj is None:
            return "Not Assigned", []
        tid = sec_subj_alloc_teacher.get((sec.id, sid))
        source = "allocated"
        if tid is None and sec.class_teacher_id is not None:
            t_meta = teacher_info_by_id.get(sec.class_teacher_id)
            if t_meta and _subject_matches_specialization(subj_obj.name, subj_obj.code, t_meta[2]):
                tid = sec.class_teacher_id
                source = "class_incharge"
        if tid is not None and tid in teacher_info_by_id:
            t_name, t_des, _ = teacher_info_by_id[tid]
            return t_name, [
                SyllabusAssignedTeacherItem(
                    teacher_id=tid,
                    teacher_name=t_name,
                    designation=t_des,
                    section_id=sec.id,
                    section_name=sec.name,
                    source=source,
                )
            ]
        return "Not Assigned", []

    def resolve_pair_teachers(
        cid: uuid.UUID, sid: uuid.UUID
    ) -> tuple[str, list[SyllabusAssignedTeacherItem]]:
        cls_secs = visible_sections_for_pair(cid, sid)
        items: list[SyllabusAssignedTeacherItem] = []
        for sec in cls_secs:
            _, sec_items = resolve_single_section_teacher(sec, sid)
            items.extend(sec_items)

        if not items:
            return "Not Assigned", []

        by_teacher: dict[uuid.UUID, tuple[str, list[str]]] = {}
        for it in items:
            entry = by_teacher.get(it.teacher_id)
            if entry is None:
                by_teacher[it.teacher_id] = (
                    it.teacher_name,
                    [it.section_name] if it.section_name else [],
                )
            elif it.section_name and it.section_name not in entry[1]:
                entry[1].append(it.section_name)

        total_secs = len(cls_secs)
        if len(by_teacher) == 1:
            t_name, s_names = next(iter(by_teacher.values()))
            if total_secs <= 1 or len(s_names) >= total_secs:
                return t_name, items
            return f"{t_name} ({'/'.join(s_names)})", items

        parts = [
            f"{t_name} ({'/'.join(s_names)})" if s_names else t_name
            for t_name, s_names in by_teacher.values()
        ]
        return ", ".join(parts), items

    # Load explicit Admin-configured ClassCurriculumSubject mappings
    curr_rows = (
        await session.execute(
            select(ClassCurriculumSubject.class_id, ClassCurriculumSubject.subject_id).where(
                ClassCurriculumSubject.school_id == school_id
            )
        )
    ).all()
    custom_curr_by_class: dict[uuid.UUID, set[uuid.UUID]] = {}
    for cid, sid in curr_rows:
        custom_curr_by_class.setdefault(cid, set()).add(sid)

    # Auto-sync chapter titles from Subject Teacher Diary -> Class Wise Syllabus into SyllabusTopic
    from app.modules.register.models import SubjectTeacherDiarySheet

    diary_syl_rows = (
        await session.execute(
            select(SubjectTeacherDiarySheet, Section.class_id, ClassSubject.subject_id)
            .join(ClassSubject, ClassSubject.id == SubjectTeacherDiarySheet.class_subject_id)
            .join(Section, Section.id == ClassSubject.section_id)
            .where(
                SubjectTeacherDiarySheet.school_id == school_id,
                SubjectTeacherDiarySheet.academic_session_id == acad_session.id,
                SubjectTeacherDiarySheet.page_type == "class_wise_syllabus",
            )
        )
    ).all()
    if diary_syl_rows:
        existing_topics_q = await session.execute(
            select(
                SyllabusTopic.class_id,
                SyllabusTopic.subject_id,
                SyllabusTopic.title,
                SyllabusTopic.chapter_number,
            ).where(
                SyllabusTopic.school_id == school_id,
                SyllabusTopic.academic_session_id == acad_session.id,
            )
        )
        existing_titles: dict[tuple[uuid.UUID, uuid.UUID], set[str]] = {}
        max_ch_num: dict[tuple[uuid.UUID, uuid.UUID], int] = {}
        for ecid, esid, etitle, ech in existing_topics_q.all():
            k = (ecid, esid)
            existing_titles.setdefault(k, set()).add((etitle or "").strip().lower())
            max_ch_num[k] = max(max_ch_num.get(k, 0), int(ech or 0))

        t1_months = ("April", "May", "July", "August", "September")
        t2_months = ("October", "November", "December", "January", "February", "March")
        added_any = False
        for dsh, d_cid, d_sid in diary_syl_rows:
            if class_id is not None and d_cid != class_id:
                continue
            if subject_id is not None and d_sid != subject_id:
                continue
            ej = dsh.entries_json if isinstance(dsh.entries_json, dict) else {}
            k = (d_cid, d_sid)
            seen = existing_titles.setdefault(k, set())
            for sem_num, months in ((1, t1_months), (2, t2_months)):
                for m_name in months:
                    raw_val = str(ej.get(m_name) or "")
                    for line in (ln.strip() for ln in raw_val.splitlines()):
                        if not line:
                            continue
                        norm = line.lower()
                        if norm in seen:
                            continue
                        seen.add(norm)
                        next_num = max_ch_num.get(k, 0) + 1
                        max_ch_num[k] = next_num
                        session.add(
                            SyllabusTopic(
                                school_id=school_id,
                                academic_session_id=acad_session.id,
                                class_id=d_cid,
                                subject_id=d_sid,
                                semester=sem_num,
                                chapter_number=next_num,
                                unit_code=f"Ch-{next_num}",
                                title=line[:200],
                                description="",
                                planned_hours=4,
                                completion_status="not_started",
                            )
                        )
                        added_any = True
        if added_any:
            await session.commit()

    stmt = select(SyllabusTopic).where(
        SyllabusTopic.school_id == school_id,
        SyllabusTopic.academic_session_id == acad_session.id,
    )
    if class_id is not None:
        stmt = stmt.where(SyllabusTopic.class_id == class_id)
    if subject_id is not None:
        stmt = stmt.where(SyllabusTopic.subject_id == subject_id)
    if semester is not None:
        stmt = stmt.where(SyllabusTopic.semester == semester)

    raw_topics = (
        (
            await session.execute(
                stmt.order_by(
                    SyllabusTopic.semester,
                    SyllabusTopic.chapter_number,
                    SyllabusTopic.unit_code,
                    SyllabusTopic.created_at,
                )
            )
        )
        .scalars()
        .all()
    )

    raw_topic_pairs = {(t.class_id, t.subject_id) for t in raw_topics}

    class_subjects_map: dict[str, list[uuid.UUID]] = {}
    class_custom_curriculum_map: dict[str, bool] = {}
    active_class_sids_set: dict[uuid.UUID, set[uuid.UUID]] = {}

    for cls_obj in visible_classes:
        class_custom_curriculum_map[str(cls_obj.id)] = bool(cls_obj.has_custom_curriculum)
        if cls_obj.has_custom_curriculum:
            pinned = custom_curr_by_class.get(cls_obj.id, set())
            c_sids = [
                s.id
                for s in visible_subjects
                if s.id in pinned
                and (
                    not is_teacher_scoped
                    or (allowed_pairs is not None and (cls_obj.id, s.id) in allowed_pairs)
                )
            ]
        elif is_teacher_scoped and allowed_pairs is not None:
            c_sids = [s.id for s in visible_subjects if (cls_obj.id, s.id) in allowed_pairs]
        else:
            cname_low = cls_obj.name.strip().lower()
            is_pre_primary = cls_obj.numeric_order <= 0 or any(
                k in cname_low for k in ("nursery", "lkg", "ukg", "pre")
            )
            c_sids = []
            for sub in visible_subjects:
                if (cls_obj.id, sub.id) in allocated_class_subjs or (
                    cls_obj.id,
                    sub.id,
                ) in raw_topic_pairs:
                    c_sids.append(sub.id)
                    continue
                low = sub.name.strip().lower()
                is_oral = "oral" in low
                if is_pre_primary:
                    if low in {"science", "sst", "social science", "social studies"}:
                        continue
                    c_sids.append(sub.id)
                elif cls_obj.numeric_order <= 3:
                    if is_oral or low in {
                        "science",
                        "sst",
                        "social science",
                        "social studies",
                    }:
                        continue
                    c_sids.append(sub.id)
                else:
                    if is_oral or low in {"evs", "environmental studies"}:
                        continue
                    c_sids.append(sub.id)
            if not c_sids:
                c_sids = [s.id for s in visible_subjects]

        class_subjects_map[str(cls_obj.id)] = c_sids
        active_class_sids_set[cls_obj.id] = set(c_sids)

    # Filter topics strictly by user scope AND active class curriculum
    scoped_topics: list[SyllabusTopic] = []
    for t in raw_topics:
        if t.class_id not in classes_map or t.subject_id not in subjects_map:
            continue
        if allowed_pairs is not None and (t.class_id, t.subject_id) not in allowed_pairs:
            continue
        cls_obj = classes_map[t.class_id]
        if cls_obj.has_custom_curriculum and t.subject_id not in active_class_sids_set.get(
            t.class_id, set()
        ):
            continue
        scoped_topics.append(t)

    # Group by (class_id, subject_id, semester) to divide scoped semester duration across chapters
    buckets: dict[tuple[uuid.UUID, uuid.UUID, int], list[SyllabusTopic]] = {}
    for t in scoped_topics:
        buckets.setdefault((t.class_id, t.subject_id, t.semester), []).append(t)

    windows_by_topic: dict[uuid.UUID, tuple[date, date, int, bool]] = {}
    for (b_cid, b_sid, sem_no), ch_list in buckets.items():
        pair_sched = _resolve_scoped_schedule(
            schedules_by_scope, school_default_schedule, b_cid, b_sid
        )
        sem_s = pair_sched.sem1_start_date if sem_no == 1 else pair_sched.sem2_start_date
        sem_e = pair_sched.sem1_end_date if sem_no == 1 else pair_sched.sem2_end_date
        windows_by_topic.update(_compute_semester_chapter_windows(ch_list, sem_s, sem_e))

    # Batch-load per-section milestone progress rows and updater names
    from app.modules.auth.models import User

    topic_ids = [t.id for t in scoped_topics]
    sec_prog_by_key: dict[tuple[uuid.UUID, uuid.UUID], SyllabusTopicSectionProgress] = {}
    updater_uids: set[uuid.UUID] = {
        t.updated_by_user_id for t in scoped_topics if t.updated_by_user_id is not None
    }
    if topic_ids:
        sp_rows = (
            (
                await session.execute(
                    select(SyllabusTopicSectionProgress).where(
                        SyllabusTopicSectionProgress.school_id == school_id,
                        SyllabusTopicSectionProgress.topic_id.in_(topic_ids),
                    )
                )
            )
            .scalars()
            .all()
        )
        for sp in sp_rows:
            sec_prog_by_key[(sp.topic_id, sp.section_id)] = sp
            if sp.updated_by_user_id is not None:
                updater_uids.add(sp.updated_by_user_id)

    updater_names: dict[uuid.UUID, str] = {}
    if updater_uids:
        u_rows = (
            await session.execute(select(User.id, User.full_name).where(User.id.in_(updater_uids)))
        ).all()
        updater_names = {uid: uname for uid, uname in u_rows}

    detailed_chapters: list[SyllabusChapterDetailItem] = []
    pair_stats: dict[tuple[uuid.UUID, uuid.UUID], dict[str, int]] = {}
    sec_pair_stats: dict[tuple[uuid.UUID, uuid.UUID, uuid.UUID], dict[str, int]] = {}

    for t in scoped_topics:
        base_item = _build_syllabus_topic_item(t, updater_names=updater_names)
        cls_obj = classes_map[t.class_id]
        subj_obj = subjects_map[t.subject_id]
        alloc_s, alloc_e, alloc_d, is_cust = windows_by_topic[t.id]
        pair_secs = visible_sections_for_pair(t.class_id, t.subject_id)

        sec_prog_map: dict[str, SyllabusSectionMilestoneState] = {}
        for sec in pair_secs:
            sp_row = sec_prog_by_key.get((t.id, sec.id))
            sec_topic_item = _build_syllabus_topic_item(
                t, section_prog=sp_row, updater_names=updater_names
            )
            sec_overdue = (not sec_topic_item.is_completed) and (today_date > alloc_e)
            sec_t_disp, _ = resolve_single_section_teacher(sec, t.subject_id)
            sec_prog_map[str(sec.id)] = SyllabusSectionMilestoneState(
                section_id=sec.id,
                section_name=sec.name,
                teacher_display=sec_t_disp,
                reading_completed=sec_topic_item.reading_completed,
                notebook_completed=sec_topic_item.notebook_completed,
                test_completed=sec_topic_item.test_completed,
                unit_test_completed=sec_topic_item.unit_test_completed,
                status_label=sec_topic_item.status_label,
                is_completed=sec_topic_item.is_completed,
                missing_milestones=sec_topic_item.missing_milestones,
                completed_milestones_count=sec_topic_item.completed_milestones_count,
                total_milestones_count=4,
                chapter_completion_pct=sec_topic_item.chapter_completion_pct,
                completion_status=sec_topic_item.completion_status,
                completed_at=sec_topic_item.completed_at,
                updated_by_name=sec_topic_item.updated_by_name,
                updated_at=sec_topic_item.updated_at,
                is_overdue=sec_overdue,
            )

            sec_st = sec_pair_stats.setdefault(
                (t.class_id, sec.id, t.subject_id),
                {
                    "sem1_total": 0,
                    "sem1_completed": 0,
                    "sem1_ms_done": 0,
                    "sem2_total": 0,
                    "sem2_completed": 0,
                    "sem2_ms_done": 0,
                    "overdue": 0,
                },
            )
            if t.semester == 1:
                sec_st["sem1_total"] += 1
                sec_st["sem1_ms_done"] += sec_topic_item.completed_milestones_count
                if sec_topic_item.is_completed:
                    sec_st["sem1_completed"] += 1
            else:
                sec_st["sem2_total"] += 1
                sec_st["sem2_ms_done"] += sec_topic_item.completed_milestones_count
                if sec_topic_item.is_completed:
                    sec_st["sem2_completed"] += 1
            if sec_overdue:
                sec_st["overdue"] += 1

        # Top-level chapter milestone summary:
        # - If 1 visible section (or filtered by section_id), reflect that section directly.
        # - If multiple sections, chapter is completed across class iff all sections completed it.
        if len(pair_secs) == 1:
            only_state = sec_prog_map[str(pair_secs[0].id)]
            eff_item_dict = base_item.model_dump()
            eff_item_dict.update(
                {
                    "section_id": only_state.section_id,
                    "reading_completed": only_state.reading_completed,
                    "notebook_completed": only_state.notebook_completed,
                    "test_completed": only_state.test_completed,
                    "unit_test_completed": only_state.unit_test_completed,
                    "status_label": only_state.status_label,
                    "is_completed": only_state.is_completed,
                    "missing_milestones": only_state.missing_milestones,
                    "completed_milestones_count": only_state.completed_milestones_count,
                    "chapter_completion_pct": only_state.chapter_completion_pct,
                    "completion_status": only_state.completion_status,
                    "completed_at": only_state.completed_at,
                    "updated_by_name": only_state.updated_by_name,
                    "updated_at": only_state.updated_at,
                }
            )
            eff_completed = only_state.is_completed
            eff_ms_done = only_state.completed_milestones_count
            is_overdue = only_state.is_overdue
        elif len(pair_secs) > 1:
            states = list(sec_prog_map.values())
            all_r = all(s.reading_completed for s in states)
            all_n = all(s.notebook_completed for s in states)
            all_t = all(s.test_completed for s in states)
            all_u = all(s.unit_test_completed for s in states)
            db_st, st_lbl, all_comp, miss, d_cnt = _derive_syllabus_milestones(
                reading_completed=all_r,
                notebook_completed=all_n,
                test_completed=all_t,
                unit_test_completed=all_u,
            )
            avg_ch_pct = round(sum(s.chapter_completion_pct for s in states) / len(states), 1)
            eff_item_dict = base_item.model_dump()
            eff_item_dict.update(
                {
                    "reading_completed": all_r,
                    "notebook_completed": all_n,
                    "test_completed": all_t,
                    "unit_test_completed": all_u,
                    "status_label": st_lbl,
                    "is_completed": all_comp,
                    "missing_milestones": miss,
                    "completed_milestones_count": d_cnt,
                    "chapter_completion_pct": avg_ch_pct,
                    "completion_status": db_st,
                }
            )
            eff_completed = all_comp
            eff_ms_done = d_cnt
            is_overdue = any(s.is_overdue for s in states)
        else:
            eff_item_dict = base_item.model_dump()
            eff_completed = base_item.is_completed
            eff_ms_done = base_item.completed_milestones_count
            is_overdue = (not eff_completed) and (today_date > alloc_e)

        t_disp, _ = resolve_pair_teachers(t.class_id, t.subject_id)
        detailed_chapters.append(
            SyllabusChapterDetailItem(
                **eff_item_dict,
                class_name=cls_obj.name,
                subject_name=subj_obj.name,
                subject_code=subj_obj.code,
                teacher_display=t_disp,
                allocated_start_date=alloc_s,
                allocated_end_date=alloc_e,
                allocated_days=alloc_d,
                is_custom_timing=is_cust,
                is_overdue=is_overdue,
                section_progress=sec_prog_map,
            )
        )

        st = pair_stats.setdefault(
            (t.class_id, t.subject_id),
            {
                "sem1_total": 0,
                "sem1_completed": 0,
                "sem1_ms_done": 0,
                "sem2_total": 0,
                "sem2_completed": 0,
                "sem2_ms_done": 0,
                "overdue": 0,
            },
        )
        if t.semester == 1:
            st["sem1_total"] += 1
            st["sem1_ms_done"] += eff_ms_done
            if eff_completed:
                st["sem1_completed"] += 1
        else:
            st["sem2_total"] += 1
            st["sem2_ms_done"] += eff_ms_done
            if eff_completed:
                st["sem2_completed"] += 1
        if is_overdue:
            st["overdue"] += 1

    detailed_chapters.sort(
        key=lambda item: (
            classes_map[item.class_id].numeric_order,
            item.class_name,
            item.subject_name,
            item.semester,
            item.chapter_number,
            item.title,
        )
    )

    for cls_obj in visible_classes:
        for sid in class_subjects_map.get(str(cls_obj.id), []):
            if class_id is not None and cls_obj.id != class_id:
                continue
            if subject_id is not None and sid != subject_id:
                continue
            pair_stats.setdefault(
                (cls_obj.id, sid),
                {
                    "sem1_total": 0,
                    "sem1_completed": 0,
                    "sem1_ms_done": 0,
                    "sem2_total": 0,
                    "sem2_completed": 0,
                    "sem2_ms_done": 0,
                    "overdue": 0,
                },
            )
            for sec in visible_sections_for_pair(cls_obj.id, sid):
                sec_pair_stats.setdefault(
                    (cls_obj.id, sec.id, sid),
                    {
                        "sem1_total": 0,
                        "sem1_completed": 0,
                        "sem1_ms_done": 0,
                        "sem2_total": 0,
                        "sem2_completed": 0,
                        "sem2_ms_done": 0,
                        "overdue": 0,
                    },
                )

    section_by_id: dict[uuid.UUID, Section] = {s.id: s for s in section_rows}
    section_subject_progress: list[SyllabusSectionSubjectProgressItem] = []
    sec_rows_by_pair: dict[
        tuple[uuid.UUID, uuid.UUID], list[SyllabusSectionSubjectProgressItem]
    ] = {}
    for (cid, sec_id, sid), sst in sec_pair_stats.items():
        cls_obj = classes_map[cid]
        sec_obj = section_by_id[sec_id]
        subj_obj = subjects_map[sid]
        sec_t_disp, sec_t_items = resolve_single_section_teacher(sec_obj, sid)
        pair_sched = _resolve_scoped_schedule(schedules_by_scope, school_default_schedule, cid, sid)
        s1_t = sst["sem1_total"]
        s1_c = sst["sem1_completed"]
        s1_ms = sst["sem1_ms_done"]
        s2_t = sst["sem2_total"]
        s2_c = sst["sem2_completed"]
        s2_ms = sst["sem2_ms_done"]
        tot_t = s1_t + s2_t
        tot_c = s1_c + s2_c
        tot_ms = s1_ms + s2_ms
        sec_item = SyllabusSectionSubjectProgressItem(
            class_id=cid,
            class_name=cls_obj.name,
            class_order=cls_obj.numeric_order,
            section_id=sec_id,
            section_name=sec_obj.name,
            subject_id=sid,
            subject_name=subj_obj.name,
            subject_code=subj_obj.code,
            teacher_display=sec_t_disp,
            teachers=sec_t_items,
            schedule_scope=pair_sched.scope_level,
            sem1_start_date=pair_sched.sem1_start_date,
            sem1_end_date=pair_sched.sem1_end_date,
            sem2_start_date=pair_sched.sem2_start_date,
            sem2_end_date=pair_sched.sem2_end_date,
            sem1_total_days=pair_sched.sem1_total_days,
            sem2_total_days=pair_sched.sem2_total_days,
            total_chapters=tot_t,
            completed_chapters=tot_c,
            pending_chapters=tot_t - tot_c,
            overdue_chapters=sst["overdue"],
            overall_completion_pct=round((tot_c / tot_t) * 100.0, 1) if tot_t else 0.0,
            milestone_progress_pct=(round((tot_ms / (tot_t * 4)) * 100.0, 1) if tot_t else 0.0),
            sem1_total=s1_t,
            sem1_completed=s1_c,
            sem1_pending=s1_t - s1_c,
            sem1_completion_pct=round((s1_c / s1_t) * 100.0, 1) if s1_t else 0.0,
            sem1_milestone_pct=round((s1_ms / (s1_t * 4)) * 100.0, 1) if s1_t else 0.0,
            sem1_days_per_chapter=(round(pair_sched.sem1_total_days / s1_t, 1) if s1_t else None),
            sem2_total=s2_t,
            sem2_completed=s2_c,
            sem2_pending=s2_t - s2_c,
            sem2_completion_pct=round((s2_c / s2_t) * 100.0, 1) if s2_t else 0.0,
            sem2_milestone_pct=round((s2_ms / (s2_t * 4)) * 100.0, 1) if s2_t else 0.0,
            sem2_days_per_chapter=(round(pair_sched.sem2_total_days / s2_t, 1) if s2_t else None),
        )
        section_subject_progress.append(sec_item)
        sec_rows_by_pair.setdefault((cid, sid), []).append(sec_item)

    section_subject_progress.sort(
        key=lambda p: (p.class_order, p.class_name, p.section_name, p.subject_name)
    )

    subject_progress: list[SyllabusClassSubjectProgressItem] = []
    for (cid, sid), st in pair_stats.items():
        cls_obj = classes_map[cid]
        subj_obj = subjects_map[sid]
        t_disp, t_items = resolve_pair_teachers(cid, sid)
        pair_sched = _resolve_scoped_schedule(schedules_by_scope, school_default_schedule, cid, sid)
        s1_t = st["sem1_total"]
        s1_c = st["sem1_completed"]
        s1_ms = st["sem1_ms_done"]
        s2_t = st["sem2_total"]
        s2_c = st["sem2_completed"]
        s2_ms = st["sem2_ms_done"]
        tot_t = s1_t + s2_t
        tot_c = s1_c + s2_c
        tot_ms = s1_ms + s2_ms

        pair_sec_items = sec_rows_by_pair.get((cid, sid), [])
        if pair_sec_items:
            s1_pct = round(
                sum(x.sem1_completion_pct for x in pair_sec_items) / len(pair_sec_items),
                1,
            )
            s2_pct = round(
                sum(x.sem2_completion_pct for x in pair_sec_items) / len(pair_sec_items),
                1,
            )
            ov_pct = round(
                sum(x.overall_completion_pct for x in pair_sec_items) / len(pair_sec_items),
                1,
            )
            s1_ms_pct = round(
                sum(x.sem1_milestone_pct for x in pair_sec_items) / len(pair_sec_items),
                1,
            )
            s2_ms_pct = round(
                sum(x.sem2_milestone_pct for x in pair_sec_items) / len(pair_sec_items),
                1,
            )
            ov_ms_pct = round(
                sum(x.milestone_progress_pct for x in pair_sec_items) / len(pair_sec_items),
                1,
            )
        else:
            s1_pct = round((s1_c / s1_t) * 100.0, 1) if s1_t else 0.0
            s2_pct = round((s2_c / s2_t) * 100.0, 1) if s2_t else 0.0
            ov_pct = round((tot_c / tot_t) * 100.0, 1) if tot_t else 0.0
            s1_ms_pct = round((s1_ms / (s1_t * 4)) * 100.0, 1) if s1_t else 0.0
            s2_ms_pct = round((s2_ms / (s2_t * 4)) * 100.0, 1) if s2_t else 0.0
            ov_ms_pct = round((tot_ms / (tot_t * 4)) * 100.0, 1) if tot_t else 0.0

        subject_progress.append(
            SyllabusClassSubjectProgressItem(
                class_id=cid,
                class_name=cls_obj.name,
                class_order=cls_obj.numeric_order,
                subject_id=sid,
                subject_name=subj_obj.name,
                subject_code=subj_obj.code,
                teacher_display=t_disp,
                teachers=t_items,
                schedule_scope=pair_sched.scope_level,
                sem1_start_date=pair_sched.sem1_start_date,
                sem1_end_date=pair_sched.sem1_end_date,
                sem2_start_date=pair_sched.sem2_start_date,
                sem2_end_date=pair_sched.sem2_end_date,
                sem1_total_days=pair_sched.sem1_total_days,
                sem2_total_days=pair_sched.sem2_total_days,
                total_chapters=tot_t,
                completed_chapters=tot_c,
                pending_chapters=tot_t - tot_c,
                overdue_chapters=st["overdue"],
                overall_completion_pct=ov_pct,
                milestone_progress_pct=ov_ms_pct,
                sem1_total=s1_t,
                sem1_completed=s1_c,
                sem1_pending=s1_t - s1_c,
                sem1_completion_pct=s1_pct,
                sem1_milestone_pct=s1_ms_pct,
                sem1_days_per_chapter=(
                    round(pair_sched.sem1_total_days / s1_t, 1) if s1_t else None
                ),
                sem2_total=s2_t,
                sem2_completed=s2_c,
                sem2_pending=s2_t - s2_c,
                sem2_completion_pct=s2_pct,
                sem2_milestone_pct=s2_ms_pct,
                sem2_days_per_chapter=(
                    round(pair_sched.sem2_total_days / s2_t, 1) if s2_t else None
                ),
            )
        )
    subject_progress.sort(key=lambda p: (p.class_order, p.class_name, p.subject_name))

    s1_all = [c for c in detailed_chapters if c.semester == 1]
    s2_all = [c for c in detailed_chapters if c.semester == 2]
    s1_comp = sum(1 for c in s1_all if c.is_completed)
    s2_comp = sum(1 for c in s2_all if c.is_completed)
    tot_all = len(detailed_chapters)
    tot_comp = s1_comp + s2_comp
    tot_overdue = sum(1 for c in detailed_chapters if c.is_overdue)
    s1_ms_avg = (
        round(sum(c.chapter_completion_pct for c in s1_all) / len(s1_all), 1) if s1_all else 0.0
    )
    s2_ms_avg = (
        round(sum(c.chapter_completion_pct for c in s2_all) / len(s2_all), 1) if s2_all else 0.0
    )
    tot_ms_avg = (
        round(
            sum(c.chapter_completion_pct for c in detailed_chapters) / tot_all,
            1,
        )
        if tot_all
        else 0.0
    )

    summary = SyllabusSummaryMetrics(
        total_chapters=tot_all,
        completed_chapters=tot_comp,
        pending_chapters=tot_all - tot_comp,
        overdue_pending_chapters=tot_overdue,
        overall_completion_pct=round((tot_comp / tot_all) * 100.0, 1) if tot_all else 0.0,
        milestone_progress_pct=tot_ms_avg,
        sem1_total=len(s1_all),
        sem1_completed=s1_comp,
        sem1_pending=len(s1_all) - s1_comp,
        sem1_completion_pct=(round((s1_comp / len(s1_all)) * 100.0, 1) if s1_all else 0.0),
        sem1_milestone_pct=s1_ms_avg,
        sem2_total=len(s2_all),
        sem2_completed=s2_comp,
        sem2_pending=len(s2_all) - s2_comp,
        sem2_completion_pct=(round((s2_comp / len(s2_all)) * 100.0, 1) if s2_all else 0.0),
        sem2_milestone_pct=s2_ms_avg,
    )

    return SyllabusOverviewResponse(
        schedule=schedule,
        scoped_schedules=list(schedules_by_scope.values()),
        can_manage_schedule=can_manage_sched,
        can_edit_chapters=can_edit,
        is_teacher_scoped=is_teacher_scoped,
        allowed_pairs=[
            SyllabusAllowedPair(class_id=cid, subject_id=sid)
            for cid, sid in sorted(
                allowed_pairs or set(), key=lambda pair: (str(pair[0]), str(pair[1]))
            )
        ],
        allowed_section_triples=[
            SyllabusAllowedSectionTriple(class_id=cid, section_id=sec_id, subject_id=sid)
            for cid, sec_id, sid in sorted(
                allowed_triples or set(),
                key=lambda tri: (str(tri[0]), str(tri[1]), str(tri[2])),
            )
        ],
        class_subjects_map=class_subjects_map,
        class_custom_curriculum_map=class_custom_curriculum_map,
        class_sections_map={
            str(c.id): [
                SyllabusSectionOption(id=sec.id, name=sec.name)
                for sec in sections_by_class.get(c.id, [])
            ]
            for c in visible_classes
        },
        all_teachers=(
            [
                SyllabusTeacherOption(
                    id=t.id,
                    full_name=full_name,
                    designation=desig or "Teacher",
                    specialization=t.specialization or "",
                )
                for t, full_name, desig in teacher_rows
            ]
            if can_manage_sched
            else []
        ),
        available_classes=[
            ClassItem(id=c.id, name=c.name, numeric_order=c.numeric_order) for c in visible_classes
        ],
        available_subjects=[
            SubjectItem(id=s.id, code=s.code, name=s.name, subject_type=s.subject_type)
            for s in visible_subjects
        ],
        summary=summary,
        subject_progress=subject_progress,
        section_subject_progress=section_subject_progress,
        chapters=detailed_chapters,
    )


@router.get("/syllabus", response_model=list[SyllabusTopicItem])
async def list_syllabus_topics(
    subject_id: uuid.UUID | None = Query(default=None),
    class_id: uuid.UUID | None = Query(default=None),
    semester: int | None = Query(default=None, ge=1, le=2),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[SyllabusTopicItem]:
    school_id = _require_school(principal)
    stmt = select(SyllabusTopic).where(SyllabusTopic.school_id == school_id)
    if subject_id:
        stmt = stmt.where(SyllabusTopic.subject_id == subject_id)
    if class_id:
        stmt = stmt.where(SyllabusTopic.class_id == class_id)
    if semester:
        stmt = stmt.where(SyllabusTopic.semester == semester)
    rows = (
        (
            await session.execute(
                stmt.order_by(
                    SyllabusTopic.semester,
                    SyllabusTopic.chapter_number,
                    SyllabusTopic.unit_code,
                    SyllabusTopic.title,
                )
            )
        )
        .scalars()
        .all()
    )
    return [_build_syllabus_topic_item(r) for r in rows]


@router.post("/syllabus", response_model=SyllabusTopicItem, status_code=status.HTTP_201_CREATED)
async def create_syllabus_topic(
    payload: SyllabusTopicCreateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("academics.syllabus.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> SyllabusTopicItem:
    principal, _ = auth
    school_id = _require_school(principal)
    is_t_scoped, _ = await _assert_can_edit_class_subject_syllabus(
        session, principal, school_id, payload.class_id, payload.subject_id
    )
    if not is_t_scoped:
        raise AppError(
            status_code=403,
            error_type="subject-teacher-only",
            title="Subject Teacher Only",
            detail=(
                "Syllabus chapters must be added by the subject teacher. "
                "Once created, Administrators manage edits, schedules, and approvals."
            ),
        )

    ch_num = payload.chapter_number
    if ch_num is None:
        max_num = (
            await session.execute(
                select(func.max(SyllabusTopic.chapter_number)).where(
                    SyllabusTopic.school_id == school_id,
                    SyllabusTopic.academic_session_id == payload.academic_session_id,
                    SyllabusTopic.class_id == payload.class_id,
                    SyllabusTopic.subject_id == payload.subject_id,
                    SyllabusTopic.semester == payload.semester,
                )
            )
        ).scalar_one_or_none()
        ch_num = (max_num or 0) + 1

    unit_code = payload.unit_code.strip() or f"CH-{ch_num:02d}"
    db_status, _, is_completed, _, _ = _derive_syllabus_milestones(
        reading_completed=payload.reading_completed,
        notebook_completed=payload.notebook_completed,
        test_completed=payload.test_completed,
        unit_test_completed=payload.unit_test_completed,
    )

    if (
        payload.custom_start_date is not None
        and payload.custom_end_date is not None
        and payload.custom_end_date < payload.custom_start_date
    ):
        raise AppError(
            status_code=400,
            title="Invalid Chapter Dates",
            detail="Chapter custom end date must be on or after custom start date.",
        )

    row = SyllabusTopic(
        school_id=school_id,
        academic_session_id=payload.academic_session_id,
        class_id=payload.class_id,
        subject_id=payload.subject_id,
        semester=payload.semester,
        chapter_number=ch_num,
        unit_code=unit_code,
        title=payload.title.strip(),
        description=payload.description.strip(),
        planned_hours=payload.planned_hours,
        custom_start_date=payload.custom_start_date,
        custom_end_date=payload.custom_end_date,
        reading_completed=payload.reading_completed,
        notebook_completed=payload.notebook_completed,
        test_completed=payload.test_completed,
        unit_test_completed=payload.unit_test_completed,
        completion_status=db_status,
        completed_at=datetime.now(UTC) if is_completed else None,
        updated_by_user_id=principal.user.id,
    )
    session.add(row)
    await session.flush()
    return _build_syllabus_topic_item(row)


@router.post(
    "/syllabus/bulk",
    response_model=list[SyllabusTopicItem],
    status_code=status.HTTP_201_CREATED,
)
async def bulk_create_syllabus_topics(
    payload: SyllabusBulkCreateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("academics.syllabus.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> list[SyllabusTopicItem]:
    principal, _ = auth
    school_id = _require_school(principal)
    is_t_scoped, _ = await _assert_can_edit_class_subject_syllabus(
        session, principal, school_id, payload.class_id, payload.subject_id
    )
    if not is_t_scoped:
        raise AppError(
            status_code=403,
            error_type="subject-teacher-only",
            title="Subject Teacher Only",
            detail=(
                "Syllabus chapters must be added by the subject teacher. "
                "Once created, Administrators manage edits, schedules, and approvals."
            ),
        )

    max_num = (
        await session.execute(
            select(func.max(SyllabusTopic.chapter_number)).where(
                SyllabusTopic.school_id == school_id,
                SyllabusTopic.academic_session_id == payload.academic_session_id,
                SyllabusTopic.class_id == payload.class_id,
                SyllabusTopic.subject_id == payload.subject_id,
                SyllabusTopic.semester == payload.semester,
            )
        )
    ).scalar_one_or_none()
    next_num = (max_num or 0) + 1

    created: list[SyllabusTopic] = []
    for entry in payload.chapters:
        ch_num = next_num
        next_num += 1
        unit_code = entry.unit_code.strip() or f"CH-{ch_num:02d}"
        row = SyllabusTopic(
            school_id=school_id,
            academic_session_id=payload.academic_session_id,
            class_id=payload.class_id,
            subject_id=payload.subject_id,
            semester=payload.semester,
            chapter_number=ch_num,
            unit_code=unit_code,
            title=entry.title.strip(),
            description=entry.description.strip(),
            planned_hours=entry.planned_hours,
            reading_completed=False,
            notebook_completed=False,
            test_completed=False,
            unit_test_completed=False,
            completion_status="not_started",
            completed_at=None,
            updated_by_user_id=principal.user.id,
        )
        session.add(row)
        created.append(row)

    await session.flush()
    return [_build_syllabus_topic_item(r) for r in created]


_SYLLABUS_MILESTONES: list[tuple[str, str, str]] = [
    ("reading", "reading_completed", "Reading"),
    ("notebook", "notebook_completed", "Book/Notes"),
    ("test", "test_completed", "Chapter Test"),
    ("unit_test", "unit_test_completed", "Unit Test"),
]
_MILESTONE_LABEL = {k: label for k, _, label in _SYLLABUS_MILESTONES}
_MILESTONE_ATTR = {k: attr for k, attr, _ in _SYLLABUS_MILESTONES}


async def _syllabus_requires_approval(session: AsyncSession, school_id: uuid.UUID) -> bool:
    val = (
        await session.execute(
            select(SchoolSettings.syllabus_requires_approval).where(
                SchoolSettings.school_id == school_id
            )
        )
    ).scalar_one_or_none()
    return bool(val)


async def _get_or_create_section_progress(
    session: AsyncSession,
    school_id: uuid.UUID,
    topic: SyllabusTopic,
    section_id: uuid.UUID,
    user_id: uuid.UUID,
    *,
    create: bool,
) -> SyllabusTopicSectionProgress | None:
    prog = (
        await session.execute(
            select(SyllabusTopicSectionProgress).where(
                SyllabusTopicSectionProgress.school_id == school_id,
                SyllabusTopicSectionProgress.topic_id == topic.id,
                SyllabusTopicSectionProgress.section_id == section_id,
            )
        )
    ).scalar_one_or_none()
    if prog is None and create:
        base = _build_syllabus_topic_item(topic)
        prog = SyllabusTopicSectionProgress(
            school_id=school_id,
            topic_id=topic.id,
            section_id=section_id,
            reading_completed=base.reading_completed,
            notebook_completed=base.notebook_completed,
            test_completed=base.test_completed,
            unit_test_completed=base.unit_test_completed,
            completion_status=base.completion_status,
            completed_at=base.completed_at,
            updated_by_user_id=user_id,
            updated_at=datetime.now(UTC),
        )
        session.add(prog)
        await session.flush()
    return prog


def _recompute_syllabus_progress(
    target: SyllabusTopic | SyllabusTopicSectionProgress, user_id: uuid.UUID
) -> None:
    t_status, _, t_comp, _, _ = _derive_syllabus_milestones(
        reading_completed=bool(target.reading_completed),
        notebook_completed=bool(target.notebook_completed),
        test_completed=bool(target.test_completed),
        unit_test_completed=bool(target.unit_test_completed),
    )
    now_utc = datetime.now(UTC)
    target.completion_status = t_status
    target.completed_at = now_utc if t_comp else None
    target.updated_by_user_id = user_id
    target.updated_at = now_utc


async def _pending_milestones(
    session: AsyncSession, school_id: uuid.UUID, topic_id: uuid.UUID, section_id: uuid.UUID
) -> set[str]:
    rows = (
        await session.execute(
            select(SyllabusMarkRequest.milestone).where(
                SyllabusMarkRequest.school_id == school_id,
                SyllabusMarkRequest.topic_id == topic_id,
                SyllabusMarkRequest.section_id == section_id,
                SyllabusMarkRequest.status == "pending",
            )
        )
    ).scalars()
    return set(rows)


async def _apply_strict_teacher_syllabus_mark(
    session: AsyncSession,
    principal: AuthPrincipal,
    school_id: uuid.UUID,
    topic: SyllabusTopic,
    payload: SyllabusStatusUpdateRequest,
) -> SyllabusTopicItem | None:
    """Strict teacher marking rules.

    - Must target a single assigned section.
    - Milestones are marked one way only (no un-marking) and individually.
    - Milestones follow order: Reading -> Book/Notes -> Chapter Test -> Unit Test.
    - When the school requires approval, marks become pending admin requests.
    Returns a response when it fully handled the request, else None.
    """
    requested_flags = {key: getattr(payload, attr) for key, attr, _ in _SYLLABUS_MILESTONES}
    if payload.completion_status is None and all(v is None for v in requested_flags.values()):
        return None

    if payload.section_id is None:
        raise AppError(
            status_code=400,
            title="Section Required",
            detail="Select your section before marking syllabus progress.",
        )
    if payload.completion_status is not None:
        raise AppError(
            status_code=403,
            title="Mark Milestones Individually",
            detail=(
                "Teachers must mark each milestone (Reading, Book/Notes, Chapter Test, "
                "Unit Test) individually."
            ),
        )
    if any(v is False for v in requested_flags.values()):
        raise AppError(
            status_code=403,
            title="Admin Permission Required",
            detail="A marked milestone can only be undone by an Administrator.",
        )

    sec_obj = (
        await session.execute(
            select(Section).where(
                Section.school_id == school_id,
                Section.id == payload.section_id,
                Section.class_id == topic.class_id,
            )
        )
    ).scalar_one_or_none()
    if sec_obj is None:
        raise AppError(
            status_code=400,
            title="Invalid Section",
            detail="Selected section does not belong to this chapter's class.",
        )

    needs_approval = await _syllabus_requires_approval(session, school_id)
    prog = await _get_or_create_section_progress(
        session, school_id, topic, sec_obj.id, principal.user.id, create=not needs_approval
    )
    state_src: SyllabusTopic | SyllabusTopicSectionProgress = prog if prog is not None else topic
    done = {key for key, attr, _ in _SYLLABUS_MILESTONES if bool(getattr(state_src, attr))}
    pending = await _pending_milestones(session, school_id, topic.id, sec_obj.id)
    requested = [key for key, _, _ in _SYLLABUS_MILESTONES if requested_flags[key]]

    for key in requested:
        if key in done:
            raise AppError(
                status_code=409,
                title="Already Marked",
                detail=f"{_MILESTONE_LABEL[key]} is already marked complete for this section.",
            )
        if key in pending:
            raise AppError(
                status_code=409,
                title="Awaiting Approval",
                detail=f"{_MILESTONE_LABEL[key]} is already awaiting Administrator approval.",
            )

    satisfied = done | pending | set(requested)
    for idx, (key, _, label) in enumerate(_SYLLABUS_MILESTONES):
        if key not in requested:
            continue
        for prev_key, _, prev_label in _SYLLABUS_MILESTONES[:idx]:
            if prev_key not in satisfied:
                raise AppError(
                    status_code=400,
                    title="Out of Order",
                    detail=f"Mark {prev_label} before {label}.",
                )

    note = payload.teacher_note.strip()
    if needs_approval:
        from app.modules.approvals.service import notify_school_admins

        for key in requested:
            session.add(
                SyllabusMarkRequest(
                    school_id=school_id,
                    topic_id=topic.id,
                    section_id=sec_obj.id,
                    milestone=key,
                    teacher_note=note,
                    status="pending",
                    requested_by_user_id=principal.user.id,
                )
            )
        await session.flush()
        labels = ", ".join(_MILESTONE_LABEL[k] for k in requested)
        await notify_school_admins(
            session,
            school_id,
            title="Approval Needed: Syllabus Milestone",
            body=f"{principal.user.full_name} marked {labels} for {topic.title}.",
            exclude_user_id=principal.user.id,
        )
        await record_audit_event(
            session,
            actor=principal.user,
            action="academics.syllabus.mark_requested",
            resource_type="syllabus_topic",
            resource_id=topic.id,
            school_id=school_id,
            after_state={"section_id": str(sec_obj.id), "milestones": requested, "note": note},
        )
        item = _build_syllabus_topic_item(topic, section_prog=prog)
        item.section_id = sec_obj.id
        item.pending_approval_milestones = [
            k for k, _, _ in _SYLLABUS_MILESTONES if k in pending or k in requested
        ]
        item.approval_message = f"Sent to Administrator for approval: {labels}."
        return item

    assert prog is not None
    for key in requested:
        setattr(prog, _MILESTONE_ATTR[key], True)
    _recompute_syllabus_progress(prog, principal.user.id)
    topic.updated_by_user_id = principal.user.id
    topic.updated_at = datetime.now(UTC)
    await session.flush()
    await record_audit_event(
        session,
        actor=principal.user,
        action="academics.syllabus.milestone_marked",
        resource_type="syllabus_topic",
        resource_id=topic.id,
        school_id=school_id,
        after_state={"section_id": str(sec_obj.id), "milestones": requested},
    )
    item = _build_syllabus_topic_item(
        topic, section_prog=prog, updater_names={principal.user.id: principal.user.full_name}
    )
    item.pending_approval_milestones = sorted(pending, key=list(_MILESTONE_ATTR).index)
    return item


@router.get("/syllabus/mark-settings", response_model=SyllabusMarkSettings)
async def get_syllabus_mark_settings(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> SyllabusMarkSettings:
    school_id = _require_school(principal)
    return SyllabusMarkSettings(
        requires_approval=await _syllabus_requires_approval(session, school_id)
    )


@router.put("/syllabus/mark-settings", response_model=SyllabusMarkSettings)
async def update_syllabus_mark_settings(
    payload: SyllabusMarkSettings,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> SyllabusMarkSettings:
    school_id = _require_school(principal)
    _assert_admin_or_superadmin(principal)
    settings_row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    if settings_row is None:
        settings_row = SchoolSettings(school_id=school_id)
        session.add(settings_row)
    before = bool(settings_row.syllabus_requires_approval)
    settings_row.syllabus_requires_approval = payload.requires_approval
    await session.flush()
    await record_audit_event(
        session,
        actor=principal.user,
        action="academics.syllabus.approval_setting",
        resource_type="school_settings",
        resource_id=settings_row.id,
        school_id=school_id,
        before_state={"syllabus_requires_approval": before},
        after_state={"syllabus_requires_approval": payload.requires_approval},
        request=request,
    )
    return SyllabusMarkSettings(requires_approval=payload.requires_approval)


@router.get("/syllabus/mark-requests", response_model=list[SyllabusMarkRequestItem])
async def list_syllabus_mark_requests(
    status_filter: Literal["pending", "approved", "rejected", "all"] = Query(
        default="pending", alias="status"
    ),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[SyllabusMarkRequestItem]:
    """Admins see every request; teachers see only their own."""
    from app.modules.auth.models import User

    school_id = _require_school(principal)
    is_admin = principal.user.is_platform_admin or principal.user.primary_role in {
        "school_admin",
        "super_admin",
    }
    stmt = (
        select(SyllabusMarkRequest, SyllabusTopic, Section, SchoolClass, Subject)
        .join(SyllabusTopic, SyllabusTopic.id == SyllabusMarkRequest.topic_id)
        .join(Section, Section.id == SyllabusMarkRequest.section_id)
        .join(SchoolClass, SchoolClass.id == SyllabusTopic.class_id)
        .join(Subject, Subject.id == SyllabusTopic.subject_id)
        .where(SyllabusMarkRequest.school_id == school_id)
    )
    if status_filter != "all":
        stmt = stmt.where(SyllabusMarkRequest.status == status_filter)
    if not is_admin:
        stmt = stmt.where(SyllabusMarkRequest.requested_by_user_id == principal.user.id)
    rows = (
        await session.execute(stmt.order_by(SyllabusMarkRequest.created_at.desc()).limit(300))
    ).all()

    user_ids = {
        uid
        for r, *_ in rows
        for uid in (r.requested_by_user_id, r.reviewed_by_user_id)
        if uid is not None
    }
    names: dict[uuid.UUID, str] = {}
    if user_ids:
        for uid, nm in (
            await session.execute(select(User.id, User.full_name).where(User.id.in_(user_ids)))
        ).all():
            names[uid] = nm
    order = list(_MILESTONE_ATTR)
    items = [
        SyllabusMarkRequestItem(
            id=r.id,
            topic_id=t.id,
            chapter_title=t.title,
            chapter_number=t.chapter_number,
            class_name=c.name,
            section_id=s.id,
            section_name=s.name,
            subject_name=sub.name,
            milestone=r.milestone,
            milestone_label=_MILESTONE_LABEL.get(r.milestone, r.milestone),
            teacher_note=r.teacher_note,
            status=r.status,
            requested_by_name=names.get(r.requested_by_user_id) if r.requested_by_user_id else None,
            reviewed_by_name=names.get(r.reviewed_by_user_id) if r.reviewed_by_user_id else None,
            review_remark=r.review_remark,
            created_at=r.created_at,
            reviewed_at=r.reviewed_at,
        )
        for r, t, s, c, sub in rows
    ]
    if status_filter == "pending":
        items.sort(
            key=lambda i: (
                i.class_name,
                i.section_name,
                i.subject_name,
                i.chapter_number,
                order.index(i.milestone) if i.milestone in order else 9,
            )
        )
    return items


async def _review_syllabus_mark_request(
    session: AsyncSession,
    principal: AuthPrincipal,
    request_id: uuid.UUID,
    approve: bool,
    remark: str,
    request: Request,
) -> dict[str, Any]:
    school_id = _require_school(principal)
    _assert_admin_or_superadmin(principal)
    req = (
        await session.execute(
            select(SyllabusMarkRequest).where(
                SyllabusMarkRequest.school_id == school_id,
                SyllabusMarkRequest.id == request_id,
            )
        )
    ).scalar_one_or_none()
    if req is None:
        raise AppError(status_code=404, title="Not Found", detail="Request not found.")
    if req.status != "pending":
        raise AppError(
            status_code=409,
            title="Already Reviewed",
            detail=f"This request is already {req.status}.",
        )
    topic = (
        await session.execute(select(SyllabusTopic).where(SyllabusTopic.id == req.topic_id))
    ).scalar_one()

    if approve:
        prog = await _get_or_create_section_progress(
            session, school_id, topic, req.section_id, principal.user.id, create=True
        )
        assert prog is not None
        idx = list(_MILESTONE_ATTR).index(req.milestone)
        for _prev_key, prev_attr, prev_label in _SYLLABUS_MILESTONES[:idx]:
            if not bool(getattr(prog, prev_attr)):
                raise AppError(
                    status_code=409,
                    title="Approve In Order",
                    detail=(
                        f"Approve {prev_label} first — {_MILESTONE_LABEL[req.milestone]} "
                        "cannot be completed before it."
                    ),
                )
        setattr(prog, _MILESTONE_ATTR[req.milestone], True)
        _recompute_syllabus_progress(prog, req.requested_by_user_id or principal.user.id)
        topic.updated_at = datetime.now(UTC)

    req.status = "approved" if approve else "rejected"
    req.reviewed_by_user_id = principal.user.id
    req.reviewed_at = datetime.now(UTC)
    req.review_remark = remark.strip()
    await session.flush()
    from app.modules.approvals.service import notify_user

    await notify_user(
        session,
        school_id,
        req.requested_by_user_id,
        title=f"Syllabus Mark {req.status.title()}: {topic.title}",
        body=req.review_remark
        or f"{_MILESTONE_LABEL.get(req.milestone, req.milestone)} was {req.status}.",
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="academics.syllabus.mark_approved"
        if approve
        else "academics.syllabus.mark_rejected",
        resource_type="syllabus_mark_request",
        resource_id=req.id,
        school_id=school_id,
        after_state={
            "topic_id": str(req.topic_id),
            "section_id": str(req.section_id),
            "milestone": req.milestone,
            "remark": req.review_remark,
        },
        request=request,
    )
    return {"id": str(req.id), "status": req.status}


@router.post("/syllabus/mark-requests/{request_id}/approve")
async def approve_syllabus_mark_request(
    request_id: uuid.UUID,
    payload: SyllabusMarkReviewRequest,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    return await _review_syllabus_mark_request(
        session, principal, request_id, True, payload.remark, request
    )


@router.post("/syllabus/mark-requests/{request_id}/reject")
async def reject_syllabus_mark_request(
    request_id: uuid.UUID,
    payload: SyllabusMarkReviewRequest,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    return await _review_syllabus_mark_request(
        session, principal, request_id, False, payload.remark, request
    )


@router.get("/syllabus/checkpoints")
async def get_syllabus_chapter_checkpoints(
    class_id: uuid.UUID | None = Query(default=None),
    subject_id: uuid.UUID | None = Query(default=None),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return Class Wise Syllabus chapters, B/NB Checking %, and 5-checkpoint states."""
    from app.modules.academics.syllabus_checkpoints import get_syllabus_checkpoints_overview

    school_id = _require_school(principal)
    return await get_syllabus_checkpoints_overview(
        session, principal, school_id, class_id=class_id, subject_id=subject_id
    )


class SyllabusCheckpointSubmitRequest(BaseModel):
    planned_hours: int | None = Field(default=None, ge=1, le=200)
    custom_start_date: date | None = None
    custom_end_date: date | None = None
    read: bool = False
    test: bool = False
    given_back: bool = False
    marks_updating: bool = False


@router.post("/syllabus/{topic_id}/submit-checkpoint")
async def post_syllabus_chapter_checkpoint(
    topic_id: uuid.UUID,
    payload: SyllabusCheckpointSubmitRequest,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Submit a syllabus chapter's 5 completion checkpoints + schedule to Admin."""
    from app.modules.academics.syllabus_checkpoints import submit_syllabus_checkpoint

    school_id = _require_school(principal)
    return await submit_syllabus_checkpoint(
        session,
        principal,
        school_id,
        topic_id,
        planned_hours=payload.planned_hours,
        custom_start_date=payload.custom_start_date,
        custom_end_date=payload.custom_end_date,
        read=payload.read,
        test=payload.test,
        given_back=payload.given_back,
        marks_updating=payload.marks_updating,
    )


@router.patch("/syllabus/{topic_id}", response_model=SyllabusTopicItem)
async def update_syllabus_status(
    topic_id: uuid.UUID,
    payload: SyllabusStatusUpdateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("academics.syllabus.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> SyllabusTopicItem:
    principal, _ = auth
    school_id = _require_school(principal)
    row = (
        await session.execute(
            select(SyllabusTopic).where(
                SyllabusTopic.id == topic_id, SyllabusTopic.school_id == school_id
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise AppError(status_code=404, title="Not Found", detail="Syllabus chapter not found.")

    is_t_scoped, allowed_sec_ids = await _assert_can_edit_class_subject_syllabus(
        session,
        principal,
        school_id,
        row.class_id,
        row.subject_id,
        section_id=payload.section_id,
    )

    has_structure_edit = any(
        v is not None
        for v in (
            payload.semester,
            payload.chapter_number,
            payload.unit_code,
            payload.title,
            payload.description,
        )
    )
    has_timing_edit = (
        payload.planned_hours is not None
        or payload.custom_start_date is not None
        or payload.custom_end_date is not None
        or payload.clear_custom_dates
    )
    if is_t_scoped and has_structure_edit:
        raise AppError(
            status_code=403,
            title="Admin Permission Required",
            detail=(
                "Chapter title and structure are locked for teachers. "
                "Teachers can update chapter weight (planned days), dates, and milestones."
            ),
        )

    if is_t_scoped and not has_timing_edit:
        teacher_result = await _apply_strict_teacher_syllabus_mark(
            session, principal, school_id, row, payload
        )
        if teacher_result is not None:
            return teacher_result

    if payload.semester is not None:
        row.semester = payload.semester
    if payload.chapter_number is not None:
        row.chapter_number = payload.chapter_number
    if payload.unit_code is not None:
        row.unit_code = payload.unit_code.strip()
    if payload.title is not None:
        row.title = payload.title.strip()
    if payload.description is not None:
        row.description = payload.description.strip()
    if payload.planned_hours is not None:
        row.planned_hours = payload.planned_hours

    if payload.clear_custom_dates:
        row.custom_start_date = None
        row.custom_end_date = None
    else:
        next_c_start = (
            payload.custom_start_date
            if payload.custom_start_date is not None
            else row.custom_start_date
        )
        next_c_end = (
            payload.custom_end_date if payload.custom_end_date is not None else row.custom_end_date
        )
        if next_c_start is not None and next_c_end is not None and next_c_end < next_c_start:
            raise AppError(
                status_code=400,
                title="Invalid Chapter Dates",
                detail="Chapter custom end date must be on or after custom start date.",
            )
        if payload.custom_start_date is not None:
            row.custom_start_date = payload.custom_start_date
        if payload.custom_end_date is not None:
            row.custom_end_date = payload.custom_end_date

    has_milestone_fields = any(
        val is not None
        for val in (
            payload.reading_completed,
            payload.notebook_completed,
            payload.test_completed,
            payload.unit_test_completed,
        )
    )
    has_any_milestone_change = has_milestone_fields or payload.completion_status is not None

    def _apply_milestone_update(target: SyllabusTopic | SyllabusTopicSectionProgress) -> None:
        if has_milestone_fields:
            if payload.reading_completed is not None:
                target.reading_completed = payload.reading_completed
            if payload.notebook_completed is not None:
                target.notebook_completed = payload.notebook_completed
            if payload.test_completed is not None:
                target.test_completed = payload.test_completed
            if payload.unit_test_completed is not None:
                target.unit_test_completed = payload.unit_test_completed
        elif payload.completion_status is not None:
            if payload.completion_status == "completed":
                target.reading_completed = True
                target.notebook_completed = True
                target.test_completed = True
                target.unit_test_completed = True
            elif payload.completion_status == "not_started":
                target.reading_completed = False
                target.notebook_completed = False
                target.test_completed = False
                target.unit_test_completed = False

        t_status, _, t_comp, _, _ = _derive_syllabus_milestones(
            reading_completed=bool(target.reading_completed),
            notebook_completed=bool(target.notebook_completed),
            test_completed=bool(target.test_completed),
            unit_test_completed=bool(target.unit_test_completed),
        )
        now_utc = datetime.now(UTC)
        target.completion_status = t_status
        target.completed_at = now_utc if t_comp else None
        target.updated_by_user_id = principal.user.id
        target.updated_at = now_utc

    if payload.section_id is not None:
        sec_obj = (
            await session.execute(
                select(Section).where(
                    Section.school_id == school_id,
                    Section.id == payload.section_id,
                    Section.class_id == row.class_id,
                )
            )
        ).scalar_one_or_none()
        if sec_obj is None:
            raise AppError(
                status_code=400,
                title="Invalid Section",
                detail="Selected section does not belong to this chapter's class.",
            )

        sec_prog = (
            await session.execute(
                select(SyllabusTopicSectionProgress).where(
                    SyllabusTopicSectionProgress.school_id == school_id,
                    SyllabusTopicSectionProgress.topic_id == row.id,
                    SyllabusTopicSectionProgress.section_id == sec_obj.id,
                )
            )
        ).scalar_one_or_none()
        if sec_prog is None:
            base_topic_view = _build_syllabus_topic_item(row)
            sec_prog = SyllabusTopicSectionProgress(
                school_id=school_id,
                topic_id=row.id,
                section_id=sec_obj.id,
                reading_completed=base_topic_view.reading_completed,
                notebook_completed=base_topic_view.notebook_completed,
                test_completed=base_topic_view.test_completed,
                unit_test_completed=base_topic_view.unit_test_completed,
                completion_status=base_topic_view.completion_status,
                completed_at=base_topic_view.completed_at,
                updated_by_user_id=principal.user.id,
                updated_at=datetime.now(UTC),
            )
            session.add(sec_prog)

        if has_any_milestone_change:
            _apply_milestone_update(sec_prog)
        row.updated_by_user_id = principal.user.id
        row.updated_at = datetime.now(UTC)
        await session.flush()
        return _build_syllabus_topic_item(
            row,
            section_prog=sec_prog,
            updater_names={principal.user.id: principal.user.full_name},
        )

    if has_any_milestone_change:
        _apply_milestone_update(row)
        sp_stmt = select(SyllabusTopicSectionProgress).where(
            SyllabusTopicSectionProgress.school_id == school_id,
            SyllabusTopicSectionProgress.topic_id == row.id,
        )
        if is_t_scoped and allowed_sec_ids is not None:
            sp_stmt = sp_stmt.where(SyllabusTopicSectionProgress.section_id.in_(allowed_sec_ids))
        existing_sps = list((await session.execute(sp_stmt)).scalars().all())
        for sp in existing_sps:
            _apply_milestone_update(sp)

    row.updated_by_user_id = principal.user.id
    row.updated_at = datetime.now(UTC)
    await session.flush()
    return _build_syllabus_topic_item(
        row, updater_names={principal.user.id: principal.user.full_name}
    )


@router.delete("/syllabus/{topic_id}")
async def delete_syllabus_topic(
    topic_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("academics.syllabus.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    principal, _ = auth
    school_id = _require_school(principal)
    can_manage_sched, _, _, _, _ = await _resolve_syllabus_scope(session, principal, school_id)
    if not can_manage_sched:
        raise AppError(
            status_code=403,
            title="Admin Permission Required",
            detail="Only School Administrators or Principals can delete syllabus chapters.",
        )
    row = (
        await session.execute(
            select(SyllabusTopic).where(
                SyllabusTopic.id == topic_id, SyllabusTopic.school_id == school_id
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise AppError(status_code=404, title="Not Found", detail="Syllabus chapter not found.")

    title = row.title
    await session.delete(row)
    await session.flush()
    return {"message": f"Deleted chapter '{title}'."}


@router.get("/homework", response_model=list[HomeworkItem])
async def list_homework(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[HomeworkItem]:
    school_id = _require_school(principal)
    stmt = (
        select(Homework, Subject.name, SchoolClass.name, Section.name)
        .join(ClassSubject, ClassSubject.id == Homework.class_subject_id)
        .join(Subject, Subject.id == ClassSubject.subject_id)
        .join(Section, Section.id == ClassSubject.section_id)
        .join(SchoolClass, SchoolClass.id == Section.class_id)
        .where(Homework.school_id == school_id)
    )
    role = principal.user.primary_role
    if role in {"teacher", "class_teacher"}:
        t_prof = await get_teacher_profile(session, school_id, principal.user.id)
        if t_prof is None:
            return []
        stmt = stmt.where(ClassSubject.teacher_id == t_prof.id)
    elif role == "student":
        st_id = await get_student_self_id(session, school_id, principal.user.id)
        if st_id is None:
            return []
        sec_ids = set(
            (
                await session.execute(
                    select(Enrollment.section_id).where(
                        Enrollment.school_id == school_id,
                        Enrollment.student_id == st_id,
                        Enrollment.status == "active",
                    )
                )
            )
            .scalars()
            .all()
        )
        if not sec_ids:
            return []
        stmt = stmt.where(ClassSubject.section_id.in_(sec_ids))
    elif role == "parent":
        c_ids = await get_parent_linked_student_ids(session, school_id, principal.user.id)
        if not c_ids:
            return []
        sec_ids = set(
            (
                await session.execute(
                    select(Enrollment.section_id).where(
                        Enrollment.school_id == school_id,
                        Enrollment.student_id.in_(c_ids),
                        Enrollment.status == "active",
                    )
                )
            )
            .scalars()
            .all()
        )
        if not sec_ids:
            return []
        stmt = stmt.where(ClassSubject.section_id.in_(sec_ids))
    rows = (await session.execute(stmt.order_by(Homework.created_at.desc()).limit(100))).all()
    return [
        HomeworkItem(
            id=hw.id,
            class_subject_id=hw.class_subject_id,
            subject_name=subj,
            section_label=f"{cls_name} - {sec_name}",
            title=hw.title,
            instructions=hw.instructions,
            due_date=hw.due_date,
        )
        for hw, subj, cls_name, sec_name in rows
    ]


@router.post("/homework", response_model=HomeworkItem, status_code=status.HTTP_201_CREATED)
async def create_homework(
    payload: HomeworkCreateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("homework.manage")),
    session: AsyncSession = Depends(get_db),
) -> HomeworkItem:
    from app.modules.academics.homework_whatsapp import post_homework_and_dispatch_whatsapp

    principal, _ = auth
    school_id = _require_school(principal)
    res = await post_homework_and_dispatch_whatsapp(
        session,
        principal,
        school_id,
        class_subject_ids=[payload.class_subject_id],
        title=payload.title,
        instructions=payload.instructions,
        due_date=payload.due_date,
        send_whatsapp=True,
    )
    it = res["items"][0]
    return HomeworkItem(
        id=uuid.UUID(it["id"]),
        class_subject_id=uuid.UUID(it["class_subject_id"]),
        subject_name=it["subject_name"],
        section_label=it["section_label"],
        title=it["title"],
        instructions=it["instructions"],
        due_date=date.fromisoformat(it["due_date"]),
    )


class HomeworkSubjectEntryInput(BaseModel):
    class_subject_id: uuid.UUID
    title: str = Field(min_length=2, max_length=200)
    instructions: str = Field(default="", max_length=4000)
    due_date: date


class HomeworkDispatchRequest(BaseModel):
    entries: list[HomeworkSubjectEntryInput] | None = Field(default=None, max_length=30)
    class_subject_ids: list[uuid.UUID] | None = Field(default=None, max_length=30)
    title: str = Field(default="", max_length=200)
    instructions: str = Field(default="", max_length=4000)
    due_date: date | None = None
    send_whatsapp: bool = True
    override_phone: str | None = Field(default=None, max_length=64)


class HomeworkWhatsAppSettingsUpdate(BaseModel):
    enabled: bool = False
    provider: Literal["meta_cloud", "alots_io", "custom_webhook"] = "meta_cloud"
    meta_phone_number_id: str = Field(default="", max_length=120)
    meta_waba_id: str = Field(default="", max_length=120)
    meta_access_token: str | None = Field(default=None, max_length=1000)
    meta_api_version: str = Field(default="v23.0", max_length=24)
    tpl_incharge_homework: str = Field(default="erp_daily_homework_incharge", max_length=120)
    tpl_teacher_reminder: str = Field(default="erp_homework_teacher_reminder", max_length=120)
    tpl_principal_report: str = Field(default="erp_homework_principal_report", max_length=120)
    tpl_language: str = Field(default="en", max_length=16)
    test_mode_phone: str = Field(default="", max_length=64)
    webhook_url: str = Field(default="", max_length=1000)
    webhook_api_key: str | None = Field(default=None, max_length=1000)
    daily_cutoff_time: str = Field(default="14:30", max_length=10)
    final_deadline_time: str = Field(default="15:30", max_length=10)
    auto_deadline_check_enabled: bool = True
    skip_sundays: bool = True
    admin_whatsapp_phone: str = Field(default="", max_length=64)
    default_country_code: str = Field(default="91", max_length=6)


class HomeworkMissingCheckRequest(BaseModel):
    force: bool = False
    class_subject_id: uuid.UUID | None = None
    target_date: date | None = None


class HomeworkWhatsAppTestRequest(BaseModel):
    to_phone: str | None = Field(default=None, max_length=64)
    message: str | None = Field(default=None, max_length=1000)
    template_name: str | None = Field(default=None, max_length=120)
    template_language: str | None = Field(default=None, max_length=16)


class TeacherPhoneUpdateRequest(BaseModel):
    phone: str = Field(default="", max_length=32)


def _require_admin_role(principal: AuthPrincipal) -> None:
    if not (
        principal.user.is_platform_admin
        or principal.user.primary_role in {"super_admin", "school_admin", "principal"}
    ):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Admin Permission Required",
            detail=(
                "Only School Admin or Super Admin can manage homework cutoff & WhatsApp settings."
            ),
        )


@router.get("/homework/daily-tracker")
async def get_homework_daily_tracker(
    target_date: date | None = Query(default=None),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("homework.view")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.modules.academics.homework_whatsapp import get_daily_homework_dashboard

    principal, _ = auth
    school_id = _require_school(principal)
    return await get_daily_homework_dashboard(session, principal, school_id, target_date)


class HomeworkWorkflowDraftRequest(BaseModel):
    target_date: date | None = None
    class_subject_id: uuid.UUID
    text: str = Field(default="", max_length=4000)
    no_homework: bool = False
    due_date: date | None = None


class HomeworkWorkflowSubmitAllRequest(BaseModel):
    target_date: date | None = None


class HomeworkWorkflowBatchRequest(BaseModel):
    target_date: date | None = None
    items: list[HomeworkWorkflowDraftRequest] = Field(default_factory=list, max_length=50)


class HomeworkWorkflowInchargeSendRequest(BaseModel):
    target_date: date | None = None
    section_id: uuid.UUID
    override_phone: str | None = Field(default=None, max_length=64)
    override_incomplete: bool = False


class HomeworkWorkflowPenaltiesRequest(BaseModel):
    target_date: date | None = None


@router.get("/homework/workflow")
async def get_homework_incharge_workflow(
    target_date: date | None = Query(default=None),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("homework.view")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.modules.academics.homework_incharge_workflow import get_homework_workflow_state

    principal, _ = auth
    school_id = _require_school(principal)
    return await get_homework_workflow_state(session, principal, school_id, target_date)


@router.post("/homework/workflow/save-draft")
async def post_homework_workflow_draft(
    payload: HomeworkWorkflowDraftRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("homework.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.modules.academics.homework_incharge_workflow import save_teacher_homework_draft

    principal, _ = auth
    school_id = _require_school(principal)
    return await save_teacher_homework_draft(
        session,
        principal,
        school_id,
        target_date=payload.target_date,
        class_subject_id=payload.class_subject_id,
        text=payload.text,
        no_homework=payload.no_homework,
        due_date=payload.due_date,
    )


@router.post("/homework/workflow/submit-all")
async def post_homework_workflow_submit_all(
    payload: HomeworkWorkflowSubmitAllRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("homework.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.modules.academics.homework_incharge_workflow import submit_all_teacher_homework

    principal, _ = auth
    school_id = _require_school(principal)
    return await submit_all_teacher_homework(
        session, principal, school_id, target_date=payload.target_date
    )


@router.post("/homework/workflow/save-and-submit")
async def post_homework_workflow_save_and_submit(
    payload: HomeworkWorkflowBatchRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("homework.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.modules.academics.homework_incharge_workflow import (
        save_and_submit_teacher_homework_batch,
    )

    principal, _ = auth
    school_id = _require_school(principal)
    return await save_and_submit_teacher_homework_batch(
        session,
        principal,
        school_id,
        target_date=payload.target_date,
        items=[it.model_dump() for it in payload.items],
    )


async def _require_homework_manage_or_admin(
    principal: AuthPrincipal, session: AsyncSession
) -> None:
    if principal.user.is_platform_admin or principal.user.primary_role in {
        "super_admin",
        "school_admin",
        "principal",
    }:
        return
    access = await compute_effective_access(session, principal.user)
    if not access.has_permission("homework.manage"):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Permission Denied",
            detail="Missing required permission: homework.manage.",
            error_type="https://scholaos.dev/errors/permission-denied",
        )


@router.post("/homework/workflow/incharge-send")
async def post_homework_workflow_incharge_send(
    payload: HomeworkWorkflowInchargeSendRequest,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.modules.academics.homework_incharge_workflow import incharge_send_combined_homework

    await _require_homework_manage_or_admin(principal, session)
    school_id = _require_school(principal)
    return await incharge_send_combined_homework(
        session,
        principal,
        school_id,
        section_id=payload.section_id,
        target_date=payload.target_date,
        override_phone=payload.override_phone,
        override_incomplete=payload.override_incomplete,
    )


@router.post("/homework/workflow/check-penalties")
async def post_homework_workflow_check_penalties(
    payload: HomeworkWorkflowPenaltiesRequest,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.modules.academics.homework_incharge_workflow import apply_missed_homework_penalties

    await _require_homework_manage_or_admin(principal, session)
    school_id = _require_school(principal)
    return await apply_missed_homework_penalties(
        session, principal, school_id, target_date=payload.target_date
    )


@router.post("/homework/dispatch", status_code=status.HTTP_201_CREATED)
async def dispatch_daily_homework(
    payload: HomeworkDispatchRequest,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.modules.academics.homework_whatsapp import post_homework_and_dispatch_whatsapp

    await _require_homework_manage_or_admin(principal, session)
    school_id = _require_school(principal)
    entry_dicts = (
        [
            {
                "class_subject_id": e.class_subject_id,
                "title": e.title,
                "instructions": e.instructions,
                "due_date": e.due_date,
            }
            for e in payload.entries
        ]
        if payload.entries
        else None
    )
    return await post_homework_and_dispatch_whatsapp(
        session,
        principal,
        school_id,
        entries=entry_dicts,
        class_subject_ids=payload.class_subject_ids,
        title=payload.title,
        instructions=payload.instructions,
        due_date=payload.due_date,
        send_whatsapp=payload.send_whatsapp,
        override_phone=payload.override_phone,
    )


@router.delete("/homework/{homework_id}")
async def delete_homework_entry(
    homework_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("homework.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    hw = (
        await session.execute(
            select(Homework).where(Homework.school_id == school_id, Homework.id == homework_id)
        )
    ).scalar_one_or_none()
    if hw is None:
        raise AppError(status_code=404, title="Not Found", detail="Homework entry not found.")
    is_admin = bool(
        principal.user.is_platform_admin
        or principal.user.primary_role in {"super_admin", "school_admin", "principal"}
    )
    if not is_admin and hw.created_by_user_id != principal.user.id:
        raise AppError(
            status_code=403,
            title="Forbidden",
            detail="You may only delete homework entries you posted.",
        )
    await session.delete(hw)
    await session.commit()
    return {"deleted": True, "id": str(homework_id)}


@router.get("/homework/whatsapp-settings")
async def get_homework_whatsapp_settings(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.modules.academics.homework_whatsapp import (
        public_hw_whatsapp_config,
        read_hw_whatsapp_config,
    )
    from app.modules.tenancy.models import SchoolSettings

    _require_admin_role(principal)
    school_id = _require_school(principal)
    s_row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    return public_hw_whatsapp_config(read_hw_whatsapp_config(s_row))


@router.put("/homework/whatsapp-settings")
async def update_homework_whatsapp_settings(
    payload: HomeworkWhatsAppSettingsUpdate,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from sqlalchemy.orm.attributes import flag_modified

    from app.modules.academics.homework_whatsapp import (
        _ensure_school_settings,
        assert_safe_https_endpoint,
        public_hw_whatsapp_config,
        read_hw_whatsapp_config,
        validate_cutoff_hhmm,
    )

    _require_admin_role(principal)
    school_id = _require_school(principal)
    clean_cutoff = validate_cutoff_hhmm(payload.daily_cutoff_time)
    clean_final = validate_cutoff_hhmm(payload.final_deadline_time)
    if clean_final < clean_cutoff:
        raise AppError(
            status_code=422,
            title="Invalid Final Deadline",
            detail="Final deadline time must be at or after the daily homework cutoff time.",
        )
    if payload.webhook_url.strip():
        assert_safe_https_endpoint(payload.webhook_url.strip())

    s_row = await _ensure_school_settings(session, school_id)
    cfg = read_hw_whatsapp_config(s_row)
    cfg["enabled"] = payload.enabled
    cfg["provider"] = payload.provider
    cfg["meta_phone_number_id"] = payload.meta_phone_number_id.strip()
    cfg["meta_waba_id"] = payload.meta_waba_id.strip()
    if payload.meta_access_token is not None and payload.meta_access_token.strip() != "":
        cfg["meta_access_token"] = payload.meta_access_token.strip()
    cfg["meta_api_version"] = payload.meta_api_version.strip() or "v23.0"
    cfg["tpl_incharge_homework"] = (
        payload.tpl_incharge_homework.strip() or "erp_daily_homework_incharge"
    )
    cfg["tpl_teacher_reminder"] = (
        payload.tpl_teacher_reminder.strip() or "erp_homework_teacher_reminder"
    )
    cfg["tpl_principal_report"] = (
        payload.tpl_principal_report.strip() or "erp_homework_principal_report"
    )
    cfg["tpl_language"] = payload.tpl_language.strip() or "en"
    cfg["test_mode_phone"] = payload.test_mode_phone.strip()
    cfg["webhook_url"] = payload.webhook_url.strip()
    if payload.webhook_api_key is not None and payload.webhook_api_key.strip() != "":
        cfg["webhook_api_key"] = payload.webhook_api_key.strip()
    cfg["daily_cutoff_time"] = clean_cutoff
    cfg["final_deadline_time"] = clean_final
    cfg["auto_deadline_check_enabled"] = payload.auto_deadline_check_enabled
    cfg["skip_sundays"] = payload.skip_sundays
    cfg["admin_whatsapp_phone"] = payload.admin_whatsapp_phone.strip()
    cfg["default_country_code"] = (
        "".join(ch for ch in payload.default_country_code if ch.isdigit()) or "91"
    )
    cfg["configured_by_admin"] = True

    nd = dict(s_row.notification_defaults or {})
    nd["homework_whatsapp"] = cfg
    s_row.notification_defaults = nd
    flag_modified(s_row, "notification_defaults")
    await session.commit()
    return public_hw_whatsapp_config(cfg)


@router.get("/homework/whatsapp-status")
async def get_homework_whatsapp_account_status(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.modules.academics.homework_whatsapp import (
        _ensure_school_settings,
        fetch_alots_account_status,
        read_hw_whatsapp_config,
    )

    _require_admin_role(principal)
    school_id = _require_school(principal)
    s_row = await _ensure_school_settings(session, school_id)
    cfg = read_hw_whatsapp_config(s_row)
    return await fetch_alots_account_status(cfg)


@router.post("/homework/whatsapp-test")
async def send_test_homework_whatsapp(
    payload: HomeworkWhatsAppTestRequest,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from sqlalchemy.orm.attributes import flag_modified

    from app.modules.academics.homework_whatsapp import (
        _append_dispatch_log,
        _ensure_school_settings,
        normalize_whatsapp_phone,
        read_hw_whatsapp_config,
        send_whatsapp_batch,
        send_whatsapp_template_batch,
    )
    from app.modules.tenancy.models import School

    _require_admin_role(principal)
    school_id = _require_school(principal)
    s_row = await _ensure_school_settings(session, school_id)
    cfg = read_hw_whatsapp_config(s_row)
    school = (
        await session.execute(select(School).where(School.id == school_id))
    ).scalar_one_or_none()

    raw_target = (
        payload.to_phone or cfg.get("test_mode_phone") or cfg.get("admin_whatsapp_phone") or ""
    ).strip()
    norm_ph = normalize_whatsapp_phone(raw_target, cfg["default_country_code"])
    if not norm_ph:
        raise AppError(
            status_code=422,
            title="Valid Phone Number Required",
            detail="Enter a valid 10-digit or international WhatsApp phone number to test.",
        )

    msg = (
        payload.message
        or f"✅ *{school.name if school else 'School'}*\n"
        "School OS ERP Homework & Missing-Homework WhatsApp integration test successful."
    )
    if (cfg.get("provider") or "") in {"alots_io", "meta_cloud"}:
        tpl_name = (payload.template_name or "homework_related").strip()
        res = await send_whatsapp_template_batch(
            cfg,
            [norm_ph],
            template_name=tpl_name,
            language_code=(payload.template_language or cfg.get("tpl_language") or "en"),
            body_params=["Demo Student (ERP Test)", "Daily Homework"],
            fallback_text=msg,
        )
    else:
        res = await send_whatsapp_batch(cfg, [norm_ph], msg)
    _append_dispatch_log(
        cfg,
        kind="test_message",
        section_label="Admin Verification",
        subject_name="WhatsApp API Test",
        teacher_name=principal.user.full_name,
        batch_res=res,
        preview_text=msg,
    )
    nd = dict(s_row.notification_defaults or {})
    nd["homework_whatsapp"] = cfg
    s_row.notification_defaults = nd
    flag_modified(s_row, "notification_defaults")
    await session.commit()
    return res


@router.post("/homework/check-missing")
async def trigger_missing_homework_check(
    payload: HomeworkMissingCheckRequest,
    principal: AuthPrincipal = Depends(get_current_principal),
) -> dict[str, Any]:
    from app.modules.academics.homework_whatsapp import check_missing_homework_and_alert

    _require_admin_role(principal)
    school_id = _require_school(principal)
    return await check_missing_homework_and_alert(
        school_id,
        force=payload.force,
        only_class_subject_id=payload.class_subject_id,
        target_date=payload.target_date,
        actor_user_id=principal.user.id,
        source_label="manual_admin_check",
    )


@router.patch("/homework/teacher-phone/{staff_id}")
async def update_teacher_whatsapp_phone(
    staff_id: uuid.UUID,
    payload: TeacherPhoneUpdateRequest,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    _require_admin_role(principal)
    school_id = _require_school(principal)
    staff_row = (
        await session.execute(
            select(Staff).where(Staff.school_id == school_id, Staff.id == staff_id)
        )
    ).scalar_one_or_none()
    if staff_row is None:
        raise AppError(status_code=404, title="Not Found", detail="Staff profile not found.")
    staff_row.phone = payload.phone.strip() or None
    await session.commit()
    return {
        "staff_id": str(staff_row.id),
        "full_name": staff_row.full_name,
        "phone": staff_row.phone or "",
    }


@router.get("/materials", response_model=list[LearningMaterialItem])
async def list_learning_materials(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[LearningMaterialItem]:
    school_id = _require_school(principal)
    rows = (
        (
            await session.execute(
                select(LearningMaterial)
                .where(LearningMaterial.school_id == school_id)
                .order_by(LearningMaterial.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    return [
        LearningMaterialItem(
            id=r.id,
            class_subject_id=r.class_subject_id,
            title=r.title,
            material_type=r.material_type,
            resource_url=r.resource_url,
            created_at=r.created_at,
        )
        for r in rows
    ]


@router.post("/materials", response_model=LearningMaterialItem, status_code=status.HTTP_201_CREATED)
async def create_learning_material(
    payload: LearningMaterialCreateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("materials.upload")),
    session: AsyncSession = Depends(get_db),
) -> LearningMaterialItem:
    principal, _ = auth
    school_id = _require_school(principal)
    row = LearningMaterial(
        school_id=school_id,
        class_subject_id=payload.class_subject_id,
        title=payload.title.strip(),
        material_type=payload.material_type,
        resource_url=payload.resource_url,
        uploaded_by_user_id=principal.user.id,
    )
    session.add(row)
    await session.flush()
    return LearningMaterialItem(
        id=row.id,
        class_subject_id=row.class_subject_id,
        title=row.title,
        material_type=row.material_type,
        resource_url=row.resource_url,
        created_at=row.created_at,
    )


async def _save_custom_field_values(
    session: AsyncSession,
    school_id: uuid.UUID,
    entity_type: str,
    entity_id: uuid.UUID,
    values: dict[str, str],
) -> None:
    if not values:
        return
    defs = (
        (
            await session.execute(
                select(ProfileFieldDefinition).where(
                    ProfileFieldDefinition.school_id == school_id,
                    ProfileFieldDefinition.entity_type == entity_type,
                    ProfileFieldDefinition.field_key.in_(list(values.keys())),
                )
            )
        )
        .scalars()
        .all()
    )
    def_by_key = {d.field_key: d for d in defs}
    for key, val in values.items():
        field_def = def_by_key.get(key)
        if field_def is None:
            continue
        existing = (
            await session.execute(
                select(ProfileFieldValue).where(
                    ProfileFieldValue.school_id == school_id,
                    ProfileFieldValue.field_id == field_def.id,
                    ProfileFieldValue.entity_id == entity_id,
                )
            )
        ).scalar_one_or_none()
        if existing is None:
            session.add(
                ProfileFieldValue(
                    school_id=school_id,
                    field_id=field_def.id,
                    entity_type=entity_type,
                    entity_id=entity_id,
                    value_text=str(val),
                )
            )
        else:
            existing.value_text = str(val)
    await session.flush()


DEFAULT_DESIGNATIONS = (
    ("PGT Teacher", "teacher"),
    ("PRT Teacher", "teacher"),
    ("TGT Teacher", "teacher"),
    ("Clerk", "non_teacher"),
)


@router.get("/designations", response_model=list[DesignationItem])
async def list_designations(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[DesignationItem]:
    school_id = _require_school(principal)
    rows = (
        (
            await session.execute(
                select(Designation)
                .where(Designation.school_id == school_id)
                .order_by(Designation.category, Designation.name)
            )
        )
        .scalars()
        .all()
    )
    if not rows:
        created = [
            Designation(school_id=school_id, name=name, category=cat)
            for name, cat in DEFAULT_DESIGNATIONS
        ]
        session.add_all(created)
        await session.flush()
        rows = created

    counts_raw = (
        await session.execute(
            select(Staff.designation_id, func.count(Staff.id))
            .where(Staff.school_id == school_id, Staff.designation_id.is_not(None))
            .group_by(Staff.designation_id)
        )
    ).all()
    counts = {row[0]: int(row[1]) for row in counts_raw}
    return [
        DesignationItem(
            id=d.id,
            name=d.name,
            category=d.category,
            is_active=d.is_active,
            staff_count=counts.get(d.id, 0),
        )
        for d in rows
    ]


@router.post("/designations", response_model=DesignationItem, status_code=status.HTTP_201_CREATED)
async def create_designation(
    payload: DesignationCreateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("staff.manage")),
    session: AsyncSession = Depends(get_db),
) -> DesignationItem:
    principal, _ = auth
    school_id = _require_school(principal)
    existing = (
        await session.execute(
            select(Designation).where(
                Designation.school_id == school_id,
                Designation.name.ilike(payload.name.strip()),
                Designation.category == payload.category,
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        raise AppError(
            status_code=409,
            title="Duplicate Designation",
            detail="A designation with this name already exists in this category.",
        )
    des = Designation(
        school_id=school_id,
        name=payload.name.strip(),
        category=payload.category,
    )
    session.add(des)
    await session.flush()
    return DesignationItem(
        id=des.id, name=des.name, category=des.category, is_active=des.is_active, staff_count=0
    )


@router.delete("/designations/{designation_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_designation(
    designation_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("staff.manage")),
    session: AsyncSession = Depends(get_db),
) -> None:
    principal, _ = auth
    school_id = _require_school(principal)
    des = (
        await session.execute(
            select(Designation).where(
                Designation.school_id == school_id, Designation.id == designation_id
            )
        )
    ).scalar_one_or_none()
    if des is None:
        raise AppError(status_code=404, title="Not Found", detail="Designation not found.")

    assigned_count = (
        await session.execute(
            select(func.count(Staff.id)).where(
                Staff.school_id == school_id,
                Staff.designation_id == designation_id,
                Staff.employment_status == "active",
            )
        )
    ).scalar_one()
    if assigned_count > 0:
        raise AppError(
            status_code=409,
            title="Designation In Use",
            detail=(
                f"Cannot delete '{des.name}' while {assigned_count} active staff member(s) "
                "are assigned to it. Reassign them first."
            ),
        )
    await session.delete(des)
    await session.flush()


@router.get("/profile-fields", response_model=list[ProfileFieldItem])
async def list_profile_fields(
    entity_type: str | None = Query(default=None),
    include_archived: bool = Query(default=False),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[ProfileFieldItem]:
    school_id = _require_school(principal)
    q = select(ProfileFieldDefinition).where(ProfileFieldDefinition.school_id == school_id)
    if entity_type in {"teacher", "student"}:
        q = q.where(ProfileFieldDefinition.entity_type == entity_type)
    if not include_archived:
        q = q.where(ProfileFieldDefinition.is_archived.is_(False))
    rows = (
        (
            await session.execute(
                q.order_by(ProfileFieldDefinition.display_order, ProfileFieldDefinition.created_at)
            )
        )
        .scalars()
        .all()
    )
    return [
        ProfileFieldItem(
            id=f.id,
            entity_type=f.entity_type,
            field_key=f.field_key,
            label=f.label,
            field_type=f.field_type,
            options=f.options_json,
            display_order=f.display_order,
            is_required=f.is_required,
            is_visible=f.is_visible,
            is_archived=f.is_archived,
        )
        for f in rows
    ]


@router.post(
    "/profile-fields",
    response_model=ProfileFieldItem,
    status_code=status.HTTP_201_CREATED,
)
async def create_profile_field(
    payload: ProfileFieldCreateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("settings.manage")),
    session: AsyncSession = Depends(get_db),
) -> ProfileFieldItem:
    principal, _ = auth
    school_id = _require_school(principal)
    import re

    raw_key = payload.field_key or payload.label
    norm_key = re.sub(r"[^a-z0-9]+", "_", raw_key.strip().lower()).strip("_")[:56]
    if not norm_key:
        norm_key = f"field_{uuid.uuid4().hex[:8]}"

    dup = (
        await session.execute(
            select(ProfileFieldDefinition).where(
                ProfileFieldDefinition.school_id == school_id,
                ProfileFieldDefinition.entity_type == payload.entity_type,
                ProfileFieldDefinition.field_key == norm_key,
            )
        )
    ).scalar_one_or_none()
    if dup is not None:
        norm_key = f"{norm_key}_{uuid.uuid4().hex[:4]}"

    row = ProfileFieldDefinition(
        school_id=school_id,
        entity_type=payload.entity_type,
        field_key=norm_key,
        label=payload.label.strip(),
        field_type=payload.field_type,
        options_json=payload.options,
        display_order=payload.display_order,
        is_required=payload.is_required,
        is_visible=payload.is_visible,
    )
    session.add(row)
    await session.flush()
    return ProfileFieldItem(
        id=row.id,
        entity_type=row.entity_type,
        field_key=row.field_key,
        label=row.label,
        field_type=row.field_type,
        options=row.options_json,
        display_order=row.display_order,
        is_required=row.is_required,
        is_visible=row.is_visible,
        is_archived=row.is_archived,
    )


@router.patch("/profile-fields/{field_id}", response_model=ProfileFieldItem)
async def update_profile_field(
    field_id: uuid.UUID,
    payload: ProfileFieldUpdateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("settings.manage")),
    session: AsyncSession = Depends(get_db),
) -> ProfileFieldItem:
    principal, _ = auth
    school_id = _require_school(principal)
    row = (
        await session.execute(
            select(ProfileFieldDefinition).where(
                ProfileFieldDefinition.school_id == school_id,
                ProfileFieldDefinition.id == field_id,
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise AppError(status_code=404, title="Not Found", detail="Profile field not found.")
    if payload.label is not None:
        row.label = payload.label.strip()
    if payload.field_type is not None:
        row.field_type = payload.field_type
    if payload.options is not None:
        row.options_json = payload.options
    if payload.display_order is not None:
        row.display_order = payload.display_order
    if payload.is_required is not None:
        row.is_required = payload.is_required
    if payload.is_visible is not None:
        row.is_visible = payload.is_visible
    if payload.is_archived is not None:
        row.is_archived = payload.is_archived
    await session.flush()
    return ProfileFieldItem(
        id=row.id,
        entity_type=row.entity_type,
        field_key=row.field_key,
        label=row.label,
        field_type=row.field_type,
        options=row.options_json,
        display_order=row.display_order,
        is_required=row.is_required,
        is_visible=row.is_visible,
        is_archived=row.is_archived,
    )


@router.delete("/profile-fields/{field_id}", status_code=status.HTTP_204_NO_CONTENT)
async def archive_or_delete_profile_field(
    field_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("settings.manage")),
    session: AsyncSession = Depends(get_db),
) -> None:
    """Archive profile field safely to preserve existing student/teacher data."""
    principal, _ = auth
    school_id = _require_school(principal)
    row = (
        await session.execute(
            select(ProfileFieldDefinition).where(
                ProfileFieldDefinition.school_id == school_id,
                ProfileFieldDefinition.id == field_id,
            )
        )
    ).scalar_one_or_none()
    if row is None:
        raise AppError(status_code=404, title="Not Found", detail="Profile field not found.")
    row.is_archived = True
    row.is_visible = False
    await session.flush()


@router.patch("/staff/{staff_id}", response_model=StaffItem)
async def update_staff(
    staff_id: uuid.UUID,
    payload: StaffUpdateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("staff.manage")),
    session: AsyncSession = Depends(get_db),
) -> StaffItem:
    principal, _ = auth
    school_id = _require_school(principal)
    st = (
        await session.execute(
            select(Staff).where(Staff.school_id == school_id, Staff.id == staff_id)
        )
    ).scalar_one_or_none()
    if st is None:
        raise AppError(status_code=404, title="Not Found", detail="Staff member not found.")

    if payload.employee_code is not None and payload.employee_code.strip() != st.employee_code:
        new_code = payload.employee_code.strip()
        dup = (
            await session.execute(
                select(Staff.id).where(
                    Staff.school_id == school_id,
                    Staff.employee_code == new_code,
                    Staff.id != st.id,
                )
            )
        ).scalar_one_or_none()
        if dup is not None:
            raise AppError(
                status_code=409,
                title="Conflict",
                detail=f"Employee code '{new_code}' is already in use.",
            )
        st.employee_code = new_code
    if payload.full_name is not None:
        st.full_name = payload.full_name.strip()
    if payload.department is not None:
        st.department = payload.department.strip()
    if payload.joining_date is not None:
        st.joining_date = payload.joining_date
    if payload.designation_id is not None:
        des = (
            await session.execute(
                select(Designation).where(
                    Designation.school_id == school_id, Designation.id == payload.designation_id
                )
            )
        ).scalar_one_or_none()
        if des is None:
            raise AppError(status_code=404, title="Not Found", detail="Designation not found.")
        st.designation_id = des.id
        st.designation = des.name
    elif payload.designation is not None:
        st.designation = payload.designation.strip()
    if payload.phone is not None:
        st.phone = payload.phone
    if payload.gender is not None:
        st.gender = payload.gender
    if payload.state is not None:
        st.state = payload.state
    if payload.city is not None:
        st.city = payload.city
    if payload.address is not None:
        st.address = payload.address
    if payload.category is not None:
        st.category = payload.category
    if payload.financial_status is not None:
        st.financial_status = payload.financial_status
    if payload.employment_status is not None:
        st.employment_status = payload.employment_status
    if payload.base_salary is not None:
        st.base_salary = payload.base_salary

    t = (
        await session.execute(
            select(Teacher).where(Teacher.school_id == school_id, Teacher.staff_id == st.id)
        )
    ).scalar_one_or_none()
    if t is not None:
        if payload.qualification is not None:
            t.qualification = payload.qualification
        if payload.specialization is not None:
            t.specialization = payload.specialization

    if payload.custom_fields:
        await _save_custom_field_values(session, school_id, "teacher", st.id, payload.custom_fields)
    await session.flush()

    from app.modules.auth.models import User

    u_email = None
    if st.user_id:
        u_email = (
            await session.execute(select(User.email).where(User.id == st.user_id))
        ).scalar_one_or_none()
    des_cat = None
    if st.designation_id:
        des_cat = (
            await session.execute(
                select(Designation.category).where(Designation.id == st.designation_id)
            )
        ).scalar_one_or_none()
    incharge_by_teacher = (
        await load_teacher_incharge_labels(session, school_id) if t is not None else {}
    )
    return StaffItem(
        id=st.id,
        user_id=st.user_id,
        teacher_id=t.id if t else None,
        employee_code=st.employee_code,
        full_name=st.full_name,
        email=u_email,
        department=st.department,
        designation=st.designation,
        designation_id=st.designation_id,
        designation_category=des_cat,
        phone=st.phone,
        gender=st.gender,
        state=st.state,
        city=st.city,
        address=st.address,
        category=st.category,
        financial_status=st.financial_status,
        qualification=t.qualification if t else None,
        specialization=t.specialization if t else None,
        class_incharge=incharge_by_teacher.get(t.id) if t else None,
        joining_date=st.joining_date,
        employment_status=st.employment_status,
        base_salary=str(st.base_salary),
    )


class StaffCategoryMoveRequest(BaseModel):
    target_category: Literal["teacher", "non_teacher"]


@router.post("/staff/{staff_id}/category")
async def move_staff_category(
    staff_id: uuid.UUID,
    payload: StaffCategoryMoveRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("staff.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Move a staff member between Teaching and Non-Teaching without deleting their account."""
    principal, _ = auth
    school_id = _require_school(principal)
    st = (
        await session.execute(
            select(Staff).where(Staff.school_id == school_id, Staff.id == staff_id)
        )
    ).scalar_one_or_none()
    if st is None:
        raise AppError(status_code=404, title="Not Found", detail="Staff member not found.")

    teacher = (
        await session.execute(
            select(Teacher).where(Teacher.school_id == school_id, Teacher.staff_id == st.id)
        )
    ).scalar_one_or_none()

    if payload.target_category == "non_teacher":
        if teacher is not None:
            cs_count = int(
                (
                    await session.execute(
                        select(func.count())
                        .select_from(ClassSubject)
                        .where(
                            ClassSubject.school_id == school_id,
                            ClassSubject.teacher_id == teacher.id,
                        )
                    )
                ).scalar_one()
            )
            if cs_count > 0:
                raise AppError(
                    status_code=409,
                    title="Subjects Still Assigned",
                    detail=(
                        f"{st.full_name} still has {cs_count} assigned class subject(s). "
                        "Reassign or remove those subjects before moving to Non-Teaching."
                    ),
                )
            # Safely unlink composite-FK SET NULL references so school_id stays intact
            await session.execute(
                update(Section)
                .where(Section.school_id == school_id, Section.class_teacher_id == teacher.id)
                .values(class_teacher_id=None)
            )
            from app.modules.examinations.models import Assessment

            await session.execute(
                update(Assessment)
                .where(
                    Assessment.school_id == school_id,
                    Assessment.assigned_teacher_id == teacher.id,
                )
                .values(assigned_teacher_id=None)
            )
            await session.delete(teacher)

        nt_desig = (
            await session.execute(
                select(Designation)
                .where(
                    Designation.school_id == school_id,
                    Designation.category == "non_teacher",
                )
                .order_by(Designation.name.asc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if nt_desig is not None:
            st.designation_id = nt_desig.id
            st.designation = nt_desig.name
        else:
            st.designation_id = None
            st.designation = "Non-Teaching Staff"

    else:
        # Move to Teaching
        if st.user_id is None:
            raise AppError(
                status_code=400,
                title="Login Account Required",
                detail=(
                    f"{st.full_name} does not have a linked user login account yet. "
                    "Create or link a user login before moving to Teaching."
                ),
            )
        if teacher is None:
            session.add(
                Teacher(
                    school_id=school_id,
                    staff_id=st.id,
                    user_id=st.user_id,
                    qualification="",
                )
            )
        t_desig = (
            await session.execute(
                select(Designation)
                .where(
                    Designation.school_id == school_id,
                    Designation.category == "teacher",
                )
                .order_by(Designation.name.asc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if t_desig is not None:
            st.designation_id = t_desig.id
            st.designation = t_desig.name
        else:
            st.designation_id = None
            st.designation = "Teacher"

    await session.flush()
    await record_audit_event(
        session,
        actor=principal.user,
        action="staff.category.change",
        resource_type="staff",
        resource_id=str(st.id),
        school_id=school_id,
        after_state={
            "full_name": st.full_name,
            "target_category": payload.target_category,
            "designation": st.designation,
        },
        request=request,
    )
    await session.commit()
    return {
        "staff_id": str(st.id),
        "full_name": st.full_name,
        "target_category": payload.target_category,
        "designation": st.designation,
    }


@router.delete("/staff/{staff_id}")
async def delete_staff(
    staff_id: uuid.UUID,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("staff.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    """Permanently delete a staff/teacher profile and revoke/remove non-admin linked user login."""
    from app.modules.auth.models import User
    from app.modules.auth.service import revoke_all_sessions

    principal, _ = auth
    school_id = _require_school(principal)
    st = (
        await session.execute(
            select(Staff).where(Staff.school_id == school_id, Staff.id == staff_id)
        )
    ).scalar_one_or_none()
    if st is None:
        raise AppError(status_code=404, title="Not Found", detail="Staff member not found.")

    if st.user_id is not None and st.user_id == principal.user.id:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="Invalid Operation",
            detail="You cannot delete the staff profile linked to your own active account.",
        )

    before = {
        "employee_code": st.employee_code,
        "full_name": st.full_name,
        "designation": st.designation,
        "department": st.department,
    }
    linked_uid = st.user_id

    await session.execute(
        delete(ProfileFieldValue).where(
            ProfileFieldValue.school_id == school_id,
            ProfileFieldValue.entity_type == "teacher",
            ProfileFieldValue.entity_id == st.id,
        )
    )
    await session.delete(st)
    await session.flush()

    if linked_uid is not None:
        u_row = (
            await session.execute(
                select(User).where(
                    User.id == linked_uid,
                    User.school_id == school_id,
                    User.is_platform_admin.is_(False),
                )
            )
        ).scalar_one_or_none()
        if u_row is not None and u_row.primary_role not in {"school_admin", "super_admin"}:
            await revoke_all_sessions(
                session,
                user_id=u_row.id,
                reason="staff_deleted",
                revoked_by=principal.user.id,
            )
            await session.delete(u_row)

    await record_audit_event(
        session,
        actor=principal.user,
        action="academics.staff.delete",
        resource_type="staff",
        resource_id=staff_id,
        school_id=school_id,
        before_state=before,
        after_state={"deleted": True},
        request=request,
    )
    await session.commit()
    return {"message": f"Deleted staff member {before['full_name']} ({before['employee_code']})."}


class StaffCsvImportRequest(BaseModel):
    csv_text: str | None = None
    content: str | None = None
    xlsx_base64: str | None = None
    file_format: Literal["csv", "xlsx", "json"] = "csv"
    mode: Literal["upsert", "create_only"] | None = None
    staff_category: Literal["teacher", "non_teacher"] | None = None
    dry_run: bool = False
    overwrite_blanks: bool = False
    academic_session_id: uuid.UUID | None = None


@router.post("/staff/import-csv")
async def import_staff_csv(
    payload: StaffCsvImportRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("staff.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Bulk add & update teachers/staff from Excel (.xlsx), CSV, or JSON sheets."""
    principal, _ = auth
    school_id = _require_school(principal)

    fmt = payload.file_format
    raw_content = payload.content
    if payload.xlsx_base64:
        fmt = "xlsx"
        raw_content = payload.xlsx_base64
    elif raw_content is None and payload.csv_text is not None:
        raw_content = payload.csv_text

    if not raw_content or len(raw_content.strip()) < 3:
        raise AppError(
            status_code=422,
            title="Validation Error",
            detail="Provide non-empty csv_text, xlsx_base64, or content.",
        )

    try:
        raw_rows = parse_legacy_payload(fmt, raw_content)
    except Exception as exc:
        raise AppError(
            status_code=422,
            title="Import Parse Error",
            detail=f"Unable to parse {fmt.upper()} staff/teacher sheet: {exc}",
        ) from exc

    summary = await bulk_import_or_update_staff(
        session,
        school_id=school_id,
        actor_user_id=principal.user.id,
        raw_rows=raw_rows,
        mode=payload.mode,
        staff_category=payload.staff_category,
        dry_run=payload.dry_run,
        overwrite_blanks=payload.overwrite_blanks,
        academic_session_id=payload.academic_session_id,
    )

    if not payload.dry_run:
        await record_audit_event(
            session,
            actor=principal.user,
            action="academics.staff.bulk_import",
            resource_type="staff",
            resource_id=None,
            school_id=school_id,
            after_state={
                "file_format": fmt,
                "mode": summary["mode"],
                "created_count": summary["created_count"],
                "updated_count": summary["updated_count"],
                "error_count": summary["error_count"],
            },
            request=request,
        )
        await session.commit()

    return summary


class BulkPromoteRequest(BaseModel):
    student_ids: list[uuid.UUID] = Field(min_length=1)
    academic_session_id: uuid.UUID
    target_section_id: uuid.UUID


@router.post("/students/promote")
async def bulk_promote_students(
    payload: BulkPromoteRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("students.update")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    promoted = 0
    for sid in payload.student_ids:
        existing = (
            await session.execute(
                select(Enrollment).where(
                    Enrollment.school_id == school_id,
                    Enrollment.academic_session_id == payload.academic_session_id,
                    Enrollment.student_id == sid,
                )
            )
        ).scalar_one_or_none()
        if existing is None:
            session.add(
                Enrollment(
                    school_id=school_id,
                    academic_session_id=payload.academic_session_id,
                    student_id=sid,
                    section_id=payload.target_section_id,
                    status="active",
                )
            )
        else:
            existing.section_id = payload.target_section_id
            existing.status = "active"
        promoted += 1
    await session.flush()
    return {"promoted_count": promoted}


@router.get("/me/profile")
async def get_my_profile(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return full structured profile for the currently logged-in Teacher, Student, or Staff."""
    school_id = _require_school(principal)
    user = principal.user
    school_name = user.school.name if user.school else "School"

    # Load dynamic profile field definitions
    entity_type = "student" if user.primary_role == "student" else "teacher"
    field_defs = (
        (
            await session.execute(
                select(ProfileFieldDefinition)
                .where(
                    ProfileFieldDefinition.school_id == school_id,
                    ProfileFieldDefinition.entity_type == entity_type,
                    ProfileFieldDefinition.is_archived.is_(False),
                    ProfileFieldDefinition.is_visible.is_(True),
                )
                .order_by(ProfileFieldDefinition.display_order, ProfileFieldDefinition.created_at)
            )
        )
        .scalars()
        .all()
    )

    if user.primary_role == "student":
        st = (
            await session.execute(
                select(Student).where(Student.school_id == school_id, Student.user_id == user.id)
            )
        ).scalar_one_or_none()
        if st is None:
            return {
                "role": user.primary_role,
                "school_name": school_name,
                "user": {"id": str(user.id), "full_name": user.full_name, "email": user.email},
                "student": None,
                "custom_fields": [],
            }
        enr = (
            await session.execute(
                select(Enrollment, Section, SchoolClass)
                .join(Section, Section.id == Enrollment.section_id)
                .join(SchoolClass, SchoolClass.id == Section.class_id)
                .where(Enrollment.school_id == school_id, Enrollment.student_id == st.id)
                .order_by(Enrollment.created_at.desc())
            )
        ).first()
        class_name = enr[2].name if enr else None
        section_name = enr[1].name if enr else None
        incharge_name = None
        if enr and enr[1].class_teacher_id:
            incharge_name = (
                await session.execute(
                    select(Staff.full_name)
                    .join(Teacher, Teacher.staff_id == Staff.id)
                    .where(Teacher.id == enr[1].class_teacher_id)
                )
            ).scalar_one_or_none()

        from app.modules.finance.models import Invoice

        invs = (
            (
                await session.execute(
                    select(Invoice).where(
                        Invoice.school_id == school_id, Invoice.student_id == st.id
                    )
                )
            )
            .scalars()
            .all()
        )
        total_fees = sum((i.net_amount for i in invs), Decimal("0.00"))
        fees_paid = sum((i.paid_amount for i in invs), Decimal("0.00"))

        vals = (
            (
                await session.execute(
                    select(ProfileFieldValue).where(
                        ProfileFieldValue.school_id == school_id,
                        ProfileFieldValue.entity_id == st.id,
                    )
                )
            )
            .scalars()
            .all()
        )
        val_map = {v.field_id: v.value_text for v in vals}

        return {
            "role": user.primary_role,
            "school_name": school_name,
            "user": {"id": str(user.id), "full_name": user.full_name, "email": user.email},
            "student": {
                "id": str(st.id),
                "admission_no": st.admission_no,
                "full_name": st.full_name,
                "father_name": st.father_name,
                "phone": st.phone or st.guardian_emergency_phone,
                "state": st.state,
                "city": st.city,
                "address": st.address,
                "category": st.category,
                "date_of_birth": st.date_of_birth.isoformat() if st.date_of_birth else None,
                "gender": st.gender,
                "admission_date": st.admission_date.isoformat(),
                "class_name": class_name,
                "section_name": section_name,
                "roll_number": enr[0].roll_number if enr else None,
                "class_incharge": incharge_name,
                "total_fees": str(total_fees),
                "fees_paid": str(fees_paid),
                "pending_fees": str(total_fees - fees_paid),
            },
            "custom_fields": [
                {
                    "id": str(f.id),
                    "field_key": f.field_key,
                    "label": f.label,
                    "field_type": f.field_type,
                    "value": val_map.get(f.id),
                }
                for f in field_defs
            ],
        }

    # Teacher / Staff / Admin profile
    st_row = (
        await session.execute(
            select(Staff, Teacher, Designation)
            .select_from(Staff)
            .outerjoin(Teacher, Teacher.staff_id == Staff.id)
            .outerjoin(Designation, Designation.id == Staff.designation_id)
            .where(Staff.school_id == school_id, Staff.user_id == user.id)
        )
    ).first()
    if st_row is None:
        return {
            "role": user.primary_role,
            "school_name": school_name,
            "user": {"id": str(user.id), "full_name": user.full_name, "email": user.email},
            "staff": None,
            "custom_fields": [],
        }
    staff_obj, teacher_obj, des_obj = st_row
    classes_taught: list[str] = []
    subjects_taught: list[str] = []
    incharge_of: list[str] = []
    if teacher_obj is not None:
        alloc_rows = (
            await session.execute(
                select(SchoolClass.name, Section.name, Subject.name)
                .select_from(ClassSubject)
                .join(Section, Section.id == ClassSubject.section_id)
                .join(SchoolClass, SchoolClass.id == Section.class_id)
                .join(Subject, Subject.id == ClassSubject.subject_id)
                .where(
                    ClassSubject.school_id == school_id,
                    ClassSubject.teacher_id == teacher_obj.id,
                )
            )
        ).all()
        classes_taught_set = {f"{c} - {s}" for c, s, _ in alloc_rows}
        subjects_taught_set = {sub for _, _, sub in alloc_rows}
        incharge_rows = (
            await session.execute(
                select(SchoolClass.name, Section.name)
                .join(SchoolClass, SchoolClass.id == Section.class_id)
                .where(
                    Section.school_id == school_id,
                    Section.class_teacher_id == teacher_obj.id,
                )
            )
        ).all()
        incharge_of = [f"{c} - {s}" for c, s in incharge_rows]
        spec_raw = (teacher_obj.specialization or "").strip()
        if spec_raw:
            school_subjs = (
                (await session.execute(select(Subject).where(Subject.school_id == school_id)))
                .scalars()
                .all()
            )
            matched_subjs = [
                sub.name
                for sub in school_subjs
                if _subject_matches_specialization(sub.name, sub.code, spec_raw)
            ]
            if matched_subjs:
                subjects_taught_set.update(matched_subjs)
            else:
                subjects_taught_set.update(p.strip() for p in spec_raw.split(",") if p.strip())
            if incharge_of:
                classes_taught_set.update(incharge_of)
        classes_taught = sorted(classes_taught_set)
        subjects_taught = sorted(subjects_taught_set)

    vals = (
        (
            await session.execute(
                select(ProfileFieldValue).where(
                    ProfileFieldValue.school_id == school_id,
                    ProfileFieldValue.entity_id == staff_obj.id,
                )
            )
        )
        .scalars()
        .all()
    )
    val_map = {v.field_id: v.value_text for v in vals}

    return {
        "role": user.primary_role,
        "school_name": school_name,
        "user": {"id": str(user.id), "full_name": user.full_name, "email": user.email},
        "staff": {
            "id": str(staff_obj.id),
            "teacher_id": str(teacher_obj.id) if teacher_obj else None,
            "employee_code": staff_obj.employee_code,
            "full_name": staff_obj.full_name,
            "email": user.email,
            "phone": staff_obj.phone,
            "gender": staff_obj.gender,
            "state": staff_obj.state,
            "city": staff_obj.city,
            "address": staff_obj.address,
            "category": staff_obj.category,
            "financial_status": staff_obj.financial_status,
            "department": staff_obj.department,
            "designation": des_obj.name if des_obj else staff_obj.designation,
            "designation_id": str(staff_obj.designation_id) if staff_obj.designation_id else None,
            "qualification": teacher_obj.qualification if teacher_obj else None,
            "specialization": teacher_obj.specialization if teacher_obj else None,
            "classes_taught": classes_taught,
            "subjects_taught": subjects_taught,
            "class_incharge": incharge_of,
            "joining_date": staff_obj.joining_date.isoformat(),
            "employment_status": staff_obj.employment_status,
        },
        "custom_fields": [
            {
                "id": str(f.id),
                "field_key": f.field_key,
                "label": f.label,
                "field_type": f.field_type,
                "value": val_map.get(f.id),
            }
            for f in field_defs
        ],
    }


@router.get("/behaviour/overview")
async def get_student_behaviour_overview(
    class_id: uuid.UUID | None = Query(default=None),
    section_id: uuid.UUID | None = Query(default=None),
    student_id: uuid.UUID | None = Query(default=None),
    category: str | None = Query(default=None),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school_id = _require_school(principal)
    access = await compute_effective_access(session, principal.user)
    return await get_behaviour_overview_data(
        session=session,
        principal=principal,
        access=access,
        school_id=school_id,
        class_id=class_id,
        section_id=section_id,
        student_id=student_id,
        category=category,
    )


@router.post("/behaviour", status_code=status.HTTP_201_CREATED)
async def create_student_behaviour_record(
    payload: BehaviourCreateRequest,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school_id = _require_school(principal)
    access = await compute_effective_access(session, principal.user)
    created = await create_behaviour_entry(
        session=session,
        principal=principal,
        access=access,
        school_id=school_id,
        payload=payload,
    )
    await record_audit_event(
        session,
        action="academics.behaviour.record",
        resource_type="student_behaviour",
        resource_id=created["id"],
        actor=principal.user,
        school_id=school_id,
        after_state=created,
        request=request,
    )
    return created


@router.post("/behaviour/batch", status_code=status.HTTP_201_CREATED)
async def batch_create_student_behaviour_records(
    payload: BehaviourBatchCreateRequest,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school_id = _require_school(principal)
    access = await compute_effective_access(session, principal.user)
    res = await batch_create_behaviour_entries(
        session=session,
        principal=principal,
        access=access,
        school_id=school_id,
        payload=payload,
    )
    await record_audit_event(
        session,
        action="academics.behaviour.batch_record",
        resource_type="student_behaviour",
        resource_id=str(payload.section_id),
        actor=principal.user,
        school_id=school_id,
        after_state=res,
        request=request,
    )
    return res


@router.delete("/behaviour/{record_id}")
async def delete_student_behaviour_record(
    record_id: uuid.UUID,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school_id = _require_school(principal)
    access = await compute_effective_access(session, principal.user)
    res = await delete_behaviour_entry(
        session=session,
        principal=principal,
        access=access,
        school_id=school_id,
        record_id=record_id,
    )
    await record_audit_event(
        session,
        action="academics.behaviour.delete",
        resource_type="student_behaviour",
        resource_id=str(record_id),
        actor=principal.user,
        school_id=school_id,
        after_state=res,
        request=request,
    )
    return res


@router.get("/teacher-adjustments")
async def get_teacher_adjustments(
    date_str: str = Query(
        default_factory=lambda: date.today().isoformat(),
        alias="date",
        pattern=r"^\d{4}-\d{2}-\d{2}$",
    ),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("academics.timetables.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return absent teachers, uncovered timetable periods with free teachers, and adjustments."""
    principal, _ = auth
    school_id = _require_school(principal)
    return await get_teacher_adjustments_board(session, school_id=school_id, date_str=date_str)


@router.get("/teacher-adjustments/free-teachers")
async def get_free_teachers_endpoint(
    date_str: str = Query(alias="date", pattern=r"^\d{4}-\d{2}-\d{2}$"),
    start_time: str = Query(pattern=r"^\d{2}:\d{2}$"),
    end_time: str = Query(pattern=r"^\d{2}:\d{2}$"),
    exclude_teacher_id: str | None = Query(default=None),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("academics.timetables.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return free and busy teachers for a specific date and period time window."""
    principal, _ = auth
    school_id = _require_school(principal)
    return await find_free_teachers_for_window(
        session,
        school_id=school_id,
        date_str=date_str,
        start_time_str=start_time,
        end_time_str=end_time,
        exclude_teacher_id=exclude_teacher_id,
    )


@router.post("/teacher-adjustments", status_code=status.HTTP_201_CREATED)
async def create_teacher_adjustment_endpoint(
    payload: TeacherAdjustmentCreateRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("academics.timetables.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Assign a free teacher as substitute for an absent teacher's period."""
    principal, _ = auth
    school_id = _require_school(principal)
    actor_name = principal.user.full_name or principal.user.email
    record = await create_or_update_adjustment(
        session,
        school_id=school_id,
        payload=payload,
        actor_name=actor_name,
    )
    await record_audit_event(
        session,
        action="academics.teacher_adjustment.assign",
        resource_type="teacher_adjustment",
        resource_id=record["id"],
        actor=principal.user,
        school_id=school_id,
        after_state={
            "date": record["date"],
            "section_label": record["section_label"],
            "absent_teacher": record["absent_teacher_name"],
            "substitute_teacher": record["substitute_teacher_name"],
            "time": f"{record['start_time']}-{record['end_time']}",
        },
        request=request,
    )
    await session.commit()
    return record


@router.delete("/teacher-adjustments/{adjustment_id}")
async def delete_teacher_adjustment_endpoint(
    adjustment_id: str,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("academics.timetables.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Remove a teacher adjustment assignment."""
    principal, _ = auth
    school_id = _require_school(principal)
    res = await delete_adjustment(
        session,
        school_id=school_id,
        adjustment_id=adjustment_id,
    )
    await record_audit_event(
        session,
        action="academics.teacher_adjustment.delete",
        resource_type="teacher_adjustment",
        resource_id=adjustment_id,
        actor=principal.user,
        school_id=school_id,
        after_state=res,
        request=request,
    )
    await session.commit()
    return res


@router.get("/students/{student_id}/complete-report-book")
async def get_student_complete_report_book(
    student_id: uuid.UUID,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return EVERY recorded DB row across all modules for a student's Complete Report Book."""
    from app.modules.academics.student_report_book import build_exhaustive_student_report_book

    school_id = _require_school(principal)
    return await build_exhaustive_student_report_book(
        session,
        school_id=school_id,
        student_id=student_id,
    )


@router.get("/students/{student_id}/fee-ledger")
async def get_student_fee_ledger_route(
    student_id: uuid.UUID,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return full per-student fee ledger with 5 heads, 2 installments & overdue status."""
    from app.modules.academics.student_fee_ledger import get_student_fee_ledger

    school_id = _require_school(principal)
    return await get_student_fee_ledger(session, principal, school_id, student_id)


@router.put("/students/{student_id}/fee-ledger")
async def save_student_fee_ledger_route(
    student_id: uuid.UUID,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Save/update per-student fee ledger (auto-computes total, net, 2 installments)."""
    from app.modules.academics.student_fee_ledger import save_student_fee_ledger

    school_id = _require_school(principal)
    body = await request.json()
    return await save_student_fee_ledger(session, principal, school_id, student_id, body)


@router.post("/students/{student_id}/fee-ledger/remind")
async def send_student_fee_ledger_reminder_route(
    student_id: uuid.UUID,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Send pending fee installment WhatsApp reminder to parent (honoring test_mode_phone)."""
    from app.modules.academics.student_fee_ledger import send_student_fee_reminder

    school_id = _require_school(principal)
    try:
        body = await request.json()
    except Exception:
        body = {}
    inst_no = 2 if int(body.get("installment_no") or 1) == 2 else 1
    return await send_student_fee_reminder(
        session, principal, school_id, student_id, installment_no=inst_no
    )
