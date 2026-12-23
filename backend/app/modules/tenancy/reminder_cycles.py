from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.modules.tenancy.models import SchoolSettings

DEFAULT_REMINDER_CYCLES: list[dict[str, Any]] = [
    {
        "key": "book_notebook",
        "label": "Book Notebook",
        "frequency": "2",
        "unit": "per month",
        "description": "Book & notebook checking update cycle (twice every month).",
        "enabled": True,
    },
    {
        "key": "bag_checking",
        "label": "Bag Checking",
        "frequency": "1",
        "unit": "per month",
        "description": "Student bag checking register update cycle (once every month).",
        "enabled": True,
    },
    {
        "key": "ldp_skills",
        "label": "LDP Skills",
        "frequency": "1",
        "unit": "per month",
        "description": "LDP skills assessment update cycle (once every month).",
        "enabled": True,
    },
    {
        "key": "lesson",
        "label": "Lesson",
        "frequency": "1",
        "unit": "per month",
        "description": "Lesson completion / diary update cycle (once every month).",
        "enabled": True,
    },
    {
        "key": "happy_calling",
        "label": "Happy Calling",
        "frequency": "2",
        "unit": "per month",
        "description": "Parent Happy Calling feedback update cycle (twice every month).",
        "enabled": True,
    },
    {
        "key": "foundation",
        "label": "Foundation",
        "frequency": "Every Sat",
        "unit": "weekly",
        "description": "Foundation class check & update every Saturday.",
        "enabled": True,
    },
    {
        "key": "individual_report",
        "label": "Individual Report",
        "frequency": "1",
        "unit": "per month",
        "description": "Individual student progress report update cycle (once every month).",
        "enabled": True,
    },
    {
        "key": "ldp_observation",
        "label": "LDP - Observation",
        "frequency": "Everyday",
        "unit": "daily",
        "description": "Daily LDP stage observation sheet (every working day).",
        "enabled": True,
    },
]


class ReminderCycleItem(BaseModel):
    key: str = Field(..., min_length=1, max_length=64)
    label: str = Field(..., min_length=1, max_length=120)
    frequency: str = Field(..., min_length=1, max_length=40)
    unit: str = Field(default="per month", max_length=40)
    description: str = Field(default="", max_length=240)
    enabled: bool = True


class ReminderCyclesUpdateRequest(BaseModel):
    cycles: list[ReminderCycleItem] = Field(..., min_length=1, max_length=40)


def read_reminder_cycles(settings_row: SchoolSettings | None) -> list[dict[str, Any]]:
    if settings_row is None:
        return [dict(item) for item in DEFAULT_REMINDER_CYCLES]
    nd = settings_row.notification_defaults or {}
    saved = nd.get("reminder_cycles")
    if isinstance(saved, dict) and isinstance(saved.get("cycles"), list) and saved["cycles"]:
        return saved["cycles"]
    return [dict(item) for item in DEFAULT_REMINDER_CYCLES]


async def save_reminder_cycles(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    payload: ReminderCyclesUpdateRequest,
    actor_name: str,
) -> dict[str, Any]:
    settings_row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    if settings_row is None:
        settings_row = SchoolSettings(school_id=school_id, notification_defaults={})
        session.add(settings_row)
        await session.flush()

    cycles_data = [c.model_dump() for c in payload.cycles]
    now_iso = datetime.now(UTC).isoformat()
    nd = dict(settings_row.notification_defaults or {})
    nd["reminder_cycles"] = {
        "cycles": cycles_data,
        "updated_at": now_iso,
        "updated_by": actor_name,
    }
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")
    await session.flush()
    return {
        "cycles": cycles_data,
        "updated_at": now_iso,
        "updated_by": actor_name,
    }
