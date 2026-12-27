from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import date
from decimal import Decimal
from typing import Any, Literal

from fastapi import status
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.modules.academics.models import (
    AcademicSession,
    Enrollment,
    ProfileFieldDefinition,
    ProfileFieldValue,
    SchoolClass,
    Section,
    Student,
    StudentBehaviourRecord,
    Subject,
)
from app.modules.academics.scopes import (
    assert_can_access_section,
    assert_can_access_student,
    get_parent_linked_student_ids,
    get_student_self_id,
    get_teacher_assigned_section_ids,
)
from app.modules.attendance.models import StudentAttendanceRecord
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.auth.models import User
from app.modules.examinations.models import Assessment, AssessmentType, Mark
from app.modules.rbac.evaluator import EffectiveAccess

BASELINE_BEHAVIOUR_SCORE = 75

BEHAVIOUR_CATEGORIES: dict[str, str] = {
    "classroom_conduct": "Classroom Conduct & Discipline",
    "academic_effort": "Academic Effort & Participation",
    "peer_respect": "Peer Respect & Teamwork",
    "punctuality": "Punctuality & Responsibility",
    "leadership": "Leadership & Positive Initiative",
    "uniform_discipline": "Uniform & Campus Etiquette",
}

EVALUATION_PRESETS: dict[str, tuple[int, int, str]] = {
    "exemplary": (5, 5, "Exemplary Conduct"),
    "improving": (4, 3, "Positive Improvement"),
    "satisfactory": (3, 1, "Consistent & Satisfactory"),
    "needs_improvement": (2, -3, "Needs Improvement"),
    "concern": (1, -6, "Disciplinary Concern"),
}

BehaviourEvaluationType = Literal[
    "exemplary", "improving", "satisfactory", "needs_improvement", "concern"
]


class BehaviourCreateRequest(BaseModel):
    student_id: uuid.UUID
    section_id: uuid.UUID | None = None
    observed_date: date | None = None
    category: str = Field(default="classroom_conduct", max_length=48)
    evaluation_type: BehaviourEvaluationType = "improving"
    score_delta: int | None = Field(default=None, ge=-15, le=15)
    title: str = Field(default="", max_length=160)
    remarks: str = Field(default="", max_length=500)


class BehaviourBatchEntry(BaseModel):
    student_id: uuid.UUID
    evaluation_type: BehaviourEvaluationType
    category: str = Field(default="classroom_conduct", max_length=48)
    score_delta: int | None = Field(default=None, ge=-15, le=15)
    title: str = Field(default="", max_length=160)
    remarks: str = Field(default="", max_length=500)


class BehaviourBatchCreateRequest(BaseModel):
    section_id: uuid.UUID
    observed_date: date | None = None
    entries: list[BehaviourBatchEntry] = Field(min_length=1, max_length=200)


def _can_record_behaviour(principal: AuthPrincipal, access: EffectiveAccess) -> bool:
    if principal.user.is_platform_admin:
        return True
    if principal.user.primary_role in {
        "super_admin",
        "school_admin",
        "principal",
        "vice_principal",
        "teacher",
        "class_teacher",
    }:
        return True
    return access.has_permission("attendance.student.mark") or access.has_permission(
        "students.update"
    )


def _is_admin_or_leadership(principal: AuthPrincipal, access: EffectiveAccess) -> bool:
    return (
        principal.user.is_platform_admin
        or principal.user.primary_role
        in {"super_admin", "school_admin", "principal", "vice_principal"}
        or access.has_permission("students.update")
    )


async def _resolve_active_session(session: AsyncSession, school_id: uuid.UUID) -> AcademicSession:
    active = (
        await session.execute(
            select(AcademicSession)
            .where(AcademicSession.school_id == school_id)
            .order_by(AcademicSession.is_active.desc(), AcademicSession.start_date.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if active is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="Academic Session Required",
            detail="Create an academic session before recording student behaviour.",
        )
    return active


def compute_student_behaviour_analytics(
    records: list[tuple[StudentBehaviourRecord, str | None]],
) -> dict[str, Any]:
    """Compute chronological behaviour trajectory (baseline 75, rising on improvement)."""
    ordered = sorted(
        records,
        key=lambda item: (item[0].observed_date, item[0].created_at, str(item[0].id)),
    )
    running = BASELINE_BEHAVIOUR_SCORE
    trajectory: list[dict[str, Any]] = [
        {
            "label": "Baseline",
            "date": ordered[0][0].observed_date.isoformat() if ordered else "",
            "score": BASELINE_BEHAVIOUR_SCORE,
            "delta": 0,
            "evaluation_type": "baseline",
            "title": "Initial Conduct Baseline",
        }
    ]
    serialized_records: list[dict[str, Any]] = []
    cat_counts: dict[str, list[int]] = defaultdict(list)
    positive_count = 0
    concern_count = 0
    raw_delta_sum = 0

    for idx, (rec, recorder_name) in enumerate(ordered, start=1):
        running = max(0, min(100, running + rec.score_delta))
        raw_delta_sum += rec.score_delta
        if rec.score_delta > 0:
            positive_count += 1
        elif rec.score_delta < 0:
            concern_count += 1
        cat_counts[rec.category].append(rec.rating)

        preset_label = EVALUATION_PRESETS.get(rec.evaluation_type, (3, 0, "Observation"))[2]
        entry_title = rec.title.strip() or preset_label
        date_str = rec.observed_date.isoformat()
        short_lbl = f"{date_str[5:]} (#{idx})" if len(ordered) > 6 else date_str

        trajectory.append(
            {
                "label": short_lbl,
                "date": date_str,
                "score": running,
                "delta": rec.score_delta,
                "evaluation_type": rec.evaluation_type,
                "title": entry_title,
            }
        )
        serialized_records.append(
            {
                "id": str(rec.id),
                "observed_date": date_str,
                "category": rec.category,
                "category_label": BEHAVIOUR_CATEGORIES.get(rec.category, rec.category),
                "evaluation_type": rec.evaluation_type,
                "evaluation_label": preset_label,
                "rating": rec.rating,
                "score_delta": rec.score_delta,
                "score_after": running,
                "title": entry_title,
                "remarks": rec.remarks,
                "recorded_by_name": recorder_name or "Faculty",
                "recorded_by_user_id": (
                    str(rec.recorded_by_user_id) if rec.recorded_by_user_id else None
                ),
            }
        )

    recent_slice = [r[0].score_delta for r in ordered[-3:]]
    recent_delta = sum(recent_slice)
    net_delta = running - BASELINE_BEHAVIOUR_SCORE
    if not ordered:
        trend_direction = "steady"
    elif recent_delta > 0 or net_delta > 0:
        trend_direction = "improving"
    elif recent_delta < 0 or net_delta < 0:
        trend_direction = "declining"
    else:
        trend_direction = "steady"

    avg_rating = round(sum(r[0].rating for r in ordered) / len(ordered), 2) if ordered else None
    category_summary = [
        {
            "category": cat_key,
            "label": cat_lbl,
            "count": len(cat_counts.get(cat_key, [])),
            "average_rating": (
                round(sum(cat_counts[cat_key]) / len(cat_counts[cat_key]), 2)
                if cat_counts.get(cat_key)
                else 0.0
            ),
        }
        for cat_key, cat_lbl in BEHAVIOUR_CATEGORIES.items()
    ]

    return {
        "baseline_score": BASELINE_BEHAVIOUR_SCORE,
        "current_score": running,
        "net_delta": net_delta,
        "raw_growth_points": raw_delta_sum,
        "trend_direction": trend_direction,
        "total_records": len(ordered),
        "positive_count": positive_count,
        "concern_count": concern_count,
        "average_rating": avg_rating,
        "trajectory": trajectory if ordered else [],
        "category_summary": category_summary,
        "records": list(reversed(serialized_records)),
    }


async def get_behaviour_overview_data(
    session: AsyncSession,
    principal: AuthPrincipal,
    access: EffectiveAccess,
    school_id: uuid.UUID,
    *,
    class_id: uuid.UUID | None = None,
    section_id: uuid.UUID | None = None,
    student_id: uuid.UUID | None = None,
    category: str | None = None,
) -> dict[str, Any]:
    role = principal.user.primary_role
    can_record = _can_record_behaviour(principal, access)
    is_admin = _is_admin_or_leadership(principal, access)

    scoped_section_ids: set[uuid.UUID] | None = None
    scoped_student_ids: set[uuid.UUID] | None = None

    if role == "student" and not is_admin:
        own_id = await get_student_self_id(session, school_id, principal.user.id)
        scoped_student_ids = {own_id} if own_id else set()
    elif role == "parent" and not is_admin:
        scoped_student_ids = await get_parent_linked_student_ids(
            session, school_id, principal.user.id
        )
    elif role in {"teacher", "class_teacher"} and not is_admin:
        scoped_section_ids = await get_teacher_assigned_section_ids(
            session, school_id, principal.user.id
        )

    sec_rows = (
        await session.execute(
            select(Section, SchoolClass)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(Section.school_id == school_id)
            .order_by(SchoolClass.numeric_order, SchoolClass.name, Section.name)
        )
    ).all()

    available_sections: list[dict[str, Any]] = []
    classes_seen: dict[uuid.UUID, dict[str, Any]] = {}
    for sec, cls in sec_rows:
        if scoped_section_ids is not None and sec.id not in scoped_section_ids:
            continue
        if cls.id not in classes_seen:
            classes_seen[cls.id] = {
                "id": str(cls.id),
                "name": cls.name,
                "numeric_order": cls.numeric_order,
            }
        available_sections.append(
            {
                "id": str(sec.id),
                "class_id": str(cls.id),
                "class_name": cls.name,
                "name": sec.name,
                "label": f"Class {cls.name} — Section {sec.name}",
            }
        )

    # Active enrollments for visible students
    enroll_stmt = (
        select(Enrollment, Student, Section, SchoolClass)
        .join(Student, Student.id == Enrollment.student_id)
        .join(Section, Section.id == Enrollment.section_id)
        .join(SchoolClass, SchoolClass.id == Section.class_id)
        .where(
            Enrollment.school_id == school_id,
            or_(Enrollment.status == "active", Enrollment.status == "promoted"),
        )
        .order_by(
            SchoolClass.numeric_order,
            Section.name,
            Enrollment.roll_number,
            Student.full_name,
        )
    )
    if scoped_student_ids is not None:
        if not scoped_student_ids:
            enroll_rows = []
        else:
            enroll_rows = (
                await session.execute(
                    enroll_stmt.where(Enrollment.student_id.in_(scoped_student_ids))
                )
            ).all()
    elif scoped_section_ids is not None:
        if not scoped_section_ids:
            enroll_rows = []
        else:
            enroll_rows = (
                await session.execute(
                    enroll_stmt.where(Enrollment.section_id.in_(scoped_section_ids))
                )
            ).all()
    else:
        enroll_rows = (await session.execute(enroll_stmt)).all()

    filtered_students: list[tuple[Enrollment, Student, Section, SchoolClass]] = []
    seen_st_ids: set[uuid.UUID] = set()
    for enr, st, sec, cls in enroll_rows:
        if st.id in seen_st_ids:
            continue
        if class_id and cls.id != class_id:
            continue
        if section_id and sec.id != section_id:
            continue
        if student_id and st.id != student_id:
            continue
        seen_st_ids.add(st.id)
        filtered_students.append((enr, st, sec, cls))

    # Query behaviour records for those visible students
    rec_stmt = (
        select(StudentBehaviourRecord, User.full_name)
        .outerjoin(User, User.id == StudentBehaviourRecord.recorded_by_user_id)
        .where(
            StudentBehaviourRecord.school_id == school_id,
            StudentBehaviourRecord.approval_status == "approved",
        )
        .order_by(
            StudentBehaviourRecord.observed_date.asc(),
            StudentBehaviourRecord.created_at.asc(),
        )
    )
    if seen_st_ids:
        rec_stmt = rec_stmt.where(StudentBehaviourRecord.student_id.in_(seen_st_ids))
        if category and category != "all":
            rec_stmt = rec_stmt.where(StudentBehaviourRecord.category == category)
        rec_rows = (await session.execute(rec_stmt)).all()
    else:
        rec_rows = []

    by_student: dict[uuid.UUID, list[tuple[StudentBehaviourRecord, str | None]]] = defaultdict(list)
    for rec, recorder_name in rec_rows:
        by_student[rec.student_id].append((rec, recorder_name))

    student_map: dict[uuid.UUID, tuple[Student, Section, SchoolClass, Enrollment]] = {
        st.id: (st, sec, cls, enr) for enr, st, sec, cls in filtered_students
    }

    student_summaries: list[dict[str, Any]] = []
    improving_count = 0
    scores_for_avg: list[int] = []

    for enr, st, sec, cls in filtered_students:
        st_recs = by_student.get(st.id, [])
        analytics = compute_student_behaviour_analytics(st_recs)
        scores_for_avg.append(analytics["current_score"])
        if analytics["trend_direction"] == "improving" and analytics["total_records"] > 0:
            improving_count += 1
        latest = analytics["records"][0] if analytics["records"] else None
        guardian_nm = next(
            (
                c
                for raw in (st.father_name, st.mother_name)
                if (c := (raw or "").replace(" undefined", "").strip())
                and c.lower() not in {"n/a", "na", "none", "-"}
            ),
            "",
        )
        student_summaries.append(
            {
                "student_id": str(st.id),
                "admission_no": st.admission_no,
                "full_name": (st.full_name or "").replace(" undefined", "").strip() or st.full_name,
                "guardian_name": guardian_nm,
                "roll_number": enr.roll_number,
                "section_id": str(sec.id),
                "class_id": str(cls.id),
                "section_label": f"Class {cls.name} — Section {sec.name}",
                "baseline_score": BASELINE_BEHAVIOUR_SCORE,
                "current_score": analytics["current_score"],
                "net_delta": analytics["net_delta"],
                "trend_direction": analytics["trend_direction"],
                "total_records": analytics["total_records"],
                "positive_count": analytics["positive_count"],
                "concern_count": analytics["concern_count"],
                "last_evaluation_label": latest["evaluation_label"] if latest else None,
                "last_observed_date": latest["observed_date"] if latest else None,
            }
        )

    # Cohort chronological behaviour trajectory (rising with positive deltas)
    date_deltas: dict[str, list[int]] = defaultdict(list)
    cat_agg: dict[str, list[int]] = defaultdict(list)
    positive_entries = 0
    concern_entries = 0
    recent_records: list[dict[str, Any]] = []

    # Track running score per student to show exact score_after in recent_records & cohort trend
    running_per_student: dict[uuid.UUID, int] = {
        st_id: BASELINE_BEHAVIOUR_SCORE for st_id in seen_st_ids
    }
    date_snapshots: dict[str, float] = {}

    for rec, recorder_name in rec_rows:
        prev = running_per_student.get(rec.student_id, BASELINE_BEHAVIOUR_SCORE)
        nxt = max(0, min(100, prev + rec.score_delta))
        running_per_student[rec.student_id] = nxt

        d_iso = rec.observed_date.isoformat()
        date_deltas[d_iso].append(rec.score_delta)
        cat_agg[rec.category].append(rec.rating)
        if rec.score_delta > 0:
            positive_entries += 1
        elif rec.score_delta < 0:
            concern_entries += 1

        # Snapshot average score of evaluated students on this date
        evaluated_ids = [sid for sid, recs in by_student.items() if recs]
        if evaluated_ids:
            avg_now = round(
                sum(running_per_student[sid] for sid in evaluated_ids) / len(evaluated_ids), 1
            )
            date_snapshots[d_iso] = avg_now

        st_info = student_map.get(rec.student_id)
        st_guardian = (
            next(
                (
                    c
                    for raw in (st_info[0].father_name, st_info[0].mother_name)
                    if (c := (raw or "").replace(" undefined", "").strip())
                    and c.lower() not in {"n/a", "na", "none", "-"}
                ),
                "",
            )
            if st_info
            else ""
        )
        preset_label = EVALUATION_PRESETS.get(rec.evaluation_type, (3, 0, "Observation"))[2]
        can_del = is_admin or (rec.recorded_by_user_id == principal.user.id)
        recent_records.append(
            {
                "id": str(rec.id),
                "student_id": str(rec.student_id),
                "student_name": st_info[0].full_name if st_info else "Student",
                "guardian_name": st_guardian,
                "admission_no": st_info[0].admission_no if st_info else "",
                "section_label": (
                    f"Class {st_info[2].name} — Section {st_info[1].name}" if st_info else "—"
                ),
                "observed_date": d_iso,
                "category": rec.category,
                "category_label": BEHAVIOUR_CATEGORIES.get(rec.category, rec.category),
                "evaluation_type": rec.evaluation_type,
                "evaluation_label": preset_label,
                "rating": rec.rating,
                "score_delta": rec.score_delta,
                "score_after": nxt,
                "title": rec.title.strip() or preset_label,
                "remarks": rec.remarks,
                "recorded_by_name": recorder_name or "Faculty",
                "approval_status": rec.approval_status,
                "can_delete": can_del,
            }
        )

    recent_records.reverse()

    # Teachers & Admins also see pending/rejected entries in Observation History (not in graphs).
    if principal.user.primary_role not in {"student", "parent"} and seen_st_ids:
        pend_stmt = (
            select(StudentBehaviourRecord, User.full_name)
            .outerjoin(User, User.id == StudentBehaviourRecord.recorded_by_user_id)
            .where(
                StudentBehaviourRecord.school_id == school_id,
                StudentBehaviourRecord.student_id.in_(seen_st_ids),
                StudentBehaviourRecord.approval_status != "approved",
            )
            .order_by(
                StudentBehaviourRecord.observed_date.desc(),
                StudentBehaviourRecord.created_at.desc(),
            )
            .limit(50)
        )
        if category and category != "all":
            pend_stmt = pend_stmt.where(StudentBehaviourRecord.category == category)
        pend_rows = (await session.execute(pend_stmt)).all()
        pend_items: list[dict[str, Any]] = []
        for rec, recorder_name in pend_rows:
            st, sec, cls, _ = student_map[rec.student_id]
            pend_guardian = next(
                (
                    c
                    for raw in (st.father_name, st.mother_name)
                    if (c := (raw or "").replace(" undefined", "").strip())
                    and c.lower() not in {"n/a", "na", "none", "-"}
                ),
                "",
            )
            preset_label = EVALUATION_PRESETS.get(rec.evaluation_type, (3, 0, "Observation"))[2]
            can_del = is_admin or rec.recorded_by_user_id == principal.user.id
            pend_items.append(
                {
                    "id": str(rec.id),
                    "student_id": str(st.id),
                    "student_name": st.full_name,
                    "guardian_name": pend_guardian,
                    "admission_no": st.admission_no,
                    "section_label": f"Class {cls.name} — Section {sec.name}",
                    "observed_date": rec.observed_date.isoformat(),
                    "category": rec.category,
                    "category_label": BEHAVIOUR_CATEGORIES.get(rec.category, rec.category),
                    "evaluation_type": rec.evaluation_type,
                    "evaluation_label": preset_label,
                    "rating": rec.rating,
                    "score_delta": rec.score_delta,
                    "score_after": running_per_student.get(
                        rec.student_id, BASELINE_BEHAVIOUR_SCORE
                    ),
                    "title": rec.title.strip() or preset_label,
                    "remarks": rec.remarks,
                    "recorded_by_name": recorder_name or "Faculty",
                    "approval_status": rec.approval_status,
                    "can_delete": can_del,
                }
            )
        recent_records = pend_items + recent_records

    if student_id and student_id in by_student and by_student[student_id]:
        single_analytics = compute_student_behaviour_analytics(by_student[student_id])
        trend_series = [
            {"label": pt["label"], "date": pt["date"], "score": pt["score"]}
            for pt in single_analytics["trajectory"]
        ]
    elif date_snapshots:
        trend_series = [
            {"label": "Baseline", "date": "", "score": float(BASELINE_BEHAVIOUR_SCORE)}
        ] + [
            {"label": d_iso, "date": d_iso, "score": score_val}
            for d_iso, score_val in sorted(date_snapshots.items())
        ]
    else:
        trend_series = []

    evaluated_scores = [s["current_score"] for s in student_summaries if s["total_records"] > 0]
    avg_score = (
        round(sum(evaluated_scores) / len(evaluated_scores), 1)
        if evaluated_scores
        else float(BASELINE_BEHAVIOUR_SCORE)
    )
    net_growth = round(avg_score - BASELINE_BEHAVIOUR_SCORE, 1)

    category_breakdown = [
        {
            "category": c_key,
            "label": c_lbl,
            "count": len(cat_agg.get(c_key, [])),
            "average_rating": (
                round(sum(cat_agg[c_key]) / len(cat_agg[c_key]), 2) if cat_agg.get(c_key) else 0.0
            ),
        }
        for c_key, c_lbl in BEHAVIOUR_CATEGORIES.items()
    ]

    return {
        "can_record": can_record,
        "baseline_score": BASELINE_BEHAVIOUR_SCORE,
        "categories": [{"key": k, "label": v} for k, v in BEHAVIOUR_CATEGORIES.items()],
        "available_classes": list(classes_seen.values()),
        "available_sections": available_sections,
        "summary": {
            "average_score": avg_score,
            "net_growth_delta": net_growth,
            "total_students": len(student_summaries),
            "evaluated_students": len(evaluated_scores),
            "improving_students_count": improving_count,
            "total_entries": len(rec_rows),
            "positive_entries_count": positive_entries,
            "concern_entries_count": concern_entries,
        },
        "trend_series": trend_series,
        "category_breakdown": category_breakdown,
        "student_summaries": student_summaries,
        "recent_records": recent_records[:100],
    }


async def create_behaviour_entry(
    session: AsyncSession,
    principal: AuthPrincipal,
    access: EffectiveAccess,
    school_id: uuid.UUID,
    payload: BehaviourCreateRequest,
) -> dict[str, Any]:
    if not _can_record_behaviour(principal, access):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Permission Denied",
            detail="Your role is not authorized to record student behaviour observations.",
        )

    await assert_can_access_student(session, principal, access, payload.student_id)
    active_sess = await _resolve_active_session(session, school_id)

    section_id = payload.section_id
    if section_id is None:
        enr_sec = (
            await session.execute(
                select(Enrollment.section_id)
                .where(
                    Enrollment.school_id == school_id,
                    Enrollment.student_id == payload.student_id,
                    Enrollment.status == "active",
                )
                .limit(1)
            )
        ).scalar_one_or_none()
        section_id = enr_sec

    if section_id is not None and not _is_admin_or_leadership(principal, access):
        await assert_can_access_section(session, principal, access, section_id)

    cat_key = payload.category if payload.category in BEHAVIOUR_CATEGORIES else "classroom_conduct"
    rating, default_delta, default_title = EVALUATION_PRESETS[payload.evaluation_type]
    delta = payload.score_delta if payload.score_delta is not None else default_delta
    obs_date = payload.observed_date or date.today()

    from app.modules.approvals.service import create_approval_request, is_admin_approver

    is_admin = is_admin_approver(principal.user)
    approval_status = "approved" if is_admin else "pending"

    rec = StudentBehaviourRecord(
        school_id=school_id,
        academic_session_id=active_sess.id,
        student_id=payload.student_id,
        section_id=section_id,
        observed_date=obs_date,
        category=cat_key,
        evaluation_type=payload.evaluation_type,
        rating=rating,
        score_delta=delta,
        title=payload.title.strip() or default_title,
        remarks=payload.remarks.strip(),
        recorded_by_user_id=principal.user.id,
        approval_status=approval_status,
    )
    session.add(rec)
    await session.flush()

    if not is_admin:
        st_name = (
            await session.execute(select(Student.full_name).where(Student.id == payload.student_id))
        ).scalar_one_or_none() or "Student"
        remark_part = f" — Reason: {rec.remarks}" if rec.remarks else ""
        await create_approval_request(
            session,
            school_id=school_id,
            request_type="behaviour_record",
            target_table="student_behaviour_records",
            target_id=rec.id,
            title=f"{st_name}: {rec.title}",
            summary=(
                f"{rec.evaluation_type} ({rec.category}) on "
                f"{obs_date.isoformat()}{remark_part}"
            ),
            payload_json={
                "record_ids": [str(rec.id)],
                "student_id": str(rec.student_id),
                "remarks": rec.remarks,
            },
            actor=principal.user,
        )

    return {
        "id": str(rec.id),
        "student_id": str(rec.student_id),
        "observed_date": rec.observed_date.isoformat(),
        "category": rec.category,
        "evaluation_type": rec.evaluation_type,
        "rating": rec.rating,
        "score_delta": rec.score_delta,
        "title": rec.title,
        "remarks": rec.remarks,
        "approval_status": approval_status,
    }


async def batch_create_behaviour_entries(
    session: AsyncSession,
    principal: AuthPrincipal,
    access: EffectiveAccess,
    school_id: uuid.UUID,
    payload: BehaviourBatchCreateRequest,
) -> dict[str, Any]:
    if not _can_record_behaviour(principal, access):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Permission Denied",
            detail="Your role is not authorized to record student behaviour observations.",
        )

    await assert_can_access_section(session, principal, access, payload.section_id)
    active_sess = await _resolve_active_session(session, school_id)
    obs_date = payload.observed_date or date.today()

    valid_student_ids = set(
        (
            await session.execute(
                select(Enrollment.student_id).where(
                    Enrollment.school_id == school_id,
                    Enrollment.section_id == payload.section_id,
                )
            )
        )
        .scalars()
        .all()
    )

    from app.modules.approvals.service import create_approval_request, is_admin_approver

    is_admin = is_admin_approver(principal.user)
    approval_status = "approved" if is_admin else "pending"
    created_ids: list[str] = []
    for item in payload.entries:
        if item.student_id not in valid_student_ids:
            continue
        cat_key = item.category if item.category in BEHAVIOUR_CATEGORIES else "classroom_conduct"
        rating, default_delta, default_title = EVALUATION_PRESETS[item.evaluation_type]
        delta = item.score_delta if item.score_delta is not None else default_delta
        rec = StudentBehaviourRecord(
            school_id=school_id,
            academic_session_id=active_sess.id,
            student_id=item.student_id,
            section_id=payload.section_id,
            observed_date=obs_date,
            category=cat_key,
            evaluation_type=item.evaluation_type,
            rating=rating,
            score_delta=delta,
            title=item.title.strip() or default_title,
            remarks=item.remarks.strip(),
            recorded_by_user_id=principal.user.id,
            approval_status=approval_status,
        )
        session.add(rec)
        await session.flush()
        created_ids.append(str(rec.id))

    if not is_admin and created_ids:
        await create_approval_request(
            session,
            school_id=school_id,
            request_type="behaviour_record",
            target_table="student_behaviour_records",
            target_id=None,
            title=f"Batch Behaviour ({len(created_ids)} student(s))",
            summary=f"Recorded for {obs_date.isoformat()}",
            payload_json={"record_ids": created_ids},
            actor=principal.user,
        )
    return {
        "recorded_count": len(created_ids),
        "observed_date": obs_date.isoformat(),
        "approval_status": approval_status,
    }


async def delete_behaviour_entry(
    session: AsyncSession,
    principal: AuthPrincipal,
    access: EffectiveAccess,
    school_id: uuid.UUID,
    record_id: uuid.UUID,
) -> dict[str, Any]:
    rec = (
        await session.execute(
            select(StudentBehaviourRecord).where(
                StudentBehaviourRecord.school_id == school_id,
                StudentBehaviourRecord.id == record_id,
            )
        )
    ).scalar_one_or_none()
    if rec is None:
        raise AppError(status_code=404, title="Not Found", detail="Behaviour record not found.")

    is_admin = _is_admin_or_leadership(principal, access)
    if not is_admin and rec.recorded_by_user_id != principal.user.id:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Permission Denied",
            detail="Only administrators or the recording faculty member may remove this entry.",
        )

    await session.delete(rec)
    await session.flush()
    return {"deleted": True, "id": str(record_id)}


async def build_enriched_student_360_details(
    session: AsyncSession,
    school_id: uuid.UUID,
    student_id: uuid.UUID,
    can_record_behaviour_flag: bool,
) -> dict[str, Any]:
    """Build deep attendance compliance, performance, behaviour trajectory, and custom fields."""
    # 1. Complete Attendance & Daily Classroom Compliance
    att_records = (
        (
            await session.execute(
                select(StudentAttendanceRecord)
                .where(
                    StudentAttendanceRecord.school_id == school_id,
                    StudentAttendanceRecord.student_id == student_id,
                )
                .order_by(StudentAttendanceRecord.attendance_date.desc())
            )
        )
        .scalars()
        .all()
    )

    present_cnt = sum(1 for r in att_records if r.status == "present")
    late_cnt = sum(1 for r in att_records if r.status == "late")
    absent_cnt = sum(1 for r in att_records if r.status == "absent")
    excused_cnt = sum(1 for r in att_records if r.status == "excused")
    half_day_cnt = sum(1 for r in att_records if r.status == "half_day")

    hw_checked = [r for r in att_records if r.homework_completed is not None]
    hw_done = sum(1 for r in hw_checked if r.homework_completed)
    bk_checked = [r for r in att_records if r.book_completed is not None]
    bk_done = sum(1 for r in bk_checked if r.book_completed)
    uf_checked = [r for r in att_records if r.uniform_proper is not None]
    uf_done = sum(1 for r in uf_checked if r.uniform_proper)

    monthly_buckets: dict[str, list[bool]] = defaultdict(list)
    for r in reversed(att_records):
        ym = r.attendance_date.isoformat()[:7]
        monthly_buckets[ym].append(r.status in {"present", "late"})

    monthly_attendance_trend = [
        {
            "month": ym,
            "present_days": sum(1 for v in vals if v),
            "total_days": len(vals),
            "percentage": round((sum(1 for v in vals if v) / len(vals)) * 100.0, 1),
        }
        for ym, vals in sorted(monthly_buckets.items())
    ]

    recent_attendance_logs = [
        {
            "id": str(r.id),
            "date": r.attendance_date.isoformat(),
            "status": r.status,
            "homework_completed": r.homework_completed,
            "book_completed": r.book_completed,
            "uniform_proper": r.uniform_proper,
            "uniform_remark": r.uniform_remark,
            "remarks": r.remarks,
        }
        for r in att_records[:30]
    ]

    attendance_details = {
        "total_records": len(att_records),
        "present_count": present_cnt,
        "late_count": late_cnt,
        "absent_count": absent_cnt,
        "excused_count": excused_cnt,
        "half_day_count": half_day_cnt,
        "effective_present_count": present_cnt + late_cnt,
        "attendance_pct": (
            round(((present_cnt + late_cnt) / len(att_records)) * 100.0, 1) if att_records else None
        ),
        "homework_completed_count": hw_done,
        "homework_checked_count": len(hw_checked),
        "homework_pct": round((hw_done / len(hw_checked)) * 100.0, 1) if hw_checked else None,
        "book_completed_count": bk_done,
        "book_checked_count": len(bk_checked),
        "book_pct": round((bk_done / len(bk_checked)) * 100.0, 1) if bk_checked else None,
        "uniform_proper_count": uf_done,
        "uniform_checked_count": len(uf_checked),
        "uniform_pct": round((uf_done / len(uf_checked)) * 100.0, 1) if uf_checked else None,
        "monthly_trend": monthly_attendance_trend,
        "recent_logs": recent_attendance_logs,
    }

    # 2. Comprehensive Academic Performance & Subject Analytics
    full_marks_rows = (
        await session.execute(
            select(
                Assessment.id,
                Assessment.name,
                Assessment.assessment_date,
                Assessment.max_marks,
                Assessment.passing_marks,
                Subject.name,
                Subject.code,
                AssessmentType.name,
                Mark.marks_obtained,
                Mark.status,
                Mark.remarks,
            )
            .join(Assessment, Assessment.id == Mark.assessment_id)
            .join(Subject, Subject.id == Assessment.subject_id)
            .outerjoin(AssessmentType, AssessmentType.id == Assessment.assessment_type_id)
            .where(
                Mark.school_id == school_id,
                Mark.student_id == student_id,
                Assessment.status == "published",
            )
            .order_by(Assessment.assessment_date.asc(), Assessment.created_at.asc())
        )
    ).all()

    subj_scores: dict[str, list[float]] = defaultdict(list)
    exam_trend: list[dict[str, Any]] = []
    assessments_history: list[dict[str, Any]] = []
    all_pcts: list[float] = []

    for (
        a_id,
        a_name,
        a_date,
        max_m,
        pass_m,
        subj_name,
        subj_code,
        type_name,
        m_obt,
        m_status,
        m_rem,
    ) in full_marks_rows:
        pct: float | None = None
        passed: bool | None = None
        if m_status == "present" and m_obt is not None and max_m and max_m > Decimal("0"):
            pct = round(float((m_obt / max_m) * Decimal("100")), 1)
            passed = m_obt >= pass_m
            subj_scores[subj_name].append(pct)
            all_pcts.append(pct)
            exam_trend.append(
                {
                    "label": f"{subj_code or subj_name[:4]} • {a_name[:14]}",
                    "date": a_date.isoformat(),
                    "percentage": pct,
                    "subject": subj_name,
                    "assessment": a_name,
                }
            )
        assessments_history.append(
            {
                "assessment_id": str(a_id),
                "assessment": a_name,
                "category": type_name or "Assessment",
                "date": a_date.isoformat(),
                "subject": subj_name,
                "subject_code": subj_code,
                "marks_obtained": str(m_obt) if m_obt is not None else None,
                "max_marks": str(max_m),
                "passing_marks": str(pass_m),
                "percentage": pct,
                "passed": passed,
                "status": m_status,
                "remarks": m_rem,
            }
        )

    assessments_history.reverse()
    subject_averages = sorted(
        [
            {
                "subject": s_name,
                "average_pct": round(sum(vals) / len(vals), 1),
                "assessments_count": len(vals),
                "highest_pct": max(vals),
                "lowest_pct": min(vals),
            }
            for s_name, vals in subj_scores.items()
        ],
        key=lambda x: x["average_pct"],
        reverse=True,
    )

    performance_details = {
        "overall_percentage": round(sum(all_pcts) / len(all_pcts), 1) if all_pcts else None,
        "assessments_count": len(full_marks_rows),
        "graded_count": len(all_pcts),
        "subjects_evaluated": len(subject_averages),
        "strongest_subject": subject_averages[0]["subject"] if subject_averages else None,
        "focus_subject": (subject_averages[-1]["subject"] if len(subject_averages) > 1 else None),
        "subject_averages": subject_averages,
        "exam_trend": exam_trend,
        "assessments": assessments_history,
    }

    # 3. Complete Behaviour & Improvement Analytics
    beh_rows = (
        await session.execute(
            select(StudentBehaviourRecord, User.full_name)
            .outerjoin(User, User.id == StudentBehaviourRecord.recorded_by_user_id)
            .where(
                StudentBehaviourRecord.school_id == school_id,
                StudentBehaviourRecord.student_id == student_id,
                StudentBehaviourRecord.approval_status == "approved",
            )
            .order_by(
                StudentBehaviourRecord.observed_date.asc(),
                StudentBehaviourRecord.created_at.asc(),
            )
        )
    ).all()
    behaviour_data = compute_student_behaviour_analytics(beh_rows)
    behaviour_data["can_record"] = can_record_behaviour_flag

    # 4. Custom Dynamic Profile Fields
    pf_rows = (
        await session.execute(
            select(ProfileFieldDefinition, ProfileFieldValue.value_text)
            .outerjoin(
                ProfileFieldValue,
                (ProfileFieldValue.field_id == ProfileFieldDefinition.id)
                & (ProfileFieldValue.entity_id == student_id),
            )
            .where(
                ProfileFieldDefinition.school_id == school_id,
                ProfileFieldDefinition.entity_type == "student",
                ProfileFieldDefinition.is_archived.is_(False),
                ProfileFieldDefinition.is_visible.is_(True),
            )
            .order_by(ProfileFieldDefinition.display_order, ProfileFieldDefinition.label)
        )
    ).all()
    custom_fields = [
        {
            "field_id": str(defn.id),
            "field_key": defn.field_key,
            "label": defn.label,
            "value": val or "",
        }
        for defn, val in pf_rows
    ]

    return {
        "attendance_details": attendance_details,
        "performance": performance_details,
        "behaviour": behaviour_data,
        "custom_fields": custom_fields,
    }
