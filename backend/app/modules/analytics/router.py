from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.exceptions import AppError
from app.modules.academics.models import (
    AcademicSession,
    ClassSubject,
    SchoolClass,
    Section,
    Student,
    Subject,
    Teacher,
)
from app.modules.academics.scopes import (
    assert_can_access_section,
    assert_can_access_student,
    get_student_self_id,
    get_teacher_profile,
)
from app.modules.analytics.service import (
    compute_class_analytics,
    compute_student_intelligence,
    compute_teacher_performance,
)
from app.modules.auth.dependencies import AuthPrincipal, get_current_principal
from app.modules.examinations.models import Assessment, AssessmentType, Mark
from app.modules.rbac.evaluator import EffectiveAccess, require_permission

router = APIRouter(prefix="/analytics", tags=["Academic Intelligence"])


def _require_school(principal: AuthPrincipal) -> uuid.UUID:
    if principal.school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="School Context Required",
            detail="Analytics require a school-scoped user.",
        )
    return principal.school_id


@router.get("/students/{student_id}/overview")
async def student_intelligence_overview(
    student_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("analytics.student.view")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return normalized historical performance, topic mastery, and attendance correlation."""
    principal, access = auth
    school_id = _require_school(principal)
    await assert_can_access_student(session, principal, access, student_id)
    data = await compute_student_intelligence(session, school_id=school_id, student_id=student_id)
    if "error" in data:
        raise AppError(status_code=404, title="Not Found", detail="Student not found.")
    return data


@router.get("/classes/{section_id}/overview")
async def class_performance_overview(
    section_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("analytics.class.view")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return class average, median, distribution, pass %, and support alerts."""
    principal, access = auth
    school_id = _require_school(principal)
    await assert_can_access_section(session, principal, access, section_id)
    return await compute_class_analytics(session, school_id=school_id, section_id=section_id)


@router.get("/teachers/{teacher_id}/performance")
async def teacher_performance_overview(
    teacher_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("teachers.performance.view")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return contextual teacher analytics (teachers may only view their own profile)."""
    principal, _ = auth
    school_id = _require_school(principal)
    if principal.user.primary_role in {"teacher", "class_teacher"}:
        own = (
            await session.execute(
                select(Teacher.id).where(
                    Teacher.school_id == school_id, Teacher.user_id == principal.user.id
                )
            )
        ).scalar_one_or_none()
        if own != teacher_id:
            raise AppError(
                status_code=status.HTTP_403_FORBIDDEN,
                title="Scope Denied",
                detail="Teachers may only view their own performance indicators.",
            )
    data = await compute_teacher_performance(session, school_id=school_id, teacher_id=teacher_id)
    if "error" in data:
        raise AppError(status_code=404, title="Not Found", detail="Teacher not found.")
    return data


def _compute_grade(pct: float) -> str:
    if pct >= 90:
        return "A+"
    if pct >= 80:
        return "A"
    if pct >= 70:
        return "B+"
    if pct >= 60:
        return "B"
    if pct >= 50:
        return "C"
    if pct >= 40:
        return "D"
    return "F"


@router.get("/performance/explorer")
async def performance_explorer(
    category: str = Query(default="overall", pattern="^(unit_test|weekly_test|semester|overall)$"),
    academic_session_id: uuid.UUID | None = Query(default=None),
    assessment_date: str | None = Query(default=None),
    assessment_id: uuid.UUID | None = Query(default=None),
    section_id: uuid.UUID | None = Query(default=None),
    subject_id: uuid.UUID | None = Query(default=None),
    student_id: uuid.UUID | None = Query(default=None),
    teacher_id: uuid.UUID | None = Query(default=None),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Role-scoped examination performance explorer with category-specific marked dates."""
    school_id = _require_school(principal)
    role = principal.user.primary_role

    # Determine academic session
    if academic_session_id is None:
        active_sess = (
            (
                await session.execute(
                    select(AcademicSession)
                    .where(AcademicSession.school_id == school_id)
                    .order_by(AcademicSession.is_active.desc(), AcademicSession.start_date.desc())
                )
            )
            .scalars()
            .first()
        )
        if active_sess is not None:
            academic_session_id = active_sess.id

    # Enforce strict RBAC scoping
    allowed_pairs: set[tuple[uuid.UUID, uuid.UUID]] | None = None
    allowed_student_id: uuid.UUID | None = None

    if role == "student":
        allowed_student_id = await get_student_self_id(session, school_id, principal.user.id)
        if allowed_student_id is None:
            return {
                "category": category,
                "marked_dates": [],
                "assessments": [],
                "rows": [],
                "summary": {
                    "total_mm": 0,
                    "total_om": 0,
                    "percentage": None,
                    "grade": None,
                    "eligible_count": 0,
                },
                "subject_averages": [],
                "class_averages": [],
                "trend": [],
            }
    elif role in {"teacher", "class_teacher"}:
        tp = await get_teacher_profile(session, school_id, principal.user.id)
        if tp is None:
            return {
                "category": category,
                "marked_dates": [],
                "assessments": [],
                "rows": [],
                "summary": {
                    "total_mm": 0,
                    "total_om": 0,
                    "percentage": None,
                    "grade": None,
                    "eligible_count": 0,
                },
                "subject_averages": [],
                "class_averages": [],
                "trend": [],
            }
        allocs = (
            await session.execute(
                select(ClassSubject.section_id, ClassSubject.subject_id).where(
                    ClassSubject.school_id == school_id, ClassSubject.teacher_id == tp.id
                )
            )
        ).all()
        allowed_pairs = {(r[0], r[1]) for r in allocs}
    elif teacher_id is not None:
        allocs = (
            await session.execute(
                select(ClassSubject.section_id, ClassSubject.subject_id).where(
                    ClassSubject.school_id == school_id, ClassSubject.teacher_id == teacher_id
                )
            )
        ).all()
        allowed_pairs = {(r[0], r[1]) for r in allocs}

    # Build assessment query
    q = (
        select(Assessment, AssessmentType, Section, SchoolClass, Subject)
        .join(AssessmentType, AssessmentType.id == Assessment.assessment_type_id)
        .join(Section, Section.id == Assessment.section_id)
        .join(SchoolClass, SchoolClass.id == Section.class_id)
        .join(Subject, Subject.id == Assessment.subject_id)
        .where(
            Assessment.school_id == school_id,
            Assessment.status == "published",
        )
        .order_by(Assessment.assessment_date.asc(), Assessment.name.asc())
    )
    if academic_session_id is not None:
        q = q.where(Assessment.academic_session_id == academic_session_id)
    if category == "unit_test":
        q = q.where(AssessmentType.code == "unit_test")
    elif category == "weekly_test":
        q = q.where(AssessmentType.code == "weekly_test")
    elif category == "semester":
        q = q.where(
            AssessmentType.code.in_(
                ["term_1_exam", "term_2_exam", "midterm", "half_yearly", "annual", "semester"]
            )
        )
    if section_id is not None:
        q = q.where(Assessment.section_id == section_id)
    if subject_id is not None:
        q = q.where(Assessment.subject_id == subject_id)

    all_assess_rows = (await session.execute(q)).all()
    if allowed_pairs is not None:
        all_assess_rows = [
            r for r in all_assess_rows if (r[0].section_id, r[0].subject_id) in allowed_pairs
        ]

    marked_dates = sorted({r[0].assessment_date.isoformat() for r in all_assess_rows})

    filtered_assess = all_assess_rows
    if assessment_date:
        filtered_assess = [
            r for r in filtered_assess if r[0].assessment_date.isoformat() == assessment_date
        ]
    if assessment_id is not None:
        filtered_assess = [r for r in filtered_assess if r[0].id == assessment_id]

    assess_ids = [r[0].id for r in filtered_assess]
    assess_meta = {
        r[0].id: {
            "assessment": r[0],
            "type": r[1],
            "section": r[2],
            "cls": r[3],
            "subject": r[4],
        }
        for r in filtered_assess
    }

    rows_out: list[dict[str, Any]] = []
    if assess_ids:
        mq = (
            select(Mark, Student)
            .join(Student, Student.id == Mark.student_id)
            .where(
                Mark.school_id == school_id,
                Mark.assessment_id.in_(assess_ids),
            )
            .order_by(Student.full_name.asc())
        )
        if allowed_student_id is not None:
            mq = mq.where(Mark.student_id == allowed_student_id)
        elif student_id is not None:
            mq = mq.where(Mark.student_id == student_id)

        mark_rows = (await session.execute(mq)).all()
        for m, st in mark_rows:
            meta = assess_meta.get(m.assessment_id)
            if not meta:
                continue
            a = meta["assessment"]
            mm = float(a.max_marks)
            is_eligible = m.status == "present" and m.marks_obtained is not None
            om = float(m.marks_obtained) if is_eligible and m.marks_obtained is not None else None
            pct = round((om / mm) * 100.0, 2) if (om is not None and mm > 0) else None
            rows_out.append(
                {
                    "mark_id": str(m.id),
                    "assessment_id": str(a.id),
                    "assessment_name": a.name,
                    "assessment_type": meta["type"].name,
                    "assessment_type_code": meta["type"].code,
                    "assessment_date": a.assessment_date.isoformat(),
                    "student_id": str(st.id),
                    "student_name": st.full_name,
                    "admission_no": st.admission_no,
                    "class_name": meta["cls"].name,
                    "section_name": meta["section"].name,
                    "class_label": f"{meta['cls'].name} - {meta['section'].name}",
                    "subject_id": str(meta["subject"].id),
                    "subject_name": meta["subject"].name,
                    "status": m.status,
                    "max_marks": mm,
                    "obtained_marks": om,
                    "percentage": pct,
                    "grade": _compute_grade(pct) if pct is not None else None,
                }
            )

    eligible_rows = [r for r in rows_out if r["obtained_marks"] is not None]
    total_mm = sum(r["max_marks"] for r in eligible_rows)
    total_om = sum(r["obtained_marks"] for r in eligible_rows)
    overall_pct = round((total_om / total_mm) * 100.0, 2) if total_mm > 0 else None
    pct_list = [r["percentage"] for r in eligible_rows if r["percentage"] is not None]

    # Subject & Class averages
    subj_acc: dict[str, dict[str, Any]] = {}
    cls_acc: dict[str, dict[str, Any]] = {}
    for r in eligible_rows:
        sb = subj_acc.setdefault(
            r["subject_name"], {"subject": r["subject_name"], "om": 0.0, "mm": 0.0, "count": 0}
        )
        sb["om"] += r["obtained_marks"]
        sb["mm"] += r["max_marks"]
        sb["count"] += 1

        cb = cls_acc.setdefault(
            r["class_label"], {"class_label": r["class_label"], "om": 0.0, "mm": 0.0, "count": 0}
        )
        cb["om"] += r["obtained_marks"]
        cb["mm"] += r["max_marks"]
        cb["count"] += 1

    subject_averages = [
        {
            "subject": k,
            "average_pct": round((v["om"] / v["mm"]) * 100.0, 2) if v["mm"] > 0 else 0.0,
            "average_marks": round(v["om"] / v["count"], 2),
            "eligible_count": v["count"],
        }
        for k, v in subj_acc.items()
    ]
    class_averages = [
        {
            "class_label": k,
            "average_pct": round((v["om"] / v["mm"]) * 100.0, 2) if v["mm"] > 0 else 0.0,
            "average_marks": round(v["om"] / v["count"], 2),
            "eligible_count": v["count"],
        }
        for k, v in cls_acc.items()
    ]

    # Session-wide trend across all assessments in this category (ignoring single-date filter)
    all_ids = [r[0].id for r in all_assess_rows]
    trend: list[dict[str, Any]] = []
    if all_ids:
        tq = select(Mark.assessment_id, Mark.status, Mark.marks_obtained).where(
            Mark.school_id == school_id,
            Mark.assessment_id.in_(all_ids),
        )
        if allowed_student_id is not None:
            tq = tq.where(Mark.student_id == allowed_student_id)
        elif student_id is not None:
            tq = tq.where(Mark.student_id == student_id)
        t_marks = (await session.execute(tq)).all()
        by_assess: dict[uuid.UUID, list[float]] = {}
        for aid, st_m, om_m in t_marks:
            if st_m == "present" and om_m is not None:
                by_assess.setdefault(aid, []).append(float(om_m))
        for a, atype, _sec, _cls, sub in all_assess_rows:
            vals = by_assess.get(a.id, [])
            if not vals:
                continue
            mm = float(a.max_marks)
            avg_pct = round(((sum(vals) / len(vals)) / mm) * 100.0, 2) if mm > 0 else 0.0
            trend.append(
                {
                    "assessment_id": str(a.id),
                    "name": a.name,
                    "date": a.assessment_date.isoformat(),
                    "type": atype.name,
                    "subject": sub.name,
                    "average_pct": avg_pct,
                    "eligible_count": len(vals),
                }
            )

    return {
        "category": category,
        "marked_dates": marked_dates,
        "assessments": [
            {
                "id": str(r[0].id),
                "name": r[0].name,
                "date": r[0].assessment_date.isoformat(),
                "type_code": r[1].code,
                "type_name": r[1].name,
                "class_label": f"{r[3].name} - {r[2].name}",
                "subject": r[4].name,
                "max_marks": float(r[0].max_marks),
            }
            for r in filtered_assess
        ],
        "rows": rows_out,
        "summary": {
            "total_mm": round(total_mm, 2),
            "total_om": round(total_om, 2),
            "percentage": overall_pct,
            "grade": _compute_grade(overall_pct) if overall_pct is not None else None,
            "eligible_count": len(eligible_rows),
            "highest_pct": max(pct_list) if pct_list else None,
            "lowest_pct": min(pct_list) if pct_list else None,
        },
        "subject_averages": subject_averages,
        "class_averages": class_averages,
        "trend": trend,
    }
