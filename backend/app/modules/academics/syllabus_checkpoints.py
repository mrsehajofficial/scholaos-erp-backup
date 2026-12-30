"""Syllabus chapter checkpoint workflow & Class Wise Syllabus auto-fetch (zero DB migration)."""

from __future__ import annotations

import copy
import uuid
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.core.exceptions import AppError
from app.modules.academics.homework_whatsapp import _ensure_school_settings, get_school_now
from app.modules.academics.models import (
    AcademicSession,
    ClassSubject,
    Section,
    SyllabusTopic,
)
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.auth.models import User
from app.modules.notifications.models import Notification
from app.modules.register.models import SubjectTeacherDiarySheet
from app.modules.tenancy.models import School

CHECKPOINT_KEY = "syllabus_chapter_checkpoints"
T1_MONTHS = ("April", "May", "July", "August", "September")
T2_MONTHS = ("October", "November", "December", "January", "February", "March")
ADMIN_ROLES = {"super_admin", "school_admin", "principal"}


def _read_checkpoints(settings_row: Any) -> dict[str, Any]:
    nd = dict(settings_row.notification_defaults or {})
    return dict(nd.get(CHECKPOINT_KEY) or {})


def _save_checkpoints(settings_row: Any, data: dict[str, Any]) -> None:
    nd = copy.deepcopy(dict(settings_row.notification_defaults or {}))
    nd[CHECKPOINT_KEY] = data
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")


def _compute_notebook_checked_pct_for_column(
    entries_json: dict[str, Any], col_id: str
) -> float | None:
    if not isinstance(entries_json, dict):
        return None
    checked = 0
    total = 0
    for _sid, row_map in entries_json.items():
        if not isinstance(row_map, dict):
            continue
        cell = row_map.get(col_id)
        if not isinstance(cell, dict):
            continue
        for k in ("b", "nb"):
            val = str(cell.get(k) or "").strip()
            if not val:
                continue
            total += 1
            if val in {"✓", "check", "checked", "yes", "1"}:
                checked += 1
    if total == 0:
        return None
    return round((checked / total) * 100.0, 1)


async def get_syllabus_checkpoints_overview(
    session: AsyncSession,
    principal: AuthPrincipal,
    school_id: uuid.UUID,
    *,
    class_id: uuid.UUID | None = None,
    subject_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    settings_row = await _ensure_school_settings(session, school_id)
    school = (
        await session.execute(select(School).where(School.id == school_id))
    ).scalar_one_or_none()
    today = get_school_now(school.timezone if school else "Asia/Kolkata").date()

    acad = (
        await session.execute(
            select(AcademicSession)
            .where(AcademicSession.school_id == school_id)
            .order_by(AcademicSession.is_active.desc(), AcademicSession.start_date.desc())
        )
    ).scalars().first()
    if acad is None:
        return {
            "today": today.isoformat(),
            "chapters": [],
            "class_wise_titles": [],
        }

    # Load notebook checking sheets to compute exact per-chapter Checked %
    nb_rows = (
        await session.execute(
            select(SubjectTeacherDiarySheet, Section.class_id, ClassSubject.subject_id)
            .join(ClassSubject, ClassSubject.id == SubjectTeacherDiarySheet.class_subject_id)
            .join(Section, Section.id == ClassSubject.section_id)
            .where(
                SubjectTeacherDiarySheet.school_id == school_id,
                SubjectTeacherDiarySheet.academic_session_id == acad.id,
                SubjectTeacherDiarySheet.page_type.in_(
                    ["notebook_book_term1", "notebook_book_term2"]
                ),
            )
        )
    ).all()

    nb_pct_map: dict[tuple[uuid.UUID, uuid.UUID, str], list[float]] = {}
    for sh, cid, sid in nb_rows:
        if class_id is not None and cid != class_id:
            continue
        if subject_id is not None and sid != subject_id:
            continue
        cols = sh.columns_json if isinstance(sh.columns_json, list) else []
        ej = sh.entries_json if isinstance(sh.entries_json, dict) else {}
        for col in cols:
            if not isinstance(col, dict):
                continue
            col_id = str(col.get("id") or "")
            ch_title = str(col.get("chapter") or "").strip().lower()
            if not col_id or not ch_title:
                continue
            pct = _compute_notebook_checked_pct_for_column(ej, col_id)
            if pct is not None:
                nb_pct_map.setdefault((cid, sid, ch_title), []).append(pct)

    # Load Class Wise Syllabus titles
    syl_rows = (
        await session.execute(
            select(SubjectTeacherDiarySheet, Section.class_id, ClassSubject.subject_id)
            .join(ClassSubject, ClassSubject.id == SubjectTeacherDiarySheet.class_subject_id)
            .join(Section, Section.id == ClassSubject.section_id)
            .where(
                SubjectTeacherDiarySheet.school_id == school_id,
                SubjectTeacherDiarySheet.academic_session_id == acad.id,
                SubjectTeacherDiarySheet.page_type == "class_wise_syllabus",
            )
        )
    ).all()
    cw_titles: list[dict[str, Any]] = []
    seen_cw: set[tuple[str, str, int, str]] = set()
    for sh, cid, sid in syl_rows:
        if class_id is not None and cid != class_id:
            continue
        if subject_id is not None and sid != subject_id:
            continue
        ej = sh.entries_json if isinstance(sh.entries_json, dict) else {}
        for sem_num, months in ((1, T1_MONTHS), (2, T2_MONTHS)):
            for m_name in months:
                raw_val = str(ej.get(m_name) or "")
                for line in (ln.strip() for ln in raw_val.splitlines()):
                    if not line:
                        continue
                    key = (str(cid), str(sid), sem_num, line.lower())
                    if key in seen_cw:
                        continue
                    seen_cw.add(key)
                    cw_titles.append(
                        {
                            "class_id": str(cid),
                            "subject_id": str(sid),
                            "semester": sem_num,
                            "month": m_name,
                            "title": line,
                        }
                    )

    # Load SyllabusTopic rows
    stmt = select(SyllabusTopic).where(
        SyllabusTopic.school_id == school_id,
        SyllabusTopic.academic_session_id == acad.id,
    )
    if class_id is not None:
        stmt = stmt.where(SyllabusTopic.class_id == class_id)
    if subject_id is not None:
        stmt = stmt.where(SyllabusTopic.subject_id == subject_id)
    topics = (
        (await session.execute(stmt.order_by(SyllabusTopic.semester, SyllabusTopic.chapter_number)))
        .scalars()
        .all()
    )

    saved_cp = _read_checkpoints(settings_row)
    chapters_out: list[dict[str, Any]] = []
    for t in topics:
        cp = dict(saved_cp.get(str(t.id)) or {})
        title_key = (t.class_id, t.subject_id, (t.title or "").strip().lower())
        pct_list = nb_pct_map.get(title_key) or []
        nb_pct = round(sum(pct_list) / len(pct_list), 1) if pct_list else None
        end_dt = t.custom_end_date
        if cp.get("submitted") and cp.get("schedule_status"):
            sched_status = str(cp["schedule_status"])
        elif end_dt is not None:
            sched_status = "late" if today > end_dt else "on_time"
        else:
            sched_status = "on_time"
        chapters_out.append(
            {
                "topic_id": str(t.id),
                "class_id": str(t.class_id),
                "subject_id": str(t.subject_id),
                "semester": t.semester,
                "chapter_number": t.chapter_number,
                "title": t.title,
                "planned_hours": t.planned_hours,
                "custom_start_date": (
                    t.custom_start_date.isoformat() if t.custom_start_date else ""
                ),
                "custom_end_date": t.custom_end_date.isoformat() if t.custom_end_date else "",
                "notebook_pct": nb_pct,
                "read": bool(cp.get("read", t.reading_completed)),
                "test": bool(cp.get("test", t.test_completed)),
                "given_back": bool(cp.get("given_back", False)),
                "marks_updating": bool(cp.get("marks_updating", False)),
                "schedule_status": sched_status,
                "submitted": bool(cp.get("submitted", False)),
                "submitted_at": cp.get("submitted_at"),
                "submitted_by": cp.get("submitted_by", ""),
            }
        )

    return {
        "today": today.isoformat(),
        "chapters": chapters_out,
        "class_wise_titles": cw_titles,
    }


async def submit_syllabus_checkpoint(
    session: AsyncSession,
    principal: AuthPrincipal,
    school_id: uuid.UUID,
    topic_id: uuid.UUID,
    *,
    planned_hours: int | None = None,
    custom_start_date: date | None = None,
    custom_end_date: date | None = None,
    read: bool = False,
    test: bool = False,
    given_back: bool = False,
    marks_updating: bool = False,
) -> dict[str, Any]:
    topic = (
        await session.execute(
            select(SyllabusTopic).where(
                SyllabusTopic.school_id == school_id,
                SyllabusTopic.id == topic_id,
            )
        )
    ).scalar_one_or_none()
    if topic is None:
        raise AppError(status_code=404, title="Not Found", detail="Syllabus chapter not found.")

    missing_items: list[str] = []
    if not read:
        missing_items.append("Read")
    if not test:
        missing_items.append("Test")
    if not given_back:
        missing_items.append("Given Back")
    if not marks_updating:
        missing_items.append("Marks Updating")
    if missing_items:
        raise AppError(
            status_code=422,
            title="All Checkpoints Required",
            detail=(
                "Complete every checkpoint before submitting to Admin. "
                f"Pending: {', '.join(missing_items)}."
            ),
        )

    if planned_hours is not None and planned_hours >= 1:
        topic.planned_hours = int(planned_hours)
    if custom_start_date is not None:
        topic.custom_start_date = custom_start_date
    if custom_end_date is not None:
        topic.custom_end_date = custom_end_date

    topic.reading_completed = bool(read)
    topic.test_completed = bool(test)
    topic.updated_by_user_id = principal.user.id

    school = (
        await session.execute(select(School).where(School.id == school_id))
    ).scalar_one_or_none()
    today = get_school_now(school.timezone if school else "Asia/Kolkata").date()
    end_dt = topic.custom_end_date
    sched_status = "late" if (end_dt is not None and today > end_dt) else "on_time"
    now_iso = datetime.now(UTC).isoformat()

    settings_row = await _ensure_school_settings(session, school_id)
    saved_cp = _read_checkpoints(settings_row)
    saved_cp[str(topic.id)] = {
        "read": bool(read),
        "test": bool(test),
        "given_back": bool(given_back),
        "marks_updating": bool(marks_updating),
        "schedule_status": sched_status,
        "submitted": True,
        "submitted_at": now_iso,
        "submitted_by": principal.user.full_name,
    }
    _save_checkpoints(settings_row, saved_cp)

    # Notify Admins / Principals
    admin_ids = (
        (
            await session.execute(
                select(User.id).where(
                    User.school_id == school_id,
                    User.is_active.is_(True),
                    User.primary_role.in_(ADMIN_ROLES),
                )
            )
        )
        .scalars()
        .all()
    )
    status_label = "On Time" if sched_status == "on_time" else "Late"
    for uid in admin_ids:
        session.add(
            Notification(
                school_id=school_id,
                recipient_user_id=uid,
                channel="in_app",
                category="approval",
                title=f"Syllabus Submitted ({status_label}): {topic.title[:100]}",
                body=(
                    f"{principal.user.full_name} submitted syllabus chapter '{topic.title}' "
                    f"(Sem {topic.semester}) — Read: {'✓' if read else '—'}, "
                    f"Test: {'✓' if test else '—'}, Given Back: {'✓' if given_back else '—'}, "
                    f"Marks Updating: {'✓' if marks_updating else '—'}. Status: {status_label}."
                ),
                is_read=False,
            )
        )

    await session.commit()
    return await get_syllabus_checkpoints_overview(
        session,
        principal,
        school_id,
        class_id=topic.class_id,
        subject_id=topic.subject_id,
    )
