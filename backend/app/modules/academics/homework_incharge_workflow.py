"""Two-stage homework collection workflow (zero DB migration).

Flow:
1. Subject teachers save homework drafts for every class/subject they teach.
   Nothing is sent or notified to any Class Incharge until the teacher completes
   ALL of their assigned classes/subjects and clicks "Submit All".
2. Once a teacher submits all of their classes, each class-section's homework
   is delivered to (and notifies) that class-section's Class Incharge.
3. The Class Incharge sees all subjects for their class-section. Only once
   every subject is collected can they click "Combine & Send to My WhatsApp",
   which sends ONE combined WhatsApp message to the Class Incharge's phone.
4. The Admin panel shows class-level status only (Sent / Pending / Missed).
   If the daily deadline passes without the Incharge sending, Admin (or the
   poller) applies a -1.0 TeacherBehaviourRecord penalty once per class/day.
"""

from __future__ import annotations

import copy
import re
import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

from fastapi import status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.core.exceptions import AppError
from app.modules.academics.homework_whatsapp import (
    _append_dispatch_log,
    _ensure_school_settings,
    _get_section_class_incharge,
    _load_active_class_subjects_for_school,
    format_hhmm_12h,
    get_school_now,
    normalize_whatsapp_phone,
    read_hw_whatsapp_config,
    send_whatsapp_batch,
    send_whatsapp_template_batch,
)
from app.modules.academics.models import Homework, Section, Staff, Teacher
from app.modules.analytics.teacher_performance import TeacherBehaviourRecord
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.notifications.models import Notification
from app.modules.tenancy.models import School

WORKFLOW_KEY = "hw_workflow"
ADMIN_ROLES = {"super_admin", "school_admin", "principal"}
EXCLUDED_HW_SUBJECTS = {"diary", "test", "ldp"}


def _is_homework_subject(subject_name: str | None) -> bool:
    return (subject_name or "").strip().lower() not in EXCLUDED_HW_SUBJECTS


def _is_admin(principal: AuthPrincipal) -> bool:
    return bool(principal.user.is_platform_admin or principal.user.primary_role in ADMIN_ROLES)


def _clean_name(raw: str | None) -> str:
    return re.sub(r"\s+\.$", "", (raw or "").strip())


def _default_due_date(target_day: date) -> date:
    return target_day


def _get_day_bucket(settings_row: Any, day_iso: str) -> dict[str, Any]:
    nd = dict(settings_row.notification_defaults or {})
    wf_all = dict(nd.get(WORKFLOW_KEY) or {})
    bucket = dict(wf_all.get(day_iso) or {})
    bucket.setdefault("teacher_drafts", {})
    bucket.setdefault("incharge_dispatches", {})
    bucket.setdefault("penalties_applied", {})
    return bucket


def _save_day_bucket(settings_row: Any, day_iso: str, bucket: dict[str, Any]) -> None:
    nd = copy.deepcopy(dict(settings_row.notification_defaults or {}))
    wf_all = dict(nd.get(WORKFLOW_KEY) or {})
    # Keep at most 14 most recent days to prevent unbounded JSON growth
    wf_all[day_iso] = bucket
    if len(wf_all) > 14:
        for old_k in sorted(wf_all.keys())[:-14]:
            wf_all.pop(old_k, None)
    nd[WORKFLOW_KEY] = wf_all
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")


def _is_item_filled(item: dict[str, Any] | None) -> bool:
    if not isinstance(item, dict):
        return False
    if bool(item.get("no_homework")):
        return True
    return len(str(item.get("text") or "").strip()) >= 2


def _format_incharge_combined_message(
    *,
    school_name: str,
    target_day: date,
    section_label: str,
    incharge_name: str,
    items: list[dict[str, Any]],
) -> str:
    date_str = target_day.strftime("%d %b %Y")
    lines = [
        f"📚 *{school_name} — Daily Homework*",
        f"*Date:* {date_str}",
        f"*Class:* {section_label}",
        f"*Class Incharge:* {incharge_name}",
        "",
    ]
    hw_lines: list[str] = []
    for idx, it in enumerate(items, start=1):
        subj = str(it.get("subject_name") or "Subject").strip()
        if it.get("no_homework"):
            hw_lines.append(f"*{idx}. {subj}:* No homework today")
        else:
            txt = str(it.get("text") or "").strip()
            due = str(it.get("due_date") or "").strip()
            due_part = f" _(Due: {due})_" if due else ""
            hw_lines.append(f"*{idx}. {subj}:* {txt}{due_part}")
    lines.extend(hw_lines)
    lines.append("")
    lines.append("_Please review and forward to your class group._")
    return "\n".join(lines)


async def _load_teacher_for_user(
    session: AsyncSession, school_id: uuid.UUID, user_id: uuid.UUID
) -> tuple[Teacher | None, Staff | None]:
    row = (
        await session.execute(
            select(Teacher, Staff)
            .join(Staff, Staff.id == Teacher.staff_id)
            .where(Teacher.school_id == school_id, Teacher.user_id == user_id)
        )
    ).first()
    if not row:
        return None, None
    return row[0], row[1]


async def get_homework_workflow_state(
    session: AsyncSession,
    principal: AuthPrincipal,
    school_id: uuid.UUID,
    target_date: date | None = None,
) -> dict[str, Any]:
    settings_row = await _ensure_school_settings(session, school_id)
    cfg = read_hw_whatsapp_config(settings_row)
    school = (
        await session.execute(select(School).where(School.id == school_id))
    ).scalar_one_or_none()
    tz_name = school.timezone if school else "Asia/Kolkata"
    school_now = get_school_now(tz_name)
    day = target_date or school_now.date()
    day_iso = day.isoformat()
    now_hhmm = school_now.strftime("%H:%M")
    final_hhmm = cfg["final_deadline_time"]
    is_past_deadline = (day < school_now.date()) or (
        day == school_now.date() and now_hhmm >= final_hhmm
    )

    bucket = _get_day_bucket(settings_row, day_iso)
    teacher_drafts: dict[str, Any] = bucket["teacher_drafts"]
    incharge_dispatches: dict[str, Any] = bucket["incharge_dispatches"]
    penalties_applied: dict[str, Any] = bucket["penalties_applied"]

    all_allocs = [
        a
        for a in await _load_active_class_subjects_for_school(session, school_id)
        if _is_homework_subject(a.get("subject_name"))
    ]
    is_admin = _is_admin(principal)
    teacher_obj, staff_obj = await _load_teacher_for_user(session, school_id, principal.user.id)

    # Map section_id -> allocs
    allocs_by_section: dict[str, list[dict[str, Any]]] = {}
    for a in all_allocs:
        allocs_by_section.setdefault(str(a["section_id"]), []).append(a)

    # Map section_id -> incharge info
    section_ids = [uuid.UUID(sid) for sid in allocs_by_section]
    incharge_map: dict[str, dict[str, Any]] = {}
    for sid in section_ids:
        incharge_map[str(sid)] = await _get_section_class_incharge(session, school_id, sid)

    # Find sections where current user is Class Incharge
    my_incharge_sec_ids: set[str] = set()
    if teacher_obj is not None:
        sec_rows = (
            (
                await session.execute(
                    select(Section.id).where(
                        Section.school_id == school_id,
                        Section.class_teacher_id == teacher_obj.id,
                    )
                )
            )
            .scalars()
            .all()
        )
        my_incharge_sec_ids = {str(s) for s in sec_rows}

    # Build teacher packet for current user (all subjects they teach)
    teacher_packet: dict[str, Any] | None = None
    if teacher_obj is not None:
        my_allocs = [a for a in all_allocs if a["teacher_id"] == teacher_obj.id]
        tkey = str(principal.user.id)
        t_rec = dict(teacher_drafts.get(tkey) or {})
        t_items = dict(t_rec.get("items") or {})
        items_out: list[dict[str, Any]] = []
        filled_cnt = 0
        for a in my_allocs:
            cs_id = str(a["class_subject_id"])
            saved_it = dict(t_items.get(cs_id) or {})
            filled = _is_item_filled(saved_it)
            if filled:
                filled_cnt += 1
            sec_id = str(a["section_id"])
            inc = incharge_map.get(sec_id, {})
            items_out.append(
                {
                    "class_subject_id": cs_id,
                    "section_id": sec_id,
                    "section_label": a["section_label"],
                    "subject_name": a["subject_name"],
                    "incharge_name": inc.get("name", "Unassigned"),
                    "text": str(saved_it.get("text") or ""),
                    "no_homework": bool(saved_it.get("no_homework")),
                    "due_date": str(saved_it.get("due_date") or _default_due_date(day).isoformat()),
                    "filled": filled,
                }
            )
        total_cnt = len(items_out)
        teacher_packet = {
            "teacher_name": (
                _clean_name(staff_obj.full_name) if staff_obj else principal.user.full_name
            ),
            "total_count": total_cnt,
            "filled_count": filled_cnt,
            "all_filled": total_cnt > 0 and filled_cnt == total_cnt,
            "submitted": bool(t_rec.get("submitted")),
            "submitted_at": t_rec.get("submitted_at"),
            "items": items_out,
        }

    # Build lookup of submitted items by class_subject_id (only from teachers with submitted=True!)
    submitted_by_cs: dict[str, dict[str, Any]] = {}
    for t_rec in teacher_drafts.values():
        if not isinstance(t_rec, dict) or not t_rec.get("submitted"):
            continue
        t_items = t_rec.get("items") or {}
        if not isinstance(t_items, dict):
            continue
        for cs_id, it in t_items.items():
            if _is_item_filled(it):
                submitted_by_cs[str(cs_id)] = {
                    **it,
                    "submitted_at": t_rec.get("submitted_at"),
                    "submitted_by_name": t_rec.get("teacher_name", ""),
                }

    # Build incharge sections + admin class-level summary
    incharge_sections: list[dict[str, Any]] = []
    admin_classes: list[dict[str, Any]] = []

    # Also recognize any combined HW WhatsApp dispatch already logged for this day
    logged_sent_by_section: dict[str, str] = {}
    for lg in cfg.get("dispatch_logs") or []:
        if not isinstance(lg, dict):
            continue
        if lg.get("kind") not in {"class_incharge_combined", "student_homework"}:
            continue
        ts = str(lg.get("timestamp") or "")
        if not ts.startswith(day_iso):
            continue
        lbl = str(lg.get("section_label") or "").strip().lower()
        if lbl and lbl not in logged_sent_by_section:
            logged_sent_by_section[lbl] = ts

    for sec_id, sec_allocs in sorted(
        allocs_by_section.items(), key=lambda kv: kv[1][0]["section_label"]
    ):
        inc = incharge_map.get(sec_id, {"name": "Unassigned", "phone": "", "user_id": None})
        disp = dict(incharge_dispatches.get(sec_id) or {})
        pen = dict(penalties_applied.get(sec_id) or {})
        subjects_out: list[dict[str, Any]] = []
        collected_cnt = 0
        for a in sec_allocs:
            cs_id = str(a["class_subject_id"])
            sub = submitted_by_cs.get(cs_id)
            if sub:
                collected_cnt += 1
            subjects_out.append(
                {
                    "class_subject_id": cs_id,
                    "subject_name": a["subject_name"],
                    "teacher_name": a["teacher_name"],
                    "collected": bool(sub),
                    "text": str(sub.get("text") or "") if sub else "",
                    "no_homework": bool(sub.get("no_homework")) if sub else False,
                    "due_date": str(sub.get("due_date") or "") if sub else "",
                    "submitted_at": sub.get("submitted_at") if sub else None,
                }
            )
        total_sub = len(subjects_out)
        all_collected = total_sub > 0 and collected_cnt == total_sub
        sec_label = sec_allocs[0]["section_label"]
        logged_ts = logged_sent_by_section.get(sec_label.strip().lower())
        sent = bool(disp.get("sent")) or bool(logged_ts)
        is_missed = is_past_deadline and not sent

        row_data = {
            "section_id": sec_id,
            "section_label": sec_label,
            "incharge_name": inc.get("name", "Unassigned"),
            "incharge_phone": inc.get("phone", ""),
            "incharge_user_id": str(inc["user_id"]) if inc.get("user_id") else None,
            "total_subjects": total_sub,
            "collected_count": collected_cnt,
            "all_collected": all_collected,
            "sent": sent,
            "sent_at": disp.get("sent_at") or logged_ts,
            "sent_by_name": disp.get("sent_by_name", ""),
            "sent_to_phone": disp.get("sent_to_phone", ""),
            "whatsapp_status": disp.get("whatsapp_status", ""),
            "is_missed_deadline": is_missed,
            "penalty_applied": bool(pen),
            "penalty_at": pen.get("applied_at"),
            "subjects": subjects_out,
        }
        admin_classes.append({k: v for k, v in row_data.items() if k != "subjects"})
        if is_admin or sec_id in my_incharge_sec_ids:
            incharge_sections.append(row_data)

    return {
        "target_date": day_iso,
        "final_deadline_time": final_hhmm,
        "final_deadline_label": format_hhmm_12h(final_hhmm),
        "is_past_final_deadline": is_past_deadline,
        "is_admin": is_admin,
        "is_incharge": len(my_incharge_sec_ids) > 0,
        "teacher_packet": teacher_packet,
        "incharge_sections": incharge_sections,
        "admin_classes": admin_classes if is_admin else [],
        "admin_summary": {
            "total_classes": len(admin_classes),
            "sent_count": sum(1 for c in admin_classes if c["sent"]),
            "pending_count": sum(
                1 for c in admin_classes if not c["sent"] and not c["is_missed_deadline"]
            ),
            "missed_count": sum(1 for c in admin_classes if c["is_missed_deadline"]),
            "penalties_count": sum(1 for c in admin_classes if c["penalty_applied"]),
        }
        if is_admin
        else None,
    }


async def save_teacher_homework_draft(
    session: AsyncSession,
    principal: AuthPrincipal,
    school_id: uuid.UUID,
    *,
    target_date: date | None,
    class_subject_id: uuid.UUID,
    text: str,
    no_homework: bool,
    due_date: date | None,
) -> dict[str, Any]:
    """Save one subject draft in the teacher's private packet (NOT sent to Incharge yet)."""
    teacher_obj, staff_obj = await _load_teacher_for_user(session, school_id, principal.user.id)
    if teacher_obj is None:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Teacher Account Required",
            detail="Only assigned teachers can save subject homework drafts.",
        )

    settings_row = await _ensure_school_settings(session, school_id)
    school = (
        await session.execute(select(School).where(School.id == school_id))
    ).scalar_one_or_none()
    day = target_date or get_school_now(school.timezone if school else "Asia/Kolkata").date()
    day_iso = day.isoformat()

    all_allocs = [
        a
        for a in await _load_active_class_subjects_for_school(session, school_id)
        if _is_homework_subject(a.get("subject_name"))
    ]
    match = next(
        (
            a
            for a in all_allocs
            if a["class_subject_id"] == class_subject_id and a["teacher_id"] == teacher_obj.id
        ),
        None,
    )
    if match is None:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Forbidden",
            detail="You can only save homework for subjects assigned to you.",
        )

    bucket = _get_day_bucket(settings_row, day_iso)
    tkey = str(principal.user.id)
    t_rec = dict(bucket["teacher_drafts"].get(tkey) or {})
    if t_rec.get("submitted"):
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            error_type="homework_locked",
            title="Already Submitted & Locked",
            detail="You have already submitted today's homework. It is locked for the day.",
        )
    t_items = dict(t_rec.get("items") or {})
    clean_text = "" if no_homework else text.strip()[:4000]
    t_items[str(class_subject_id)] = {
        "text": clean_text,
        "no_homework": bool(no_homework),
        "due_date": (due_date or _default_due_date(day)).isoformat(),
        "updated_at": datetime.now(UTC).isoformat(),
    }
    t_rec["teacher_name"] = (
        _clean_name(staff_obj.full_name) if staff_obj else principal.user.full_name
    )
    t_rec["items"] = t_items
    # Editing a draft after submitting keeps submitted status only if still filled
    bucket["teacher_drafts"][tkey] = t_rec
    _save_day_bucket(settings_row, day_iso, bucket)
    await session.commit()

    return await get_homework_workflow_state(session, principal, school_id, day)


async def submit_all_teacher_homework(
    session: AsyncSession,
    principal: AuthPrincipal,
    school_id: uuid.UUID,
    *,
    target_date: date | None,
) -> dict[str, Any]:
    """Validate teacher filled ALL assigned classes/subjects, then deliver to Class Incharges."""
    teacher_obj, staff_obj = await _load_teacher_for_user(session, school_id, principal.user.id)
    if teacher_obj is None:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Teacher Account Required",
            detail="Only assigned teachers can submit homework packets.",
        )

    settings_row = await _ensure_school_settings(session, school_id)
    school = (
        await session.execute(select(School).where(School.id == school_id))
    ).scalar_one_or_none()
    day = target_date or get_school_now(school.timezone if school else "Asia/Kolkata").date()
    day_iso = day.isoformat()

    all_allocs = [
        a
        for a in await _load_active_class_subjects_for_school(session, school_id)
        if _is_homework_subject(a.get("subject_name"))
    ]
    my_allocs = [a for a in all_allocs if a["teacher_id"] == teacher_obj.id]
    if not my_allocs:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="No Subjects Assigned",
            detail="You have no assigned class-subjects for the active session.",
        )

    bucket = _get_day_bucket(settings_row, day_iso)
    tkey = str(principal.user.id)
    t_rec = dict(bucket["teacher_drafts"].get(tkey) or {})
    if t_rec.get("submitted"):
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            error_type="homework_locked",
            title="Already Submitted & Locked",
            detail="You have already submitted today's homework. It is locked for the day.",
        )
    t_items = dict(t_rec.get("items") or {})

    missing: list[str] = []
    for a in my_allocs:
        if not _is_item_filled(t_items.get(str(a["class_subject_id"]))):
            missing.append(f"{a['section_label']} • {a['subject_name']}")
    if missing:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            error_type="homework_incomplete_packet",
            title="Complete All Classes First",
            detail=(
                "Please save homework (or mark 'No Homework Today') for EVERY class & subject "
                f"you teach before sending to Class Incharges. Missing ({len(missing)}): "
                + ", ".join(missing)
            ),
        )

    now_utc = datetime.now(UTC)
    t_rec["teacher_name"] = (
        _clean_name(staff_obj.full_name) if staff_obj else principal.user.full_name
    )
    t_rec["submitted"] = True
    t_rec["submitted_at"] = now_utc.isoformat()
    bucket["teacher_drafts"][tkey] = t_rec
    _save_day_bucket(settings_row, day_iso, bucket)

    # Sync real Homework rows for non-"no_homework" entries (for history / Student 360)
    by_section: dict[uuid.UUID, list[tuple[dict[str, Any], dict[str, Any]]]] = {}
    for a in my_allocs:
        it = t_items[str(a["class_subject_id"])]
        by_section.setdefault(a["section_id"], []).append((a, it))
        if not it.get("no_homework") and str(it.get("text") or "").strip():
            hw_text = str(it["text"]).strip()
            due_str = str(it.get("due_date") or _default_due_date(day).isoformat())
            due_dt = date.fromisoformat(due_str)
            session.add(
                Homework(
                    school_id=school_id,
                    class_subject_id=a["class_subject_id"],
                    title=hw_text[:200],
                    instructions=hw_text,
                    due_date=due_dt,
                    created_by_user_id=principal.user.id,
                )
            )

    # Notify each Class Incharge that this teacher's homework is ready
    notified = 0
    for sec_id, pairs in by_section.items():
        inc = await _get_section_class_incharge(session, school_id, sec_id)
        uid = inc.get("user_id")
        if not uid:
            continue
        sec_label = pairs[0][0]["section_label"]
        subj_list = ", ".join(p[0]["subject_name"] for p in pairs)
        session.add(
            Notification(
                school_id=school_id,
                recipient_user_id=uid,
                channel="in_app",
                category="homework",
                title=f"Homework Ready — {sec_label}",
                body=(
                    f"{t_rec['teacher_name']} submitted homework for {subj_list} ({day_iso}). "
                    "Open Homework → Class Incharge Collection to combine and send once all "
                    "subjects are collected."
                ),
            )
        )
        notified += 1

    await session.commit()
    state = await get_homework_workflow_state(session, principal, school_id, day)
    state["notified_incharges"] = notified
    return state


async def save_and_submit_teacher_homework_batch(
    session: AsyncSession,
    principal: AuthPrincipal,
    school_id: uuid.UUID,
    *,
    target_date: date | None,
    items: list[dict[str, Any]],
) -> dict[str, Any]:
    """Save ALL teacher drafts in one click; submit to Incharges if every subject is filled."""
    teacher_obj, staff_obj = await _load_teacher_for_user(session, school_id, principal.user.id)
    if teacher_obj is None:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Teacher Account Required",
            detail="Only assigned teachers can save homework.",
        )

    settings_row = await _ensure_school_settings(session, school_id)
    school = (
        await session.execute(select(School).where(School.id == school_id))
    ).scalar_one_or_none()
    school_today = get_school_now(school.timezone if school else "Asia/Kolkata").date()
    day = target_date or school_today
    day_iso = day.isoformat()

    all_allocs = [
        a
        for a in await _load_active_class_subjects_for_school(session, school_id)
        if _is_homework_subject(a.get("subject_name"))
    ]
    my_allocs = [a for a in all_allocs if a["teacher_id"] == teacher_obj.id]
    my_alloc_ids = {str(a["class_subject_id"]) for a in my_allocs}

    bucket = _get_day_bucket(settings_row, day_iso)
    tkey = str(principal.user.id)
    t_rec = dict(bucket["teacher_drafts"].get(tkey) or {})
    if t_rec.get("submitted"):
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            error_type="homework_locked",
            title="Already Submitted & Locked",
            detail="You have already submitted today's homework. It is locked for the day.",
        )
    t_items = dict(t_rec.get("items") or {})
    now_iso = datetime.now(UTC).isoformat()

    for it in items:
        cs_id = str(it.get("class_subject_id") or "")
        if cs_id not in my_alloc_ids:
            continue
        no_hw = bool(it.get("no_homework"))
        clean_text = "" if no_hw else str(it.get("text") or "").strip()[:4000]
        due_val = it.get("due_date")
        due_dt = (
            due_val
            if isinstance(due_val, date)
            else date.fromisoformat(str(due_val))
            if due_val
            else _default_due_date(day)
        )
        if due_dt < school_today:
            raise AppError(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                title="Invalid Due Date",
                detail="Homework due date cannot be earlier than today's date.",
            )
        due_str = due_dt.isoformat()
        t_items[cs_id] = {
            "text": clean_text,
            "no_homework": no_hw,
            "due_date": due_str,
            "updated_at": now_iso,
        }

    t_rec["teacher_name"] = (
        _clean_name(staff_obj.full_name) if staff_obj else principal.user.full_name
    )
    t_rec["items"] = t_items

    missing = [
        f"{a['section_label']} • {a['subject_name']}"
        for a in my_allocs
        if not _is_item_filled(t_items.get(str(a["class_subject_id"])))
    ]

    notified = 0
    if my_allocs and not missing:
        t_rec["submitted"] = True
        t_rec["submitted_at"] = now_iso
        bucket["teacher_drafts"][tkey] = t_rec
        _save_day_bucket(settings_row, day_iso, bucket)

        by_section: dict[uuid.UUID, list[tuple[dict[str, Any], dict[str, Any]]]] = {}
        for a in my_allocs:
            saved_it = t_items[str(a["class_subject_id"])]
            by_section.setdefault(a["section_id"], []).append((a, saved_it))
            if not saved_it.get("no_homework") and str(saved_it.get("text") or "").strip():
                hw_text = str(saved_it["text"]).strip()
                due_str = str(saved_it.get("due_date") or _default_due_date(day).isoformat())
                session.add(
                    Homework(
                        school_id=school_id,
                        class_subject_id=a["class_subject_id"],
                        title=hw_text[:200],
                        instructions=hw_text,
                        due_date=date.fromisoformat(due_str),
                        created_by_user_id=principal.user.id,
                    )
                )

        for sec_id, pairs in by_section.items():
            inc = await _get_section_class_incharge(session, school_id, sec_id)
            uid = inc.get("user_id")
            if not uid:
                continue
            sec_label = pairs[0][0]["section_label"]
            subj_list = ", ".join(p[0]["subject_name"] for p in pairs)
            session.add(
                Notification(
                    school_id=school_id,
                    recipient_user_id=uid,
                    channel="in_app",
                    category="homework",
                    title=f"Homework Ready — {sec_label}",
                    body=(
                        f"{t_rec['teacher_name']} submitted homework for {subj_list} ({day_iso}). "
                        "Open Homework → Class Incharge Collection to combine and send once all "
                        "subjects are collected."
                    ),
                )
            )
            notified += 1
    else:
        t_rec["submitted"] = False
        bucket["teacher_drafts"][tkey] = t_rec
        _save_day_bucket(settings_row, day_iso, bucket)

    await session.commit()
    state = await get_homework_workflow_state(session, principal, school_id, day)
    state["notified_incharges"] = notified
    state["missing_subjects"] = missing
    return state


async def incharge_send_combined_homework(
    session: AsyncSession,
    principal: AuthPrincipal,
    school_id: uuid.UUID,
    *,
    section_id: uuid.UUID,
    target_date: date | None,
    override_phone: str | None = None,
    override_incomplete: bool = False,
) -> dict[str, Any]:
    """Send ONE combined WhatsApp message for a class-section to the Class Incharge."""
    settings_row = await _ensure_school_settings(session, school_id)
    cfg = read_hw_whatsapp_config(settings_row)
    school = (
        await session.execute(select(School).where(School.id == school_id))
    ).scalar_one_or_none()
    school_name = school.name if school else "School"
    day = target_date or get_school_now(school.timezone if school else "Asia/Kolkata").date()
    day_iso = day.isoformat()

    is_admin = _is_admin(principal)
    inc = await _get_section_class_incharge(session, school_id, section_id)
    is_section_incharge = inc.get("user_id") is not None and inc["user_id"] == principal.user.id
    if not (is_admin or is_section_incharge):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Class Incharge Only",
            detail="Only this class's Incharge (or Admin) can send the combined homework message.",
        )

    state = await get_homework_workflow_state(session, principal, school_id, day)
    sec_row = next(
        (s for s in state["incharge_sections"] if s["section_id"] == str(section_id)), None
    )
    if sec_row is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Section Not Found",
            detail="No active subjects found for this class-section.",
        )

    if not sec_row["all_collected"] and not (is_admin and override_incomplete):
        pending_names = [s["subject_name"] for s in sec_row["subjects"] if not s["collected"]]
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            error_type="incharge_subjects_pending",
            title="Waiting for Subject Teachers",
            detail=(
                "Cannot send yet — waiting for all subjects of this class to be submitted. "
                f"Pending: {', '.join(pending_names)}"
            ),
        )

    cc = cfg.get("default_country_code") or "91"
    raw_phone = (override_phone or "").strip() if is_admin else ""
    if not raw_phone:
        raw_phone = inc.get("phone") or ""
    target_phone = normalize_whatsapp_phone(raw_phone, cc)
    if not target_phone:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Missing WhatsApp Number",
            detail="Class Incharge WhatsApp phone number is missing. Add it in Staff first.",
        )

    collected_items = [s for s in sec_row["subjects"] if s["collected"]]
    message = _format_incharge_combined_message(
        school_name=school_name,
        target_day=day,
        section_label=sec_row["section_label"],
        incharge_name=inc.get("name", "Class Incharge"),
        items=collected_items,
    )

    tpl_name = str(cfg.get("tpl_incharge_homework") or "erp_daily_homework_incharge_v2")
    tpl_lang = str(cfg.get("tpl_language") or "en")
    date_label = day.strftime("%d %b %Y")
    slot_texts: list[str] = []
    for it in collected_items:
        subj = str(it.get("subject_name") or "Subject").strip()
        val = "No homework today" if it.get("no_homework") else str(it.get("text") or "").strip()
        slot_texts.append(f"{subj} - {val}")
    max_slots = 12
    if len(slot_texts) > max_slots:
        overflow = " | ".join(slot_texts[max_slots - 1 :])
        slot_texts = [*slot_texts[: max_slots - 1], overflow]
    while len(slot_texts) < max_slots:
        slot_texts.append("-")
    tpl_params = [f"{date_label} ({sec_row['section_label']})", *slot_texts]

    wa_res = await send_whatsapp_template_batch(
        cfg,
        [target_phone],
        template_name=tpl_name,
        body_params=tpl_params,
        language_code=tpl_lang,
        fallback_text=message,
    )
    if int(wa_res.get("sent_count") or 0) == 0 and str(wa_res.get("status") or "") == "failed":
        wa_res = await send_whatsapp_batch(cfg, [target_phone], message)
    wa_status = str(wa_res.get("status") or ("sent" if wa_res.get("sent_count") else "queued"))

    _append_dispatch_log(
        cfg,
        kind="class_incharge_combined",
        section_label=sec_row["section_label"],
        subject_name=f"{sec_row['collected_count']}/{sec_row['total_subjects']} Subjects",
        teacher_name=inc.get("name", "Class Incharge"),
        batch_res=wa_res,
        preview_text=message,
    )

    nd_hw = dict(settings_row.notification_defaults or {})
    nd_hw["homework_whatsapp"] = cfg
    settings_row.notification_defaults = nd_hw
    flag_modified(settings_row, "notification_defaults")

    bucket = _get_day_bucket(settings_row, day_iso)
    bucket["incharge_dispatches"][str(section_id)] = {
        "sent": True,
        "sent_at": datetime.now(UTC).isoformat(),
        "sent_by_name": principal.user.full_name,
        "sent_by_user_id": str(principal.user.id),
        "sent_to_phone": target_phone,
        "whatsapp_status": wa_status,
        "message_preview": message,
    }
    _save_day_bucket(settings_row, day_iso, bucket)
    await session.commit()

    updated = await get_homework_workflow_state(session, principal, school_id, day)
    updated["last_dispatch"] = {
        "status": wa_status,
        "to_phone": target_phone,
        "detail": wa_res.get("last_detail", ""),
    }
    return updated


async def apply_missed_homework_penalties(
    session: AsyncSession,
    principal: AuthPrincipal,
    school_id: uuid.UUID,
    *,
    target_date: date | None = None,
) -> dict[str, Any]:
    """Apply -1.0 TeacherBehaviourRecord once per class-section missing deadline."""
    if not _is_admin(principal):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Admin Only",
            detail="Only Admin or Principal can run homework deadline penalties.",
        )

    settings_row = await _ensure_school_settings(session, school_id)
    school = (
        await session.execute(select(School).where(School.id == school_id))
    ).scalar_one_or_none()
    day = target_date or get_school_now(school.timezone if school else "Asia/Kolkata").date()
    day_iso = day.isoformat()

    state = await get_homework_workflow_state(session, principal, school_id, day)
    if not state["is_past_final_deadline"]:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Deadline Not Reached",
            detail=(
                f"Daily homework deadline is {state['final_deadline_label']}. "
                "Penalties can only be applied after the deadline."
            ),
        )

    bucket = _get_day_bucket(settings_row, day_iso)
    applied_now = 0
    for c in state["admin_classes"]:
        if c["sent"] or c["penalty_applied"]:
            continue
        sec_id = uuid.UUID(c["section_id"])
        sec_row = (
            await session.execute(
                select(Section, Teacher, Staff)
                .join(Teacher, Teacher.id == Section.class_teacher_id)
                .join(Staff, Staff.id == Teacher.staff_id)
                .where(Section.school_id == school_id, Section.id == sec_id)
            )
        ).first()
        if not sec_row:
            continue
        _, teacher_obj, staff_obj = sec_row
        reason = f"Homework deadline missed — {c['section_label']} ({day_iso})"
        exists = (
            await session.execute(
                select(TeacherBehaviourRecord.id).where(
                    TeacherBehaviourRecord.school_id == school_id,
                    TeacherBehaviourRecord.staff_id == staff_obj.id,
                    TeacherBehaviourRecord.record_date == day,
                    TeacherBehaviourRecord.reason == reason,
                )
            )
        ).scalar_one_or_none()
        if exists is None:
            rec = TeacherBehaviourRecord(
                school_id=school_id,
                staff_id=staff_obj.id,
                record_date=day,
                category="misbehaviour",
                score_delta=Decimal("-1.0"),
                reason=reason,
                details=(
                    f"Combined class homework for {c['section_label']} was not sent by "
                    f"{state['final_deadline_label']} on {day_iso}."
                ),
                notification_sent=bool(teacher_obj.user_id),
                recorded_by_user_id=principal.user.id,
            )
            session.add(rec)
            await session.flush()
            rec_id = str(rec.id)
            if teacher_obj.user_id:
                session.add(
                    Notification(
                        school_id=school_id,
                        recipient_user_id=teacher_obj.user_id,
                        channel="in_app",
                        category="behaviour",
                        title=f"-1 Point: Homework Deadline Missed ({c['section_label']})",
                        body=(
                            f"Combined homework for {c['section_label']} was not sent before "
                            f"{state['final_deadline_label']} on {day_iso}. -1.0 point deducted "
                            "from your performance/behaviour score."
                        ),
                    )
                )
            applied_now += 1
        else:
            rec_id = str(exists)

        bucket["penalties_applied"][c["section_id"]] = {
            "applied_at": datetime.now(UTC).isoformat(),
            "staff_id": str(staff_obj.id),
            "staff_name": _clean_name(staff_obj.full_name),
            "behaviour_record_id": rec_id,
        }

    _save_day_bucket(settings_row, day_iso, bucket)
    await session.commit()

    updated = await get_homework_workflow_state(session, principal, school_id, day)
    updated["penalties_applied_now"] = applied_now
    return updated
