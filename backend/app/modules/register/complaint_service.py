"""Complaint Register: any staff registers, only Admin closes (with parent permission).

Records are permanent: complaints are never deleted, every change is appended to
`complaint_events`, and closing/reopening snapshots the full previous state.
"""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime
from typing import Any

from fastapi import status
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.modules.academics.models import (
    Enrollment,
    SchoolClass,
    Section,
    Staff,
    Student,
)
from app.modules.audit.service import record_audit_event
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.auth.models import User
from app.modules.notifications.models import Notification
from app.modules.register.models import Complaint, ComplaintEvent
from app.modules.register.schemas import (
    ComplaintClosePayload,
    ComplaintCreatePayload,
    ComplaintNotePayload,
    ComplaintReopenPayload,
    ComplaintUpdatePayload,
)
from app.modules.register.service import require_school_id, resolve_active_session

ADMIN_ROLES = {"super_admin", "school_admin"}
VIEW_ALL_ROLES = ADMIN_ROLES | {"principal", "vice_principal", "coordinator"}
BLOCKED_ROLES = {"student", "parent"}


def is_complaint_admin(principal: AuthPrincipal) -> bool:
    return bool(principal.user.is_platform_admin or principal.user.primary_role in ADMIN_ROLES)


def _can_view_all(principal: AuthPrincipal) -> bool:
    return bool(principal.user.is_platform_admin or principal.user.primary_role in VIEW_ALL_ROLES)


def _require_staff(principal: AuthPrincipal) -> uuid.UUID:
    if principal.user.primary_role in BLOCKED_ROLES:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Staff Only",
            detail="The Complaint Register is accessible only to school staff.",
        )
    return require_school_id(principal)


def _require_admin(principal: AuthPrincipal, action: str) -> None:
    if not is_complaint_admin(principal):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Admin Access Required",
            detail=f"Only the School Administrator can {action}.",
        )


def _iso(value: date | datetime | None) -> str | None:
    return value.isoformat() if value is not None else None


def _serialize_event(ev: ComplaintEvent) -> dict[str, Any]:
    return {
        "id": str(ev.id),
        "event_type": ev.event_type,
        "actor_user_id": str(ev.actor_user_id) if ev.actor_user_id else None,
        "actor_name": ev.actor_name,
        "actor_role": ev.actor_role,
        "note": ev.note,
        "data": ev.data_json or {},
        "created_at": _iso(ev.created_at),
    }


def _serialize(c: Complaint, *, viewer_id: uuid.UUID, admin: bool) -> dict[str, Any]:
    return {
        "id": str(c.id),
        "complaint_no": c.complaint_no,
        "complaint_date": _iso(c.complaint_date),
        "student_id": str(c.student_id) if c.student_id else None,
        "student_name": c.student_name,
        "class_label": c.class_label,
        "admission_no": c.admission_no,
        "guardian_name": c.guardian_name,
        "complaint_details": c.complaint_details,
        "raised_by_user_id": str(c.raised_by_user_id) if c.raised_by_user_id else None,
        "raised_by_name": c.raised_by_name,
        "received_by_user_id": str(c.received_by_user_id) if c.received_by_user_id else None,
        "received_by_name": c.received_by_name or c.raised_by_name,
        "assigned_to_user_id": str(c.assigned_to_user_id) if c.assigned_to_user_id else None,
        "assigned_to_name": c.assigned_to_name,
        "status": c.status,
        "resolution": c.resolution,
        "resolution_date": _iso(c.resolution_date),
        "deadline_date": _iso(c.deadline_date),
        "resolved_on_time": bool(
            c.status == "closed"
            and c.deadline_date is not None
            and c.resolution_date is not None
            and c.resolution_date <= c.deadline_date
        ),
        "remarks": c.remarks,
        "parent_consent_given": c.parent_consent_given,
        "parent_consent_by": c.parent_consent_by,
        "parent_consent_mode": c.parent_consent_mode,
        "parent_consent_note": c.parent_consent_note,
        "closed_by_name": c.closed_by_name,
        "closed_at": _iso(c.closed_at),
        "reopen_count": c.reopen_count,
        "created_at": _iso(c.created_at),
        "updated_at": _iso(c.updated_at),
        "days_open": (
            ((c.closed_at or datetime.now(UTC)).date() - c.complaint_date).days
            if c.complaint_date
            else 0
        ),
        "can_close": admin and c.status == "pending",
        "can_reopen": admin and c.status == "closed",
        "can_add_note": admin or viewer_id in {c.raised_by_user_id, c.assigned_to_user_id},
    }


def _add_event(
    session: AsyncSession,
    c: Complaint,
    principal: AuthPrincipal,
    event_type: str,
    *,
    note: str = "",
    data: dict[str, Any] | None = None,
) -> ComplaintEvent:
    ev = ComplaintEvent(
        school_id=c.school_id,
        complaint_id=c.id,
        event_type=event_type,
        actor_user_id=principal.user.id,
        actor_name=principal.user.full_name,
        actor_role=principal.user.primary_role,
        note=note.strip(),
        data_json=data or {},
        created_at=datetime.now(UTC),
    )
    session.add(ev)
    return ev


async def _notify(
    session: AsyncSession,
    school_id: uuid.UUID,
    user_ids: set[uuid.UUID],
    *,
    title: str,
    body: str,
) -> None:
    for uid in user_ids:
        session.add(
            Notification(
                school_id=school_id,
                recipient_user_id=uid,
                channel="in_app",
                category="complaint",
                title=title[:180],
                body=body,
            )
        )


async def _admin_ids(
    session: AsyncSession, school_id: uuid.UUID, exclude: uuid.UUID | None = None
) -> set[uuid.UUID]:
    stmt = select(User.id).where(
        User.school_id == school_id,
        User.is_active.is_(True),
        User.primary_role.in_(ADMIN_ROLES),
    )
    ids = set((await session.execute(stmt)).scalars().all())
    if exclude is not None:
        ids.discard(exclude)
    return ids


async def _load(
    session: AsyncSession, principal: AuthPrincipal, complaint_id: uuid.UUID
) -> Complaint:
    school_id = _require_staff(principal)
    c = (
        await session.execute(
            select(Complaint).where(Complaint.school_id == school_id, Complaint.id == complaint_id)
        )
    ).scalar_one_or_none()
    visible = c is not None and (
        _can_view_all(principal)
        or principal.user.id in {c.raised_by_user_id, c.received_by_user_id, c.assigned_to_user_id}
    )
    if c is None or not visible:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Complaint Not Found",
            detail="This complaint does not exist or is not visible to you.",
        )
    return c


async def _events_for(session: AsyncSession, c: Complaint) -> list[dict[str, Any]]:
    rows = (
        (
            await session.execute(
                select(ComplaintEvent)
                .where(
                    ComplaintEvent.school_id == c.school_id,
                    ComplaintEvent.complaint_id == c.id,
                )
                .order_by(ComplaintEvent.created_at.asc())
            )
        )
        .scalars()
        .all()
    )
    return [_serialize_event(e) for e in rows]


async def _resolve_assignee(
    session: AsyncSession, school_id: uuid.UUID, user_id: uuid.UUID
) -> User:
    u = (
        await session.execute(
            select(User).where(
                User.id == user_id,
                User.school_id == school_id,
                User.is_active.is_(True),
            )
        )
    ).scalar_one_or_none()
    if u is None or u.primary_role in BLOCKED_ROLES:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Invalid Assignee",
            detail="Complaints can only be assigned to active school staff.",
        )
    return u


async def list_complaints(
    session: AsyncSession,
    principal: AuthPrincipal,
    *,
    status_filter: str | None = None,
    q: str | None = None,
    student_id: uuid.UUID | None = None,
    include_events: bool = False,
) -> dict[str, Any]:
    school_id = _require_staff(principal)
    admin = is_complaint_admin(principal)
    base = select(Complaint).where(Complaint.school_id == school_id)
    if student_id is not None:
        base = base.where(Complaint.student_id == student_id)
    elif not _can_view_all(principal):
        base = base.where(
            or_(
                Complaint.raised_by_user_id == principal.user.id,
                Complaint.received_by_user_id == principal.user.id,
                Complaint.assigned_to_user_id == principal.user.id,
            )
        )
    rows = (await session.execute(base.order_by(Complaint.complaint_no.desc()))).scalars().all()

    summary = {
        "total": len(rows),
        "pending": sum(1 for r in rows if r.status == "pending"),
        "closed": sum(1 for r in rows if r.status == "closed"),
        "reopened": sum(1 for r in rows if r.reopen_count > 0),
    }
    needle = (q or "").strip().lower()
    out: list[dict[str, Any]] = []
    for r in rows:
        if status_filter in {"pending", "closed"} and r.status != status_filter:
            continue
        if needle:
            hay = " ".join(
                [
                    str(r.complaint_no),
                    r.student_name,
                    r.class_label,
                    r.admission_no,
                    r.complaint_details,
                    r.raised_by_name,
                    r.received_by_name,
                    r.assigned_to_name,
                    r.resolution,
                ]
            ).lower()
            if needle not in hay:
                continue
        item = _serialize(r, viewer_id=principal.user.id, admin=admin)
        if include_events:
            item["events"] = await _events_for(session, r)
        out.append(item)
    return {
        "complaints": out,
        "summary": summary,
        "is_admin": admin,
        "can_view_all": _can_view_all(principal),
    }


async def get_complaint_detail(
    session: AsyncSession, principal: AuthPrincipal, complaint_id: uuid.UUID
) -> dict[str, Any]:
    c = await _load(session, principal, complaint_id)
    data = _serialize(c, viewer_id=principal.user.id, admin=is_complaint_admin(principal))
    data["events"] = await _events_for(session, c)
    return data


async def complaint_lookups(
    session: AsyncSession, principal: AuthPrincipal, q: str | None
) -> dict[str, Any]:
    """Student search (for the register form) and staff list (for assignment)."""
    school_id = _require_staff(principal)
    acad = await resolve_active_session(session, school_id)

    students: list[dict[str, Any]] = []
    needle = (q or "").strip()
    if len(needle) >= 2:
        like = f"%{needle}%"
        rows = (
            await session.execute(
                select(Student, SchoolClass.name, Section.name)
                .outerjoin(
                    Enrollment,
                    (Enrollment.student_id == Student.id)
                    & (Enrollment.academic_session_id == acad.id)
                    & (Enrollment.status == "active"),
                )
                .outerjoin(Section, Section.id == Enrollment.section_id)
                .outerjoin(SchoolClass, SchoolClass.id == Section.class_id)
                .where(
                    Student.school_id == school_id,
                    Student.status == "active",
                    or_(Student.full_name.ilike(like), Student.admission_no.ilike(like)),
                )
                .order_by(Student.full_name.asc())
                .limit(20)
            )
        ).all()
        for st, cls_name, sec_name in rows:
            students.append(
                {
                    "id": str(st.id),
                    "full_name": st.full_name,
                    "admission_no": st.admission_no,
                    "class_label": f"{cls_name} - {sec_name}" if cls_name else "",
                    "guardian_name": st.father_name or st.mother_name or "",
                }
            )

    staff_rows = (
        await session.execute(
            select(User.id, User.full_name, User.primary_role)
            .outerjoin(Staff, Staff.user_id == User.id)
            .where(
                User.school_id == school_id,
                User.is_active.is_(True),
                User.primary_role.notin_(BLOCKED_ROLES),
            )
            .order_by(User.full_name.asc())
        )
    ).all()
    seen: set[uuid.UUID] = set()
    staff: list[dict[str, str]] = []
    for uid, name, role in staff_rows:
        if uid in seen:
            continue
        seen.add(uid)
        staff.append({"user_id": str(uid), "name": name, "role": role})
    return {"students": students, "staff": staff}


async def create_complaint(
    session: AsyncSession, principal: AuthPrincipal, payload: ComplaintCreatePayload
) -> dict[str, Any]:
    school_id = _require_staff(principal)
    acad = await resolve_active_session(session, school_id)

    student_name = payload.student_name.strip()
    class_label = payload.class_label.strip()
    admission_no = ""
    guardian = ""
    student_id: uuid.UUID | None = None
    if payload.student_id is not None:
        found = (
            await session.execute(
                select(Student, SchoolClass.name, Section.name)
                .outerjoin(
                    Enrollment,
                    (Enrollment.student_id == Student.id)
                    & (Enrollment.academic_session_id == acad.id)
                    & (Enrollment.status == "active"),
                )
                .outerjoin(Section, Section.id == Enrollment.section_id)
                .outerjoin(SchoolClass, SchoolClass.id == Section.class_id)
                .where(Student.school_id == school_id, Student.id == payload.student_id)
            )
        ).first()
        if found is None:
            raise AppError(
                status_code=status.HTTP_404_NOT_FOUND,
                title="Student Not Found",
                detail="The selected student does not exist in this school.",
            )
        st, cls_name, sec_name = found
        student_id = st.id
        student_name = st.full_name
        admission_no = st.admission_no
        guardian = st.father_name or st.mother_name or ""
        if cls_name:
            class_label = f"{cls_name} - {sec_name}"
    if not student_name:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Student Required",
            detail="Select a student or type the student's name and class.",
        )

    assignee: User | None = None
    if payload.assigned_to_user_id is not None:
        assignee = await _resolve_assignee(session, school_id, payload.assigned_to_user_id)

    receiver_user_id: uuid.UUID | None = principal.user.id
    receiver_name = principal.user.full_name
    if payload.received_by_user_id is not None:
        receiver = await _resolve_assignee(session, school_id, payload.received_by_user_id)
        receiver_user_id, receiver_name = receiver.id, receiver.full_name
    elif payload.received_by_name.strip():
        receiver_user_id, receiver_name = None, payload.received_by_name.strip()

    next_no = (
        await session.execute(
            select(func.coalesce(func.max(Complaint.complaint_no), 0) + 1).where(
                Complaint.school_id == school_id
            )
        )
    ).scalar_one()

    c = Complaint(
        school_id=school_id,
        academic_session_id=acad.id,
        complaint_no=int(next_no),
        complaint_date=payload.complaint_date or date.today(),
        student_id=student_id,
        student_name=student_name,
        class_label=class_label,
        admission_no=admission_no,
        guardian_name=guardian,
        complaint_details=payload.complaint_details.strip(),
        raised_by_user_id=principal.user.id,
        raised_by_name=principal.user.full_name,
        received_by_user_id=receiver_user_id,
        received_by_name=receiver_name,
        assigned_to_user_id=assignee.id if assignee else None,
        assigned_to_name=assignee.full_name if assignee else "",
        deadline_date=payload.deadline_date if is_complaint_admin(principal) else None,
        status="pending",
    )
    session.add(c)
    await session.flush()
    await session.refresh(c)

    _add_event(
        session,
        c,
        principal,
        "registered",
        note=c.complaint_details,
        data={
            "student_name": c.student_name,
            "class_label": c.class_label,
            "assigned_to": c.assigned_to_name,
            "received_by": c.received_by_name,
            "registered_by": c.raised_by_name,
        },
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="complaint.registered",
        resource_type="complaint",
        resource_id=c.id,
        school_id=school_id,
        after_state={"complaint_no": c.complaint_no, "student": c.student_name},
    )
    recipients = await _admin_ids(session, school_id, exclude=principal.user.id)
    if assignee and assignee.id != principal.user.id:
        recipients.add(assignee.id)
    if receiver_user_id and receiver_user_id != principal.user.id:
        recipients.add(receiver_user_id)
    await _notify(
        session,
        school_id,
        recipients,
        title=f"New complaint #{c.complaint_no} — {c.student_name}",
        body=(
            f"{principal.user.full_name} registered a complaint for {c.student_name}"
            f"{f' ({c.class_label})' if c.class_label else ''}: {c.complaint_details[:200]}"
            " — Pending until the Admin closes it with the parent's permission."
        ),
    )
    await session.flush()
    data = _serialize(c, viewer_id=principal.user.id, admin=is_complaint_admin(principal))
    data["events"] = await _events_for(session, c)
    return data


async def add_complaint_note(
    session: AsyncSession,
    principal: AuthPrincipal,
    complaint_id: uuid.UUID,
    payload: ComplaintNotePayload,
) -> dict[str, Any]:
    c = await _load(session, principal, complaint_id)
    admin = is_complaint_admin(principal)
    if not admin and principal.user.id not in {
        c.raised_by_user_id,
        c.received_by_user_id,
        c.assigned_to_user_id,
    }:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Not Allowed",
            detail="Only the registering teacher, the assignee or the Admin can add notes.",
        )
    _add_event(session, c, principal, "note", note=payload.note)
    await session.flush()
    data = _serialize(c, viewer_id=principal.user.id, admin=admin)
    data["events"] = await _events_for(session, c)
    return data


async def update_complaint(
    session: AsyncSession,
    principal: AuthPrincipal,
    complaint_id: uuid.UUID,
    payload: ComplaintUpdatePayload,
) -> dict[str, Any]:
    _require_admin(principal, "edit or assign a complaint")
    c = await _load(session, principal, complaint_id)
    if c.status == "closed":
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            title="Complaint Closed",
            detail="Closed complaints are permanent records. Reopen it first to make changes.",
        )
    school_id = c.school_id
    changes: dict[str, Any] = {}

    if payload.complaint_details is not None and payload.complaint_details.strip() != (
        c.complaint_details
    ):
        changes["complaint_details"] = {
            "from": c.complaint_details,
            "to": payload.complaint_details.strip(),
        }
        c.complaint_details = payload.complaint_details.strip()
    if payload.remarks is not None and payload.remarks.strip() != c.remarks:
        changes["remarks"] = {"from": c.remarks, "to": payload.remarks.strip()}
        c.remarks = payload.remarks.strip()
    if payload.resolution is not None and payload.resolution.strip() != c.resolution:
        changes["resolution_draft"] = {"from": c.resolution, "to": payload.resolution.strip()}
        c.resolution = payload.resolution.strip()
    if changes:
        _add_event(session, c, principal, "updated", data=changes)

    new_assignee: User | None = None
    if payload.clear_assignment and c.assigned_to_user_id is not None:
        _add_event(
            session,
            c,
            principal,
            "assigned",
            note="Assignment cleared",
            data={"from": c.assigned_to_name, "to": ""},
        )
        c.assigned_to_user_id = None
        c.assigned_to_name = ""
    elif payload.assigned_to_user_id is not None and payload.assigned_to_user_id != (
        c.assigned_to_user_id
    ):
        new_assignee = await _resolve_assignee(session, school_id, payload.assigned_to_user_id)
        _add_event(
            session,
            c,
            principal,
            "assigned",
            note=f"Assigned to {new_assignee.full_name}",
            data={"from": c.assigned_to_name, "to": new_assignee.full_name},
        )
        c.assigned_to_user_id = new_assignee.id
        c.assigned_to_name = new_assignee.full_name

    if payload.clear_deadline:
        c.deadline_date = None
    elif payload.deadline_date is not None and payload.deadline_date != c.deadline_date:
        c.deadline_date = payload.deadline_date
        _add_event(
            session,
            c,
            principal,
            "updated",
            note=f"Resolution deadline set to {payload.deadline_date.isoformat()}",
            data={"deadline_date": payload.deadline_date.isoformat()},
        )

    await session.flush()
    await session.refresh(c)
    if new_assignee is not None and new_assignee.id != principal.user.id:
        await _notify(
            session,
            school_id,
            {new_assignee.id},
            title=f"Complaint #{c.complaint_no} assigned to you",
            body=(
                f"{c.student_name} ({c.class_label}): {c.complaint_details[:200]} "
                "Please follow up and add your notes in the Complaint Register."
            ),
        )
    data = _serialize(c, viewer_id=principal.user.id, admin=True)
    data["events"] = await _events_for(session, c)
    return data


async def close_complaint(
    session: AsyncSession,
    principal: AuthPrincipal,
    complaint_id: uuid.UUID,
    payload: ComplaintClosePayload,
) -> dict[str, Any]:
    _require_admin(principal, "close a complaint")
    c = await _load(session, principal, complaint_id)
    if c.status == "closed":
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            title="Already Closed",
            detail="This complaint is already closed.",
        )
    if not payload.parent_consent_given:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Parent's Permission Required",
            detail="A complaint can be closed only after the parent has confirmed its resolution.",
        )
    if not payload.parent_consent_by.strip() or payload.parent_consent_mode is None:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Parent Confirmation Details Required",
            detail="Record who confirmed (e.g. Father — Mr. Sharma) and how (in person / phone / "
            "written / WhatsApp).",
        )

    now = datetime.now(UTC)
    c.status = "closed"
    c.resolution = payload.resolution.strip()
    c.resolution_date = payload.resolution_date or now.date()
    if payload.remarks.strip():
        c.remarks = payload.remarks.strip()
    c.parent_consent_given = True
    c.parent_consent_by = payload.parent_consent_by.strip()
    c.parent_consent_mode = payload.parent_consent_mode
    c.parent_consent_note = payload.parent_consent_note.strip()
    c.closed_by_user_id = principal.user.id
    c.closed_by_name = principal.user.full_name
    c.closed_at = now

    _add_event(
        session,
        c,
        principal,
        "closed",
        note=c.resolution,
        data={
            "resolution": c.resolution,
            "resolution_date": _iso(c.resolution_date),
            "remarks": c.remarks,
            "parent_consent_by": c.parent_consent_by,
            "parent_consent_mode": c.parent_consent_mode,
            "parent_consent_note": c.parent_consent_note,
            "closed_by": c.closed_by_name,
        },
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="complaint.closed",
        resource_type="complaint",
        resource_id=c.id,
        school_id=c.school_id,
        after_state={
            "complaint_no": c.complaint_no,
            "parent_consent_by": c.parent_consent_by,
            "parent_consent_mode": c.parent_consent_mode,
        },
    )
    recipients = {u for u in (c.raised_by_user_id, c.assigned_to_user_id) if u}
    recipients.discard(principal.user.id)
    await _notify(
        session,
        c.school_id,
        recipients,
        title=f"Complaint #{c.complaint_no} closed — {c.student_name}",
        body=(
            f"The Admin closed this complaint after parent confirmation "
            f"({c.parent_consent_by}). Resolution: {c.resolution[:200]}"
        ),
    )
    await session.flush()
    await session.refresh(c)
    data = _serialize(c, viewer_id=principal.user.id, admin=True)
    data["events"] = await _events_for(session, c)
    return data


async def reopen_complaint(
    session: AsyncSession,
    principal: AuthPrincipal,
    complaint_id: uuid.UUID,
    payload: ComplaintReopenPayload,
) -> dict[str, Any]:
    _require_admin(principal, "reopen a complaint")
    c = await _load(session, principal, complaint_id)
    if c.status != "closed":
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            title="Not Closed",
            detail="Only closed complaints can be reopened.",
        )
    previous = {
        "resolution": c.resolution,
        "resolution_date": _iso(c.resolution_date),
        "parent_consent_by": c.parent_consent_by,
        "parent_consent_mode": c.parent_consent_mode,
        "parent_consent_note": c.parent_consent_note,
        "closed_by": c.closed_by_name,
        "closed_at": _iso(c.closed_at),
    }
    c.status = "pending"
    c.reopen_count += 1
    c.parent_consent_given = False
    c.parent_consent_by = ""
    c.parent_consent_mode = ""
    c.parent_consent_note = ""
    c.closed_by_user_id = None
    c.closed_by_name = ""
    c.closed_at = None
    c.resolution_date = None
    _add_event(
        session,
        c,
        principal,
        "reopened",
        note=payload.reason,
        data={"previous_closure": previous},
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="complaint.reopened",
        resource_type="complaint",
        resource_id=c.id,
        school_id=c.school_id,
        before_state=previous,
        after_state={"complaint_no": c.complaint_no, "reason": payload.reason},
    )
    recipients = {u for u in (c.raised_by_user_id, c.assigned_to_user_id) if u}
    recipients.discard(principal.user.id)
    await _notify(
        session,
        c.school_id,
        recipients,
        title=f"Complaint #{c.complaint_no} reopened — {c.student_name}",
        body=f"The Admin reopened this complaint: {payload.reason[:200]}",
    )
    await session.flush()
    await session.refresh(c)
    data = _serialize(c, viewer_id=principal.user.id, admin=True)
    data["events"] = await _events_for(session, c)
    return data
