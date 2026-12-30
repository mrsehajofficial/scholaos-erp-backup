"""Teacher LDP Skills (19-mark) monthly evaluation register.

Stored inside ``SchoolSettings.notification_defaults['teacher_ldp_skills']``
so zero database migrations are needed. Mirrors the Student LDP Skills
19-criteria matrix, scoped strictly to teachers, and feeds each teacher's
individual performance report.
"""

from __future__ import annotations

import copy
import uuid
from datetime import UTC, date, datetime
from typing import Any

from fastapi import status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.core.exceptions import AppError
from app.modules.academics.models import Staff, Teacher
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.register.service import require_school_id
from app.modules.tenancy.models import SchoolSettings

STORE_KEY = "teacher_ldp_skills"

LDP_SKILL_IDS: tuple[str, ...] = (
    "anchoring",
    "prayer",
    "mantras",
    "pledge",
    "school_pledge",
    "oath",
    "preamble",
    "thought",
    "self_intro",
    "conversation",
    "poem",
    "story",
    "manifestation",
    "chapter_summary",
    "daily_routine",
    "subject_quiz",
    "olq",
    "description",
    "mastering_concept",
)

ADMIN_ROLES = {"school_admin", "principal", "super_admin"}
BLOCKED_ROLES = {"student", "parent"}


def _can_edit(principal: AuthPrincipal) -> bool:
    return principal.user.is_platform_admin or principal.user.primary_role in ADMIN_ROLES


def _require_staff(principal: AuthPrincipal) -> uuid.UUID:
    if principal.user.primary_role in BLOCKED_ROLES:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Staff Only",
            detail="Teacher LDP Skills is accessible only to school staff.",
        )
    return require_school_id(principal)


async def _ensure_settings(session: AsyncSession, school_id: uuid.UUID) -> SchoolSettings:
    row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    if row is None:
        row = SchoolSettings(school_id=school_id, notification_defaults={})
        session.add(row)
        await session.flush()
    return row


def _score_cells(cells: dict[str, Any]) -> tuple[float | None, int]:
    """Return (score_out_of_19 or None if unmarked, marked_count)."""
    total = 0.0
    marked = 0
    for sid in LDP_SKILL_IDS:
        val = str(cells.get(sid) or "").strip().lower()
        if val == "yes":
            total += 1.0
            marked += 1
        elif val == "half":
            total += 0.5
            marked += 1
        elif val == "no":
            marked += 1
    return (round(total, 2) if marked > 0 else None), marked


def _normalize_month(month: str | None) -> str:
    m = (month or "").strip()
    if len(m) == 7 and m[4] == "-":
        return m
    return date.today().strftime("%Y-%m")


async def _list_teachers(session: AsyncSession, school_id: uuid.UUID) -> list[Staff]:
    teacher_rows = list(
        (
            await session.execute(
                select(Staff)
                .select_from(Teacher)
                .join(Staff, Staff.id == Teacher.staff_id)
                .where(
                    Teacher.school_id == school_id,
                    Staff.employment_status == "active",
                )
                .order_by(Staff.full_name.asc())
            )
        )
        .scalars()
        .all()
    )
    if teacher_rows:
        return teacher_rows
    all_staff = list(
        (
            await session.execute(
                select(Staff)
                .where(
                    Staff.school_id == school_id,
                    Staff.employment_status == "active",
                )
                .order_by(Staff.full_name.asc())
            )
        )
        .scalars()
        .all()
    )
    named_teachers = [r for r in all_staff if "teacher" in (r.designation or "").lower()]
    return named_teachers or all_staff


async def get_teacher_ldp_skills(
    session: AsyncSession,
    principal: AuthPrincipal,
    month: str | None = None,
) -> dict[str, Any]:
    school_id = _require_staff(principal)
    can_edit = _can_edit(principal)
    target_month = _normalize_month(month)

    settings_row = await _ensure_settings(session, school_id)
    store = dict((settings_row.notification_defaults or {}).get(STORE_KEY) or {})
    months_map = dict(store.get("months") or {})
    month_bucket = dict(months_map.get(target_month) or {})
    entries = dict(month_bucket.get("entries") or {})

    teachers = await _list_teachers(session, school_id)
    # Non-admins only see their own row in the report
    if not can_edit:
        teachers = [t for t in teachers if t.user_id == principal.user.id]

    rows: list[dict[str, Any]] = []
    scored_vals: list[float] = []
    for t in teachers:
        tid = str(t.id)
        rec = dict(entries.get(tid) or {})
        cells = dict(rec.get("cells") or {})
        score, marked_count = _score_cells(cells)
        pct = round((score / 19.0) * 100.0, 1) if score is not None else None
        if score is not None:
            scored_vals.append(score)
        rows.append(
            {
                "staff_id": tid,
                "user_id": str(t.user_id) if t.user_id else None,
                "name": t.full_name,
                "designation": t.designation or "Teacher",
                "cells": cells,
                "remark": str(rec.get("remark") or ""),
                "score": score,
                "max_score": 19,
                "percentage": pct,
                "marked_count": marked_count,
            }
        )

    avg_score = round(sum(scored_vals) / len(scored_vals), 2) if scored_vals else None
    avg_pct = round((avg_score / 19.0) * 100.0, 1) if avg_score is not None else None

    return {
        "month": target_month,
        "available_months": sorted(set(months_map.keys()) | {target_month}, reverse=True),
        "can_edit": can_edit,
        "max_score": 19,
        "teachers": rows,
        "summary": {
            "total_teachers": len(rows),
            "marked_count": len(scored_vals),
            "average_score": avg_score,
            "average_percentage": avg_pct,
        },
        "updated_at": month_bucket.get("updated_at"),
        "updated_by": month_bucket.get("updated_by", ""),
    }


async def save_teacher_ldp_skills(
    session: AsyncSession,
    principal: AuthPrincipal,
    payload: dict[str, Any],
) -> dict[str, Any]:
    school_id = _require_staff(principal)
    if not _can_edit(principal):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Admin Only",
            detail="Only Admin or Principal can update Teacher LDP Skills.",
        )

    target_month = _normalize_month(str(payload.get("month") or ""))
    raw_entries = dict(payload.get("entries") or {})
    allowed_vals = {"", "yes", "no", "half", "pending"}

    clean_entries: dict[str, Any] = {}
    for staff_id, raw_row in raw_entries.items():
        if not isinstance(raw_row, dict):
            continue
        raw_cells = dict(raw_row.get("cells") or {})
        clean_cells = {
            sid: str(raw_cells.get(sid) or "").strip().lower()
            for sid in LDP_SKILL_IDS
            if str(raw_cells.get(sid) or "").strip().lower() in allowed_vals
        }
        clean_entries[str(staff_id)] = {
            "cells": clean_cells,
            "remark": str(raw_row.get("remark") or "").strip()[:300],
        }

    settings_row = await _ensure_settings(session, school_id)
    nd = copy.deepcopy(dict(settings_row.notification_defaults or {}))
    store = dict(nd.get(STORE_KEY) or {})
    months_map = dict(store.get("months") or {})
    months_map[target_month] = {
        "entries": clean_entries,
        "updated_at": datetime.now(UTC).isoformat(),
        "updated_by": principal.user.full_name,
    }
    store["months"] = months_map
    nd[STORE_KEY] = store
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")
    await session.flush()
    return await get_teacher_ldp_skills(session, principal, target_month)


async def get_my_teacher_ldp_report(
    session: AsyncSession,
    principal: AuthPrincipal,
) -> dict[str, Any]:
    """Return all monthly LDP Skills evaluations for the logged-in teacher."""
    school_id = _require_staff(principal)
    staff_row = (
        await session.execute(
            select(Staff).where(
                Staff.school_id == school_id,
                Staff.user_id == principal.user.id,
            )
        )
    ).scalar_one_or_none()

    settings_row = await _ensure_settings(session, school_id)
    store = dict((settings_row.notification_defaults or {}).get(STORE_KEY) or {})
    months_map = dict(store.get("months") or {})

    history: list[dict[str, Any]] = []
    if staff_row is not None:
        tid = str(staff_row.id)
        for m in sorted(months_map.keys(), reverse=True):
            bucket = dict(months_map.get(m) or {})
            entries = dict(bucket.get("entries") or {})
            rec = dict(entries.get(tid) or {})
            cells = dict(rec.get("cells") or {})
            score, marked = _score_cells(cells)
            if marked == 0:
                continue
            history.append(
                {
                    "month": m,
                    "score": score,
                    "max_score": 19,
                    "percentage": round((score / 19.0) * 100.0, 1) if score is not None else 0.0,
                    "marked_count": marked,
                    "cells": cells,
                    "remark": str(rec.get("remark") or ""),
                    "updated_at": bucket.get("updated_at"),
                    "updated_by": bucket.get("updated_by", ""),
                }
            )

    scores = [float(h["score"]) for h in history if h["score"] is not None]
    avg_score = round(sum(scores) / len(scores), 2) if scores else None
    avg_pct = round((avg_score / 19.0) * 100.0, 1) if avg_score is not None else None
    return {
        "teacher_name": staff_row.full_name if staff_row else principal.user.full_name,
        "average_score": avg_score,
        "average_percentage": avg_pct,
        "months_evaluated": len(history),
        "history": history,
    }
