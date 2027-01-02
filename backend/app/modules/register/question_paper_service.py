"""Question Paper Section — Exam paper assignment, submission, review, printing & late penalty.

Stored inside ``SchoolSettings.notification_defaults['question_papers']``
so zero database migrations are needed. Reuses ``TeacherBehaviourRecord`` for
automatic late penalties and creates real ``Printing Register`` entries on
Admin approval.
"""

from __future__ import annotations

import contextlib
import copy
import os
import shutil
import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

from fastapi import status
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.core.exceptions import AppError
from app.modules.academics.models import SchoolClass, Section, Staff, Teacher
from app.modules.analytics.teacher_performance import TeacherBehaviourRecord
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.auth.models import User
from app.modules.notifications.models import Notification
from app.modules.register.printing_service import (
    ALLOWED_PRINT_FILES,
    MAX_PDF_BYTES,
    _detect_print_file_type,
    _entry_pdf_path,
)
from app.modules.register.service import require_school_id
from app.modules.tenancy.models import SchoolSettings

STORE_KEY = "question_papers"
QP_UPLOAD_DIR = Path(os.getenv("QUESTION_PAPER_UPLOAD_DIR", "/tmp/scholaos_question_papers"))

ADMIN_ROLES = {"school_admin", "principal", "super_admin"}
BLOCKED_ROLES = {"student", "parent"}


def _is_admin(principal: AuthPrincipal) -> bool:
    return principal.user.is_platform_admin or principal.user.primary_role in ADMIN_ROLES


def _require_staff(principal: AuthPrincipal) -> uuid.UUID:
    if principal.user.primary_role in BLOCKED_ROLES:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Staff Only",
            detail="Question Papers section is accessible only to school staff.",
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


def _read_items(settings_row: SchoolSettings) -> list[dict[str, Any]]:
    raw = (settings_row.notification_defaults or {}).get(STORE_KEY)
    return [dict(x) for x in raw] if isinstance(raw, list) else []


def _qp_file_path(school_id: uuid.UUID, qp_id: str, file_id: str, ext: str) -> Path:
    safe_qp = "".join(ch for ch in qp_id if ch.isalnum() or ch in {"-", "_"})
    safe_fid = "".join(ch for ch in file_id if ch.isalnum() or ch in {"-", "_"})
    safe_ext = ext if ext in ALLOWED_PRINT_FILES else ".pdf"
    return QP_UPLOAD_DIR / str(school_id) / f"{safe_qp}_{safe_fid}{safe_ext}"


def _parse_deadline(val: str | None) -> datetime | None:
    s = (val or "").strip()
    if not s:
        return None
    try:
        dt = datetime.fromisoformat(s.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            # Treat naive local input from HTML datetime-local as IST (+05:30)
            from datetime import timedelta, timezone

            dt = dt.replace(tzinfo=timezone(timedelta(hours=5, minutes=30)))
        return dt.astimezone(UTC)
    except ValueError:
        return None


def _is_overdue(deadline_iso: str, ref_utc: datetime) -> bool:
    dl = _parse_deadline(deadline_iso)
    return dl is not None and ref_utc > dl


async def _apply_penalty_once(
    session: AsyncSession,
    school_id: uuid.UUID,
    actor_user_id: uuid.UUID,
    item: dict[str, Any],
    *,
    reason_prefix: str,
) -> bool:
    if item.get("penalty_applied"):
        return False
    penalty_pts = float(item.get("penalty_points") or 1.0)
    if penalty_pts <= 0:
        return False
    staff_id_str = str(item.get("staff_id") or "")
    if not staff_id_str:
        return False
    try:
        staff_uuid = uuid.UUID(staff_id_str)
    except ValueError:
        return False

    today = date.today()
    reason = f"{reason_prefix}: {item['exam_name']} — {item['class_label']} ({item['subject']})"
    existing = (
        await session.execute(
            select(TeacherBehaviourRecord.id).where(
                TeacherBehaviourRecord.school_id == school_id,
                TeacherBehaviourRecord.staff_id == staff_uuid,
                TeacherBehaviourRecord.reason == reason,
            )
        )
    ).scalar_one_or_none()
    if existing is None:
        teacher_uid_str = str(item.get("teacher_user_id") or "")
        rec = TeacherBehaviourRecord(
            school_id=school_id,
            staff_id=staff_uuid,
            record_date=today,
            category="misbehaviour",
            score_delta=Decimal(f"-{penalty_pts:.1f}"),
            reason=reason[:180],
            details=(
                f"Question paper for {item['exam_name']} ({item['class_label']} • "
                f"{item['subject']}) missed deadline ({item.get('deadline_at') or '—'})."
            ),
            notification_sent=bool(teacher_uid_str),
            recorded_by_user_id=actor_user_id,
        )
        session.add(rec)
        if teacher_uid_str:
            with contextlib.suppress(ValueError):
                session.add(
                    Notification(
                        school_id=school_id,
                        recipient_user_id=uuid.UUID(teacher_uid_str),
                        channel="in_app",
                        category="approval",
                        title=f"Late Penalty (-{penalty_pts:g}): {item['exam_name']}"[:180],
                        body=reason,
                        is_read=False,
                    )
                )
    item["penalty_applied"] = True
    item["penalty_at"] = datetime.now(UTC).isoformat()
    return True


async def _admin_user_ids(session: AsyncSession, school_id: uuid.UUID) -> list[uuid.UUID]:
    return list(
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


async def list_question_papers(
    session: AsyncSession,
    principal: AuthPrincipal,
    *,
    status_filter: str | None = None,
    q: str | None = None,
) -> dict[str, Any]:
    school_id = _require_staff(principal)
    is_adm = _is_admin(principal)
    settings_row = await _ensure_settings(session, school_id)
    now_utc = datetime.now(UTC)

    items = _read_items(settings_row)
    if not is_adm:
        uid = str(principal.user.id)
        items = [it for it in items if str(it.get("teacher_user_id") or "") == uid]

    enriched: list[dict[str, Any]] = []
    for it in items:
        overdue = it.get("status") in {"pending", "rejected"} and _is_overdue(
            str(it.get("deadline_at") or ""), now_utc
        )
        enriched.append({**it, "is_overdue_now": overdue})

    summary = {
        "total": len(enriched),
        "pending": sum(1 for x in enriched if x.get("status") == "pending"),
        "submitted": sum(1 for x in enriched if x.get("status") == "submitted"),
        "approved": sum(1 for x in enriched if x.get("status") == "approved"),
        "rejected": sum(1 for x in enriched if x.get("status") == "rejected"),
        "late": sum(1 for x in enriched if x.get("is_late") or x.get("is_overdue_now")),
        "penalties": sum(1 for x in enriched if x.get("penalty_applied")),
    }

    sf = (status_filter or "all").strip().lower()
    if sf == "late":
        filtered = [x for x in enriched if x.get("is_late") or x.get("is_overdue_now")]
    elif sf != "all":
        filtered = [x for x in enriched if x.get("status") == sf]
    else:
        filtered = enriched

    term = (q or "").strip().lower()
    if term:
        filtered = [
            x
            for x in filtered
            if term in str(x.get("exam_name") or "").lower()
            or term in str(x.get("teacher_name") or "").lower()
            or term in str(x.get("class_label") or "").lower()
            or term in str(x.get("subject") or "").lower()
        ]

    # Options for Admin creation form
    staff_options: list[dict[str, Any]] = []
    class_options: list[str] = []
    if is_adm:
        t_rows = (
            await session.execute(
                select(Staff, Teacher.user_id)
                .select_from(Teacher)
                .join(Staff, Staff.id == Teacher.staff_id)
                .where(
                    Teacher.school_id == school_id,
                    Staff.employment_status == "active",
                )
                .order_by(Staff.full_name.asc())
            )
        ).all()
        for st, t_uid in t_rows:
            staff_options.append(
                {
                    "staff_id": str(st.id),
                    "user_id": str(t_uid) if t_uid else (str(st.user_id) if st.user_id else ""),
                    "name": st.full_name,
                    "phone": st.phone or "",
                    "designation": st.designation or "Teacher",
                }
            )
        cls_rows = (
            await session.execute(
                select(SchoolClass.name, Section.name)
                .select_from(Section)
                .join(SchoolClass, SchoolClass.id == Section.class_id)
                .where(Section.school_id == school_id)
                .order_by(SchoolClass.numeric_order.asc(), Section.name.asc())
            )
        ).all()
        class_options = [f"{c} - {s}" for c, s in cls_rows]
    else:
        cls_rows = (
            await session.execute(
                select(SchoolClass.name, Section.name)
                .select_from(Section)
                .join(SchoolClass, SchoolClass.id == Section.class_id)
                .where(Section.school_id == school_id)
                .order_by(SchoolClass.numeric_order.asc(), Section.name.asc())
            )
        ).all()
        class_options = [f"{c} - {s}" for c, s in cls_rows]

    return {
        "is_admin": is_adm,
        "summary": summary,
        "items": filtered,
        "staff_options": staff_options,
        "class_options": class_options,
    }


async def self_submit_question_paper(
    session: AsyncSession,
    principal: AuthPrincipal,
    payload: dict[str, Any],
) -> dict[str, Any]:
    """Allow a teacher to create & submit a question paper directly without waiting for Admin."""
    school_id = _require_staff(principal)
    exam_name = str(payload.get("exam_name") or "").strip()[:120]
    class_label = str(payload.get("class_label") or "").strip()[:80]
    subject = str(payload.get("subject") or "").strip()[:80]
    copies = max(0, int(payload.get("copies") or 0))
    submission_note = str(payload.get("submission_note") or "").strip()[:500]
    raw_deadline = str(payload.get("deadline_at") or "").strip()[:40]
    if raw_deadline and len(raw_deadline) == 10:
        raw_deadline = f"{raw_deadline}T23:59"

    if not exam_name or not class_label or not subject:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Missing Fields",
            detail="Exam Name, Class, and Subject are required.",
        )

    staff_row = (
        await session.execute(
            select(Staff)
            .where(Staff.school_id == school_id, Staff.user_id == principal.user.id)
        )
    ).scalar_one_or_none()

    now_utc = datetime.now(UTC)
    now_iso = now_utc.isoformat()
    is_late_submit = _is_overdue(raw_deadline, now_utc) if raw_deadline else False
    qp_id = str(uuid.uuid4())
    record: dict[str, Any] = {
        "id": qp_id,
        "exam_name": exam_name,
        "staff_id": str(staff_row.id) if staff_row else "",
        "teacher_user_id": str(principal.user.id),
        "teacher_name": staff_row.full_name if staff_row else principal.user.full_name,
        "teacher_phone": (staff_row.phone or "") if staff_row else "",
        "class_label": class_label,
        "subject": subject,
        "deadline_at": raw_deadline,
        "penalty_points": 0.0,
        "copies": copies,
        "instructions": "",
        "status": "submitted",
        "attachments": [],
        "submission_note": submission_note,
        "submitted_at": now_iso,
        "is_late": is_late_submit,
        "penalty_applied": False,
        "penalty_at": None,
        "reviewed_by": None,
        "reviewed_at": None,
        "rejection_reason": "",
        "printing_entry_id": None,
        "created_by": principal.user.full_name,
        "created_at": now_iso,
    }

    settings_row = await _ensure_settings(session, school_id)
    nd = copy.deepcopy(dict(settings_row.notification_defaults or {}))
    items = _read_items(settings_row)
    items.insert(0, record)
    nd[STORE_KEY] = items
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")

    admin_ids = await _admin_user_ids(session, school_id)
    for aid in admin_ids:
        session.add(
            Notification(
                school_id=school_id,
                recipient_user_id=aid,
                channel="in_app",
                category="approval",
                title=f"Question Paper Uploaded: {exam_name} — {class_label} ({subject})"[:180],
                body=(
                    f"{record['teacher_name']} submitted a question paper for {exam_name} "
                    f"({class_label} • {subject}). Open Question Papers to Accept & Send to "
                    "Printing or Reject."
                ),
                is_read=False,
            )
        )
    await session.flush()
    return record


async def create_question_paper(
    session: AsyncSession,
    principal: AuthPrincipal,
    payload: dict[str, Any],
) -> dict[str, Any]:
    school_id = _require_staff(principal)
    if not _is_admin(principal):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Admin Only",
            detail="Only Admin or Principal can assign question paper requests.",
        )

    exam_name = str(payload.get("exam_name") or "").strip()[:120]
    staff_id_str = str(payload.get("staff_id") or "").strip()
    class_label = str(payload.get("class_label") or "").strip()[:80]
    subject = str(payload.get("subject") or "").strip()[:80]
    deadline_at = str(payload.get("deadline_at") or "").strip()
    instructions = str(payload.get("instructions") or "").strip()[:600]
    copies = max(0, int(payload.get("copies") or 0))
    penalty_points = max(0.0, float(payload.get("penalty_points") or 1.0))

    if not exam_name or not staff_id_str or not class_label or not subject or not deadline_at:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Missing Fields",
            detail="Exam Name, Teacher, Class, Subject, and Deadline are required.",
        )

    staff_row = (
        await session.execute(
            select(Staff, Teacher.user_id)
            .select_from(Staff)
            .outerjoin(Teacher, Teacher.staff_id == Staff.id)
            .where(Staff.school_id == school_id, Staff.id == uuid.UUID(staff_id_str))
        )
    ).first()
    if staff_row is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Teacher Not Found",
            detail="Selected teacher was not found.",
        )
    st, t_uid = staff_row
    resolved_uid = str(t_uid or st.user_id or "")

    now_iso = datetime.now(UTC).isoformat()
    qp_id = str(uuid.uuid4())
    record: dict[str, Any] = {
        "id": qp_id,
        "exam_name": exam_name,
        "staff_id": str(st.id),
        "teacher_user_id": resolved_uid,
        "teacher_name": st.full_name,
        "teacher_phone": st.phone or "",
        "class_label": class_label,
        "subject": subject,
        "deadline_at": deadline_at,
        "penalty_points": round(penalty_points, 1),
        "copies": copies,
        "instructions": instructions,
        "status": "pending",
        "attachments": [],
        "submission_note": "",
        "submitted_at": None,
        "is_late": False,
        "penalty_applied": False,
        "penalty_at": None,
        "reviewed_by": None,
        "reviewed_at": None,
        "rejection_reason": "",
        "printing_entry_id": None,
        "created_by": principal.user.full_name,
        "created_at": now_iso,
    }

    settings_row = await _ensure_settings(session, school_id)
    nd = copy.deepcopy(dict(settings_row.notification_defaults or {}))
    items = _read_items(settings_row)
    items.insert(0, record)
    nd[STORE_KEY] = items
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")

    # Send in-app notification to the assigned teacher
    if resolved_uid:
        with contextlib.suppress(ValueError):
            session.add(
                Notification(
                    school_id=school_id,
                    recipient_user_id=uuid.UUID(resolved_uid),
                    channel="in_app",
                    category="approval",
                    title=f"Question Paper Required: {exam_name} — {class_label} ({subject})"[:180],
                    body=(
                        f"Please upload the question paper for {exam_name} ({class_label} • "
                        f"{subject}) before {deadline_at.replace('T', ' ')}. "
                        f"Late penalty: -{penalty_points:g} mark(s). "
                        f"{instructions}"
                    )[:600],
                    is_read=False,
                )
            )
    await session.flush()
    return record


async def upload_question_paper_file(
    session: AsyncSession,
    principal: AuthPrincipal,
    qp_id: str,
    *,
    filename: str,
    content: bytes,
    submission_note: str = "",
) -> dict[str, Any]:
    school_id = _require_staff(principal)
    is_adm = _is_admin(principal)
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
    nd = copy.deepcopy(dict(settings_row.notification_defaults or {}))
    items = list(nd.get(STORE_KEY) or [])
    target = next((x for x in items if str(x.get("id")) == qp_id), None)
    if target is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Not Found",
            detail="Question paper assignment not found.",
        )
    if not is_adm and str(target.get("teacher_user_id") or "") != str(principal.user.id):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Permission Denied",
            detail="You can only upload to your own assigned question papers.",
        )
    if target.get("status") == "approved":
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Already Approved",
            detail="This question paper is already approved and sent to printing.",
        )

    file_id = uuid.uuid4().hex[:10]
    dest = _qp_file_path(school_id, qp_id, file_id, ext)
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(content)

    safe_name = os.path.basename(filename or f"question_paper{ext}")[:160]
    if Path(safe_name).suffix.lower() not in ALLOWED_PRINT_FILES:
        safe_name = f"{safe_name}{ext}"

    now_utc = datetime.now(UTC)
    now_iso = now_utc.isoformat()
    attachments = list(target.get("attachments") or [])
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
    if submission_note.strip():
        target["submission_note"] = submission_note.strip()[:500]
    target["status"] = "submitted"
    target["submitted_at"] = now_iso
    target["rejection_reason"] = ""

    is_late = _is_overdue(str(target.get("deadline_at") or ""), now_utc)
    if is_late:
        target["is_late"] = True
        await _apply_penalty_once(
            session,
            school_id,
            principal.user.id,
            target,
            reason_prefix="Late Question Paper",
        )

    nd[STORE_KEY] = items
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")

    # Notify Admins/Principal
    admin_ids = await _admin_user_ids(session, school_id)
    late_tag = " [LATE]" if is_late else ""
    for aid in admin_ids:
        session.add(
            Notification(
                school_id=school_id,
                recipient_user_id=aid,
                channel="in_app",
                category="approval",
                title=(
                    f"Question Paper Submitted{late_tag}: "
                    f"{target['exam_name']} — {target['class_label']}"
                )[:180],
                body=(
                    f"{target['teacher_name']} uploaded '{safe_name}' for {target['exam_name']} "
                    f"({target['class_label']} • {target['subject']}). "
                    "Open Question Papers to Approve or Reject."
                ),
                is_read=False,
            )
        )
    await session.flush()
    return target


async def get_question_paper_file(
    session: AsyncSession,
    principal: AuthPrincipal,
    qp_id: str,
    file_id: str | None = None,
) -> tuple[Path, str, str]:
    school_id = _require_staff(principal)
    is_adm = _is_admin(principal)
    settings_row = await _ensure_settings(session, school_id)
    items = _read_items(settings_row)
    target = next((x for x in items if str(x.get("id")) == qp_id), None)
    if target is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Not Found",
            detail="Question paper assignment not found.",
        )
    if not is_adm and str(target.get("teacher_user_id") or "") != str(principal.user.id):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Permission Denied",
            detail="Not authorized to view this question paper.",
        )
    attachments = list(target.get("attachments") or [])
    chosen = (
        next((a for a in attachments if str(a.get("id")) == file_id), None)
        if file_id
        else (attachments[0] if attachments else None)
    )
    if chosen is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="File Not Found",
            detail="No file attached to this question paper.",
        )
    ext = str(chosen.get("stored_ext") or ".pdf")
    path = _qp_file_path(school_id, qp_id, str(chosen["id"]), ext)
    if not path.exists():
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="File Unavailable",
            detail="Attached file was not found on server.",
        )
    return path, str(chosen["filename"]), str(chosen["mime_type"])


async def review_question_paper(
    session: AsyncSession,
    principal: AuthPrincipal,
    qp_id: str,
    payload: dict[str, Any],
) -> dict[str, Any]:
    school_id = _require_staff(principal)
    if not _is_admin(principal):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Admin Only",
            detail="Only Admin or Principal can approve or reject question papers.",
        )

    action = str(payload.get("action") or "").strip().lower()
    reason = str(payload.get("reason") or "").strip()[:400]
    copies = max(0, int(payload.get("copies") or 0))
    if action not in {"approve", "reject"}:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Invalid Action",
            detail="Action must be 'approve' or 'reject'.",
        )
    if action == "reject" and not reason:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Reason Required",
            detail="Please enter a rejection reason to send back to the teacher.",
        )

    settings_row = await _ensure_settings(session, school_id)
    nd = copy.deepcopy(dict(settings_row.notification_defaults or {}))
    items = list(nd.get(STORE_KEY) or [])
    target = next((x for x in items if str(x.get("id")) == qp_id), None)
    if target is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Not Found",
            detail="Question paper assignment not found.",
        )

    now_iso = datetime.now(UTC).isoformat()
    target["reviewed_by"] = principal.user.full_name
    target["reviewed_at"] = now_iso

    if action == "reject":
        target["status"] = "rejected"
        target["rejection_reason"] = reason
        notif_title = f"Question Paper Rejected: {target['exam_name']} — {target['class_label']}"
        notif_body = (
            f"Admin rejected your {target['exam_name']} ({target['subject']}) question paper. "
            f"Reason: {reason}. Please upload a corrected copy in Registers → Question Papers."
        )
    else:
        target["status"] = "approved"
        target["rejection_reason"] = ""
        use_copies = copies if copies > 0 else int(target.get("copies") or 0)
        target["copies"] = use_copies

        # Auto-create a Printing Register entry & copy all attachments!
        print_entries = list(nd.get("printing_register_entries") or [])
        next_sr = max((int(e.get("sr_no") or 0) for e in print_entries), default=0) + 1
        print_id = str(uuid.uuid4())
        copied_atts: list[dict[str, Any]] = []
        for att in list(target.get("attachments") or []):
            att_id = str(att.get("id") or uuid.uuid4().hex[:10])
            ext = str(att.get("stored_ext") or ".pdf")
            src = _qp_file_path(school_id, qp_id, att_id, ext)
            if src.exists():
                dst = _entry_pdf_path(school_id, print_id, ext, file_id=att_id)
                dst.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy2(src, dst)
                copied_atts.append(dict(att))

        print_entry: dict[str, Any] = {
            "id": print_id,
            "sr_no": next_sr,
            "request_date": date.today().isoformat(),
            "teacher_name": target["teacher_name"],
            "phone": target.get("teacher_phone", ""),
            "class_label": target["class_label"],
            "subject_label": target["subject"],
            "material_details": f"Question Paper — {target['exam_name']} ({target['subject']})",
            "copies_text": str(use_copies) if use_copies > 0 else "As required",
            "total_copies": use_copies,
            "notes": target.get("instructions") or "Approved from Question Paper section",
            "direct_text": target.get("submission_note") or "",
            "status": "approved",
            "approved_by": principal.user.full_name,
            "created_by_user_id": str(principal.user.id),
            "created_by_name": principal.user.full_name,
            "created_at": now_iso,
            "printed_by": None,
            "printed_at": None,
            "handed_over_by": None,
            "handed_over_at": None,
            "attachments": copied_atts,
            "pdf_has_file": len(copied_atts) > 0,
            "pdf_filename": copied_atts[0]["filename"] if copied_atts else None,
            "pdf_stored_ext": copied_atts[0]["stored_ext"] if copied_atts else None,
            "pdf_mime_type": copied_atts[0]["mime_type"] if copied_atts else None,
        }
        print_entries.insert(0, print_entry)
        nd["printing_register_entries"] = print_entries
        target["printing_entry_id"] = print_id

        notif_title = f"Question Paper Approved: {target['exam_name']} — {target['class_label']}"
        notif_body = (
            f"Your {target['exam_name']} ({target['subject']}) question paper has been approved "
            "and sent straight to the Printing Register."
        )

    nd[STORE_KEY] = items
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")

    t_uid_str = str(target.get("teacher_user_id") or "")
    if t_uid_str:
        with contextlib.suppress(ValueError):
            session.add(
                Notification(
                    school_id=school_id,
                    recipient_user_id=uuid.UUID(t_uid_str),
                    channel="in_app",
                    category="approval",
                    title=notif_title[:180],
                    body=notif_body[:600],
                    is_read=False,
                )
            )
    await session.flush()
    return target


async def apply_late_question_paper_penalties(
    session: AsyncSession,
    principal: AuthPrincipal,
) -> dict[str, Any]:
    school_id = _require_staff(principal)
    if not _is_admin(principal):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Admin Only",
            detail="Only Admin or Principal can apply late penalties.",
        )

    settings_row = await _ensure_settings(session, school_id)
    nd = copy.deepcopy(dict(settings_row.notification_defaults or {}))
    items = list(nd.get(STORE_KEY) or [])
    now_utc = datetime.now(UTC)
    applied = 0
    for it in items:
        if it.get("status") in {"pending", "rejected"} and _is_overdue(
            str(it.get("deadline_at") or ""), now_utc
        ):
            it["is_late"] = True
            if await _apply_penalty_once(
                session,
                school_id,
                principal.user.id,
                it,
                reason_prefix="Missed Question Paper Deadline",
            ):
                applied += 1

    nd[STORE_KEY] = items
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")
    await session.flush()
    return {"applied_count": applied}


async def delete_question_paper(
    session: AsyncSession,
    principal: AuthPrincipal,
    qp_id: str,
) -> dict[str, Any]:
    school_id = _require_staff(principal)
    if not _is_admin(principal):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Admin Only",
            detail="Only Admin or Principal can delete question paper requests.",
        )
    settings_row = await _ensure_settings(session, school_id)
    nd = copy.deepcopy(dict(settings_row.notification_defaults or {}))
    items = list(nd.get(STORE_KEY) or [])
    target = next((x for x in items if str(x.get("id")) == qp_id), None)
    if target is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Not Found",
            detail="Question paper assignment not found.",
        )
    for att in list(target.get("attachments") or []):
        p = _qp_file_path(
            school_id, qp_id, str(att.get("id") or ""), str(att.get("stored_ext") or ".pdf")
        )
        if p.exists():
            with contextlib.suppress(OSError):
                p.unlink()
    nd[STORE_KEY] = [x for x in items if str(x.get("id")) != qp_id]
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")
    await session.flush()
    return {"deleted": True, "id": qp_id}
