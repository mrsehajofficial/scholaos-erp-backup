from __future__ import annotations

import contextlib
import uuid
from datetime import UTC, datetime
from typing import Any, Literal

from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.core.exceptions import AppError
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.auth.models import User
from app.modules.notifications.models import Notification
from app.modules.tenancy.models import SchoolSettings

PRINCIPAL_APPROVER_ROLES = {"super_admin", "school_admin", "principal"}


class AppointmentLetterCreatePayload(BaseModel):
    salutation: Literal["Mr.", "Ms.", "Mrs."] = "Mr."
    candidate_name: str = Field(..., min_length=2, max_length=120)
    relation_type: Literal["S/O", "D/O", "W/O"] = "S/O"
    guardian_name: str = Field(..., min_length=2, max_length=120)
    address_line: str = Field(..., min_length=3, max_length=250)
    city_state_pin: str = Field(default="Sirsa, Haryana – 125055", max_length=120)
    designation: str = Field(..., min_length=2, max_length=120)
    phone: str = Field(default="", max_length=32)
    email: str = Field(default="", max_length=160)
    remarks: str = Field(default="", max_length=300)


class AppointmentLetterApprovePayload(BaseModel):
    ref_no: str = Field(default="", max_length=64)
    issue_date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    joining_date: str = Field(..., pattern=r"^\d{4}-\d{2}-\d{2}$")
    monthly_salary: float = Field(..., gt=0, le=5_000_000)
    probation_period: str = Field(default="one (1) year", max_length=80)
    annual_leaves: int = Field(default=11, ge=0, le=60)
    min_attendance_days: int = Field(default=24, ge=1, le=28)
    principal_name: str = Field(default="Mr. Ugersain Dangi", max_length=120)


class AppointmentLetterRejectPayload(BaseModel):
    reason: str = Field(..., min_length=3, max_length=300)


def _require_school(principal: AuthPrincipal) -> uuid.UUID:
    sid = principal.effective_school_id
    if sid is None:
        raise AppError(status_code=400, code="SCHOOL_REQUIRED", message="Select a school first.")
    return sid


def _is_principal_or_admin(principal: AuthPrincipal) -> bool:
    return bool(
        principal.user.is_platform_admin
        or principal.user.primary_role in PRINCIPAL_APPROVER_ROLES
    )


async def _ensure_settings(session: AsyncSession, school_id: uuid.UUID) -> SchoolSettings:
    row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    if row is None:
        row = SchoolSettings(school_id=school_id, notification_defaults={})
        session.add(row)
        await session.flush()
    return row


def _read_entries(settings_row: SchoolSettings | None) -> list[dict[str, Any]]:
    if settings_row is None:
        return []
    nd = settings_row.notification_defaults or {}
    bucket = nd.get("appointment_letters") or {}
    raw = bucket.get("entries") or []
    return list(raw) if isinstance(raw, list) else []


def _save_entries(settings_row: SchoolSettings, entries: list[dict[str, Any]]) -> None:
    nd = dict(settings_row.notification_defaults or {})
    nd["appointment_letters"] = {
        "entries": entries,
        "updated_at": datetime.now(UTC).isoformat(),
    }
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")


def _next_ref_no(entries: list[dict[str, Any]]) -> str:
    yr = datetime.now(UTC).year
    count = sum(1 for e in entries if str(e.get("ref_no") or "").startswith(f"CIS/HR/{yr}/"))
    return f"CIS/HR/{yr}/{count + 1:03d}"


async def list_appointment_letters(
    session: AsyncSession,
    principal: AuthPrincipal,
) -> dict[str, Any]:
    school_id = _require_school(principal)
    settings_row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    entries = _read_entries(settings_row)
    entries.sort(key=lambda x: str(x.get("created_at") or ""), reverse=True)
    return {
        "can_approve": _is_principal_or_admin(principal),
        "next_ref_no": _next_ref_no(entries),
        "summary": {
            "total": len(entries),
            "pending_principal": sum(1 for e in entries if e.get("status") == "pending_principal"),
            "issued": sum(1 for e in entries if e.get("status") == "issued"),
            "rejected": sum(1 for e in entries if e.get("status") == "rejected"),
        },
        "entries": entries,
    }


async def create_appointment_letter_draft(
    session: AsyncSession,
    principal: AuthPrincipal,
    payload: AppointmentLetterCreatePayload,
) -> dict[str, Any]:
    school_id = _require_school(principal)
    settings_row = await _ensure_settings(session, school_id)
    entries = _read_entries(settings_row)
    now_iso = datetime.now(UTC).isoformat()

    record: dict[str, Any] = {
        "id": str(uuid.uuid4()),
        "status": "pending_principal",
        "salutation": payload.salutation,
        "candidate_name": payload.candidate_name.strip(),
        "relation_type": payload.relation_type,
        "guardian_name": payload.guardian_name.strip(),
        "address_line": payload.address_line.strip(),
        "city_state_pin": payload.city_state_pin.strip(),
        "designation": payload.designation.strip(),
        "phone": payload.phone.strip(),
        "email": payload.email.strip(),
        "remarks": payload.remarks.strip(),
        "requested_by_user_id": str(principal.user.id),
        "requested_by_name": principal.user.full_name or principal.user.email,
        "created_at": now_iso,
        # Principal-only confidential fields (locked until Principal enters & approves)
        "ref_no": "",
        "issue_date": "",
        "joining_date": "",
        "monthly_salary": None,
        "probation_period": "one (1) year",
        "annual_leaves": 11,
        "min_attendance_days": 24,
        "principal_name": "Mr. Ugersain Dangi",
        "approved_by_name": None,
        "approved_at": None,
        "rejection_reason": None,
    }
    entries.append(record)
    _save_entries(settings_row, entries)

    # Notify Principal & School Admin in-app
    approvers = (
        (
            await session.execute(
                select(User).where(
                    User.is_active.is_(True),
                    User.school_id == school_id,
                    or_(
                        User.primary_role == "principal",
                        User.primary_role == "school_admin",
                    ),
                )
            )
        )
        .scalars()
        .all()
    )
    for u in approvers:
        session.add(
            Notification(
                school_id=school_id,
                recipient_user_id=u.id,
                channel="in_app",
                category="general",
                title=(
                    f"Appointment Letter Pending: {record['candidate_name']} "
                    f"({record['designation']})"
                )[:180],
                body=(
                    f"Submitted by {record['requested_by_name']}. "
                    "Please open Registers → Appointment Letters to review candidate details, "
                    "enter confidential Salary & Joining Date, and issue the locked A4 letter."
                ),
                is_read=False,
            )
        )

    await session.flush()
    return record


async def approve_appointment_letter(
    session: AsyncSession,
    principal: AuthPrincipal,
    letter_id: str,
    payload: AppointmentLetterApprovePayload,
) -> dict[str, Any]:
    if not _is_principal_or_admin(principal):
        raise AppError(
            status_code=403,
            code="PRINCIPAL_ONLY",
            message=(
                "Only the Principal or School Admin can enter salary details "
                "and issue an Appointment Letter."
            ),
        )
    school_id = _require_school(principal)
    settings_row = await _ensure_settings(session, school_id)
    entries = _read_entries(settings_row)

    target = next((e for e in entries if str(e.get("id")) == letter_id), None)
    if target is None:
        raise AppError(status_code=404, code="NOT_FOUND", message="Appointment letter not found.")
    if target.get("status") == "issued":
        raise AppError(
            status_code=409,
            code="ALREADY_ISSUED",
            message="This appointment letter is already issued and permanently locked.",
        )

    now_iso = datetime.now(UTC).isoformat()
    ref_no = payload.ref_no.strip() or _next_ref_no(entries)
    target.update(
        {
            "status": "issued",
            "ref_no": ref_no,
            "issue_date": payload.issue_date,
            "joining_date": payload.joining_date,
            "monthly_salary": round(float(payload.monthly_salary), 2),
            "probation_period": payload.probation_period.strip() or "one (1) year",
            "annual_leaves": int(payload.annual_leaves),
            "min_attendance_days": int(payload.min_attendance_days),
            "principal_name": payload.principal_name.strip() or "Mr. Ugersain Dangi",
            "approved_by_name": principal.user.full_name or principal.user.email,
            "approved_at": now_iso,
            "rejection_reason": None,
        }
    )
    _save_entries(settings_row, entries)

    req_uid = target.get("requested_by_user_id")
    if req_uid:
        with contextlib.suppress(Exception):
            session.add(
                Notification(
                    school_id=school_id,
                    recipient_user_id=uuid.UUID(str(req_uid)),
                    channel="in_app",
                    category="general",
                    title=f"Appointment Letter Issued: {target['candidate_name']}"[:180],
                    body=(
                        f"Ref. No. {ref_no} has been approved and locked by "
                        f"{target['approved_by_name']}. You can now print the official A4 PDF."
                    ),
                    is_read=False,
                )
            )

    await session.flush()
    return target


async def reject_appointment_letter(
    session: AsyncSession,
    principal: AuthPrincipal,
    letter_id: str,
    payload: AppointmentLetterRejectPayload,
) -> dict[str, Any]:
    if not _is_principal_or_admin(principal):
        raise AppError(
            status_code=403,
            code="PRINCIPAL_ONLY",
            message="Only the Principal or School Admin can reject an Appointment Letter.",
        )
    school_id = _require_school(principal)
    settings_row = await _ensure_settings(session, school_id)
    entries = _read_entries(settings_row)

    target = next((e for e in entries if str(e.get("id")) == letter_id), None)
    if target is None:
        raise AppError(status_code=404, code="NOT_FOUND", message="Appointment letter not found.")
    if target.get("status") == "issued":
        raise AppError(
            status_code=409,
            code="ALREADY_ISSUED",
            message="Issued appointment letters are locked and cannot be rejected.",
        )

    target["status"] = "rejected"
    target["rejection_reason"] = payload.reason.strip()
    target["approved_by_name"] = principal.user.full_name or principal.user.email
    target["approved_at"] = datetime.now(UTC).isoformat()
    _save_entries(settings_row, entries)

    req_uid = target.get("requested_by_user_id")
    if req_uid:
        with contextlib.suppress(Exception):
            session.add(
                Notification(
                    school_id=school_id,
                    recipient_user_id=uuid.UUID(str(req_uid)),
                    channel="in_app",
                    category="general",
                    title=f"Appointment Letter Rejected: {target['candidate_name']}"[:180],
                    body=f"Reason: {target['rejection_reason']}",
                    is_read=False,
                )
            )

    await session.flush()
    return target
