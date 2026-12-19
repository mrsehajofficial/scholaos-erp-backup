from __future__ import annotations

import uuid
from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.exceptions import AppError
from app.modules.academics.models import Student, StudentBehaviourRecord
from app.modules.auth.dependencies import AuthPrincipal, get_current_principal
from app.modules.examinations.models import Assessment, Mark

student_perf_router = APIRouter(prefix="/student-performance", tags=["Student Performance"])

MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
BEHAVIOUR_BASELINE = 75.0
BEHAVIOUR_POINT_SCALE = 5.0


def _clamp(val: float, lo: float = 0.0, hi: float = 100.0) -> float:
    return max(lo, min(hi, val))


def _require_school_id(principal: AuthPrincipal) -> uuid.UUID:
    sid = principal.effective_school_id or principal.user.school_id
    if sid is None:
        raise AppError(
            status_code=403,
            error_type="no-school-context",
            title="No School Context",
            detail="No active school selected.",
        )
    return sid


@student_perf_router.get("/{student_id}")
async def get_student_performance_graphs(
    student_id: uuid.UUID,
    year: int | None = Query(default=None),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return Academic, Behavioural, and Overall (Academic + Behavioural) graphs for a student."""
    school_id = _require_school_id(principal)
    today = date.today()
    target_year = year or today.year
    max_month = today.month if target_year == today.year else 12
    year_start = date(target_year, 1, 1)
    year_end = today if target_year == today.year else date(target_year, 12, 31)

    student = (
        await session.execute(
            select(Student).where(Student.school_id == school_id, Student.id == student_id)
        )
    ).scalar_one_or_none()
    if student is None:
        raise AppError(
            status_code=404,
            error_type="student-not-found",
            title="Student Not Found",
            detail="Student not found in this school.",
        )

    # Students may only view their own performance graphs
    if principal.user.primary_role == "student" and student.user_id != principal.user.id:
        raise AppError(
            status_code=403,
            error_type="forbidden",
            title="Forbidden",
            detail="You can only view your own performance graphs.",
        )

    # Fetch present marks joined with Assessment for the year
    mark_rows = (
        await session.execute(
            select(Mark, Assessment)
            .join(Assessment, Assessment.id == Mark.assessment_id)
            .where(
                Mark.school_id == school_id,
                Mark.student_id == student_id,
                Mark.status == "present",
                Mark.marks_obtained.is_not(None),
                Assessment.assessment_date >= year_start,
                Assessment.assessment_date <= year_end,
            )
            .order_by(Assessment.assessment_date.asc())
        )
    ).all()

    # Fetch approved student behaviour observations for the year
    beh_rows = (
        (
            await session.execute(
                select(StudentBehaviourRecord)
                .where(
                    StudentBehaviourRecord.school_id == school_id,
                    StudentBehaviourRecord.student_id == student_id,
                    StudentBehaviourRecord.approval_status == "approved",
                    StudentBehaviourRecord.observed_date >= year_start,
                    StudentBehaviourRecord.observed_date <= year_end,
                )
                .order_by(StudentBehaviourRecord.observed_date.asc())
            )
        )
        .scalars()
        .all()
    )

    # Bucket marks and behaviour observations by month
    academic_by_month: dict[int, list[float]] = {m: [] for m in range(1, max_month + 1)}
    all_pcts: list[float] = []
    for mk, assess in mark_rows:
        if assess.max_marks and float(assess.max_marks) > 0 and mk.marks_obtained is not None:
            pct = (float(mk.marks_obtained) / float(assess.max_marks)) * 100.0
            m = assess.assessment_date.month
            if 1 <= m <= max_month:
                academic_by_month[m].append(pct)
            all_pcts.append(pct)

    beh_delta_by_month: dict[int, int] = {m: 0 for m in range(1, max_month + 1)}
    beh_count_by_month: dict[int, int] = {m: 0 for m in range(1, max_month + 1)}
    for b in beh_rows:
        m = b.observed_date.month
        if 1 <= m <= max_month:
            beh_delta_by_month[m] += int(b.score_delta or 0)
            beh_count_by_month[m] += 1

    months: list[dict[str, Any]] = []
    cum_beh_points = 0
    last_academic: float | None = None

    for m in range(1, max_month + 1):
        pcts = academic_by_month[m]
        academic_score = round(sum(pcts) / len(pcts), 1) if pcts else None
        if academic_score is not None:
            last_academic = academic_score

        cum_beh_points += beh_delta_by_month[m]
        behaviour_index = round(
            _clamp(BEHAVIOUR_BASELINE + cum_beh_points * BEHAVIOUR_POINT_SCALE), 1
        )

        # Overall combines Academic % + Behavioural Index %
        effective_acad = academic_score if academic_score is not None else last_academic
        overall_score = (
            round((effective_acad + behaviour_index) / 2.0, 1)
            if effective_acad is not None
            else behaviour_index
        )

        months.append(
            {
                "month": f"{target_year:04d}-{m:02d}",
                "month_num": m,
                "label": MONTH_LABELS[m - 1],
                "academic_score": academic_score,
                "exams_count": len(pcts),
                "behaviour_delta": beh_delta_by_month[m],
                "behaviour_points": cum_beh_points,
                "behaviour_index": behaviour_index,
                "behaviour_count": beh_count_by_month[m],
                "overall_score": overall_score,
            }
        )

    academic_avg = round(sum(all_pcts) / len(all_pcts), 1) if all_pcts else None
    behaviour_raw_total = cum_beh_points
    behaviour_index_latest = round(
        _clamp(BEHAVIOUR_BASELINE + behaviour_raw_total * BEHAVIOUR_POINT_SCALE), 1
    )
    overall_latest = (
        round((academic_avg + behaviour_index_latest) / 2.0, 1)
        if academic_avg is not None
        else behaviour_index_latest
    )

    trend = "flat"
    if len(months) >= 2:
        diff = months[-1]["overall_score"] - months[-2]["overall_score"]
        if diff > 0:
            trend = "increasing"
        elif diff < 0:
            trend = "decreasing"

    return {
        "year": target_year,
        "student_id": str(student.id),
        "student_name": student.full_name,
        "admission_no": student.admission_no,
        "behaviour_baseline": BEHAVIOUR_BASELINE,
        "summary": {
            "academic_avg": academic_avg,
            "exams_count": len(all_pcts),
            "behaviour_raw_total": behaviour_raw_total,
            "behaviour_index": behaviour_index_latest,
            "behaviour_count": len(beh_rows),
            "overall_score": overall_latest,
            "trend": trend,
        },
        "months": months,
    }
