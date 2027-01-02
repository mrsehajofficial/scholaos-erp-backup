"""Tabular Examination Datesheet service (UT & Term / SA only).

Stored inside ``SchoolSettings.notification_defaults['exam_datesheets']``
so no extra database migration is needed.
"""

from __future__ import annotations

import copy
import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any

from fastapi import status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.core.exceptions import AppError
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.tenancy.models import SchoolSettings

STORE_KEY = "exam_datesheets"
ADMIN_ROLES = {
    "super_admin",
    "school_admin",
    "principal",
    "vice_principal",
    "exam_controller",
}
ALLOWED_EXAM_TYPES = {"UT", "TERM_SA"}


def _is_admin(principal: AuthPrincipal) -> bool:
    return bool(principal.user.is_platform_admin or principal.user.primary_role in ADMIN_ROLES)


def _require_school(principal: AuthPrincipal) -> uuid.UUID:
    if principal.school_id is None:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Forbidden",
            detail="School tenant context required.",
        )
    return principal.school_id


def compute_day_before(iso_date: str) -> str:
    raw = str(iso_date or "").strip()[:10]
    try:
        parsed = date.fromisoformat(raw)
        return (parsed - timedelta(days=1)).isoformat()
    except ValueError:
        return ""


async def _ensure_settings(session: AsyncSession, school_id: uuid.UUID) -> SchoolSettings:
    row = (
        await session.execute(
            select(SchoolSettings).where(SchoolSettings.school_id == school_id)
        )
    ).scalar_one_or_none()
    if row is None:
        row = SchoolSettings(school_id=school_id, notification_defaults={})
        session.add(row)
        await session.flush()
    return row


def _read_items(settings_row: SchoolSettings) -> list[dict[str, Any]]:
    nd = settings_row.notification_defaults
    if not isinstance(nd, dict):
        return []
    raw = nd.get(STORE_KEY)
    return [dict(item) for item in raw if isinstance(item, dict)] if isinstance(raw, list) else []


def _enrich_datesheet(item: dict[str, Any]) -> dict[str, Any]:
    rows = item.get("rows") if isinstance(item.get("rows"), list) else []
    enriched_rows: list[dict[str, Any]] = []
    for r in rows:
        if not isinstance(r, dict):
            continue
        exam_date = str(r.get("exam_date") or "").strip()[:10]
        enriched_rows.append(
            {
                "id": str(r.get("id") or uuid.uuid4()),
                "subject_id": str(r.get("subject_id") or ""),
                "subject_name": str(r.get("subject_name") or "").strip(),
                "exam_date": exam_date,
                "deadline_date": compute_day_before(exam_date),
                "max_marks": str(r.get("max_marks") or item.get("default_max_marks") or "").strip(),
                "timing": str(r.get("timing") or "").strip(),
                "notes": str(r.get("notes") or "").strip(),
            }
        )
    enriched_rows.sort(key=lambda x: (x["exam_date"] or "9999-12-31", x["subject_name"].lower()))
    return {
        **item,
        "rows": enriched_rows,
    }


async def list_datesheets(
    session: AsyncSession,
    principal: AuthPrincipal,
    *,
    exam_type: str | None = None,
) -> dict[str, Any]:
    school_id = _require_school(principal)
    is_adm = _is_admin(principal)
    settings_row = await _ensure_settings(session, school_id)
    items = [_enrich_datesheet(x) for x in _read_items(settings_row)]

    if not is_adm:
        items = [x for x in items if str(x.get("status") or "draft") == "published"]

    et = (exam_type or "").strip().upper()
    if et in ALLOWED_EXAM_TYPES:
        items = [x for x in items if str(x.get("exam_type") or "").upper() == et]

    items.sort(
        key=lambda x: (
            str(x.get("updated_at") or x.get("created_at") or ""),
            str(x.get("exam_name") or ""),
        ),
        reverse=True,
    )
    return {"is_admin": is_adm, "items": items}


async def upsert_datesheet(
    session: AsyncSession,
    principal: AuthPrincipal,
    payload: dict[str, Any],
) -> dict[str, Any]:
    school_id = _require_school(principal)
    if not _is_admin(principal):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Admin Only",
            detail="Only Administrator / Exam Controller can create or update UT & Term/SA datesheets.",
        )

    exam_type = str(payload.get("exam_type") or "").strip().upper()
    if exam_type not in ALLOWED_EXAM_TYPES:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Invalid Exam Type",
            detail="Datesheet type must be UT or TERM_SA.",
        )

    exam_name = str(payload.get("exam_name") or "").strip()[:120]
    if not exam_name:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Exam Name Required",
            detail="Please enter an examination name (e.g. Unit Test 1 or Term 1 / SA-1).",
        )

    raw_status = str(payload.get("status") or "published").strip().lower()
    ds_status = "published" if raw_status == "published" else "draft"
    class_id = str(payload.get("class_id") or "").strip()
    class_label = str(payload.get("class_label") or ("All Classes" if not class_id else "")).strip()[:80]
    default_mm = str(payload.get("default_max_marks") or "40").strip()[:20]

    raw_rows = payload.get("rows")
    if not isinstance(raw_rows, list) or len(raw_rows) == 0:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Empty Datesheet",
            detail="Add at least one subject row to the datesheet table.",
        )

    clean_rows: list[dict[str, Any]] = []
    for idx, r in enumerate(raw_rows, start=1):
        if not isinstance(r, dict):
            continue
        subj_name = str(r.get("subject_name") or "").strip()[:100]
        exam_date_raw = str(r.get("exam_date") or "").strip()[:10]
        if not subj_name or not exam_date_raw:
            raise AppError(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                title="Incomplete Row",
                detail=f"Row {idx}: Subject name and Exam Date are required.",
            )
        try:
            date.fromisoformat(exam_date_raw)
        except ValueError as exc:
            raise AppError(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                title="Invalid Date",
                detail=f"Row {idx}: Exam Date must be YYYY-MM-DD.",
            ) from exc
        mm = str(r.get("max_marks") or default_mm or "").strip()[:20]
        clean_rows.append(
            {
                "id": str(r.get("id") or uuid.uuid4()),
                "subject_id": str(r.get("subject_id") or ""),
                "subject_name": subj_name,
                "exam_date": exam_date_raw,
                "deadline_date": compute_day_before(exam_date_raw),
                "max_marks": mm,
                "timing": str(r.get("timing") or "").strip()[:60],
                "notes": str(r.get("notes") or "").strip()[:240],
            }
        )

    if not clean_rows:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Empty Datesheet",
            detail="Add at least one valid subject row to the datesheet table.",
        )

    settings_row = await _ensure_settings(session, school_id)
    nd = copy.deepcopy(dict(settings_row.notification_defaults or {}))
    items = _read_items(settings_row)
    now_iso = datetime.now(UTC).isoformat()

    ds_id = str(payload.get("id") or "").strip()
    existing_idx = next((i for i, x in enumerate(items) if str(x.get("id")) == ds_id), None) if ds_id else None

    record: dict[str, Any] = {
        "id": ds_id if existing_idx is not None else str(uuid.uuid4()),
        "exam_type": exam_type,
        "exam_name": exam_name,
        "class_id": class_id,
        "class_label": class_label or "All Classes",
        "default_max_marks": default_mm,
        "status": ds_status,
        "rows": clean_rows,
        "created_by": (
            str(items[existing_idx].get("created_by") or principal.user.full_name)
            if existing_idx is not None
            else principal.user.full_name
        ),
        "created_at": (
            str(items[existing_idx].get("created_at") or now_iso)
            if existing_idx is not None
            else now_iso
        ),
        "updated_by": principal.user.full_name,
        "updated_at": now_iso,
    }

    if existing_idx is not None:
        items[existing_idx] = record
    else:
        items.insert(0, record)

    nd[STORE_KEY] = items
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")
    await session.flush()
    return _enrich_datesheet(record)


async def delete_datesheet(
    session: AsyncSession,
    principal: AuthPrincipal,
    datesheet_id: str,
) -> dict[str, Any]:
    school_id = _require_school(principal)
    if not _is_admin(principal):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Admin Only",
            detail="Only Administrator / Exam Controller can delete datesheets.",
        )

    settings_row = await _ensure_settings(session, school_id)
    nd = copy.deepcopy(dict(settings_row.notification_defaults or {}))
    items = _read_items(settings_row)
    kept = [x for x in items if str(x.get("id")) != str(datesheet_id)]
    if len(kept) == len(items):
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Not Found",
            detail="Datesheet not found.",
        )

    nd[STORE_KEY] = kept
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")
    await session.flush()
    return {"deleted": True, "id": datesheet_id}
