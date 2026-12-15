from __future__ import annotations

import uuid
from typing import Any

import numpy as np
import pandas as pd
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.modules.academics.models import (
    ClassSubject,
    Enrollment,
    Staff,
    Student,
    Subject,
    SyllabusTopic,
    Teacher,
)
from app.modules.attendance.models import StaffAttendanceRecord, StudentAttendanceRecord
from app.modules.examinations.models import (
    Assessment,
    AssessmentTopicCoverage,
    Mark,
)


async def compute_student_intelligence(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    student_id: uuid.UUID,
) -> dict[str, Any]:
    """Deterministic student academic analytics. Missing/absent marks are never treated as zero."""
    student = (
        await session.execute(
            select(Student).where(Student.school_id == school_id, Student.id == student_id)
        )
    ).scalar_one_or_none()
    if student is None:
        return {"error": "student_not_found"}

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
            .order_by(Assessment.assessment_date.asc(), Assessment.created_at.asc())
        )
    ).all()

    history: list[dict[str, Any]] = []
    present_records: list[dict[str, Any]] = []
    missing_count = 0

    for mark, assess, subj_name in rows:
        if mark.status != "present" or mark.marks_obtained is None:
            missing_count += 1
            history.append(
                {
                    "assessment_id": str(assess.id),
                    "name": assess.name,
                    "subject": subj_name,
                    "date": assess.assessment_date.isoformat(),
                    "status": mark.status,
                    "marks_obtained": None,
                    "max_marks": float(assess.max_marks),
                    "normalized_pct": None,
                    "difficulty_level": assess.difficulty_level,
                    "difficulty_weight": float(assess.difficulty_weight),
                    "syllabus_coverage_pct": float(assess.syllabus_coverage_pct),
                }
            )
            continue

        norm_pct = round((float(mark.marks_obtained) / float(assess.max_marks)) * 100.0, 2)
        entry = {
            "assessment_id": str(assess.id),
            "name": assess.name,
            "subject": subj_name,
            "date": assess.assessment_date.isoformat(),
            "status": "present",
            "marks_obtained": float(mark.marks_obtained),
            "max_marks": float(assess.max_marks),
            "normalized_pct": norm_pct,
            "difficulty_level": assess.difficulty_level,
            "difficulty_weight": float(assess.difficulty_weight),
            "syllabus_coverage_pct": float(assess.syllabus_coverage_pct),
        }
        history.append(entry)
        present_records.append(entry)

    n = len(present_records)
    insufficient_data = n < 3

    overall_pct: float | None = None
    weighted_pct: float | None = None
    consistency_std: float | None = None
    improvement_pct: float | None = None
    trend_label = "insufficient_data"
    explanation = (
        f"Evaluated {n} graded assessment(s); excluded {missing_count} "
        "non-present/missing record(s) rather than coercing them to zero."
    )

    subject_summary: list[dict[str, Any]] = []
    if n > 0:
        df = pd.DataFrame(present_records)
        overall_pct = round(float(df["normalized_pct"].mean()), 2)
        weights = df["difficulty_weight"].to_numpy(dtype=float)
        scores = df["normalized_pct"].to_numpy(dtype=float)
        weighted_pct = round(float(np.average(scores, weights=weights)), 2)

        if n >= 2:
            consistency_std = round(float(np.std(scores, ddof=0)), 2)

        if n >= 3:
            split = n // 2
            early_mean = float(scores[:split].mean())
            recent_mean = float(scores[split:].mean())
            improvement_pct = round(recent_mean - early_mean, 2)
            if improvement_pct >= 3.0:
                trend_label = "improving"
            elif improvement_pct <= -3.0:
                trend_label = "declining"
            else:
                trend_label = "steady"
            explanation += (
                f" Improvement delta ({improvement_pct:+.2f}%) = recent {len(scores[split:])}-"
                f"assessment mean ({recent_mean:.2f}%) minus earlier {len(scores[:split])}-"
                f"assessment mean ({early_mean:.2f}%)."
            )
        else:
            explanation += (
                " Fewer than 3 graded assessments; trend improvement is marked insufficient_data."
            )

        for subj_name, grp in df.groupby("subject"):
            subject_summary.append(
                {
                    "subject": str(subj_name),
                    "assessments_count": int(len(grp)),
                    "average_pct": round(float(grp["normalized_pct"].mean()), 2),
                    "latest_pct": round(float(grp["normalized_pct"].iloc[-1]), 2),
                }
            )

    # Topic-wise mastery / learning gaps
    topic_rows = (
        await session.execute(
            select(SyllabusTopic.title, Mark.marks_obtained, Assessment.max_marks)
            .join(
                AssessmentTopicCoverage,
                AssessmentTopicCoverage.syllabus_topic_id == SyllabusTopic.id,
            )
            .join(Assessment, Assessment.id == AssessmentTopicCoverage.assessment_id)
            .join(Mark, Mark.assessment_id == Assessment.id)
            .where(
                Mark.school_id == school_id,
                Mark.student_id == student_id,
                Assessment.status == "published",
                Mark.status == "present",
                Mark.marks_obtained.is_not(None),
            )
        )
    ).all()
    topic_map: dict[str, list[float]] = {}
    for t_title, obtained, max_m in topic_rows:
        topic_map.setdefault(t_title, []).append((float(obtained) / float(max_m)) * 100.0)

    topic_mastery = []
    for title, vals in topic_map.items():
        avg = round(float(np.mean(vals)), 2)
        topic_mastery.append(
            {
                "topic": title,
                "average_pct": avg,
                "status": "strength" if avg >= 75 else ("gap" if avg < 50 else "developing"),
            }
        )

    # Attendance summary & correlation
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
    att_pct: float | None = None
    if att_total > 0:
        att_present = sum(1 for s in att_rows if s in {"present", "late"})
        att_half = sum(1 for s in att_rows if s == "half_day")
        att_pct = round(((att_present + 0.5 * att_half) / att_total) * 100.0, 2)

    return {
        "student_id": str(student.id),
        "student_name": student.full_name,
        "admission_no": student.admission_no,
        "sample_size": n,
        "missing_or_absent_count": missing_count,
        "insufficient_data": insufficient_data,
        "overall_percentage": overall_pct,
        "difficulty_adjusted_percentage": weighted_pct,
        "improvement_percentage": improvement_pct,
        "trend": trend_label,
        "consistency_std_dev": consistency_std,
        "attendance_percentage": att_pct,
        "attendance_records_count": att_total,
        "calculation_explanation": explanation,
        "history": history,
        "subject_comparison": subject_summary,
        "topic_mastery": topic_mastery,
    }


async def compute_class_analytics(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    section_id: uuid.UUID,
) -> dict[str, Any]:
    """Compute class-level performance metrics, distribution, and support flags."""
    rows = (
        await session.execute(
            select(Mark, Assessment, Student.full_name, Subject.name)
            .join(Assessment, Assessment.id == Mark.assessment_id)
            .join(Student, Student.id == Mark.student_id)
            .join(Subject, Subject.id == Assessment.subject_id)
            .where(
                Mark.school_id == school_id,
                Assessment.section_id == section_id,
                Assessment.status == "published",
            )
        )
    ).all()

    records: list[dict[str, Any]] = []
    missing_count = 0
    for mark, assess, st_name, subj_name in rows:
        if mark.status != "present" or mark.marks_obtained is None:
            missing_count += 1
            continue
        norm_pct = (float(mark.marks_obtained) / float(assess.max_marks)) * 100.0
        records.append(
            {
                "student_id": str(mark.student_id),
                "student_name": st_name,
                "subject": subj_name,
                "assessment": assess.name,
                "normalized_pct": norm_pct,
                "passed": float(mark.marks_obtained) >= float(assess.passing_marks),
            }
        )

    if not records:
        return {
            "section_id": str(section_id),
            "sample_size": 0,
            "missing_or_absent_count": missing_count,
            "insufficient_data": True,
            "class_average": None,
            "median": None,
            "highest": None,
            "lowest": None,
            "pass_percentage": None,
            "distribution": {},
            "students_needing_support_count": 0,
            "subject_averages": [],
        }

    df = pd.DataFrame(records)
    scores = df["normalized_pct"]
    dist = {
        "0_39": int((scores < 40).sum()),
        "40_59": int(((scores >= 40) & (scores < 60)).sum()),
        "60_79": int(((scores >= 60) & (scores < 80)).sum()),
        "80_100": int((scores >= 80).sum()),
    }
    student_means = df.groupby("student_id")["normalized_pct"].mean()
    support_count = int((student_means < 50.0).sum())

    subject_averages = [
        {"subject": str(subj), "average_pct": round(float(grp["normalized_pct"].mean()), 2)}
        for subj, grp in df.groupby("subject")
    ]

    return {
        "section_id": str(section_id),
        "sample_size": int(len(df)),
        "missing_or_absent_count": missing_count,
        "insufficient_data": len(df) < 3,
        "class_average": round(float(scores.mean()), 2),
        "median": round(float(scores.median()), 2),
        "highest": round(float(scores.max()), 2),
        "lowest": round(float(scores.min()), 2),
        "pass_percentage": round(float(df["passed"].mean() * 100.0), 2),
        "distribution": dist,
        "students_needing_support_count": support_count,
        "subject_averages": subject_averages,
    }


async def compute_teacher_performance(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    teacher_id: uuid.UUID,
) -> dict[str, Any]:
    """Transparent, multi-indicator teacher analytics (never raw-marks ranking)."""
    teacher_row = (
        await session.execute(
            select(Teacher, Staff)
            .join(Staff, Staff.id == Teacher.staff_id)
            .where(Teacher.school_id == school_id, Teacher.id == teacher_id)
        )
    ).first()
    if teacher_row is None:
        return {"error": "teacher_not_found"}
    teacher, staff = teacher_row

    allocs = (
        (
            await session.execute(
                select(ClassSubject).where(
                    ClassSubject.school_id == school_id, ClassSubject.teacher_id == teacher.id
                )
            )
        )
        .scalars()
        .all()
    )
    class_ids = list({a.section_id for a in allocs})
    subject_ids = list({a.subject_id for a in allocs})

    # Syllabus completion
    syllabus_rows = (
        (
            await session.execute(
                select(SyllabusTopic.completion_status).where(
                    SyllabusTopic.school_id == school_id,
                    SyllabusTopic.subject_id.in_(subject_ids) if subject_ids else False,
                )
            )
        )
        .scalars()
        .all()
    )
    syllabus_pct: float | None = None
    if syllabus_rows:
        completed = sum(1 for s in syllabus_rows if s == "completed")
        syllabus_pct = round((completed / len(syllabus_rows)) * 100.0, 2)

    # Assessment completion
    assessments = (
        (
            await session.execute(
                select(Assessment).where(
                    Assessment.school_id == school_id,
                    Assessment.assigned_teacher_id == teacher.id,
                )
            )
        )
        .scalars()
        .all()
    )
    assess_total = len(assessments)
    assess_published = sum(1 for a in assessments if a.status == "published")

    # Staff attendance punctuality
    staff_att = (
        (
            await session.execute(
                select(StaffAttendanceRecord.status).where(
                    StaffAttendanceRecord.school_id == school_id,
                    StaffAttendanceRecord.staff_id == staff.id,
                )
            )
        )
        .scalars()
        .all()
    )
    punctuality_pct: float | None = None
    if staff_att:
        on_time = sum(1 for s in staff_att if s == "present")
        punctuality_pct = round((on_time / len(staff_att)) * 100.0, 2)

    # Student count across assigned sections
    student_count = 0
    if class_ids:
        student_count = len(
            (
                await session.execute(
                    select(Enrollment.student_id).where(
                        Enrollment.school_id == school_id,
                        Enrollment.section_id.in_(class_ids),
                        Enrollment.status == "active",
                    )
                )
            )
            .scalars()
            .all()
        )

    return {
        "teacher_id": str(teacher.id),
        "teacher_name": staff.full_name,
        "assigned_allocations_count": len(allocs),
        "assigned_students_count": student_count,
        "assessments_created": assess_total,
        "assessments_published": assess_published,
        "syllabus_completion_pct": syllabus_pct,
        "staff_punctuality_pct": punctuality_pct,
        "insufficient_data": assess_published < 2 and len(syllabus_rows) == 0,
        "evaluation_policy": (
            "Contextual multi-indicator view: considers syllabus completion, assessment workflow "
            "completion, class composition, and punctuality. Never used for automated employment "
            "or disciplinary decisions."
        ),
    }
