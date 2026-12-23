from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, time
from typing import Any

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.core.exceptions import AppError
from app.modules.academics.models import (
    ClassSubject,
    SchoolClass,
    Section,
    Staff,
    Subject,
    Teacher,
    TimetableSlot,
)
from app.modules.attendance.models import StaffAttendanceRecord
from app.modules.notifications.models import Notification
from app.modules.tenancy.models import SchoolSettings

WEEKDAY_NAMES = {
    1: "Monday",
    2: "Tuesday",
    3: "Wednesday",
    4: "Thursday",
    5: "Friday",
    6: "Saturday",
    7: "Sunday",
}


class TeacherAdjustmentCreateRequest(BaseModel):
    date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    timetable_slot_id: str | None = None
    period_label: str = Field(default="", max_length=64)
    start_time: str = Field(..., pattern=r"^\d{2}:\d{2}$")
    end_time: str = Field(..., pattern=r"^\d{2}:\d{2}$")
    section_id: str | None = None
    section_label: str = Field(default="", max_length=120)
    subject_name: str = Field(default="", max_length=120)
    absent_teacher_id: str
    substitute_teacher_id: str
    notes: str = Field(default="", max_length=300)


def _parse_date(val: str) -> date:
    try:
        return date.fromisoformat(val)
    except ValueError as exc:
        raise AppError(
            status_code=400, code="INVALID_DATE", message="Date must be YYYY-MM-DD."
        ) from exc


def _parse_hhmm(val: str) -> time:
    try:
        hh, mm = val.split(":")
        return time(int(hh), int(mm))
    except Exception as exc:
        raise AppError(
            status_code=400, code="INVALID_TIME", message="Time must be HH:MM (24-hour)."
        ) from exc


def _fmt_time(t: time) -> str:
    return t.strftime("%H:%M")


def _times_overlap(s1: time, e1: time, s2: time, e2: time) -> bool:
    return s1 < e2 and e1 > s2


def _read_all_adjustments(settings_row: SchoolSettings | None) -> list[dict[str, Any]]:
    if settings_row is None:
        return []
    nd = settings_row.notification_defaults or {}
    ta = nd.get("teacher_adjustments") or {}
    raw = ta.get("entries") or []
    return list(raw) if isinstance(raw, list) else []


def _save_all_adjustments(
    settings_row: SchoolSettings, entries: list[dict[str, Any]]
) -> None:
    nd = dict(settings_row.notification_defaults or {})
    nd["teacher_adjustments"] = {
        "entries": entries,
        "updated_at": datetime.now(UTC).isoformat(),
    }
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")


async def _ensure_settings(session: AsyncSession, school_id: uuid.UUID) -> SchoolSettings:
    row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    if row is None:
        row = SchoolSettings(school_id=school_id, notification_defaults={})
        session.add(row)
        await session.flush()
    return row


async def _load_school_schedule_context(
    session: AsyncSession,
    school_id: uuid.UUID,
    target_date: date,
) -> dict[str, Any]:
    weekday = target_date.isoweekday()  # 1=Mon..7=Sun
    date_iso = target_date.isoformat()

    # Active teachers linked to Staff
    t_rows = (
        await session.execute(
            select(Teacher, Staff)
            .join(Staff, Staff.id == Teacher.staff_id)
            .where(
                Teacher.school_id == school_id,
                Staff.employment_status == "active",
            )
            .order_by(Staff.full_name.asc())
        )
    ).all()

    teachers_by_id: dict[str, dict[str, Any]] = {}
    staff_to_teacher_id: dict[uuid.UUID, str] = {}
    for t, st in t_rows:
        tid = str(t.id)
        staff_to_teacher_id[st.id] = tid
        teachers_by_id[tid] = {
            "teacher_id": tid,
            "staff_id": str(st.id),
            "user_id": str(t.user_id),
            "full_name": st.full_name,
            "designation": st.designation,
            "employee_code": st.employee_code,
            "phone": st.phone or "",
        }

    # Staff attendance records for target_date
    att_rows = (
        (
            await session.execute(
                select(StaffAttendanceRecord).where(
                    StaffAttendanceRecord.school_id == school_id,
                    StaffAttendanceRecord.attendance_date == target_date,
                )
            )
        )
        .scalars()
        .all()
    )
    att_by_teacher_id: dict[str, dict[str, Any]] = {}
    for ar in att_rows:
        tid = staff_to_teacher_id.get(ar.staff_id)
        if tid:
            att_by_teacher_id[tid] = {
                "status": ar.status,
                "leave_type": ar.leave_type or "",
                "remarks": ar.remarks or "",
            }

    # Active timetable slots for this weekday
    slot_rows = (
        await session.execute(
            select(
                TimetableSlot,
                ClassSubject,
                SchoolClass.name,
                Section.id,
                Section.name,
                Subject.name,
            )
            .join(ClassSubject, ClassSubject.id == TimetableSlot.class_subject_id)
            .join(Section, Section.id == ClassSubject.section_id)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .join(Subject, Subject.id == ClassSubject.subject_id)
            .where(
                TimetableSlot.school_id == school_id,
                TimetableSlot.day_of_week == weekday,
            )
            .order_by(TimetableSlot.start_time.asc(), SchoolClass.name.asc(), Section.name.asc())
        )
    ).all()

    slots: list[dict[str, Any]] = []
    periods_count_by_teacher: dict[str, int] = {}
    busy_slots_by_teacher: dict[str, list[dict[str, Any]]] = {}

    for sl, cs, cls_name, sec_id, sec_name, subj_name in slot_rows:
        tid = str(cs.teacher_id) if cs.teacher_id else ""
        t_info = teachers_by_id.get(tid)
        item = {
            "timetable_slot_id": str(sl.id),
            "class_subject_id": str(cs.id),
            "teacher_id": tid,
            "teacher_name": t_info["full_name"] if t_info else "Unassigned",
            "section_id": str(sec_id),
            "section_label": f"{cls_name} - {sec_name}",
            "subject_name": subj_name,
            "start_time": _fmt_time(sl.start_time),
            "end_time": _fmt_time(sl.end_time),
            "start_obj": sl.start_time,
            "end_obj": sl.end_time,
            "room_label": sl.room_label or "",
        }
        slots.append(item)
        if tid:
            periods_count_by_teacher[tid] = periods_count_by_teacher.get(tid, 0) + 1
            busy_slots_by_teacher.setdefault(tid, []).append(item)

    # All sections for manual selector
    sec_rows = (
        await session.execute(
            select(Section.id, SchoolClass.name, Section.name)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(Section.school_id == school_id)
            .order_by(SchoolClass.name.asc(), Section.name.asc())
        )
    ).all()
    sections = [
        {"section_id": str(sid), "label": f"{cname} - {sname}"}
        for sid, cname, sname in sec_rows
    ]

    # Existing adjustments on target_date
    settings_row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    all_entries = _read_all_adjustments(settings_row)
    day_adjustments = [e for e in all_entries if e.get("date") == date_iso]

    adj_count_by_teacher: dict[str, int] = {}
    for adj in day_adjustments:
        sub_tid = str(adj.get("substitute_teacher_id") or "")
        if sub_tid:
            adj_count_by_teacher[sub_tid] = adj_count_by_teacher.get(sub_tid, 0) + 1

    return {
        "weekday": weekday,
        "weekday_name": WEEKDAY_NAMES.get(weekday, ""),
        "teachers_by_id": teachers_by_id,
        "att_by_teacher_id": att_by_teacher_id,
        "slots": slots,
        "periods_count_by_teacher": periods_count_by_teacher,
        "busy_slots_by_teacher": busy_slots_by_teacher,
        "sections": sections,
        "settings_row": settings_row,
        "day_adjustments": day_adjustments,
        "adj_count_by_teacher": adj_count_by_teacher,
    }


def _compute_free_and_busy_teachers(
    ctx: dict[str, Any],
    *,
    start_obj: time,
    end_obj: time,
    exclude_teacher_id: str | None = None,
    ignore_adjustment_id: str | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    teachers_by_id: dict[str, dict[str, Any]] = ctx["teachers_by_id"]
    att_by_teacher_id: dict[str, dict[str, Any]] = ctx["att_by_teacher_id"]
    busy_slots_by_teacher: dict[str, list[dict[str, Any]]] = ctx["busy_slots_by_teacher"]
    periods_count_by_teacher: dict[str, int] = ctx["periods_count_by_teacher"]
    day_adjustments: list[dict[str, Any]] = ctx["day_adjustments"]
    adj_count_by_teacher: dict[str, int] = ctx["adj_count_by_teacher"]

    free_list: list[dict[str, Any]] = []
    busy_list: list[dict[str, Any]] = []

    for tid, t in teachers_by_id.items():
        if exclude_teacher_id and tid == exclude_teacher_id:
            continue

        att = att_by_teacher_id.get(tid)
        att_status = att["status"] if att else "unmarked"
        p_count = periods_count_by_teacher.get(tid, 0)
        adj_count = adj_count_by_teacher.get(tid, 0)

        reason = None
        if att_status in {"absent", "on_leave", "half_day"}:
            reason = f"Attendance: {att_status.replace('_', ' ').title()}"
        else:
            # Check timetable conflict
            for sl in busy_slots_by_teacher.get(tid, []):
                if _times_overlap(start_obj, end_obj, sl["start_obj"], sl["end_obj"]):
                    reason = (
                        f"Teaching {sl['section_label']} ({sl['subject_name']}) "
                        f"{sl['start_time']}–{sl['end_time']}"
                    )
                    break
            # Check existing adjustment conflict
            if reason is None:
                for adj in day_adjustments:
                    if ignore_adjustment_id and str(adj.get("id")) == ignore_adjustment_id:
                        continue
                    if str(adj.get("substitute_teacher_id")) == tid:
                        a_s = _parse_hhmm(str(adj.get("start_time") or "00:00"))
                        a_e = _parse_hhmm(str(adj.get("end_time") or "00:00"))
                        if _times_overlap(start_obj, end_obj, a_s, a_e):
                            reason = (
                                f"Already adjusting {adj.get('section_label', 'class')} "
                                f"{adj.get('start_time')}–{adj.get('end_time')}"
                            )
                            break

        entry = {
            "teacher_id": tid,
            "full_name": t["full_name"],
            "designation": t["designation"],
            "employee_code": t["employee_code"],
            "attendance_status": att_status,
            "periods_today": p_count,
            "adjustments_today": adj_count,
            "busy_reason": reason,
        }
        if reason is None:
            free_list.append(entry)
        else:
            busy_list.append(entry)

    free_list.sort(key=lambda x: (x["adjustments_today"], x["periods_today"], x["full_name"]))
    busy_list.sort(key=lambda x: x["full_name"])
    return free_list, busy_list


async def get_teacher_adjustments_board(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    date_str: str,
) -> dict[str, Any]:
    target_date = _parse_date(date_str)
    ctx = await _load_school_schedule_context(session, school_id, target_date)

    teachers_by_id: dict[str, dict[str, Any]] = ctx["teachers_by_id"]
    att_by_teacher_id: dict[str, dict[str, Any]] = ctx["att_by_teacher_id"]
    day_adjustments: list[dict[str, Any]] = ctx["day_adjustments"]

    absent_teachers: list[dict[str, Any]] = []
    absent_ids: set[str] = set()
    for tid, t in teachers_by_id.items():
        att = att_by_teacher_id.get(tid)
        if att and att["status"] in {"absent", "on_leave", "half_day"}:
            absent_ids.add(tid)
            absent_teachers.append(
                {
                    "teacher_id": tid,
                    "full_name": t["full_name"],
                    "designation": t["designation"],
                    "employee_code": t["employee_code"],
                    "status": att["status"],
                    "leave_type": att["leave_type"],
                    "remarks": att["remarks"],
                    "periods_today": ctx["periods_count_by_teacher"].get(tid, 0),
                }
            )

    adj_by_slot: dict[str, dict[str, Any]] = {
        str(a.get("timetable_slot_id")): a
        for a in day_adjustments
        if a.get("timetable_slot_id")
    }

    slots_needing_cover: list[dict[str, Any]] = []
    for sl in ctx["slots"]:
        if sl["teacher_id"] in absent_ids:
            existing = adj_by_slot.get(sl["timetable_slot_id"])
            free_list, busy_list = _compute_free_and_busy_teachers(
                ctx,
                start_obj=sl["start_obj"],
                end_obj=sl["end_obj"],
                exclude_teacher_id=sl["teacher_id"],
                ignore_adjustment_id=str(existing["id"]) if existing else None,
            )
            slots_needing_cover.append(
                {
                    "timetable_slot_id": sl["timetable_slot_id"],
                    "section_id": sl["section_id"],
                    "section_label": sl["section_label"],
                    "subject_name": sl["subject_name"],
                    "start_time": sl["start_time"],
                    "end_time": sl["end_time"],
                    "room_label": sl["room_label"],
                    "absent_teacher_id": sl["teacher_id"],
                    "absent_teacher_name": sl["teacher_name"],
                    "attendance_status": att_by_teacher_id.get(sl["teacher_id"], {}).get(
                        "status", "absent"
                    ),
                    "existing_adjustment": existing,
                    "free_teachers": free_list,
                    "busy_teachers": busy_list,
                }
            )

    all_teachers = [
        {
            "teacher_id": tid,
            "full_name": t["full_name"],
            "designation": t["designation"],
            "employee_code": t["employee_code"],
            "attendance_status": att_by_teacher_id.get(tid, {}).get("status", "unmarked"),
            "periods_today": ctx["periods_count_by_teacher"].get(tid, 0),
        }
        for tid, t in teachers_by_id.items()
    ]

    teacher_slots: dict[str, list[dict[str, Any]]] = {}
    for sl in ctx["slots"]:
        tid = sl["teacher_id"]
        if not tid:
            continue
        existing = adj_by_slot.get(sl["timetable_slot_id"])
        teacher_slots.setdefault(tid, []).append(
            {
                "timetable_slot_id": sl["timetable_slot_id"],
                "section_id": sl["section_id"],
                "section_label": sl["section_label"],
                "subject_name": sl["subject_name"],
                "start_time": sl["start_time"],
                "end_time": sl["end_time"],
                "room_label": sl["room_label"],
                "already_assigned_to": (
                    existing["substitute_teacher_name"] if existing else None
                ),
            }
        )

    return {
        "date": target_date.isoformat(),
        "day_of_week": ctx["weekday"],
        "weekday_name": ctx["weekday_name"],
        "absent_teachers": absent_teachers,
        "slots_needing_cover": slots_needing_cover,
        "adjustments": day_adjustments,
        "all_teachers": all_teachers,
        "teacher_slots": teacher_slots,
        "sections": ctx["sections"],
        "summary": {
            "absent_teachers_count": len(absent_teachers),
            "periods_needing_cover": len(slots_needing_cover),
            "covered_count": sum(1 for s in slots_needing_cover if s["existing_adjustment"]),
            "pending_count": sum(1 for s in slots_needing_cover if not s["existing_adjustment"]),
            "total_adjustments_today": len(day_adjustments),
        },
    }


async def find_free_teachers_for_window(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    date_str: str,
    start_time_str: str,
    end_time_str: str,
    exclude_teacher_id: str | None = None,
) -> dict[str, Any]:
    target_date = _parse_date(date_str)
    s_obj = _parse_hhmm(start_time_str)
    e_obj = _parse_hhmm(end_time_str)
    if e_obj <= s_obj:
        raise AppError(
            status_code=400,
            code="INVALID_TIME_RANGE",
            message="end_time must be after start_time.",
        )
    ctx = await _load_school_schedule_context(session, school_id, target_date)
    free_list, busy_list = _compute_free_and_busy_teachers(
        ctx,
        start_obj=s_obj,
        end_obj=e_obj,
        exclude_teacher_id=exclude_teacher_id,
    )
    return {
        "date": target_date.isoformat(),
        "weekday_name": ctx["weekday_name"],
        "start_time": start_time_str,
        "end_time": end_time_str,
        "free_teachers": free_list,
        "busy_teachers": busy_list,
    }


async def create_or_update_adjustment(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    payload: TeacherAdjustmentCreateRequest,
    actor_name: str,
) -> dict[str, Any]:
    target_date = _parse_date(payload.date)
    s_obj = _parse_hhmm(payload.start_time)
    e_obj = _parse_hhmm(payload.end_time)
    if e_obj <= s_obj:
        raise AppError(
            status_code=400,
            code="INVALID_TIME_RANGE",
            message="end_time must be after start_time.",
        )
    if payload.absent_teacher_id == payload.substitute_teacher_id:
        raise AppError(
            status_code=400,
            code="SAME_TEACHER",
            message="Substitute teacher must be different from absent teacher.",
        )

    ctx = await _load_school_schedule_context(session, school_id, target_date)
    teachers_by_id = ctx["teachers_by_id"]
    abs_t = teachers_by_id.get(payload.absent_teacher_id)
    sub_t = teachers_by_id.get(payload.substitute_teacher_id)
    if abs_t is None or sub_t is None:
        raise AppError(
            status_code=404,
            code="TEACHER_NOT_FOUND",
            message="Selected teacher not found in active staff.",
        )

    settings_row = await _ensure_settings(session, school_id)
    entries = list(_read_all_adjustments(settings_row))
    date_iso = target_date.isoformat()

    # If replacing an existing adjustment for the same timetable_slot_id & date, update it
    existing_idx: int | None = None
    if payload.timetable_slot_id:
        for i, e in enumerate(entries):
            if (
                e.get("date") == date_iso
                and str(e.get("timetable_slot_id")) == payload.timetable_slot_id
            ):
                existing_idx = i
                break

    entry_id = str(entries[existing_idx]["id"]) if existing_idx is not None else str(uuid.uuid4())
    record = {
        "id": entry_id,
        "date": date_iso,
        "timetable_slot_id": payload.timetable_slot_id or None,
        "period_label": payload.period_label.strip(),
        "start_time": payload.start_time,
        "end_time": payload.end_time,
        "section_id": payload.section_id or None,
        "section_label": payload.section_label.strip(),
        "subject_name": payload.subject_name.strip(),
        "absent_teacher_id": payload.absent_teacher_id,
        "absent_teacher_name": abs_t["full_name"],
        "substitute_teacher_id": payload.substitute_teacher_id,
        "substitute_teacher_name": sub_t["full_name"],
        "notes": payload.notes.strip(),
        "created_by": actor_name,
        "created_at": datetime.now(UTC).isoformat(),
    }

    if existing_idx is not None:
        entries[existing_idx] = record
    else:
        entries.append(record)

    _save_all_adjustments(settings_row, entries)

    # Notify substitute teacher in-app
    if sub_t.get("user_id"):
        label_cls = record["section_label"] or "assigned class"
        label_subj = f" ({record['subject_name']})" if record["subject_name"] else ""
        session.add(
            Notification(
                school_id=school_id,
                recipient_user_id=uuid.UUID(sub_t["user_id"]),
                channel="in_app",
                category="general",
                title=(
                    f"Adjustment Duty: {label_cls}{label_subj} "
                    f"({payload.start_time}–{payload.end_time})"
                )[:180],
                body=(
                    f"You have been assigned to cover {label_cls}{label_subj} "
                    f"on {date_iso} from {payload.start_time} to {payload.end_time} "
                    f"for {abs_t['full_name']}."
                    + (f"\nNote: {record['notes']}" if record["notes"] else "")
                ),
                is_read=False,
            )
        )

    await session.flush()
    return record


async def delete_adjustment(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    adjustment_id: str,
) -> dict[str, Any]:
    settings_row = await _ensure_settings(session, school_id)
    entries = list(_read_all_adjustments(settings_row))
    new_entries = [e for e in entries if str(e.get("id")) != adjustment_id]
    if len(new_entries) == len(entries):
        raise AppError(
            status_code=404,
            code="ADJUSTMENT_NOT_FOUND",
            message="Teacher adjustment record not found.",
        )
    _save_all_adjustments(settings_row, new_entries)
    await session.flush()
    return {"deleted": True, "id": adjustment_id}
