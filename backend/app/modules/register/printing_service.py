"""Digital Printing / Photocopy Request Register (permanent school-wide register).

Teachers log what they need printed (PDF/notes/activities/summary), their contact/WhatsApp
number, class, subject, and number of copies. Records are never deleted and every status
transition (pending -> printed -> handed_over) is permanently recorded with actor & timestamp.
"""

from __future__ import annotations

import contextlib
import os
import re
import uuid
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any, Literal

from fastapi import status
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.core.exceptions import AppError
from app.modules.academics.models import SchoolClass, Staff
from app.modules.audit.models import AuditLog
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.auth.models import User
from app.modules.notifications.models import Notification
from app.modules.register.service import require_school_id
from app.modules.tenancy.models import SchoolSettings

ADMIN_ROLES = {
    "super_admin",
    "school_admin",
    "principal",
    "vice_principal",
    "receptionist",
    "printing_staff",
}
BLOCKED_ROLES = {"student", "parent"}

PrintStatus = Literal["pending", "approved", "printed", "handed_over", "rejected"]


def compute_total_pages(copies_text: str, total_copies: int, pages_per_set_text: str) -> int:
    """Deterministically compute total printed pages from copies & pages-per-set.

    Supports:
    - Matching dash/comma lists: copies ``50-20-40`` & pages ``38-79-52``
      -> ``(50*38) + (20*79) + (40*52) = 5560``
    - Single pages-per-set value: ``4`` -> ``total_copies * 4``
    - Fallback: ``sum(pages)``
    """
    raw_pages = (pages_per_set_text or "").strip()
    if not raw_pages:
        return 0
    page_nums = [int(n) for n in re.findall(r"\d+", raw_pages) if int(n) >= 0]
    if not page_nums:
        return 0
    copy_nums = [int(n) for n in re.findall(r"\d+", copies_text or "") if int(n) > 0]
    if len(page_nums) > 1 and len(copy_nums) == len(page_nums):
        return sum(c * p for c, p in zip(copy_nums, page_nums, strict=True))
    if len(page_nums) == 1:
        eff_copies = total_copies if total_copies > 0 else (sum(copy_nums) if copy_nums else 1)
        return eff_copies * page_nums[0]
    return sum(page_nums)


async def _ai_verify_total_pages(
    session: AsyncSession,
    school_id: uuid.UUID,
    entry: dict[str, Any],
    computed_total: int,
) -> str:
    """Best-effort AI sanity check on printing page calculation (never blocks on failure)."""
    try:
        from app.modules.ai.provider import get_ai_provider

        settings_row = (
            await session.execute(
                select(SchoolSettings).where(SchoolSettings.school_id == school_id)
            )
        ).scalar_one_or_none()
        nd = (settings_row.notification_defaults if settings_row else None) or {}
        ai_cfg = dict(nd.get("ai_settings") or nd.get("ai") or {})
        provider = get_ai_provider(override_cfg=ai_cfg, force_live=True)
        prompt = (
            "Check the accuracy of this school printing job page calculation in ONE short "
            "sentence (max 25 words). Reply 'Verified' if accurate, or briefly note any "
            "mismatch (e.g. double-sided halving sheets or set count mismatch).\n"
            f"Teacher: {entry.get('teacher_name')}\n"
            f"Class/Subject: {entry.get('class_label')} {entry.get('subject_label')}\n"
            f"Material: {entry.get('material_details')}\n"
            f"Copies input: {entry.get('copies_text')} (total sets: {entry.get('total_copies')})\n"
            f"Pages per set input: {entry.get('pages_per_set')}\n"
            f"Notes: {entry.get('notes')}\n"
            f"Extra content snippet: {str(entry.get('direct_text') or '')[:200]}\n"
            f"Computed total pages: {computed_total}"
        )
        resp = await provider.chat(
            messages=[{"role": "user", "content": prompt}],
            temperature=0.0,
            max_tokens=60,
        )
        if resp.provider == "unconfigured":
            return ""
        return (resp.text or "").strip()[:180]
    except Exception:
        return ""


class PrintingRequestCreatePayload(BaseModel):
    request_date: date | None = None
    teacher_name: str = Field(min_length=1, max_length=120)
    phone: str = Field(default="", max_length=32)
    class_label: str = Field(default="", max_length=80)
    subject_label: str = Field(default="", max_length=80)
    material_details: str = Field(min_length=1, max_length=500)
    copies_text: str = Field(min_length=1, max_length=80, pattern=r"^\d+(-\d+)*$")
    total_copies: int = Field(default=0, ge=0, le=100000)
    notes: str = Field(default="", max_length=400)
    direct_text: str = Field(default="", max_length=10000)


class PrintingRequestStatusPayload(BaseModel):
    status: PrintStatus
    notes: str = Field(default="", max_length=400)
    rejection_reason: str = Field(default="", max_length=400)
    pages_per_set: str = Field(default="", max_length=80, pattern=r"^(\d+(-\d+)*)?$")


def _require_staff(principal: AuthPrincipal) -> uuid.UUID:
    if principal.user.primary_role in BLOCKED_ROLES:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Staff Only",
            detail="The Printing Register is accessible only to school staff.",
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


def _read_entries(settings_row: SchoolSettings | None) -> list[dict[str, Any]]:
    raw = (settings_row.notification_defaults if settings_row else None) or {}
    items = raw.get("printing_register_entries")
    return list(items) if isinstance(items, list) else []


def _can_manage_status(principal: AuthPrincipal) -> bool:
    return bool(principal.user.is_platform_admin or principal.user.primary_role in ADMIN_ROLES)


def _owns_printing_entry(principal: AuthPrincipal, entry: dict[str, Any]) -> bool:
    uid = str(principal.user.id)
    if str(entry.get("created_by_user_id") or "") == uid:
        return True
    my_name = (principal.user.full_name or "").strip().lower()
    entry_teacher = str(entry.get("teacher_name") or "").strip().lower()
    return bool(my_name and entry_teacher and my_name == entry_teacher)


async def list_printing_requests(
    session: AsyncSession,
    principal: AuthPrincipal,
    *,
    status_filter: str | None = None,
    q: str | None = None,
) -> dict[str, Any]:
    school_id = _require_staff(principal)
    can_manage = _can_manage_status(principal)
    settings_row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    all_entries = _read_entries(settings_row)
    # Teachers only see their own printing requests (never other teachers')
    if not can_manage:
        all_entries = [e for e in all_entries if _owns_printing_entry(principal, e)]

    # Sort newest first (by created_at desc)
    all_entries.sort(key=lambda e: str(e.get("created_at") or ""), reverse=True)

    is_printing_staff = principal.user.primary_role == "printing_staff"
    counts: dict[str, Any] = {
        "total": len(all_entries),
        "pending": sum(1 for e in all_entries if e.get("status") == "pending"),
        "approved": sum(1 for e in all_entries if e.get("status") == "approved"),
        "printed": sum(1 for e in all_entries if e.get("status") == "printed"),
        "handed_over": sum(1 for e in all_entries if e.get("status") == "handed_over"),
        "rejected": sum(1 for e in all_entries if e.get("status") == "rejected"),
        "total_copies": sum(int(e.get("total_copies") or 0) for e in all_entries),
        "total_pages": (
            None
            if is_printing_staff
            else sum(int(e.get("total_pages") or 0) for e in all_entries)
        ),
    }

    filtered = all_entries
    if status_filter and status_filter in {
        "pending",
        "approved",
        "printed",
        "handed_over",
        "rejected",
    }:
        filtered = [e for e in filtered if e.get("status") == status_filter]
    if q and q.strip():
        needle = q.strip().lower()
        filtered = [
            e
            for e in filtered
            if needle in str(e.get("teacher_name") or "").lower()
            or needle in str(e.get("phone") or "").lower()
            or needle in str(e.get("class_label") or "").lower()
            or needle in str(e.get("subject_label") or "").lower()
            or needle in str(e.get("material_details") or "").lower()
            or needle in str(e.get("copies_text") or "").lower()
        ]

    # Staff & class lookups for clean selector dropdowns
    staff_rows = (
        await session.execute(
            select(Staff.id, Staff.full_name, Staff.phone)
            .where(Staff.school_id == school_id, Staff.employment_status == "active")
            .order_by(Staff.full_name.asc())
        )
    ).all()
    class_rows = (
        await session.execute(
            select(SchoolClass.name)
            .where(SchoolClass.school_id == school_id)
            .order_by(SchoolClass.numeric_order.asc(), SchoolClass.name.asc())
        )
    ).scalars().all()

    return {
        "can_manage_status": _can_manage_status(principal),
        "is_printing_staff": is_printing_staff,
        "current_user_name": principal.user.full_name,
        "summary": counts,
        "entries": [_hydrate_live_file_state(school_id, e) for e in filtered],
        "staff_options": [
            {"id": str(r[0]), "name": r[1], "phone": (r[2] or "").strip()} for r in staff_rows
        ],
        "class_options": list(class_rows),
    }


async def create_printing_request(
    session: AsyncSession,
    principal: AuthPrincipal,
    payload: PrintingRequestCreatePayload,
) -> dict[str, Any]:
    school_id = _require_staff(principal)
    settings_row = await _ensure_settings(session, school_id)
    entries = _read_entries(settings_row)

    now_iso = datetime.now(UTC).isoformat()
    req_date = (payload.request_date or date.today()).isoformat()
    next_sr = max((int(e.get("sr_no") or 0) for e in entries), default=0) + 1
    entry_id = str(uuid.uuid4())

    record: dict[str, Any] = {
        "id": entry_id,
        "sr_no": next_sr,
        "request_date": req_date,
        "teacher_name": payload.teacher_name.strip(),
        "phone": payload.phone.strip(),
        "class_label": payload.class_label.strip(),
        "subject_label": payload.subject_label.strip(),
        "material_details": payload.material_details.strip(),
        "copies_text": payload.copies_text.strip(),
        "total_copies": int(payload.total_copies or 0),
        "notes": payload.notes.strip(),
        "direct_text": payload.direct_text.strip(),
        "status": "pending",
        "created_by_user_id": str(principal.user.id),
        "created_by_name": principal.user.full_name,
        "created_at": now_iso,
        "printed_by": None,
        "printed_at": None,
        "handed_over_by": None,
        "handed_over_at": None,
    }
    entries.insert(0, record)

    nd = dict(settings_row.notification_defaults or {})
    nd["printing_register_entries"] = entries
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")

    session.add(
        AuditLog(
            school_id=school_id,
            actor_user_id=principal.user.id,
            actor_email=principal.user.email,
            actor_role=principal.user.primary_role,
            action="register.printing.create",
            resource_type="printing_request",
            resource_id=entry_id,
            after_state=record,
            metadata_json={},
        )
    )

    # Notify Admins/Principal on ERP that a new printing request needs approval
    admin_ids = list(
        (
            await session.execute(
                select(User.id).where(
                    User.is_active.is_(True),
                    or_(
                        (User.school_id == school_id)
                        & (User.primary_role.in_(["school_admin", "principal"])),
                        User.is_platform_admin.is_(True),
                        User.primary_role == "super_admin",
                    ),
                )
            )
        )
        .scalars()
        .all()
    )
    req_summary = (
        f"{record['teacher_name']} requested printing of '{record['material_details']}' "
        f"({record['copies_text']}) for {record['class_label'] or 'General'} "
        f"on {record['request_date']}. Open Registers -> Printing Register to Approve or Reject."
    )
    for aid in admin_ids:
        session.add(
            Notification(
                school_id=school_id,
                recipient_user_id=aid,
                channel="in_app",
                category="approval",
                title=(
                    f"Printing Approval Needed: {record['teacher_name']} "
                    f"({record['copies_text']})"
                )[:180],
                body=req_summary,
                is_read=False,
            )
        )
    await session.flush()

    # Automatic WhatsApp PDF reminder disabled per school request
    wa_reminder_status = "disabled"

    return {**record, "whatsapp_reminder_status": wa_reminder_status}


PRINTING_UPLOAD_DIR = Path(os.getenv("PRINTING_UPLOAD_DIR", "/tmp/scholaos_printing_pdfs"))
MAX_PDF_BYTES = 15 * 1024 * 1024


ALLOWED_PRINT_FILES: dict[str, str] = {
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".doc": "application/msword",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}


def _detect_print_file_type(filename: str, content: bytes) -> tuple[str, str] | None:
    ext = Path(filename or "").suffix.lower()
    if content.startswith(b"%PDF-"):
        return ".pdf", "application/pdf"
    if content.startswith(b"\xff\xd8\xff"):
        return ".jpg", "image/jpeg"
    if content.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png", "image/png"
    if content[:4] == b"RIFF" and content[8:12] == b"WEBP":
        return ".webp", "image/webp"
    if content.startswith(b"PK\x03\x04") and ext == ".docx":
        return ".docx", ALLOWED_PRINT_FILES[".docx"]
    if content.startswith(b"\xd0\xcf\x11\xe0") and ext == ".doc":
        return ".doc", ALLOWED_PRINT_FILES[".doc"]
    return None


def _entry_pdf_path(
    school_id: uuid.UUID, entry_id: str, ext: str = ".pdf", file_id: str | None = None
) -> Path:
    safe_id = "".join(ch for ch in entry_id if ch.isalnum() or ch in {"-", "_"})
    safe_ext = ext if ext in ALLOWED_PRINT_FILES else ".pdf"
    if file_id:
        safe_fid = "".join(ch for ch in file_id if ch.isalnum() or ch in {"-", "_"})
        return PRINTING_UPLOAD_DIR / str(school_id) / f"{safe_id}_{safe_fid}{safe_ext}"
    return PRINTING_UPLOAD_DIR / str(school_id) / f"{safe_id}{safe_ext}"


def _hydrate_live_file_state(school_id: uuid.UUID, entry: dict[str, Any]) -> dict[str, Any]:
    """Ensure pdf_has_file & attachments only reflect files that actually exist on disk."""
    if not entry.get("pdf_has_file") and not entry.get("attachments"):
        return entry
    out = dict(entry)
    entry_id = str(entry.get("id") or "")
    attachments = list(entry.get("attachments") or [])
    if attachments:
        live_atts = []
        for att in attachments:
            att_ext = str(att.get("stored_ext") or ".pdf")
            att_id = str(att.get("id") or "")
            p = _entry_pdf_path(
                school_id,
                entry_id,
                att_ext,
                file_id=None if att_id == "legacy" else att_id,
            )
            if p.exists():
                live_atts.append(att)
        out["attachments"] = live_atts
        out["pdf_has_file"] = len(live_atts) > 0
        if not live_atts and not out.get("pdf_deleted_at"):
            out["pdf_deleted_at"] = entry.get("handed_over_at") or "deleted"
        return out
    ext = str(entry.get("pdf_stored_ext") or ".pdf")
    if not _entry_pdf_path(school_id, entry_id, ext).exists():
        out["pdf_has_file"] = False
        if not out.get("pdf_deleted_at"):
            out["pdf_deleted_at"] = entry.get("handed_over_at") or "deleted"
    return out


async def upload_printing_pdf(
    session: AsyncSession,
    principal: AuthPrincipal,
    entry_id: str,
    *,
    filename: str,
    content: bytes,
) -> dict[str, Any]:
    school_id = _require_staff(principal)
    if not content or len(content) > MAX_PDF_BYTES:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Invalid File Size",
            detail="File must be non-empty and at most 15 MB.",
        )
    detected = _detect_print_file_type(filename, content)
    if detected is None:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Invalid File Type",
            detail="Allowed file types: PDF (.pdf), Word (.doc/.docx), or Photo (.jpg/.png/.webp).",
        )
    ext, mime_type = detected

    settings_row = await _ensure_settings(session, school_id)
    entries = _read_entries(settings_row)
    target = next((e for e in entries if str(e.get("id")) == entry_id), None)
    if target is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Entry Not Found",
            detail="Printing register entry was not found.",
        )
    if not _can_manage_status(principal) and not _owns_printing_entry(principal, target):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Permission Denied",
            detail="You can only access your own printing requests.",
        )
    if target.get("status") == "handed_over":
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Already Handed Over",
            detail="Cannot upload a file to a request already marked Handed Over.",
        )

    file_id = uuid.uuid4().hex[:10]
    dest = _entry_pdf_path(school_id, entry_id, ext, file_id=file_id)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(content)

    safe_name = os.path.basename(filename or f"document{ext}")[:160]
    if Path(safe_name).suffix.lower() not in ALLOWED_PRINT_FILES:
        safe_name = f"{safe_name}{ext}"

    now_iso = datetime.now(UTC).isoformat()
    attachments = list(target.get("attachments") or [])
    # Preserve any legacy single file entry before appending
    if not attachments and target.get("pdf_has_file") and target.get("pdf_filename"):
        legacy_ext = str(target.get("pdf_stored_ext") or ".pdf")
        attachments.append(
            {
                "id": "legacy",
                "filename": str(target.get("pdf_filename")),
                "stored_ext": legacy_ext,
                "mime_type": str(
                    target.get("pdf_mime_type")
                    or ALLOWED_PRINT_FILES.get(legacy_ext, "application/pdf")
                ),
                "size_bytes": int(target.get("pdf_size_bytes") or 0),
                "uploaded_at": str(target.get("pdf_uploaded_at") or now_iso),
            }
        )
    attachments.append(
        {
            "id": file_id,
            "filename": safe_name,
            "stored_ext": ext,
            "mime_type": mime_type,
            "size_bytes": len(content),
            "uploaded_at": now_iso,
        }
    )
    target["attachments"] = attachments
    target["pdf_filename"] = attachments[0]["filename"]
    target["pdf_stored_ext"] = attachments[0]["stored_ext"]
    target["pdf_mime_type"] = attachments[0]["mime_type"]
    target["pdf_size_bytes"] = sum(int(a.get("size_bytes") or 0) for a in attachments)
    target["pdf_uploaded_at"] = now_iso
    target["pdf_deleted_at"] = None
    target["pdf_has_file"] = True

    nd = dict(settings_row.notification_defaults or {})
    nd["printing_register_entries"] = entries
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")
    await session.flush()
    return target


async def get_printing_pdf_file(
    session: AsyncSession,
    principal: AuthPrincipal,
    entry_id: str,
    file_id: str | None = None,
) -> tuple[Path, str, str]:
    school_id = _require_staff(principal)
    settings_row = await _ensure_settings(session, school_id)
    entries = _read_entries(settings_row)
    target = next((e for e in entries if str(e.get("id")) == entry_id), None)
    if target is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Entry Not Found",
            detail="Printing register entry was not found.",
        )
    if not _can_manage_status(principal) and not _owns_printing_entry(principal, target):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Permission Denied",
            detail="You can only view or download files from your own printing requests.",
        )
    attachments = list(target.get("attachments") or [])
    if attachments:
        chosen = (
            next((a for a in attachments if str(a.get("id")) == file_id), None)
            if file_id
            else attachments[0]
        )
        if chosen is None:
            raise AppError(
                status_code=status.HTTP_404_NOT_FOUND,
                title="File Not Found",
                detail="Requested attachment was not found.",
            )
        ext = str(chosen.get("stored_ext") or ".pdf")
        cid = str(chosen.get("id") or "")
        path = _entry_pdf_path(
            school_id, entry_id, ext, file_id=None if cid == "legacy" else cid
        )
        fname = str(chosen.get("filename") or f"document{ext}")
        mime = str(chosen.get("mime_type") or ALLOWED_PRINT_FILES.get(ext, "application/pdf"))
    else:
        ext = str(target.get("pdf_stored_ext") or ".pdf")
        path = _entry_pdf_path(school_id, entry_id, ext)
        fname = str(target.get("pdf_filename") or f"document{ext}")
        mime = str(target.get("pdf_mime_type") or ALLOWED_PRINT_FILES.get(ext, "application/pdf"))
    if not path.exists():
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="File Not Available",
            detail="No file is attached or it was auto-deleted after handover.",
        )
    return path, fname, mime


async def update_printing_request_status(
    session: AsyncSession,
    principal: AuthPrincipal,
    entry_id: str,
    payload: PrintingRequestStatusPayload,
) -> dict[str, Any]:
    school_id = _require_staff(principal)
    if not _can_manage_status(principal):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Permission Denied",
            detail="Only Admin, Principal, or Reception staff can update print status.",
        )

    settings_row = await _ensure_settings(session, school_id)
    entries = _read_entries(settings_row)
    target = next((e for e in entries if str(e.get("id")) == entry_id), None)
    if target is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Entry Not Found",
            detail="Printing register entry was not found.",
        )

    if payload.status == "rejected" and not payload.rejection_reason.strip():
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Rejection Reason Required",
            detail="Please enter a reason when rejecting a printing request.",
        )

    effective_pps = payload.pages_per_set.strip() or str(target.get("pages_per_set") or "").strip()
    if payload.status == "printed":
        check_pages = compute_total_pages(
            str(target.get("copies_text") or ""),
            int(target.get("total_copies") or 0),
            effective_pps,
        )
        if not effective_pps or check_pages <= 0:
            raise AppError(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                title="Pages Required",
                detail=(
                    "Please enter the number of pages per set (e.g. 4 or 38-79-52) "
                    "before marking this request as Printed."
                ),
            )

    prev_status = target.get("status")
    now_iso = datetime.now(UTC).isoformat()
    target["status"] = payload.status
    if payload.notes.strip():
        target["notes"] = payload.notes.strip()
    if payload.pages_per_set.strip():
        pps = payload.pages_per_set.strip()
        target["pages_per_set"] = pps
        computed_pages = compute_total_pages(
            str(target.get("copies_text") or ""),
            int(target.get("total_copies") or 0),
            pps,
        )
        target["total_pages"] = computed_pages
        ai_note = await _ai_verify_total_pages(session, school_id, target, computed_pages)
        if ai_note:
            target["ai_pages_check"] = ai_note
    if payload.status == "approved":
        target["approved_by"] = principal.user.full_name
        target["approved_at"] = now_iso
        target["rejection_reason"] = ""
    elif payload.status == "rejected":
        target["rejected_by"] = principal.user.full_name
        target["rejected_at"] = now_iso
        target["rejection_reason"] = payload.rejection_reason.strip()
    elif payload.status == "printed":
        target["printed_by"] = principal.user.full_name
        target["printed_at"] = now_iso
    elif payload.status == "handed_over":
        if not target.get("printed_at"):
            target["printed_by"] = principal.user.full_name
            target["printed_at"] = now_iso
        target["handed_over_by"] = principal.user.full_name
        target["handed_over_at"] = now_iso
        # Auto-delete all uploaded files from disk once handed over to keep VPS storage clean
        deleted_any = False
        for att in list(target.get("attachments") or []):
            att_ext = str(att.get("stored_ext") or ".pdf")
            att_id = str(att.get("id") or "")
            p = _entry_pdf_path(
                school_id, entry_id, att_ext, file_id=None if att_id == "legacy" else att_id
            )
            if p.exists():
                with contextlib.suppress(OSError):
                    p.unlink()
                deleted_any = True
        stored_ext = str(target.get("pdf_stored_ext") or ".pdf")
        for ext_try in {stored_ext, ".pdf"}:
            file_path = _entry_pdf_path(school_id, entry_id, ext_try)
            if file_path.exists():
                with contextlib.suppress(OSError):
                    file_path.unlink()
                deleted_any = True
        had_file = bool(target.get("pdf_has_file") or target.get("attachments"))
        if deleted_any or had_file:
            target["pdf_deleted_at"] = target.get("pdf_deleted_at") or now_iso
            target["pdf_has_file"] = False
            target["attachments"] = []

    nd = dict(settings_row.notification_defaults or {})
    nd["printing_register_entries"] = entries
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")

    # Notify the teacher on ERP about approval / rejection (with reason!)
    creator_uid_str = str(target.get("created_by_user_id") or "")
    if creator_uid_str and payload.status in {"approved", "rejected"}:
        try:
            creator_uid = uuid.UUID(creator_uid_str)
            mat_title = str(target.get("material_details") or "")
            if payload.status == "rejected":
                session.add(
                    Notification(
                        school_id=school_id,
                        recipient_user_id=creator_uid,
                        channel="in_app",
                        category="approval",
                        title=f"Printing Request Rejected: {mat_title}"[:180],
                        body=(
                            f"Your printing request for '{mat_title}' "
                            f"({target.get('copies_text')}) was rejected by "
                            f"{principal.user.full_name}.\n\n"
                            f"Reason: {target.get('rejection_reason')}"
                        ),
                        is_read=False,
                    )
                )
            else:
                session.add(
                    Notification(
                        school_id=school_id,
                        recipient_user_id=creator_uid,
                        channel="in_app",
                        category="approval",
                        title=f"Printing Request Approved: {mat_title}"[:180],
                        body=(
                            f"Your printing request for '{mat_title}' "
                            f"({target.get('copies_text')}) was approved by "
                            f"{principal.user.full_name}. "
                            "Don't forget to send the PDF if not sent yet!"
                        ),
                        is_read=False,
                    )
                )
        except ValueError:
            pass

    session.add(
        AuditLog(
            school_id=school_id,
            actor_user_id=principal.user.id,
            actor_email=principal.user.email,
            actor_role=principal.user.primary_role,
            action="register.printing.status_update",
            resource_type="printing_request",
            resource_id=entry_id,
            after_state={
                "prev_status": prev_status,
                "status": payload.status,
                "rejection_reason": target.get("rejection_reason") or "",
            },
            metadata_json={},
        )
    )
    await session.flush()
    return target
