from __future__ import annotations

import uuid
from datetime import UTC, datetime
from decimal import Decimal

from fastapi import APIRouter, Depends, Query, Request, status
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.exceptions import AppError
from app.modules.academics.models import Student, Subject
from app.modules.academics.scopes import (
    assert_can_access_section,
    assert_can_access_student,
    get_teacher_assigned_section_ids,
)
from app.modules.audit.service import record_audit_event
from app.modules.auth.dependencies import AuthPrincipal, get_current_principal
from app.modules.examinations.models import (
    Assessment,
    AssessmentTopicCoverage,
    AssessmentType,
    AssessmentWorkflowEvent,
    Examination,
    GradingBand,
    GradingSystem,
    Mark,
    MarkAmendment,
)
from app.modules.examinations.schemas import (
    AssessmentCreateRequest,
    AssessmentItem,
    AssessmentTypeCreateRequest,
    AssessmentTypeItem,
    BatchAssessmentWorkflowRequest,
    BatchDeleteAssessmentsRequest,
    ClassExamMatrixUpsertRequest,
    ExamCreateRequest,
    ExamItem,
    GradingBandInput,
    GradingSystemCreateRequest,
    GradingSystemItem,
    MarkAmendmentCreateRequest,
    MarkAmendmentItem,
    MarkItem,
    MarksBatchRequest,
    MultiSubjectExamScheduleRequest,
    StudentExamDraftRequest,
    StudentResultItem,
    WorkflowActionRequest,
)
from app.modules.rbac.evaluator import EffectiveAccess, require_permission

router = APIRouter(prefix="/examinations", tags=["Examinations & Marks"])


def _require_school(principal: AuthPrincipal) -> uuid.UUID:
    if principal.school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="School Context Required",
            detail="Examinations require a school-scoped user.",
        )
    return principal.school_id


def _to_assessment_item(a: Assessment) -> AssessmentItem:
    return AssessmentItem(
        id=a.id,
        examination_id=a.examination_id,
        academic_session_id=a.academic_session_id,
        assessment_type_id=a.assessment_type_id,
        section_id=a.section_id,
        subject_id=a.subject_id,
        assigned_teacher_id=a.assigned_teacher_id,
        name=a.name,
        max_marks=str(a.max_marks),
        passing_marks=str(a.passing_marks),
        assessment_date=a.assessment_date,
        difficulty_level=a.difficulty_level,
        difficulty_weight=str(a.difficulty_weight),
        syllabus_coverage_pct=str(a.syllabus_coverage_pct),
        status=a.status,
        published_at=a.published_at,
    )


@router.get("/grading-systems", response_model=list[GradingSystemItem])
async def list_grading_systems(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[GradingSystemItem]:
    school_id = _require_school(principal)
    systems = (
        (await session.execute(select(GradingSystem).where(GradingSystem.school_id == school_id)))
        .scalars()
        .all()
    )
    items: list[GradingSystemItem] = []
    for gs in systems:
        bands = (
            (
                await session.execute(
                    select(GradingBand)
                    .where(GradingBand.grading_system_id == gs.id)
                    .order_by(GradingBand.min_pct.desc())
                )
            )
            .scalars()
            .all()
        )
        items.append(
            GradingSystemItem(
                id=gs.id,
                name=gs.name,
                is_default=gs.is_default,
                bands=[
                    GradingBandInput(
                        min_pct=b.min_pct,
                        max_pct=b.max_pct,
                        grade_label=b.grade_label,
                        grade_point=b.grade_point,
                        is_passing=b.is_passing,
                    )
                    for b in bands
                ],
            )
        )
    return items


@router.post("/grading-systems", response_model=GradingSystemItem, status_code=201)
async def create_grading_system(
    payload: GradingSystemCreateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("exams.grading.configure")
    ),
    session: AsyncSession = Depends(get_db),
) -> GradingSystemItem:
    principal, _ = auth
    school_id = _require_school(principal)
    gs = GradingSystem(
        school_id=school_id, name=payload.name.strip(), is_default=payload.is_default
    )
    session.add(gs)
    await session.flush()
    for b in payload.bands:
        session.add(
            GradingBand(
                school_id=school_id,
                grading_system_id=gs.id,
                min_pct=b.min_pct,
                max_pct=b.max_pct,
                grade_label=b.grade_label,
                grade_point=b.grade_point,
                is_passing=b.is_passing,
            )
        )
    await session.flush()
    return GradingSystemItem(id=gs.id, name=gs.name, is_default=gs.is_default, bands=payload.bands)


DEFAULT_ASSESSMENT_TYPES = (
    ("unit_test", "Unit Test", "1.00"),
    ("weekly_test", "Weekly Test", "1.00"),
    ("class_test", "Class Test", "1.00"),
    ("term_1_exam", "Term 1 Examination (2x/Session)", "1.00"),
    ("term_2_exam", "Term 2 Examination (2x/Session)", "1.00"),
)


async def _assert_teacher_class_test_only(
    session: AsyncSession,
    principal: AuthPrincipal,
    school_id: uuid.UUID,
    assessment_type_id: uuid.UUID,
) -> None:
    if principal.user.primary_role not in {"teacher", "class_teacher"}:
        return
    a_type = (
        await session.execute(
            select(AssessmentType).where(
                AssessmentType.id == assessment_type_id,
                AssessmentType.school_id == school_id,
            )
        )
    ).scalar_one_or_none()
    if a_type is None or a_type.code.strip().lower() != "class_test":
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Class Test Only",
            detail=(
                "Teachers can only schedule Class Tests. "
                "Unit Tests and Term / SA exams are managed by Admin via the Datesheet."
            ),
        )


@router.get("/assessment-types", response_model=list[AssessmentTypeItem])
async def list_assessment_types(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[AssessmentTypeItem]:
    school_id = _require_school(principal)
    rows = list(
        (await session.execute(select(AssessmentType).where(AssessmentType.school_id == school_id)))
        .scalars()
        .all()
    )
    existing_codes = {r.code.strip().lower() for r in rows}
    missing = [
        AssessmentType(
            school_id=school_id,
            code=code,
            name=name,
            default_weight=weight,
        )
        for code, name, weight in DEFAULT_ASSESSMENT_TYPES
        if code not in existing_codes
    ]
    if missing:
        session.add_all(missing)
        await session.flush()
        rows.extend(missing)
    return [
        AssessmentTypeItem(id=r.id, code=r.code, name=r.name, default_weight=str(r.default_weight))
        for r in rows
    ]


@router.post("/assessment-types", response_model=AssessmentTypeItem, status_code=201)
async def create_assessment_type(
    payload: AssessmentTypeCreateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("exams.grading.configure")
    ),
    session: AsyncSession = Depends(get_db),
) -> AssessmentTypeItem:
    principal, _ = auth
    school_id = _require_school(principal)
    row = AssessmentType(
        school_id=school_id,
        code=payload.code.strip().lower(),
        name=payload.name.strip(),
        default_weight=payload.default_weight,
    )
    session.add(row)
    await session.flush()
    return AssessmentTypeItem(
        id=row.id, code=row.code, name=row.name, default_weight=str(row.default_weight)
    )


@router.get("/exams", response_model=list[ExamItem])
async def list_exams(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[ExamItem]:
    school_id = _require_school(principal)
    rows = (
        (
            await session.execute(
                select(Examination)
                .where(Examination.school_id == school_id)
                .order_by(Examination.start_date.desc())
            )
        )
        .scalars()
        .all()
    )
    return [
        ExamItem(
            id=r.id,
            academic_session_id=r.academic_session_id,
            grading_system_id=r.grading_system_id,
            name=r.name,
            start_date=r.start_date,
            end_date=r.end_date,
            status=r.status,
        )
        for r in rows
    ]


@router.post("/exams", response_model=ExamItem, status_code=201)
async def create_exam(
    payload: ExamCreateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("exams.create")),
    session: AsyncSession = Depends(get_db),
) -> ExamItem:
    principal, _ = auth
    school_id = _require_school(principal)
    row = Examination(
        school_id=school_id,
        academic_session_id=payload.academic_session_id,
        grading_system_id=payload.grading_system_id,
        name=payload.name.strip(),
        start_date=payload.start_date,
        end_date=payload.end_date,
    )
    session.add(row)
    await session.flush()
    return ExamItem(
        id=row.id,
        academic_session_id=row.academic_session_id,
        grading_system_id=row.grading_system_id,
        name=row.name,
        start_date=row.start_date,
        end_date=row.end_date,
        status=row.status,
    )


@router.get("/assessments", response_model=list[AssessmentItem])
async def list_assessments(
    status_filter: str | None = Query(default=None, alias="status"),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("exams.view")),
    session: AsyncSession = Depends(get_db),
) -> list[AssessmentItem]:
    principal, _ = auth
    school_id = _require_school(principal)
    stmt = select(Assessment).where(Assessment.school_id == school_id)
    if principal.user.primary_role in {"teacher", "class_teacher"}:
        assigned = await get_teacher_assigned_section_ids(session, school_id, principal.user.id)
        if not assigned:
            return []
        stmt = stmt.where(Assessment.section_id.in_(assigned))
    elif principal.user.primary_role in {"student", "parent"}:
        stmt = stmt.where(Assessment.status == "published")
    if status_filter:
        stmt = stmt.where(Assessment.status == status_filter)
    rows = (await session.execute(stmt.order_by(Assessment.assessment_date.desc()))).scalars().all()
    return [_to_assessment_item(a) for a in rows]


@router.post("/assessments", response_model=AssessmentItem, status_code=201)
async def create_assessment(
    payload: AssessmentCreateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("exams.create")),
    session: AsyncSession = Depends(get_db),
) -> AssessmentItem:
    principal, access = auth
    school_id = _require_school(principal)
    await _assert_teacher_class_test_only(session, principal, school_id, payload.assessment_type_id)
    await assert_can_access_section(session, principal, access, payload.section_id)
    if payload.passing_marks > payload.max_marks:
        raise AppError(
            status_code=422,
            title="Invalid Passing Marks",
            detail="passing_marks cannot exceed max_marks.",
        )

    row = Assessment(
        school_id=school_id,
        examination_id=payload.examination_id,
        academic_session_id=payload.academic_session_id,
        assessment_type_id=payload.assessment_type_id,
        section_id=payload.section_id,
        subject_id=payload.subject_id,
        assigned_teacher_id=payload.assigned_teacher_id,
        name=payload.name.strip(),
        max_marks=payload.max_marks,
        passing_marks=payload.passing_marks,
        assessment_date=payload.assessment_date,
        difficulty_level=payload.difficulty_level,
        difficulty_weight=payload.difficulty_weight,
        syllabus_coverage_pct=payload.syllabus_coverage_pct,
        status="draft",
    )
    session.add(row)
    await session.flush()

    for topic in payload.topics:
        session.add(
            AssessmentTopicCoverage(
                school_id=school_id,
                assessment_id=row.id,
                syllabus_topic_id=topic.syllabus_topic_id,
                max_marks_share=topic.max_marks_share,
            )
        )
    await session.flush()
    return _to_assessment_item(row)


async def _resolve_section_curriculum_subjects(
    session: AsyncSession,
    school_id: uuid.UUID,
    section_id: uuid.UUID,
) -> tuple[list[Subject], list[Subject], str]:
    """Resolve grade-appropriate curriculum subjects + allocated subjects for a class section."""
    from app.modules.academics.models import ClassSubject, SchoolClass, Section

    sec_row = (
        await session.execute(
            select(Section, SchoolClass)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(Section.id == section_id, Section.school_id == school_id)
        )
    ).first()
    if sec_row is None:
        raise AppError(status_code=404, title="Not Found", detail="Section not found.")
    sec, cls = sec_row
    sec_label = f"{cls.name} - {sec.name}"

    all_subjs = list(
        (
            await session.execute(
                select(Subject).where(Subject.school_id == school_id).order_by(Subject.name)
            )
        )
        .scalars()
        .all()
    )
    if not all_subjs:
        return [], [], sec_label

    # Subjects allocated directly to this section or any sibling section of the same class
    alloc_ids = set(
        (
            await session.execute(
                select(ClassSubject.subject_id)
                .join(Section, Section.id == ClassSubject.section_id)
                .where(
                    ClassSubject.school_id == school_id,
                    Section.class_id == cls.id,
                )
            )
        )
        .scalars()
        .all()
    )

    num_order = cls.numeric_order
    recommended: list[Subject] = []
    for sub in all_subjs:
        if sub.id in alloc_ids:
            recommended.append(sub)
            continue
        low = sub.name.strip().lower()
        is_oral = "oral" in low
        if num_order <= 0:
            # Pre-primary (Nursery, LKG, UKG): exclude Science & SST unless allocated
            if low in {"science", "sst", "social science", "social studies"}:
                continue
            recommended.append(sub)
        elif num_order <= 3:
            # Primary (1st - 3rd): exclude Oral subjects and Science/SST unless allocated
            if is_oral or low in {"science", "sst", "social science", "social studies"}:
                continue
            recommended.append(sub)
        else:
            # Grade 4th - 12th: exclude pre-primary Oral & primary EVS unless explicitly allocated
            if is_oral or low in {"evs", "environmental studies"}:
                continue
            recommended.append(sub)

    return (recommended if recommended else all_subjs), all_subjs, sec_label


@router.get("/sections/{section_id}/subjects")
async def list_section_subjects(
    section_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("exams.view")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Return recommended curriculum subjects and all school subjects for a section."""
    principal, access = auth
    school_id = _require_school(principal)
    await assert_can_access_section(session, principal, access, section_id)
    recommended, all_subjs, sec_label = await _resolve_section_curriculum_subjects(
        session, school_id, section_id
    )
    return {
        "section_id": str(section_id),
        "section_label": sec_label,
        "subjects": [{"id": str(s.id), "name": s.name, "code": s.code} for s in recommended],
        "all_subjects": [{"id": str(s.id), "name": s.name, "code": s.code} for s in all_subjs],
    }


@router.post("/assessments/schedule", status_code=status.HTTP_201_CREATED)
async def schedule_multi_subject_examination(
    payload: MultiSubjectExamScheduleRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("exams.create")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Schedule an examination across all curriculum subjects of a section, class, or school."""
    from sqlalchemy import func

    from app.modules.academics.models import SchoolClass, Section

    principal, access = auth
    school_id = _require_school(principal)
    await _assert_teacher_class_test_only(session, principal, school_id, payload.assessment_type_id)
    if payload.passing_marks > payload.max_marks:
        raise AppError(
            status_code=422,
            title="Invalid Passing Marks",
            detail="passing_marks cannot exceed max_marks.",
        )

    target_sections: list[Section] = []
    if payload.scope == "section":
        if payload.section_id is None:
            raise AppError(
                status_code=422,
                title="Section Required",
                detail="section_id is required when scope is 'section'.",
            )
        await assert_can_access_section(session, principal, access, payload.section_id)
        sec_obj = (
            await session.execute(
                select(Section).where(
                    Section.id == payload.section_id,
                    Section.school_id == school_id,
                )
            )
        ).scalar_one_or_none()
        if sec_obj is None:
            raise AppError(status_code=404, title="Not Found", detail="Section not found.")
        target_sections = [sec_obj]
    elif payload.scope == "class":
        if payload.class_id is None:
            raise AppError(
                status_code=422,
                title="Class Required",
                detail="class_id is required when scope is 'class'.",
            )
        sec_rows = list(
            (
                await session.execute(
                    select(Section)
                    .where(
                        Section.school_id == school_id,
                        Section.class_id == payload.class_id,
                    )
                    .order_by(Section.name)
                )
            )
            .scalars()
            .all()
        )
        if principal.user.primary_role in {"teacher", "class_teacher"}:
            assigned = await get_teacher_assigned_section_ids(session, school_id, principal.user.id)
            sec_rows = [s for s in sec_rows if s.id in assigned]
            if not sec_rows:
                raise AppError(
                    status_code=status.HTTP_403_FORBIDDEN,
                    title="Section Access Denied",
                    detail="You are not assigned to any section in this class.",
                )
        else:
            for s in sec_rows:
                await assert_can_access_section(session, principal, access, s.id)
        target_sections = sec_rows
    else:
        stmt = (
            select(Section)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(Section.school_id == school_id)
            .order_by(SchoolClass.numeric_order, SchoolClass.name, Section.name)
        )
        if principal.user.primary_role in {"teacher", "class_teacher"}:
            assigned = await get_teacher_assigned_section_ids(session, school_id, principal.user.id)
            if not assigned:
                raise AppError(
                    status_code=403,
                    title="No Assigned Sections",
                    detail="You do not have any assigned sections.",
                )
            stmt = stmt.where(Section.id.in_(assigned))
        target_sections = list((await session.execute(stmt)).scalars().all())

    if not target_sections:
        raise AppError(
            status_code=422,
            title="No Sections Found",
            detail="No sections matched the selected scope.",
        )

    # Ensure a parent Examination record exists to link all subject papers together
    default_gs = (
        await session.execute(
            select(GradingSystem)
            .where(GradingSystem.school_id == school_id)
            .order_by(GradingSystem.is_default.desc(), GradingSystem.created_at)
            .limit(1)
        )
    ).scalar_one_or_none()
    if default_gs is None:
        default_gs = GradingSystem(
            school_id=school_id,
            name="Standard CBSE Scale",
            is_default=True,
        )
        session.add(default_gs)
        await session.flush()

    exam_title = payload.name.strip()
    exam_parent = (
        await session.execute(
            select(Examination)
            .where(
                Examination.school_id == school_id,
                Examination.academic_session_id == payload.academic_session_id,
                func.lower(Examination.name) == exam_title.lower(),
            )
            .limit(1)
        )
    ).scalar_one_or_none()
    if exam_parent is None:
        exam_parent = Examination(
            school_id=school_id,
            academic_session_id=payload.academic_session_id,
            grading_system_id=default_gs.id,
            name=exam_title,
            start_date=payload.assessment_date,
            end_date=payload.assessment_date,
            status="scheduled",
        )
        session.add(exam_parent)
        await session.flush()

    explicit_subjects: list[Subject] | None = None
    if payload.subject_ids:
        explicit_subjects = list(
            (
                await session.execute(
                    select(Subject)
                    .where(
                        Subject.school_id == school_id,
                        Subject.id.in_(payload.subject_ids),
                    )
                    .order_by(Subject.name)
                )
            )
            .scalars()
            .all()
        )

    created_count = 0
    touched: list[Assessment] = []
    for sec in target_sections:
        if explicit_subjects is not None and payload.scope != "whole_school":
            sec_subjects = explicit_subjects
        else:
            sec_subjects, _, _ = await _resolve_section_curriculum_subjects(
                session, school_id, sec.id
            )
        if not sec_subjects:
            raise AppError(
                status_code=422,
                title="No Subjects Configured",
                detail="Configure subjects in Academic Structure before scheduling exams.",
            )

        for sub in sec_subjects:
            existing = (
                await session.execute(
                    select(Assessment).where(
                        Assessment.school_id == school_id,
                        Assessment.academic_session_id == payload.academic_session_id,
                        Assessment.section_id == sec.id,
                        Assessment.subject_id == sub.id,
                        Assessment.assessment_type_id == payload.assessment_type_id,
                        func.lower(Assessment.name) == exam_title.lower(),
                    )
                )
            ).scalar_one_or_none()
            if existing is None:
                existing = Assessment(
                    school_id=school_id,
                    examination_id=exam_parent.id,
                    academic_session_id=payload.academic_session_id,
                    assessment_type_id=payload.assessment_type_id,
                    section_id=sec.id,
                    subject_id=sub.id,
                    name=exam_title,
                    max_marks=payload.max_marks,
                    passing_marks=payload.passing_marks,
                    assessment_date=payload.assessment_date,
                    difficulty_level="moderate",
                    status="draft",
                )
                session.add(existing)
                await session.flush()
                created_count += 1
            elif existing.status == "draft":
                existing.max_marks = payload.max_marks
                existing.passing_marks = payload.passing_marks
                existing.assessment_date = payload.assessment_date
                if existing.examination_id is None:
                    existing.examination_id = exam_parent.id
            touched.append(existing)

    await record_audit_event(
        session,
        actor=principal.user,
        action="examinations.multi_subject.schedule",
        resource_type="examination",
        resource_id=exam_parent.id,
        school_id=school_id,
        after_state={
            "exam_name": exam_title,
            "scope": payload.scope,
            "sections_count": len(target_sections),
            "created_assessments_count": created_count,
            "total_assessments_count": len(touched),
        },
        request=request,
    )
    await session.commit()
    return {
        "examination_id": str(exam_parent.id),
        "exam_name": exam_title,
        "sections_count": len(target_sections),
        "created_assessments_count": created_count,
        "total_assessments_count": len(touched),
        "assessments": [_to_assessment_item(a) for a in touched],
    }


@router.get("/assessments/matrix")
async def get_class_exam_marks_matrix(
    section_id: uuid.UUID = Query(...),
    name: str = Query(..., min_length=1),
    assessment_type_id: uuid.UUID | None = Query(default=None),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("exams.view")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Return a multi-subject marks matrix (Students x All Subjects) for a section examination."""
    from sqlalchemy import func

    from app.modules.academics.models import Enrollment

    principal, access = auth
    school_id = _require_school(principal)
    await assert_can_access_section(session, principal, access, section_id)

    stmt = (
        select(Assessment, Subject)
        .join(Subject, Subject.id == Assessment.subject_id)
        .where(
            Assessment.school_id == school_id,
            Assessment.section_id == section_id,
            func.lower(Assessment.name) == name.strip().lower(),
        )
        .order_by(Subject.name)
    )
    if assessment_type_id is not None:
        stmt = stmt.where(Assessment.assessment_type_id == assessment_type_id)

    assess_rows = (await session.execute(stmt)).all()
    if not assess_rows:
        return {
            "exam_name": name.strip(),
            "section_id": str(section_id),
            "subjects": [],
            "students": [],
        }

    assess_ids = [a.id for a, _ in assess_rows]
    roster_rows = (
        await session.execute(
            select(Student, Enrollment.roll_number)
            .join(
                Enrollment,
                (Enrollment.student_id == Student.id) & (Enrollment.status == "active"),
            )
            .where(
                Student.school_id == school_id,
                Enrollment.section_id == section_id,
            )
            .order_by(Enrollment.roll_number.nulls_last(), Student.full_name)
        )
    ).all()

    mark_rows = (
        (
            await session.execute(
                select(Mark).where(
                    Mark.school_id == school_id,
                    Mark.assessment_id.in_(assess_ids),
                )
            )
        )
        .scalars()
        .all()
    )
    marks_by_pair: dict[tuple[uuid.UUID, uuid.UUID], Mark] = {
        (m.student_id, m.assessment_id): m for m in mark_rows
    }

    return {
        "exam_name": assess_rows[0][0].name,
        "section_id": str(section_id),
        "subjects": [
            {
                "assessment_id": str(a.id),
                "subject_id": str(sub.id),
                "subject_name": sub.name,
                "subject_code": sub.code,
                "max_marks": str(a.max_marks),
                "passing_marks": str(a.passing_marks),
                "status": a.status,
            }
            for a, sub in assess_rows
        ],
        "students": [
            {
                "student_id": str(st.id),
                "admission_no": st.admission_no,
                "full_name": (st.full_name or "").replace(" undefined", "").strip() or st.full_name,
                "father_name": (st.father_name or "").strip(),
                "guardian_name": next(
                    (
                        c
                        for raw in (st.father_name, st.mother_name)
                        if (c := (raw or "").replace(" undefined", "").strip())
                        and c.lower() not in {"n/a", "na", "none", "-"}
                    ),
                    "",
                ),
                "roll_number": roll_no,
                "marks": {
                    str(a.id): (
                        {
                            "status": marks_by_pair[(st.id, a.id)].status,
                            "marks_obtained": (
                                str(marks_by_pair[(st.id, a.id)].marks_obtained)
                                if marks_by_pair[(st.id, a.id)].marks_obtained is not None
                                else None
                            ),
                        }
                        if (st.id, a.id) in marks_by_pair
                        else {"status": "missing", "marks_obtained": None}
                    )
                    for a, _ in assess_rows
                },
            }
            for st, roll_no in roster_rows
        ],
    }


@router.put("/assessments/matrix")
async def upsert_class_exam_marks_matrix(
    payload: ClassExamMatrixUpsertRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("marks.enter")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, int]:
    """Batch save multi-subject marks matrix cells across all subjects of a section examination."""
    principal, access = auth
    school_id = _require_school(principal)
    if not payload.entries:
        return {"saved_count": 0}

    assess_ids = list({e.assessment_id for e in payload.entries})
    assess_list = list(
        (
            await session.execute(
                select(Assessment).where(
                    Assessment.school_id == school_id,
                    Assessment.id.in_(assess_ids),
                )
            )
        )
        .scalars()
        .all()
    )
    assess_map = {a.id: a for a in assess_list}
    if len(assess_map) != len(assess_ids):
        raise AppError(
            status_code=404,
            title="Not Found",
            detail="One or more assessments not found.",
        )

    checked_sections: set[uuid.UUID] = set()
    for a in assess_list:
        if a.section_id not in checked_sections:
            await assert_can_access_section(session, principal, access, a.section_id)
            checked_sections.add(a.section_id)
        if a.status != "draft":
            raise AppError(
                status_code=status.HTTP_409_CONFLICT,
                title="Assessment Locked",
                detail=f"Cannot modify marks while '{a.name}' paper is '{a.status}'.",
            )

    existing_marks = list(
        (
            await session.execute(
                select(Mark).where(
                    Mark.school_id == school_id,
                    Mark.assessment_id.in_(assess_ids),
                )
            )
        )
        .scalars()
        .all()
    )
    existing_by_pair = {(m.student_id, m.assessment_id): m for m in existing_marks}

    saved = 0
    for cell in payload.entries:
        a = assess_map[cell.assessment_id]
        if cell.status == "present":
            if cell.marks_obtained is None or cell.marks_obtained > a.max_marks:
                raise AppError(
                    status_code=422,
                    title="Invalid Marks",
                    detail=f"Present marks must be between 0 and {a.max_marks}.",
                )
        elif cell.marks_obtained is not None:
            raise AppError(
                status_code=422,
                title="Invalid Marks",
                detail=f"Status '{cell.status}' must have empty marks.",
            )

        pair = (cell.student_id, cell.assessment_id)
        cur = existing_by_pair.get(pair)
        if cur is None:
            if cell.status == "missing" and cell.marks_obtained is None:
                continue
            new_m = Mark(
                school_id=school_id,
                assessment_id=cell.assessment_id,
                student_id=cell.student_id,
                status=cell.status,
                marks_obtained=cell.marks_obtained if cell.status == "present" else None,
                entered_by=principal.user.id,
            )
            session.add(new_m)
            existing_by_pair[pair] = new_m
            saved += 1
        else:
            cur.status = cell.status
            cur.marks_obtained = cell.marks_obtained if cell.status == "present" else None
            cur.entered_by = principal.user.id
            saved += 1

    await session.flush()
    await record_audit_event(
        session,
        actor=principal.user,
        action="examinations.matrix.upsert",
        resource_type="assessment",
        resource_id=assess_list[0].id,
        school_id=school_id,
        after_state={"assessments_count": len(assess_list), "saved_cells": saved},
        request=request,
    )
    await session.commit()
    return {"saved_count": saved}


@router.post("/assessments/batch-workflow", response_model=list[AssessmentItem])
async def batch_transition_assessments(
    payload: BatchAssessmentWorkflowRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("exams.view")),
    session: AsyncSession = Depends(get_db),
) -> list[AssessmentItem]:
    """Transition all subject papers of a grouped examination together."""
    principal, access = auth
    perm_map = {
        "submit": ("marks.submit", {"draft"}, "submitted"),
        "review": ("marks.review", {"submitted"}, "reviewed"),
        "approve": ("marks.approve", {"reviewed"}, "approved"),
        "publish": ("results.publish", {"approved"}, "published"),
    }
    req_perm, expected_from, to_status = perm_map[payload.action]
    if req_perm not in access.permissions:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Forbidden",
            detail=f"Missing required permission: {req_perm}.",
        )

    school_id = _require_school(principal)
    rows = list(
        (
            await session.execute(
                select(Assessment).where(
                    Assessment.school_id == school_id,
                    Assessment.id.in_(payload.assessment_ids),
                )
            )
        )
        .scalars()
        .all()
    )
    if not rows:
        raise AppError(status_code=404, title="Not Found", detail="No assessments found.")

    eligible = [r for r in rows if r.status in expected_from]
    if not eligible:
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            title="Invalid Workflow Transition",
            detail=f"No selected subject papers are in {sorted(expected_from)} status.",
        )

    updated: list[AssessmentItem] = []
    for r in eligible:
        item = await _transition_assessment(
            session,
            principal=principal,
            assessment_id=r.id,
            expected_from=expected_from,
            to_status=to_status,
            action=payload.action,
            notes=payload.notes,
            request=request,
        )
        updated.append(item)
    await session.commit()
    return updated


@router.post("/assessments/batch-delete")
async def batch_delete_assessments(
    payload: BatchDeleteAssessmentsRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("exams.edit")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, int]:
    """Delete all non-published subject assessments belonging to a drafted examination."""
    from sqlalchemy import delete

    principal, access = auth
    school_id = _require_school(principal)
    rows = list(
        (
            await session.execute(
                select(Assessment).where(
                    Assessment.school_id == school_id,
                    Assessment.id.in_(payload.assessment_ids),
                )
            )
        )
        .scalars()
        .all()
    )
    if not rows:
        return {"deleted_count": 0}
    for r in rows:
        await assert_can_access_section(session, principal, access, r.section_id)
        if r.status == "published":
            raise AppError(
                status_code=status.HTTP_409_CONFLICT,
                title="Published Assessment Immutable",
                detail="Published examination papers cannot be deleted.",
            )

    ids = [r.id for r in rows]
    await session.execute(
        delete(Mark).where(Mark.school_id == school_id, Mark.assessment_id.in_(ids))
    )
    await session.execute(
        delete(AssessmentTopicCoverage).where(
            AssessmentTopicCoverage.school_id == school_id,
            AssessmentTopicCoverage.assessment_id.in_(ids),
        )
    )
    await session.execute(
        delete(AssessmentWorkflowEvent).where(
            AssessmentWorkflowEvent.school_id == school_id,
            AssessmentWorkflowEvent.assessment_id.in_(ids),
        )
    )
    for r in rows:
        await session.delete(r)

    await record_audit_event(
        session,
        actor=principal.user,
        action="examinations.assessment.batch_delete",
        resource_type="assessment",
        resource_id=rows[0].id,
        school_id=school_id,
        before_state={"exam_name": rows[0].name, "deleted_count": len(rows)},
        request=request,
    )
    await session.commit()
    return {"deleted_count": len(rows)}


@router.delete("/assessments/{assessment_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_draft_assessment(
    assessment_id: uuid.UUID,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("exams.edit")),
    session: AsyncSession = Depends(get_db),
) -> None:
    """Delete a non-published (draft/submitted/reviewed/approved) assessment."""
    from sqlalchemy import delete

    principal, access = auth
    school_id = _require_school(principal)
    assess = (
        await session.execute(
            select(Assessment).where(
                Assessment.id == assessment_id, Assessment.school_id == school_id
            )
        )
    ).scalar_one_or_none()
    if assess is None:
        raise AppError(status_code=404, title="Not Found", detail="Assessment not found.")
    await assert_can_access_section(session, principal, access, assess.section_id)

    if assess.status == "published":
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            title="Published Assessment Immutable",
            detail="Published assessments cannot be deleted.",
        )

    before = {"name": assess.name, "status": assess.status, "section_id": str(assess.section_id)}
    await session.execute(
        delete(Mark).where(Mark.school_id == school_id, Mark.assessment_id == assess.id)
    )
    await session.execute(
        delete(AssessmentTopicCoverage).where(
            AssessmentTopicCoverage.school_id == school_id,
            AssessmentTopicCoverage.assessment_id == assess.id,
        )
    )
    await session.execute(
        delete(AssessmentWorkflowEvent).where(
            AssessmentWorkflowEvent.school_id == school_id,
            AssessmentWorkflowEvent.assessment_id == assess.id,
        )
    )
    await session.delete(assess)
    await record_audit_event(
        session,
        actor=principal.user,
        action="examinations.assessment.delete",
        resource_type="assessment",
        resource_id=assessment_id,
        school_id=school_id,
        before_state=before,
        request=request,
    )
    await session.flush()


@router.get("/assessments/{assessment_id}/marks", response_model=list[MarkItem])
async def list_assessment_marks(
    assessment_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("exams.view")),
    session: AsyncSession = Depends(get_db),
) -> list[MarkItem]:
    """List saved marks for an assessment."""
    principal, access = auth
    school_id = _require_school(principal)
    assess = (
        await session.execute(
            select(Assessment).where(
                Assessment.id == assessment_id, Assessment.school_id == school_id
            )
        )
    ).scalar_one_or_none()
    if assess is None:
        raise AppError(status_code=404, title="Not Found", detail="Assessment not found.")
    await assert_can_access_section(session, principal, access, assess.section_id)

    rows = (
        await session.execute(
            select(Mark, Student.full_name)
            .join(Student, Student.id == Mark.student_id)
            .where(Mark.school_id == school_id, Mark.assessment_id == assessment_id)
            .order_by(Student.full_name)
        )
    ).all()
    return [
        MarkItem(
            id=m.id,
            assessment_id=m.assessment_id,
            student_id=m.student_id,
            student_name=s_name,
            status=m.status,
            marks_obtained=str(m.marks_obtained) if m.marks_obtained is not None else None,
            remarks=m.remarks,
        )
        for m, s_name in rows
    ]


@router.get("/students/{student_id}/subjects")
async def list_student_subjects(
    student_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("exams.view")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Return every subject applicable to a student based on their enrolled class/section."""
    from app.modules.academics.models import Enrollment, SchoolClass, Section

    principal, access = auth
    school_id = _require_school(principal)
    await assert_can_access_student(session, principal, access, student_id)

    st = (
        await session.execute(
            select(Student).where(Student.id == student_id, Student.school_id == school_id)
        )
    ).scalar_one_or_none()
    if st is None:
        raise AppError(status_code=404, title="Not Found", detail="Student not found.")

    enr = (
        await session.execute(
            select(Enrollment, Section, SchoolClass)
            .join(Section, Section.id == Enrollment.section_id)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(
                Enrollment.school_id == school_id,
                Enrollment.student_id == student_id,
                Enrollment.status == "active",
            )
            .limit(1)
        )
    ).first()

    subjects_list: list[Subject] = []
    sec_id: str | None = None
    sec_label: str | None = None
    if enr is not None:
        _enrollment, sec, cls = enr
        sec_id = str(sec.id)
        sec_label = f"{cls.name} - {sec.name}"
        subjects_list, _, _ = await _resolve_section_curriculum_subjects(session, school_id, sec.id)

    if not subjects_list:
        all_subjs = (
            (
                await session.execute(
                    select(Subject).where(Subject.school_id == school_id).order_by(Subject.name)
                )
            )
            .scalars()
            .all()
        )
        subjects_list = list(all_subjs)

    return {
        "student_id": str(st.id),
        "student_name": st.full_name,
        "section_id": sec_id,
        "section_label": sec_label,
        "subjects": [
            {"id": str(sub.id), "name": sub.name, "code": sub.code} for sub in subjects_list
        ],
    }


@router.post("/assessments/student-draft", status_code=status.HTTP_201_CREATED)
async def upsert_student_exam_draft(
    payload: StudentExamDraftRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("exams.create")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Create or reuse draft assessments for every subject of a student and save their marks."""
    from sqlalchemy import func

    principal, access = auth
    school_id = _require_school(principal)
    await _assert_teacher_class_test_only(session, principal, school_id, payload.assessment_type_id)
    await assert_can_access_section(session, principal, access, payload.section_id)
    if payload.passing_marks > payload.max_marks:
        raise AppError(
            status_code=422,
            title="Invalid Passing Marks",
            detail="passing_marks cannot exceed max_marks.",
        )

    st = (
        await session.execute(
            select(Student).where(Student.id == payload.student_id, Student.school_id == school_id)
        )
    ).scalar_one_or_none()
    if st is None:
        raise AppError(status_code=404, title="Not Found", detail="Student not found.")

    has_marks_perm = "marks.enter" in access.permissions
    exam_title = payload.name.strip()
    touched: list[Assessment] = []
    saved_marks = 0

    for item in payload.subjects:
        assess = (
            await session.execute(
                select(Assessment).where(
                    Assessment.school_id == school_id,
                    Assessment.academic_session_id == payload.academic_session_id,
                    Assessment.section_id == payload.section_id,
                    Assessment.subject_id == item.subject_id,
                    Assessment.assessment_type_id == payload.assessment_type_id,
                    func.lower(Assessment.name) == exam_title.lower(),
                )
            )
        ).scalar_one_or_none()

        if assess is None:
            assess = Assessment(
                school_id=school_id,
                academic_session_id=payload.academic_session_id,
                assessment_type_id=payload.assessment_type_id,
                section_id=payload.section_id,
                subject_id=item.subject_id,
                name=exam_title,
                max_marks=payload.max_marks,
                passing_marks=payload.passing_marks,
                assessment_date=payload.assessment_date,
                difficulty_level="moderate",
                status="draft",
            )
            session.add(assess)
            await session.flush()

        touched.append(assess)

        if assess.status != "draft":
            continue

        should_write_mark = item.status != "missing" or item.marks_obtained is not None
        if not should_write_mark:
            continue
        if not has_marks_perm:
            raise AppError(
                status_code=status.HTTP_403_FORBIDDEN,
                title="Permission Denied",
                detail="Missing required permission: marks.enter.",
            )

        if item.status == "present":
            if item.marks_obtained is None or item.marks_obtained > assess.max_marks:
                raise AppError(
                    status_code=422,
                    title="Invalid Marks",
                    detail=f"Present marks must be between 0 and {assess.max_marks}.",
                )
        elif item.marks_obtained is not None:
            raise AppError(
                status_code=422,
                title="Invalid Marks",
                detail=f"Status '{item.status}' must have empty marks.",
            )

        existing_mark = (
            await session.execute(
                select(Mark).where(
                    Mark.school_id == school_id,
                    Mark.assessment_id == assess.id,
                    Mark.student_id == st.id,
                )
            )
        ).scalar_one_or_none()
        if existing_mark is None:
            session.add(
                Mark(
                    school_id=school_id,
                    assessment_id=assess.id,
                    student_id=st.id,
                    status=item.status,
                    marks_obtained=item.marks_obtained if item.status == "present" else None,
                    entered_by=principal.user.id,
                )
            )
        else:
            existing_mark.status = item.status
            existing_mark.marks_obtained = item.marks_obtained if item.status == "present" else None
            existing_mark.entered_by = principal.user.id
        saved_marks += 1

    await record_audit_event(
        session,
        actor=principal.user,
        action="examinations.student_draft.upsert",
        resource_type="student",
        resource_id=st.id,
        school_id=school_id,
        after_state={
            "exam_name": exam_title,
            "subjects_count": len(touched),
            "saved_marks": saved_marks,
        },
        request=request,
    )
    await session.flush()
    return {
        "assessments": [_to_assessment_item(a) for a in touched],
        "saved_marks_count": saved_marks,
    }


@router.put("/assessments/{assessment_id}/marks", response_model=list[MarkItem])
async def upsert_marks(
    assessment_id: uuid.UUID,
    payload: MarksBatchRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("marks.enter")),
    session: AsyncSession = Depends(get_db),
) -> list[MarkItem]:
    """Enter or update marks on a draft assessment. Rejects published assessments (409)."""
    principal, access = auth
    school_id = _require_school(principal)
    assess = (
        await session.execute(
            select(Assessment).where(
                Assessment.id == assessment_id, Assessment.school_id == school_id
            )
        )
    ).scalar_one_or_none()
    if assess is None:
        raise AppError(status_code=404, title="Not Found", detail="Assessment not found.")
    await assert_can_access_section(session, principal, access, assess.section_id)

    if assess.status == "published":
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            title="Published Marks Immutable",
            detail="Published marks cannot be overwritten; submit a mark amendment request.",
            error_type="https://scholaos.dev/errors/published-immutable",
        )
    if assess.status != "draft":
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            title="Assessment Locked",
            detail=f"Cannot enter marks while assessment is '{assess.status}'.",
        )

    student_ids = [e.student_id for e in payload.entries]
    students_map = {
        s.id: s
        for s in (
            await session.execute(
                select(Student).where(Student.school_id == school_id, Student.id.in_(student_ids))
            )
        )
        .scalars()
        .all()
    }

    results: list[MarkItem] = []
    for entry in payload.entries:
        st = students_map.get(entry.student_id)
        if st is None:
            raise AppError(status_code=404, title="Not Found", detail="Student not found.")

        if entry.status == "present":
            if entry.marks_obtained is None or entry.marks_obtained > assess.max_marks:
                raise AppError(
                    status_code=422,
                    title="Invalid Marks",
                    detail="Present students require 0 <= marks_obtained <= max_marks.",
                )
        else:
            if entry.marks_obtained is not None:
                raise AppError(
                    status_code=422,
                    title="Missing vs Zero Violation",
                    detail=f"Status '{entry.status}' must have marks_obtained = null, not zero.",
                )

        existing = (
            await session.execute(
                select(Mark).where(
                    Mark.school_id == school_id,
                    Mark.assessment_id == assess.id,
                    Mark.student_id == entry.student_id,
                )
            )
        ).scalar_one_or_none()
        if existing is None:
            existing = Mark(
                school_id=school_id,
                assessment_id=assess.id,
                student_id=entry.student_id,
                status=entry.status,
                marks_obtained=entry.marks_obtained,
                remarks=entry.remarks,
                entered_by=principal.user.id,
            )
            session.add(existing)
        else:
            existing.status = entry.status
            existing.marks_obtained = entry.marks_obtained
            existing.remarks = entry.remarks
            existing.entered_by = principal.user.id
        await session.flush()

        results.append(
            MarkItem(
                id=existing.id,
                assessment_id=existing.assessment_id,
                student_id=existing.student_id,
                student_name=st.full_name,
                status=existing.status,
                marks_obtained=str(existing.marks_obtained)
                if existing.marks_obtained is not None
                else None,
                remarks=existing.remarks,
            )
        )

    await record_audit_event(
        session,
        actor=principal.user,
        action="examinations.marks.upsert",
        resource_type="assessment",
        resource_id=assess.id,
        school_id=school_id,
        after_state={"count": len(results)},
        request=request,
    )
    return results


async def _transition_assessment(
    session: AsyncSession,
    *,
    principal: AuthPrincipal,
    assessment_id: uuid.UUID,
    expected_from: set[str],
    to_status: str,
    action: str,
    notes: str | None,
    request: Request,
) -> AssessmentItem:
    school_id = _require_school(principal)
    assess = (
        await session.execute(
            select(Assessment).where(
                Assessment.id == assessment_id, Assessment.school_id == school_id
            )
        )
    ).scalar_one_or_none()
    if assess is None:
        raise AppError(status_code=404, title="Not Found", detail="Assessment not found.")
    if assess.status not in expected_from:
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            title="Invalid Workflow Transition",
            detail=(
                f"Cannot '{action}' assessment in status '{assess.status}'; "
                f"expected {sorted(expected_from)}."
            ),
            error_type="https://scholaos.dev/errors/invalid-workflow-transition",
        )

    prev = assess.status
    assess.status = to_status
    if to_status == "published":
        assess.published_at = datetime.now(UTC)
        assess.published_by = principal.user.id

    session.add(
        AssessmentWorkflowEvent(
            school_id=school_id,
            assessment_id=assess.id,
            from_status=prev,
            to_status=to_status,
            action=action,
            notes=notes,
            actor_user_id=principal.user.id,
        )
    )
    await session.flush()

    await record_audit_event(
        session,
        actor=principal.user,
        action=f"examinations.assessment.{action}",
        resource_type="assessment",
        resource_id=assess.id,
        school_id=school_id,
        before_state={"status": prev},
        after_state={"status": to_status},
        request=request,
    )
    return _to_assessment_item(assess)


@router.post("/assessments/{assessment_id}/submit", response_model=AssessmentItem)
async def submit_assessment(
    assessment_id: uuid.UUID,
    request: Request,
    payload: WorkflowActionRequest = WorkflowActionRequest(),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("marks.submit")),
    session: AsyncSession = Depends(get_db),
) -> AssessmentItem:
    principal, _ = auth
    return await _transition_assessment(
        session,
        principal=principal,
        assessment_id=assessment_id,
        expected_from={"draft"},
        to_status="submitted",
        action="submit",
        notes=payload.notes,
        request=request,
    )


@router.post("/assessments/{assessment_id}/review", response_model=AssessmentItem)
async def review_assessment(
    assessment_id: uuid.UUID,
    request: Request,
    payload: WorkflowActionRequest = WorkflowActionRequest(),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("marks.review")),
    session: AsyncSession = Depends(get_db),
) -> AssessmentItem:
    principal, _ = auth
    return await _transition_assessment(
        session,
        principal=principal,
        assessment_id=assessment_id,
        expected_from={"submitted"},
        to_status="reviewed",
        action="review",
        notes=payload.notes,
        request=request,
    )


@router.post("/assessments/{assessment_id}/approve", response_model=AssessmentItem)
async def approve_assessment(
    assessment_id: uuid.UUID,
    request: Request,
    payload: WorkflowActionRequest = WorkflowActionRequest(),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("marks.approve")),
    session: AsyncSession = Depends(get_db),
) -> AssessmentItem:
    principal, _ = auth
    return await _transition_assessment(
        session,
        principal=principal,
        assessment_id=assessment_id,
        expected_from={"reviewed", "submitted"},
        to_status="approved",
        action="approve",
        notes=payload.notes,
        request=request,
    )


@router.post("/assessments/{assessment_id}/publish", response_model=AssessmentItem)
async def publish_assessment(
    assessment_id: uuid.UUID,
    request: Request,
    payload: WorkflowActionRequest = WorkflowActionRequest(),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("results.publish")),
    session: AsyncSession = Depends(get_db),
) -> AssessmentItem:
    """Publish results. Unapproved assessments are strictly rejected (409)."""
    principal, _ = auth
    return await _transition_assessment(
        session,
        principal=principal,
        assessment_id=assessment_id,
        expected_from={"approved"},
        to_status="published",
        action="publish",
        notes=payload.notes,
        request=request,
    )


@router.post("/marks/{mark_id}/amendments", response_model=MarkAmendmentItem, status_code=201)
async def request_mark_amendment(
    mark_id: uuid.UUID,
    payload: MarkAmendmentCreateRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("marks.amend.request")
    ),
    session: AsyncSession = Depends(get_db),
) -> MarkAmendmentItem:
    principal, _ = auth
    school_id = _require_school(principal)
    mark = (
        await session.execute(select(Mark).where(Mark.id == mark_id, Mark.school_id == school_id))
    ).scalar_one_or_none()
    if mark is None:
        raise AppError(status_code=404, title="Not Found", detail="Mark record not found.")

    if payload.new_status == "present" and payload.new_marks is None:
        raise AppError(status_code=422, title="Invalid Marks", detail="Present requires new_marks.")
    if payload.new_status != "present" and payload.new_marks is not None:
        raise AppError(
            status_code=422, title="Invalid Marks", detail="Non-present status requires null marks."
        )

    amend = MarkAmendment(
        school_id=school_id,
        mark_id=mark.id,
        previous_status=mark.status,
        previous_marks=mark.marks_obtained,
        new_status=payload.new_status,
        new_marks=payload.new_marks,
        reason=payload.reason.strip(),
        requested_by=principal.user.id,
        status="pending",
    )
    session.add(amend)
    await session.flush()

    await record_audit_event(
        session,
        actor=principal.user,
        action="examinations.mark_amendment.request",
        resource_type="mark_amendment",
        resource_id=amend.id,
        school_id=school_id,
        after_state={"mark_id": str(mark.id), "reason": amend.reason},
        request=request,
    )
    return MarkAmendmentItem(
        id=amend.id,
        mark_id=amend.mark_id,
        previous_status=amend.previous_status,
        previous_marks=str(amend.previous_marks) if amend.previous_marks is not None else None,
        new_status=amend.new_status,
        new_marks=str(amend.new_marks) if amend.new_marks is not None else None,
        reason=amend.reason,
        status=amend.status,
        created_at=amend.created_at,
        resolved_at=amend.resolved_at,
    )


@router.post("/amendments/{amendment_id}/approve", response_model=MarkAmendmentItem)
async def approve_mark_amendment(
    amendment_id: uuid.UUID,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("marks.amend.approve")
    ),
    session: AsyncSession = Depends(get_db),
) -> MarkAmendmentItem:
    """Approve amendment and apply the change under audited trigger context."""
    principal, _ = auth
    school_id = _require_school(principal)
    amend = (
        await session.execute(
            select(MarkAmendment).where(
                MarkAmendment.id == amendment_id, MarkAmendment.school_id == school_id
            )
        )
    ).scalar_one_or_none()
    if amend is None:
        raise AppError(status_code=404, title="Not Found", detail="Amendment not found.")
    if amend.status != "pending":
        raise AppError(status_code=409, title="Already Resolved", detail="Amendment resolved.")

    mark = (await session.execute(select(Mark).where(Mark.id == amend.mark_id))).scalar_one()

    await session.execute(text("SELECT set_config('app.allow_mark_amendment', 'true', true)"))
    mark.status = amend.new_status
    mark.marks_obtained = amend.new_marks
    amend.status = "approved"
    amend.approved_by = principal.user.id
    amend.resolved_at = datetime.now(UTC)
    await session.flush()

    await record_audit_event(
        session,
        actor=principal.user,
        action="examinations.mark_amendment.approve",
        resource_type="mark_amendment",
        resource_id=amend.id,
        school_id=school_id,
        before_state={
            "status": amend.previous_status,
            "marks": str(amend.previous_marks) if amend.previous_marks is not None else None,
        },
        after_state={
            "status": amend.new_status,
            "marks": str(amend.new_marks) if amend.new_marks is not None else None,
        },
        request=request,
    )
    return MarkAmendmentItem(
        id=amend.id,
        mark_id=amend.mark_id,
        previous_status=amend.previous_status,
        previous_marks=str(amend.previous_marks) if amend.previous_marks is not None else None,
        new_status=amend.new_status,
        new_marks=str(amend.new_marks) if amend.new_marks is not None else None,
        reason=amend.reason,
        status=amend.status,
        created_at=amend.created_at,
        resolved_at=amend.resolved_at,
    )


@router.get("/students/{student_id}/results", response_model=list[StudentResultItem])
async def get_student_published_results(
    student_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("report_cards.view")),
    session: AsyncSession = Depends(get_db),
) -> list[StudentResultItem]:
    """Return published assessment results for a student (strictly scope-checked)."""
    principal, access = auth
    school_id = _require_school(principal)
    await assert_can_access_student(session, principal, access, student_id)

    rows = (
        await session.execute(
            select(Mark, Assessment, Subject.name)
            .join(Assessment, Assessment.id == Mark.assessment_id)
            .join(Subject, Subject.id == Assessment.subject_id)
            .where(
                Mark.school_id == school_id,
                Mark.student_id == student_id,
                Assessment.status == "published",
            )
            .order_by(Assessment.assessment_date.desc())
        )
    ).all()

    default_gs = (
        (await session.execute(select(GradingSystem).where(GradingSystem.school_id == school_id)))
        .scalars()
        .first()
    )
    bands: list[GradingBand] = []
    if default_gs is not None:
        bands = list(
            (
                await session.execute(
                    select(GradingBand).where(GradingBand.grading_system_id == default_gs.id)
                )
            )
            .scalars()
            .all()
        )

    items: list[StudentResultItem] = []
    for mark, assess, subj_name in rows:
        pct: float | None = None
        grade: str | None = None
        if mark.status == "present" and mark.marks_obtained is not None:
            pct_dec = (mark.marks_obtained / assess.max_marks) * Decimal("100")
            pct = round(float(pct_dec), 2)
            for b in bands:
                if b.min_pct <= pct_dec <= b.max_pct:
                    grade = b.grade_label
                    break
        items.append(
            StudentResultItem(
                assessment_id=assess.id,
                assessment_name=assess.name,
                assessment_date=assess.assessment_date,
                subject_name=subj_name,
                max_marks=str(assess.max_marks),
                passing_marks=str(assess.passing_marks),
                status=mark.status,
                marks_obtained=str(mark.marks_obtained)
                if mark.marks_obtained is not None
                else None,
                percentage=pct,
                grade=grade,
            )
        )
    return items


@router.get("/toppers")
async def get_class_toppers(
    section_id: uuid.UUID | None = Query(default=None),
    assessment_id: uuid.UUID | None = Query(default=None),
    limit: int = Query(default=10, ge=1, le=50),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("exams.view")),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, object]]:
    """Return top-performing students across published assessments."""
    principal, _access = auth
    school_id = _require_school(principal)

    from app.modules.academics.models import SchoolClass, Section

    q = (
        select(
            Student.id,
            Student.full_name,
            Student.admission_no,
            SchoolClass.name.label("class_name"),
            Section.name.label("section_name"),
            Mark.marks_obtained,
            Assessment.max_marks,
        )
        .join(Mark, Mark.student_id == Student.id)
        .join(Assessment, Assessment.id == Mark.assessment_id)
        .join(Section, Section.id == Assessment.section_id)
        .join(SchoolClass, SchoolClass.id == Section.class_id)
        .where(
            Assessment.school_id == school_id,
            Assessment.status == "published",
            Mark.status == "present",
            Mark.marks_obtained.is_not(None),
        )
    )
    if section_id is not None:
        q = q.where(Assessment.section_id == section_id)
    if assessment_id is not None:
        q = q.where(Assessment.id == assessment_id)

    rows = (await session.execute(q)).all()
    agg: dict[uuid.UUID, dict[str, object]] = {}
    for sid, full_name, adm_no, cls_name, sec_name, obtained, max_m in rows:
        entry = agg.setdefault(
            sid,
            {
                "student_id": str(sid),
                "full_name": full_name,
                "admission_no": adm_no,
                "class_name": cls_name,
                "section_name": sec_name,
                "assessments_count": 0,
                "total_obtained": Decimal("0"),
                "total_max": Decimal("0"),
            },
        )
        entry["assessments_count"] = int(entry["assessments_count"]) + 1
        entry["total_obtained"] = Decimal(entry["total_obtained"]) + (obtained or Decimal("0"))
        entry["total_max"] = Decimal(entry["total_max"]) + (max_m or Decimal("0"))

    ranked: list[dict[str, object]] = []
    for item in agg.values():
        tot_max = Decimal(item["total_max"])
        tot_obt = Decimal(item["total_obtained"])
        pct = round(float((tot_obt / tot_max) * 100), 2) if tot_max > 0 else 0.0
        ranked.append(
            {
                "student_id": item["student_id"],
                "full_name": item["full_name"],
                "admission_no": item["admission_no"],
                "class_name": item["class_name"],
                "section_name": item["section_name"],
                "assessments_count": item["assessments_count"],
                "total_obtained": float(tot_obt),
                "total_max": float(tot_max),
                "percentage": pct,
            }
        )
    ranked.sort(key=lambda r: (float(r["percentage"]), float(r["total_obtained"])), reverse=True)
    for idx, row in enumerate(ranked[:limit], start=1):
        row["rank"] = idx
    return ranked[:limit]


@router.get("/datesheets")
async def list_exam_datesheets_route(
    exam_type: str | None = Query(default=None),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    from app.modules.examinations.datesheet_service import list_datesheets

    return await list_datesheets(session, principal, exam_type=exam_type)


@router.post("/datesheets")
async def upsert_exam_datesheet_route(
    body: dict[str, object],
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    from app.modules.examinations.datesheet_service import upsert_datesheet

    return await upsert_datesheet(session, principal, body)


@router.delete("/datesheets/{datesheet_id}")
async def delete_exam_datesheet_route(
    datesheet_id: str,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    from app.modules.examinations.datesheet_service import delete_datesheet

    return await delete_datesheet(session, principal, datesheet_id)
