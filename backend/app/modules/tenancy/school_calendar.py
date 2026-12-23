from __future__ import annotations

import calendar
import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any, Literal

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.core.exceptions import AppError
from app.modules.tenancy.models import SchoolSettings

DayType = Literal["working", "holiday", "staff_only"]
ReminderScope = Literal["all", "student", "homework"]


class CalendarDayEntry(BaseModel):
    date: str
    day_type: Literal["holiday", "staff_only"]
    label: str = ""
    updated_at: str | None = None
    updated_by: str | None = None


class CalendarDayUpdateRequest(BaseModel):
    date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    day_type: DayType
    label: str = Field(default="", max_length=120)


class CalendarBulkUpdateRequest(BaseModel):
    mode: Literal["range", "sundays", "saturdays_2_4", "clear_month"]
    day_type: DayType = "holiday"
    label: str = Field(default="", max_length=120)
    month: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}$")
    start_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    end_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")


def read_school_calendar_entries(settings_row: SchoolSettings | None) -> dict[str, dict[str, Any]]:
    """Return { 'YYYY-MM-DD': { day_type, label, updated_at, updated_by } }."""
    if settings_row is None:
        return {}
    nd = settings_row.notification_defaults or {}
    cal = nd.get("school_calendar") or {}
    raw = cal.get("entries") or {}
    if not isinstance(raw, dict):
        return {}
    return raw


def get_calendar_day_status(
    settings_row: SchoolSettings | None,
    target_date: date,
) -> dict[str, Any] | None:
    """Return calendar override for target_date, or None if normal working day."""
    entries = read_school_calendar_entries(settings_row)
    iso = target_date.isoformat()
    entry = entries.get(iso)
    if not isinstance(entry, dict):
        return None
    day_type = str(entry.get("day_type") or "").strip().lower()
    if day_type not in {"holiday", "staff_only"}:
        return None
    return {
        "date": iso,
        "day_type": day_type,
        "label": str(entry.get("label") or "").strip(),
        "updated_at": entry.get("updated_at"),
        "updated_by": entry.get("updated_by"),
    }


def is_reminder_blocked(
    settings_row: SchoolSettings | None,
    target_date: date,
    *,
    scope: ReminderScope = "all",
) -> tuple[bool, dict[str, Any] | None]:
    """Return (blocked, entry) for automated reminders on target_date.

    - ``holiday`` blocks ALL reminders (staff, student, homework).
    - ``staff_only`` blocks ``student`` and ``homework`` reminders (students are off).
    """
    entry = get_calendar_day_status(settings_row, target_date)
    if entry is None:
        return False, None
    day_type = entry["day_type"]
    if day_type == "holiday":
        return True, entry
    if day_type == "staff_only" and scope in {"student", "homework"}:
        return True, entry
    return False, entry


async def _ensure_settings_row(session: AsyncSession, school_id: uuid.UUID) -> SchoolSettings:
    row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    if row is None:
        row = SchoolSettings(school_id=school_id, notification_defaults={})
        session.add(row)
        await session.flush()
    return row


def _save_entries(
    settings_row: SchoolSettings,
    entries: dict[str, dict[str, Any]],
) -> None:
    nd = dict(settings_row.notification_defaults or {})
    cal = dict(nd.get("school_calendar") or {})
    cal["entries"] = entries
    cal["updated_at"] = datetime.now(UTC).isoformat()
    nd["school_calendar"] = cal
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")


def _month_bounds(month_str: str) -> tuple[int, int, int]:
    try:
        year_s, mon_s = month_str.split("-")
        year = int(year_s)
        mon = int(mon_s)
        if not (2000 <= year <= 2100 and 1 <= mon <= 12):
            raise ValueError("out of range")
    except Exception as exc:
        raise AppError(
            status_code=400, code="INVALID_MONTH", message="Month must be YYYY-MM."
        ) from exc
    _, num_days = calendar.monthrange(year, mon)
    return year, mon, num_days


def build_month_calendar_response(
    settings_row: SchoolSettings | None,
    month_str: str | None = None,
) -> dict[str, Any]:
    entries = read_school_calendar_entries(settings_row)
    if month_str:
        year, mon, num_days = _month_bounds(month_str)
        prefix = f"{year:04d}-{mon:02d}-"
        filtered = {
            k: {
                "date": k,
                "day_type": v.get("day_type"),
                "label": str(v.get("label") or ""),
                "updated_at": v.get("updated_at"),
                "updated_by": v.get("updated_by"),
            }
            for k, v in sorted(entries.items())
            if k.startswith(prefix) and v.get("day_type") in {"holiday", "staff_only"}
        }
        holidays_count = sum(1 for v in filtered.values() if v["day_type"] == "holiday")
        staff_only_count = sum(1 for v in filtered.values() if v["day_type"] == "staff_only")
        return {
            "month": f"{year:04d}-{mon:02d}",
            "total_days": num_days,
            "holidays_count": holidays_count,
            "staff_only_count": staff_only_count,
            "working_days_count": max(0, num_days - holidays_count - staff_only_count),
            "entries": list(filtered.values()),
            "entries_map": filtered,
        }

    all_entries = {
        k: {
            "date": k,
            "day_type": v.get("day_type"),
            "label": str(v.get("label") or ""),
            "updated_at": v.get("updated_at"),
            "updated_by": v.get("updated_by"),
        }
        for k, v in sorted(entries.items())
        if v.get("day_type") in {"holiday", "staff_only"}
    }
    return {
        "month": None,
        "total_days": len(all_entries),
        "holidays_count": sum(1 for v in all_entries.values() if v["day_type"] == "holiday"),
        "staff_only_count": sum(1 for v in all_entries.values() if v["day_type"] == "staff_only"),
        "working_days_count": 0,
        "entries": list(all_entries.values()),
        "entries_map": all_entries,
    }


async def upsert_calendar_day(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    payload: CalendarDayUpdateRequest,
    actor_name: str,
) -> dict[str, Any]:
    # Validate date
    try:
        parsed = date.fromisoformat(payload.date)
    except ValueError as exc:
        raise AppError(
            status_code=400, code="INVALID_DATE", message="Date must be valid YYYY-MM-DD."
        ) from exc

    settings_row = await _ensure_settings_row(session, school_id)
    entries = dict(read_school_calendar_entries(settings_row))
    iso = parsed.isoformat()

    if payload.day_type == "working":
        entries.pop(iso, None)
        saved_entry = None
    else:
        saved_entry = {
            "day_type": payload.day_type,
            "label": payload.label.strip(),
            "updated_at": datetime.now(UTC).isoformat(),
            "updated_by": actor_name,
        }
        entries[iso] = saved_entry

    _save_entries(settings_row, entries)
    await session.commit()
    return {
        "date": iso,
        "day_type": payload.day_type,
        "label": saved_entry["label"] if saved_entry else "",
        "month_summary": build_month_calendar_response(settings_row, iso[:7]),
    }


async def bulk_update_calendar(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    payload: CalendarBulkUpdateRequest,
    actor_name: str,
) -> dict[str, Any]:
    settings_row = await _ensure_settings_row(session, school_id)
    entries = dict(read_school_calendar_entries(settings_row))
    now_iso = datetime.now(UTC).isoformat()
    affected = 0
    response_month = payload.month

    if payload.mode == "range":
        if not payload.start_date or not payload.end_date:
            raise AppError(
                status_code=400,
                code="MISSING_DATES",
                message="Both start_date and end_date are required for range mode.",
            )
        try:
            d_start = date.fromisoformat(payload.start_date)
            d_end = date.fromisoformat(payload.end_date)
        except ValueError as exc:
            raise AppError(
                status_code=400, code="INVALID_DATE", message="Dates must be YYYY-MM-DD."
            ) from exc
        if d_end < d_start:
            raise AppError(
                status_code=400,
                code="INVALID_RANGE",
                message="end_date cannot be before start_date.",
            )
        if (d_end - d_start).days > 180:
            raise AppError(
                status_code=400,
                code="RANGE_TOO_LARGE",
                message="Date range cannot exceed 180 days at once.",
            )
        cur = d_start
        while cur <= d_end:
            iso = cur.isoformat()
            if payload.day_type == "working":
                if iso in entries:
                    entries.pop(iso, None)
                    affected += 1
            else:
                entries[iso] = {
                    "day_type": payload.day_type,
                    "label": payload.label.strip(),
                    "updated_at": now_iso,
                    "updated_by": actor_name,
                }
                affected += 1
            cur += timedelta(days=1)
        response_month = response_month or d_start.isoformat()[:7]

    elif payload.mode in {"sundays", "saturdays_2_4", "clear_month"}:
        if not payload.month:
            raise AppError(
                status_code=400,
                code="MISSING_MONTH",
                message="month (YYYY-MM) is required.",
            )
        year, mon, num_days = _month_bounds(payload.month)
        sat_count = 0
        for d in range(1, num_days + 1):
            cur = date(year, mon, d)
            iso = cur.isoformat()
            if payload.mode == "clear_month":
                if iso in entries:
                    entries.pop(iso, None)
                    affected += 1
            elif payload.mode == "sundays" and cur.weekday() == 6:
                if payload.day_type == "working":
                    entries.pop(iso, None)
                else:
                    entries[iso] = {
                        "day_type": payload.day_type,
                        "label": payload.label.strip() or "Sunday Holiday",
                        "updated_at": now_iso,
                        "updated_by": actor_name,
                    }
                affected += 1
            elif payload.mode == "saturdays_2_4" and cur.weekday() == 5:
                sat_count += 1
                if sat_count in {2, 4}:
                    if payload.day_type == "working":
                        entries.pop(iso, None)
                    else:
                        label = payload.label.strip() or (
                            "2nd Saturday" if sat_count == 2 else "4th Saturday"
                        )
                        entries[iso] = {
                            "day_type": payload.day_type,
                            "label": label,
                            "updated_at": now_iso,
                            "updated_by": actor_name,
                        }
                    affected += 1

    _save_entries(settings_row, entries)
    await session.commit()
    return {
        "affected_days": affected,
        "month_summary": build_month_calendar_response(settings_row, response_month),
    }
