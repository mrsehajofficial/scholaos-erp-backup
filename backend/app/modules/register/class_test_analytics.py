"""Live Class Test Performance analytics across Whole School, Class, Subject & Teacher.

Reads every saved ``SubjectTeacherDiarySheet`` with page_type in
``('class_test_term1', 'class_test_term2')`` so averages automatically update
as soon as teachers save test marks.
"""

from __future__ import annotations

import uuid
from typing import Any

from fastapi import status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.modules.academics.models import (
    AcademicSession,
    ClassSubject,
    SchoolClass,
    Section,
    Staff,
    Subject,
    Teacher,
)
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.register.models import SubjectTeacherDiarySheet
from app.modules.register.service import require_school_id

ADMIN_ROLES = {"school_admin", "principal", "super_admin"}
BLOCKED_ROLES = {"student", "parent"}


def _parse_mark(raw: Any) -> float | None:
    s = str(raw or "").strip().lower()
    if not s or s in {"-", "—", "ab", "absent", "na", "n/a"}:
        return None
    try:
        val = float(s)
        return val if val >= 0 else None
    except ValueError:
        return None


def _is_admin(principal: AuthPrincipal) -> bool:
    return principal.user.is_platform_admin or principal.user.primary_role in ADMIN_ROLES


def _require_staff(principal: AuthPrincipal) -> uuid.UUID:
    if principal.user.primary_role in BLOCKED_ROLES:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Staff Only",
            detail="Class Test Performance is accessible only to school staff.",
        )
    return require_school_id(principal)


async def get_class_test_performance(
    session: AsyncSession,
    principal: AuthPrincipal,
    *,
    only_me: bool = False,
) -> dict[str, Any]:
    school_id = _require_staff(principal)
    is_adm = _is_admin(principal) and not only_me

    acad_session = (
        await session.execute(
            select(AcademicSession)
            .where(AcademicSession.school_id == school_id)
            .order_by(AcademicSession.is_active.desc(), AcademicSession.start_date.desc())
        )
    ).scalars().first()
    if acad_session is None:
        return {
            "whole_school": {
                "percentage": None,
                "obtained": 0.0,
                "max_total": 0.0,
                "entries_count": 0,
                "sheets_count": 0,
            },
            "by_class": [],
            "by_subject": [],
            "by_teacher": [],
        }

    stmt = (
        select(
            SubjectTeacherDiarySheet,
            ClassSubject,
            Section.name,
            SchoolClass.name,
            Subject.name,
            Staff.id,
            Staff.full_name,
            Teacher.user_id,
        )
        .select_from(SubjectTeacherDiarySheet)
        .join(ClassSubject, ClassSubject.id == SubjectTeacherDiarySheet.class_subject_id)
        .join(Section, Section.id == ClassSubject.section_id)
        .join(SchoolClass, SchoolClass.id == Section.class_id)
        .join(Subject, Subject.id == ClassSubject.subject_id)
        .outerjoin(Teacher, Teacher.id == ClassSubject.teacher_id)
        .outerjoin(Staff, Staff.id == Teacher.staff_id)
        .where(
            SubjectTeacherDiarySheet.school_id == school_id,
            SubjectTeacherDiarySheet.academic_session_id == acad_session.id,
            SubjectTeacherDiarySheet.page_type.in_(["class_test_term1", "class_test_term2"]),
        )
    )
    if not is_adm:
        stmt = stmt.where(Teacher.user_id == principal.user.id)

    rows = (await session.execute(stmt)).all()

    school_obt = 0.0
    school_max = 0.0
    school_entries = 0
    school_sheets = 0

    class_agg: dict[str, dict[str, Any]] = {}
    subj_agg: dict[tuple[str, str], dict[str, Any]] = {}
    teacher_agg: dict[str, dict[str, Any]] = {}

    for sheet, _cs, sec_name, cls_name, subj_name, staff_id, staff_name, _t_uid in rows:
        cols = list(sheet.columns_json or [])
        entries = dict(sheet.entries_json or {})
        col_max_map: dict[str, float] = {}
        for c in cols:
            if not isinstance(c, dict):
                continue
            cid = str(c.get("id") or "")
            mx = _parse_mark(c.get("max_marks"))
            if cid and mx is not None and mx > 0:
                col_max_map[cid] = mx

        sheet_obt = 0.0
        sheet_max = 0.0
        sheet_entries = 0
        for _sid, srow in entries.items():
            if not isinstance(srow, dict):
                continue
            marks = srow.get("marks") if isinstance(srow.get("marks"), dict) else srow
            if not isinstance(marks, dict):
                continue
            for cid, mx in col_max_map.items():
                val = _parse_mark(marks.get(cid))
                if val is None:
                    continue
                sheet_obt += val
                sheet_max += mx
                sheet_entries += 1

        if sheet_entries == 0 or sheet_max <= 0:
            continue

        sec_label = f"{cls_name} - {sec_name}"
        t_key = str(staff_id) if staff_id else "unassigned"
        t_name = staff_name or "Unassigned"

        school_obt += sheet_obt
        school_max += sheet_max
        school_entries += sheet_entries
        school_sheets += 1

        ca = class_agg.setdefault(
            sec_label,
            {
                "section_label": sec_label,
                "obtained": 0.0,
                "max_total": 0.0,
                "entries": 0,
                "sheets": 0,
            },
        )
        ca["obtained"] += sheet_obt
        ca["max_total"] += sheet_max
        ca["entries"] += sheet_entries
        ca["sheets"] += 1

        sa = subj_agg.setdefault(
            (sec_label, subj_name),
            {
                "section_label": sec_label,
                "subject_name": subj_name,
                "teacher_name": t_name,
                "obtained": 0.0,
                "max_total": 0.0,
                "entries": 0,
                "sheets": 0,
            },
        )
        sa["obtained"] += sheet_obt
        sa["max_total"] += sheet_max
        sa["entries"] += sheet_entries
        sa["sheets"] += 1

        ta = teacher_agg.setdefault(
            t_key,
            {
                "staff_id": t_key,
                "teacher_name": t_name,
                "obtained": 0.0,
                "max_total": 0.0,
                "entries": 0,
                "sheets": 0,
                "classes": set(),
                "subjects": set(),
            },
        )
        ta["obtained"] += sheet_obt
        ta["max_total"] += sheet_max
        ta["entries"] += sheet_entries
        ta["sheets"] += 1
        ta["classes"].add(sec_label)
        ta["subjects"].add(subj_name)

    def _finalize(d: dict[str, Any]) -> dict[str, Any]:
        mx = float(d["max_total"])
        obt = float(d["obtained"])
        pct = round((obt / mx) * 100.0, 1) if mx > 0 else None
        return {
            **d,
            "obtained": round(obt, 2),
            "max_total": round(mx, 2),
            "percentage": pct,
        }

    by_class = sorted(
        (_finalize(v) for v in class_agg.values()), key=lambda x: x["section_label"]
    )
    by_subject = sorted(
        (_finalize(v) for v in subj_agg.values()),
        key=lambda x: (x["section_label"], x["subject_name"]),
    )
    by_teacher = sorted(
        (
            {
                **_finalize({k: v for k, v in v.items() if k not in {"classes", "subjects"}}),
                "classes": sorted(v["classes"]),
                "subjects": sorted(v["subjects"]),
            }
            for v in teacher_agg.values()
        ),
        key=lambda x: x["teacher_name"],
    )

    return {
        "whole_school": {
            "percentage": round((school_obt / school_max) * 100.0, 1) if school_max > 0 else None,
            "obtained": round(school_obt, 2),
            "max_total": round(school_max, 2),
            "entries_count": school_entries,
            "sheets_count": school_sheets,
        },
        "by_class": by_class,
        "by_subject": by_subject,
        "by_teacher": by_teacher,
    }
