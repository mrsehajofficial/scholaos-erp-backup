from __future__ import annotations

import calendar
import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Numeric,
    String,
    Text,
    func,
    select,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base, get_db
from app.core.exceptions import AppError
from app.modules.academics.models import Section, Staff, Subject, Teacher
from app.modules.attendance.models import StaffAttendanceRecord
from app.modules.audit.service import record_audit_event
from app.modules.auth.dependencies import AuthPrincipal, get_current_principal
from app.modules.notifications.models import Notification
from app.modules.register.models import Complaint

teacher_perf_router = APIRouter(prefix="/teacher-performance", tags=["Teacher Performance"])

CL_ALLOWANCE_PER_MONTH = 1.0

BEHAVIOUR_CATEGORY_META: dict[str, dict[str, Any]] = {
    "uniform_incomplete": {
        "label": "Uniform Incomplete",
        "score_delta": Decimal("-1.0"),
        "tone": "red",
    },
    "english_speaking": {
        "label": "English Speaking Not Followed",
        "score_delta": Decimal("-1.0"),
        "tone": "red",
    },
    "misbehaviour": {
        "label": "Misbehaviour",
        "score_delta": Decimal("-1.0"),
        "tone": "red",
    },
    "exceptional_performance": {
        "label": "Exceptional Performance",
        "score_delta": Decimal("1.0"),
        "tone": "green",
    },
}


class TeacherBehaviourRecord(Base):
    """Admin-only teacher behaviour entry affecting monthly number-line score."""

    __tablename__ = "teacher_behaviour_records"
    __table_args__ = (
        CheckConstraint(
            "category IN ('uniform_incomplete', 'english_speaking', 'misbehaviour', "
            "'exceptional_performance')",
            name="ck_teacher_behaviour_category",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    staff_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("staff.id", ondelete="CASCADE"), nullable=False, index=True
    )
    record_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    category: Mapped[str] = mapped_column(String(32), nullable=False)
    score_delta: Mapped[Decimal] = mapped_column(Numeric(4, 1), nullable=False)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    details: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    notification_sent: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    recorded_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class TeacherSyllabusDeadline(Base):
    """Subject-wise syllabus completion deadline set by the teacher (or admin)."""

    __tablename__ = "teacher_syllabus_deadlines"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    staff_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("staff.id", ondelete="CASCADE"), nullable=False, index=True
    )
    section_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("sections.id", ondelete="SET NULL"), nullable=True
    )
    subject_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("subjects.id", ondelete="SET NULL"), nullable=True
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    deadline_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    is_completed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    penalty_alert_sent: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    change_request_status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="none", server_default="none"
    )
    requested_action: Mapped[str | None] = mapped_column(String(16), nullable=True)
    requested_title: Mapped[str | None] = mapped_column(String(200), nullable=True)
    requested_deadline_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    change_request_reason: Mapped[str] = mapped_column(
        Text, nullable=False, default="", server_default=""
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class TeacherBehaviourCreateRequest(BaseModel):
    staff_id: uuid.UUID
    record_date: date
    category: str
    reason: str = Field(..., min_length=2, max_length=500)
    details: str = Field(default="", max_length=1000)


class TeacherDeadlineCreateRequest(BaseModel):
    staff_id: uuid.UUID | None = None
    section_id: uuid.UUID | None = None
    subject_id: uuid.UUID | None = None
    title: str = Field(..., min_length=2, max_length=200)
    deadline_date: date
    notes: str = Field(default="", max_length=500)


class DeadlineChangeRequestPayload(BaseModel):
    action: str = Field(..., pattern="^(edit|delete)$")
    requested_title: str | None = Field(default=None, max_length=200)
    requested_deadline_date: date | None = None
    reason: str = Field(..., min_length=2, max_length=500)


class DeadlineChangeReviewPayload(BaseModel):
    decision: str = Field(..., pattern="^(approve|reject)$")
    admin_note: str = Field(default="", max_length=500)


def _is_admin(principal: AuthPrincipal) -> bool:
    return bool(
        principal.user.is_platform_admin
        or principal.user.primary_role in {"school_admin", "principal", "vice_principal"}
    )


def _require_school_id(principal: AuthPrincipal) -> uuid.UUID:
    sid = principal.effective_school_id or principal.user.school_id
    if sid is None:
        raise AppError(
            status_code=403,
            error_type="no-school-context",
            title="No School Context",
            detail="No active school selected.",
        )
    return sid


def _parse_month(month_str: str | None) -> tuple[str, date, date, date]:
    today = date.today()
    if month_str and len(month_str) == 7 and month_str[4] == "-":
        year = int(month_str[:4])
        month = int(month_str[5:7])
        if 1 <= month <= 12:
            last_day = calendar.monthrange(year, month)[1]
            start = date(year, month, 1)
            end = date(year, month, last_day)
            cutoff = min(end, today) if (year, month) == (today.year, today.month) else end
            return f"{year:04d}-{month:02d}", start, end, cutoff
    last_day = calendar.monthrange(today.year, today.month)[1]
    start = date(today.year, today.month, 1)
    end = date(today.year, today.month, last_day)
    return f"{today.year:04d}-{today.month:02d}", start, end, today


async def _find_my_staff(
    session: AsyncSession, school_id: uuid.UUID, user_id: uuid.UUID
) -> Staff | None:
    return (
        await session.execute(
            select(Staff).where(Staff.school_id == school_id, Staff.user_id == user_id)
        )
    ).scalar_one_or_none()


async def _send_perf_alert(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    recipient_user_id: uuid.UUID | None,
    title: str,
    body: str,
) -> bool:
    if recipient_user_id is None:
        return False
    session.add(
        Notification(
            school_id=school_id,
            recipient_user_id=recipient_user_id,
            channel="in_app",
            category="performance_alert",
            title=title[:180],
            body=body,
            is_read=False,
        )
    )
    return True


def _serialize_behaviour(
    row: TeacherBehaviourRecord, staff_map: dict[uuid.UUID, Staff]
) -> dict[str, Any]:
    st = staff_map.get(row.staff_id)
    meta = BEHAVIOUR_CATEGORY_META.get(row.category, {})
    return {
        "id": str(row.id),
        "staff_id": str(row.staff_id),
        "staff_name": st.full_name if st else "Unknown",
        "employee_code": st.employee_code if st else "",
        "record_date": row.record_date.isoformat(),
        "category": row.category,
        "category_label": meta.get("label", row.category),
        "score_delta": float(row.score_delta),
        "reason": row.reason,
        "details": row.details,
        "notification_sent": row.notification_sent,
        "created_at": row.created_at.isoformat(),
    }


def _serialize_deadline(
    row: TeacherSyllabusDeadline,
    staff_map: dict[uuid.UUID, Staff],
    section_map: dict[uuid.UUID, Section],
    subject_map: dict[uuid.UUID, Subject],
    today: date,
) -> dict[str, Any]:
    st = staff_map.get(row.staff_id)
    sec = section_map.get(row.section_id) if row.section_id else None
    sub = subject_map.get(row.subject_id) if row.subject_id else None
    is_overdue = (not row.is_completed) and (row.deadline_date < today)
    return {
        "id": str(row.id),
        "staff_id": str(row.staff_id),
        "staff_name": st.full_name if st else "Unknown",
        "section_id": str(row.section_id) if row.section_id else None,
        "section_name": sec.name if sec else None,
        "subject_id": str(row.subject_id) if row.subject_id else None,
        "subject_name": sub.name if sub else None,
        "title": row.title,
        "deadline_date": row.deadline_date.isoformat(),
        "is_completed": row.is_completed,
        "is_overdue": is_overdue,
        "penalty": -1.0 if is_overdue else 0.0,
        "completed_at": row.completed_at.isoformat() if row.completed_at else None,
        "notes": row.notes,
        "change_request_status": row.change_request_status,
        "requested_action": row.requested_action,
        "requested_title": row.requested_title,
        "requested_deadline_date": (
            row.requested_deadline_date.isoformat() if row.requested_deadline_date else None
        ),
        "change_request_reason": row.change_request_reason,
        "created_at": row.created_at.isoformat(),
    }


@teacher_perf_router.get("/behaviour")
async def list_teacher_behaviour(
    month: str | None = Query(default=None),
    staff_id: uuid.UUID | None = Query(default=None),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school_id = _require_school_id(principal)
    month_key, start, end, _ = _parse_month(month)

    stmt = select(TeacherBehaviourRecord).where(
        TeacherBehaviourRecord.school_id == school_id,
        TeacherBehaviourRecord.record_date >= start,
        TeacherBehaviourRecord.record_date <= end,
    )
    if _is_admin(principal):
        if staff_id:
            stmt = stmt.where(TeacherBehaviourRecord.staff_id == staff_id)
    else:
        my_staff = await _find_my_staff(session, school_id, principal.user.id)
        if my_staff is None:
            return {"month": month_key, "items": []}
        stmt = stmt.where(TeacherBehaviourRecord.staff_id == my_staff.id)

    rows = (
        (
            await session.execute(
                stmt.order_by(
                    TeacherBehaviourRecord.record_date.desc(),
                    TeacherBehaviourRecord.created_at.desc(),
                )
            )
        )
        .scalars()
        .all()
    )
    s_ids = {r.staff_id for r in rows}
    staff_map: dict[uuid.UUID, Staff] = {}
    if s_ids:
        for st in (await session.execute(select(Staff).where(Staff.id.in_(s_ids)))).scalars().all():
            staff_map[st.id] = st
    return {
        "month": month_key,
        "categories": [
            {"key": k, "label": v["label"], "score_delta": float(v["score_delta"])}
            for k, v in BEHAVIOUR_CATEGORY_META.items()
        ],
        "items": [_serialize_behaviour(r, staff_map) for r in rows],
    }


@teacher_perf_router.post("/behaviour", status_code=status.HTTP_201_CREATED)
async def create_teacher_behaviour(
    payload: TeacherBehaviourCreateRequest,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    if not _is_admin(principal):
        raise AppError(
            status_code=403,
            error_type="admin-only",
            title="Admin Only",
            detail="Only School Admin can record teacher behaviour marks.",
        )
    school_id = _require_school_id(principal)
    meta = BEHAVIOUR_CATEGORY_META.get(payload.category)
    if meta is None:
        raise AppError(
            status_code=422,
            error_type="invalid-category",
            title="Invalid Category",
            detail="Unknown teacher behaviour category.",
        )
    staff = (
        await session.execute(
            select(Staff).where(Staff.school_id == school_id, Staff.id == payload.staff_id)
        )
    ).scalar_one_or_none()
    if staff is None:
        raise AppError(
            status_code=404,
            error_type="staff-not-found",
            title="Not Found",
            detail="Teacher/staff record not found.",
        )

    score_delta: Decimal = meta["score_delta"]
    sign = "+1" if score_delta > 0 else "-1"
    rec = TeacherBehaviourRecord(
        school_id=school_id,
        staff_id=staff.id,
        record_date=payload.record_date,
        category=payload.category,
        score_delta=score_delta,
        reason=payload.reason.strip(),
        details=payload.details.strip(),
        recorded_by_user_id=principal.user.id,
    )
    session.add(rec)
    await session.flush()

    body = (
        f"Score Change: {sign} ({meta['label']})\n"
        f"Date: {payload.record_date.isoformat()}\n"
        f"Reason: {rec.reason}" + (f"\nDetails: {rec.details}" if rec.details else "")
    )
    sent = await _send_perf_alert(
        session,
        school_id=school_id,
        recipient_user_id=staff.user_id,
        title=f"Performance Mark ({sign}): {meta['label']}",
        body=body,
    )
    rec.notification_sent = sent

    await record_audit_event(
        session,
        school_id=school_id,
        actor=principal.user,
        action="teacher_behaviour.recorded",
        resource_type="teacher_behaviour_record",
        resource_id=str(rec.id),
        after_state={
            "staff_id": str(staff.id),
            "category": rec.category,
            "score_delta": float(score_delta),
            "reason": rec.reason,
        },
    )
    await session.commit()
    return _serialize_behaviour(rec, {staff.id: staff})


@teacher_perf_router.delete("/behaviour/{record_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_teacher_behaviour(
    record_id: uuid.UUID,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> None:
    if not _is_admin(principal):
        raise AppError(
            status_code=403,
            error_type="admin-only",
            title="Admin Only",
            detail="Only School Admin can delete teacher behaviour records.",
        )
    school_id = _require_school_id(principal)
    rec = (
        await session.execute(
            select(TeacherBehaviourRecord).where(
                TeacherBehaviourRecord.school_id == school_id,
                TeacherBehaviourRecord.id == record_id,
            )
        )
    ).scalar_one_or_none()
    if rec is None:
        raise AppError(
            status_code=404, error_type="not-found", title="Not Found", detail="Record not found."
        )
    await session.delete(rec)
    await session.commit()


@teacher_perf_router.get("/deadlines")
async def list_syllabus_deadlines(
    month: str | None = Query(default=None),
    staff_id: uuid.UUID | None = Query(default=None),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school_id = _require_school_id(principal)
    month_key, start, end, _ = _parse_month(month)
    today = date.today()

    stmt = select(TeacherSyllabusDeadline).where(
        TeacherSyllabusDeadline.school_id == school_id,
        TeacherSyllabusDeadline.deadline_date >= start,
        TeacherSyllabusDeadline.deadline_date <= end,
    )
    if _is_admin(principal):
        if staff_id:
            stmt = stmt.where(TeacherSyllabusDeadline.staff_id == staff_id)
    else:
        my_staff = await _find_my_staff(session, school_id, principal.user.id)
        if my_staff is None:
            return {"month": month_key, "items": []}
        stmt = stmt.where(TeacherSyllabusDeadline.staff_id == my_staff.id)

    rows = (
        (await session.execute(stmt.order_by(TeacherSyllabusDeadline.deadline_date.asc())))
        .scalars()
        .all()
    )
    s_ids = {r.staff_id for r in rows}
    sec_ids = {r.section_id for r in rows if r.section_id}
    sub_ids = {r.subject_id for r in rows if r.subject_id}
    staff_map: dict[uuid.UUID, Staff] = {}
    section_map: dict[uuid.UUID, Section] = {}
    subject_map: dict[uuid.UUID, Subject] = {}
    if s_ids:
        for st in (await session.execute(select(Staff).where(Staff.id.in_(s_ids)))).scalars().all():
            staff_map[st.id] = st
    if sec_ids:
        for sec in (
            (await session.execute(select(Section).where(Section.id.in_(sec_ids)))).scalars().all()
        ):
            section_map[sec.id] = sec
    if sub_ids:
        for sub in (
            (await session.execute(select(Subject).where(Subject.id.in_(sub_ids)))).scalars().all()
        ):
            subject_map[sub.id] = sub

    return {
        "month": month_key,
        "items": [_serialize_deadline(r, staff_map, section_map, subject_map, today) for r in rows],
    }


@teacher_perf_router.post("/deadlines", status_code=status.HTTP_201_CREATED)
async def create_syllabus_deadline(
    payload: TeacherDeadlineCreateRequest,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school_id = _require_school_id(principal)
    my_staff = await _find_my_staff(session, school_id, principal.user.id)
    if my_staff is None or (
        payload.staff_id is not None and payload.staff_id != my_staff.id
    ):
        raise AppError(
            status_code=403,
            error_type="subject-teacher-only",
            title="Subject Teacher Only",
            detail="Syllabus completion deadlines can only be added by the subject teacher.",
        )
    staff = my_staff

    dl = TeacherSyllabusDeadline(
        school_id=school_id,
        staff_id=staff.id,
        section_id=payload.section_id,
        subject_id=payload.subject_id,
        title=payload.title.strip(),
        deadline_date=payload.deadline_date,
        notes=payload.notes.strip(),
    )
    session.add(dl)
    await session.flush()
    await session.commit()
    return _serialize_deadline(dl, {staff.id: staff}, {}, {}, date.today())


@teacher_perf_router.post("/deadlines/{deadline_id}/complete")
async def toggle_syllabus_deadline_complete(
    deadline_id: uuid.UUID,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school_id = _require_school_id(principal)
    dl = (
        await session.execute(
            select(TeacherSyllabusDeadline).where(
                TeacherSyllabusDeadline.school_id == school_id,
                TeacherSyllabusDeadline.id == deadline_id,
            )
        )
    ).scalar_one_or_none()
    if dl is None:
        raise AppError(
            status_code=404, error_type="not-found", title="Not Found", detail="Deadline not found."
        )
    if not _is_admin(principal):
        my_staff = await _find_my_staff(session, school_id, principal.user.id)
        if my_staff is None or dl.staff_id != my_staff.id:
            raise AppError(
                status_code=403,
                error_type="forbidden",
                title="Forbidden",
                detail="Not your deadline.",
            )
    dl.is_completed = not dl.is_completed
    dl.completed_at = datetime.now(UTC) if dl.is_completed else None
    await session.commit()
    st = (await session.execute(select(Staff).where(Staff.id == dl.staff_id))).scalar_one_or_none()
    return _serialize_deadline(dl, {st.id: st} if st else {}, {}, {}, date.today())


@teacher_perf_router.delete("/deadlines/{deadline_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_syllabus_deadline(
    deadline_id: uuid.UUID,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> None:
    school_id = _require_school_id(principal)
    dl = (
        await session.execute(
            select(TeacherSyllabusDeadline).where(
                TeacherSyllabusDeadline.school_id == school_id,
                TeacherSyllabusDeadline.id == deadline_id,
            )
        )
    ).scalar_one_or_none()
    if dl is None:
        raise AppError(
            status_code=404, error_type="not-found", title="Not Found", detail="Deadline not found."
        )
    if not _is_admin(principal):
        raise AppError(
            status_code=403,
            error_type="admin-approval-required",
            title="Admin Permission Required",
            detail=(
                "Once created, a syllabus deadline cannot be deleted directly. "
                "Please submit a Change Request for Admin approval."
            ),
        )
    await session.delete(dl)
    await session.commit()


@teacher_perf_router.post("/deadlines/{deadline_id}/request-change")
async def request_syllabus_deadline_change(
    deadline_id: uuid.UUID,
    payload: DeadlineChangeRequestPayload,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Teacher requests Admin permission to change or delete an already-created deadline."""
    school_id = _require_school_id(principal)
    my_staff = await _find_my_staff(session, school_id, principal.user.id)
    dl = (
        await session.execute(
            select(TeacherSyllabusDeadline).where(
                TeacherSyllabusDeadline.school_id == school_id,
                TeacherSyllabusDeadline.id == deadline_id,
            )
        )
    ).scalar_one_or_none()
    if dl is None:
        raise AppError(
            status_code=404, error_type="not-found", title="Not Found", detail="Deadline not found."
        )
    if my_staff is None or dl.staff_id != my_staff.id:
        raise AppError(
            status_code=403,
            error_type="subject-teacher-only",
            title="Subject Teacher Only",
            detail="Only the owning teacher can request a change to this deadline.",
        )
    if payload.action == "edit" and not (
        (payload.requested_title and payload.requested_title.strip())
        or payload.requested_deadline_date is not None
    ):
        raise AppError(
            status_code=422,
            error_type="missing-requested-change",
            title="No Change Specified",
            detail="Provide a new title or deadline date to request an edit.",
        )

    dl.change_request_status = "pending"
    dl.requested_action = payload.action
    dl.requested_title = (
        payload.requested_title.strip()
        if payload.action == "edit" and payload.requested_title
        else None
    )
    dl.requested_deadline_date = (
        payload.requested_deadline_date if payload.action == "edit" else None
    )
    dl.change_request_reason = payload.reason.strip()
    await session.flush()

    await record_audit_event(
        session,
        school_id=school_id,
        actor=principal.user,
        action="syllabus_deadline.change_requested",
        resource_type="teacher_syllabus_deadline",
        resource_id=str(dl.id),
        after_state={
            "action": payload.action,
            "requested_title": dl.requested_title,
            "requested_deadline_date": (
                dl.requested_deadline_date.isoformat() if dl.requested_deadline_date else None
            ),
            "reason": dl.change_request_reason,
        },
    )
    await session.commit()
    return _serialize_deadline(dl, {my_staff.id: my_staff}, {}, {}, date.today())


@teacher_perf_router.post("/deadlines/{deadline_id}/review-change")
async def review_syllabus_deadline_change(
    deadline_id: uuid.UUID,
    payload: DeadlineChangeReviewPayload,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Admin approves or rejects a teacher's request to edit or delete a deadline."""
    if not _is_admin(principal):
        raise AppError(
            status_code=403,
            error_type="admin-only",
            title="Admin Only",
            detail="Only School Admin can approve or reject syllabus deadline changes.",
        )
    school_id = _require_school_id(principal)
    dl = (
        await session.execute(
            select(TeacherSyllabusDeadline).where(
                TeacherSyllabusDeadline.school_id == school_id,
                TeacherSyllabusDeadline.id == deadline_id,
            )
        )
    ).scalar_one_or_none()
    if dl is None:
        raise AppError(
            status_code=404, error_type="not-found", title="Not Found", detail="Deadline not found."
        )
    if dl.change_request_status != "pending":
        raise AppError(
            status_code=409,
            error_type="no-pending-request",
            title="No Pending Request",
            detail="There is no pending change request for this deadline.",
        )

    st = (await session.execute(select(Staff).where(Staff.id == dl.staff_id))).scalar_one_or_none()
    action = dl.requested_action or "edit"
    old_title = dl.title
    old_date = dl.deadline_date.isoformat()

    if payload.decision == "approve":
        if action == "delete":
            await _send_perf_alert(
                session,
                school_id=school_id,
                recipient_user_id=st.user_id if st else None,
                title="Syllabus Deadline Change Approved (Deleted)",
                body=f"Admin approved deleting syllabus deadline '{old_title}' (due {old_date}).",
            )
            await record_audit_event(
                session,
                school_id=school_id,
                actor=principal.user,
                action="syllabus_deadline.change_approved_delete",
                resource_type="teacher_syllabus_deadline",
                resource_id=str(dl.id),
                after_state={"deleted_title": old_title, "admin_note": payload.admin_note},
            )
            await session.delete(dl)
            await session.commit()
            return {"status": "deleted", "id": str(deadline_id)}

        if dl.requested_title:
            dl.title = dl.requested_title
        if dl.requested_deadline_date is not None:
            dl.deadline_date = dl.requested_deadline_date
        dl.change_request_status = "approved"
        dl.requested_action = None
        dl.requested_title = None
        dl.requested_deadline_date = None
        await _send_perf_alert(
            session,
            school_id=school_id,
            recipient_user_id=st.user_id if st else None,
            title="Syllabus Deadline Change Approved",
            body=(
                f"Admin approved your deadline change for '{dl.title}' "
                f"(new deadline: {dl.deadline_date.isoformat()})."
            ),
        )
        await record_audit_event(
            session,
            school_id=school_id,
            actor=principal.user,
            action="syllabus_deadline.change_approved_edit",
            resource_type="teacher_syllabus_deadline",
            resource_id=str(dl.id),
            after_state={
                "old_title": old_title,
                "new_title": dl.title,
                "old_date": old_date,
                "new_date": dl.deadline_date.isoformat(),
            },
        )
        await session.commit()
        return _serialize_deadline(dl, {st.id: st} if st else {}, {}, {}, date.today())

    dl.change_request_status = "rejected"
    dl.requested_action = None
    dl.requested_title = None
    dl.requested_deadline_date = None
    await _send_perf_alert(
        session,
        school_id=school_id,
        recipient_user_id=st.user_id if st else None,
        title="Syllabus Deadline Change Declined",
        body=(
            f"Admin declined your change request for '{dl.title}' (due {old_date})."
            + (f"\nNote: {payload.admin_note}" if payload.admin_note.strip() else "")
        ),
    )
    await record_audit_event(
        session,
        school_id=school_id,
        actor=principal.user,
        action="syllabus_deadline.change_rejected",
        resource_type="teacher_syllabus_deadline",
        resource_id=str(dl.id),
        after_state={"admin_note": payload.admin_note},
    )
    await session.commit()
    return _serialize_deadline(dl, {st.id: st} if st else {}, {}, {}, date.today())


@teacher_perf_router.get("/leaderboard")
async def get_teacher_leaderboard(
    month: str | None = Query(default=None),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school_id = _require_school_id(principal)
    month_key, start, end, cutoff = _parse_month(month)
    today = date.today()

    # Prefer active teaching staff joined with Teacher; fall back to all active staff if none
    teacher_rows = (
        (
            await session.execute(
                select(Staff)
                .join(Teacher, Teacher.staff_id == Staff.id)
                .where(Staff.school_id == school_id, Staff.employment_status == "active")
                .order_by(Staff.full_name.asc())
            )
        )
        .scalars()
        .all()
    )
    if not teacher_rows:
        teacher_rows = (
            (
                await session.execute(
                    select(Staff)
                    .where(Staff.school_id == school_id, Staff.employment_status == "active")
                    .order_by(Staff.full_name.asc())
                )
            )
            .scalars()
            .all()
        )

    staff_ids = [s.id for s in teacher_rows]
    staff_map = {s.id: s for s in teacher_rows}

    # Fetch attendance, behaviour, and deadlines for the month
    att_rows = (
        (
            await session.execute(
                select(StaffAttendanceRecord).where(
                    StaffAttendanceRecord.school_id == school_id,
                    StaffAttendanceRecord.attendance_date >= start,
                    StaffAttendanceRecord.attendance_date <= cutoff,
                )
            )
        )
        .scalars()
        .all()
        if staff_ids
        else []
    )
    beh_rows = (
        (
            await session.execute(
                select(TeacherBehaviourRecord).where(
                    TeacherBehaviourRecord.school_id == school_id,
                    TeacherBehaviourRecord.record_date >= start,
                    TeacherBehaviourRecord.record_date <= cutoff,
                )
            )
        )
        .scalars()
        .all()
        if staff_ids
        else []
    )
    dl_rows = (
        (
            await session.execute(
                select(TeacherSyllabusDeadline).where(
                    TeacherSyllabusDeadline.school_id == school_id,
                    TeacherSyllabusDeadline.deadline_date >= start,
                    TeacherSyllabusDeadline.deadline_date <= cutoff,
                )
            )
        )
        .scalars()
        .all()
        if staff_ids
        else []
    )
    complaint_rows = (
        (
            await session.execute(
                select(Complaint).where(
                    Complaint.school_id == school_id,
                    Complaint.status == "closed",
                    Complaint.deadline_date.is_not(None),
                    Complaint.resolution_date.is_not(None),
                    Complaint.resolution_date >= start,
                    Complaint.resolution_date <= cutoff,
                )
            )
        )
        .scalars()
        .all()
        if staff_ids
        else []
    )

    # Fire deduplicated alerts for newly overdue syllabus deadlines
    alerts_dirty = False
    for dl in dl_rows:
        if (not dl.is_completed) and (dl.deadline_date < today) and (not dl.penalty_alert_sent):
            st = staff_map.get(dl.staff_id)
            sent = await _send_perf_alert(
                session,
                school_id=school_id,
                recipient_user_id=st.user_id if st else None,
                title="Performance Mark (-1): Syllabus Deadline Missed",
                body=(
                    f"Score Change: -1 (Syllabus Deadline Missed)\n"
                    f"Target: {dl.title}\n"
                    f"Deadline Date: {dl.deadline_date.isoformat()}\n"
                    f"Please complete this syllabus milestone and mark it done."
                ),
            )
            if sent:
                dl.penalty_alert_sent = True
                alerts_dirty = True
    if alerts_dirty:
        await session.commit()

    att_by_staff: dict[uuid.UUID, list[StaffAttendanceRecord]] = {sid: [] for sid in staff_ids}
    for r in att_rows:
        if r.staff_id in att_by_staff:
            att_by_staff[r.staff_id].append(r)

    beh_by_staff: dict[uuid.UUID, list[TeacherBehaviourRecord]] = {sid: [] for sid in staff_ids}
    for r in beh_rows:
        if r.staff_id in beh_by_staff:
            beh_by_staff[r.staff_id].append(r)

    dl_by_staff: dict[uuid.UUID, list[TeacherSyllabusDeadline]] = {sid: [] for sid in staff_ids}
    for r in dl_rows:
        if r.staff_id in dl_by_staff:
            dl_by_staff[r.staff_id].append(r)

    def _leave_score(lv: float, *, is_month_completed: bool = False) -> float:
        del is_month_completed
        if lv == 0.0:
            return 1.0
        chargeable = max(0.0, lv - CL_ALLOWANCE_PER_MONTH)
        return round(-chargeable * 0.5, 2)

    is_month_completed = end < today
    my_staff = await _find_my_staff(session, school_id, principal.user.id)
    leaderboard: list[dict[str, Any]] = []

    for st in teacher_rows:
        s_att = att_by_staff.get(st.id, [])
        s_beh = beh_by_staff.get(st.id, [])
        s_dl = dl_by_staff.get(st.id, [])
        st_name_lc = st.full_name.strip().lower()
        s_complaints_on_time = [
            c
            for c in complaint_rows
            if c.resolution_date is not None
            and c.deadline_date is not None
            and c.resolution_date <= c.deadline_date
            and (
                (st.user_id is not None and c.assigned_to_user_id == st.user_id)
                or (c.assigned_to_name or "").strip().lower() == st_name_lc
            )
        ]

        leaves = 0.0
        daily_leave_events: dict[date, float] = {}
        for a in s_att:
            if a.status in {"absent", "on_leave"}:
                leaves += 1.0
                daily_leave_events[a.attendance_date] = (
                    daily_leave_events.get(a.attendance_date, 0.0) + 1.0
                )
            elif a.status == "half_day":
                leaves += 0.5
                daily_leave_events[a.attendance_date] = (
                    daily_leave_events.get(a.attendance_date, 0.0) + 0.5
                )

        chargeable_leaves = max(0.0, leaves - CL_ALLOWANCE_PER_MONTH)
        leave_score = _leave_score(leaves, is_month_completed=is_month_completed)

        missed_dls = [d for d in s_dl if (not d.is_completed) and (d.deadline_date < today)]
        syllabus_score = round(-float(len(missed_dls)), 2)

        complaint_score = round(float(len(s_complaints_on_time)), 2)

        uniform_score = round(
            sum(float(b.score_delta) for b in s_beh if b.category == "uniform_incomplete"), 2
        )
        english_score = round(
            sum(float(b.score_delta) for b in s_beh if b.category == "english_speaking"), 2
        )
        misbehaviour_score = round(
            sum(float(b.score_delta) for b in s_beh if b.category == "misbehaviour"), 2
        )
        exceptional_score = round(
            sum(float(b.score_delta) for b in s_beh if b.category == "exceptional_performance"), 2
        )
        behaviour_score = round(
            uniform_score + english_score + misbehaviour_score + exceptional_score, 2
        )
        total_score = round(leave_score + syllabus_score + behaviour_score + complaint_score, 2)

        # Build daily cumulative number-line progression from Day 1 -> cutoff
        progression: list[dict[str, Any]] = []
        running_leaves = 0.0
        prev_leave_score = 1.0
        running_score = 1.0
        beh_by_date: dict[date, float] = {}
        for b in s_beh:
            beh_by_date[b.record_date] = beh_by_date.get(b.record_date, 0.0) + float(b.score_delta)
        dl_by_date: dict[date, float] = {}
        for d in missed_dls:
            dl_by_date[d.deadline_date] = dl_by_date.get(d.deadline_date, 0.0) - 1.0
        cmp_by_date: dict[date, float] = {}
        for c in s_complaints_on_time:
            if c.resolution_date is not None:
                cmp_by_date[c.resolution_date] = cmp_by_date.get(c.resolution_date, 0.0) + 1.0

        day_cursor = start
        from datetime import timedelta

        while day_cursor <= cutoff:
            day_delta = (
                beh_by_date.get(day_cursor, 0.0)
                + dl_by_date.get(day_cursor, 0.0)
                + cmp_by_date.get(day_cursor, 0.0)
            )
            if day_cursor in daily_leave_events:
                running_leaves += daily_leave_events[day_cursor]
                new_lv_score = _leave_score(running_leaves)
                day_delta += new_lv_score - prev_leave_score
                prev_leave_score = new_lv_score
            running_score = round(running_score + day_delta, 2)
            progression.append(
                {
                    "date": day_cursor.isoformat(),
                    "day": day_cursor.day,
                    "delta": round(day_delta, 2),
                    "score": running_score,
                }
            )
            day_cursor += timedelta(days=1)

        leaderboard.append(
            {
                "staff_id": str(st.id),
                "staff_name": st.full_name,
                "employee_code": st.employee_code,
                "designation": st.designation,
                "is_me": bool(my_staff and my_staff.id == st.id),
                "leaves_count": leaves,
                "cl_allowance": CL_ALLOWANCE_PER_MONTH,
                "chargeable_leaves": chargeable_leaves,
                "leave_score": leave_score,
                "missed_deadlines_count": len(missed_dls),
                "total_deadlines_count": len(s_dl),
                "syllabus_score": syllabus_score,
                "complaints_resolved_on_time": len(s_complaints_on_time),
                "complaint_score": complaint_score,
                "uniform_score": uniform_score,
                "english_score": english_score,
                "misbehaviour_score": misbehaviour_score,
                "exceptional_score": exceptional_score,
                "behaviour_score": behaviour_score,
                "total_score": total_score,
                "progression": progression,
            }
        )

    leaderboard.sort(key=lambda x: (-x["total_score"], x["staff_name"].lower()))
    for idx, row in enumerate(leaderboard, start=1):
        row["rank"] = idx

    return {
        "month": month_key,
        "period_start": start.isoformat(),
        "period_end": cutoff.isoformat(),
        "cl_allowance": CL_ALLOWANCE_PER_MONTH,
        "is_current_month": (start.year, start.month) == (today.year, today.month),
        "leaderboard": leaderboard,
        "my_staff_id": str(my_staff.id) if my_staff else None,
    }


MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


@teacher_perf_router.get("/yearly")
async def get_teacher_yearly_trend(
    year: int | None = Query(default=None),
    staff_id: uuid.UUID | None = Query(default=None),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return month-by-month score trend (Jan -> current month) for a single teacher."""
    school_id = _require_school_id(principal)
    today = date.today()
    target_year = year or today.year
    max_month = today.month if target_year == today.year else 12
    year_start = date(target_year, 1, 1)
    year_end = (
        today if target_year == today.year else date(target_year, 12, 31)
    )

    staff: Staff | None = None
    if staff_id is not None:
        staff = (
            await session.execute(
                select(Staff).where(Staff.school_id == school_id, Staff.id == staff_id)
            )
        ).scalar_one_or_none()
    if staff is None:
        staff = await _find_my_staff(session, school_id, principal.user.id)
    if staff is None and _is_admin(principal):
        staff = (
            (
                await session.execute(
                    select(Staff)
                    .where(Staff.school_id == school_id, Staff.employment_status == "active")
                    .order_by(Staff.full_name.asc())
                    .limit(1)
                )
            )
            .scalars()
            .first()
        )
    if staff is None:
        return {"year": target_year, "staff_id": None, "staff_name": "", "trend": "flat", "months": []}

    # Fetch whole year records in 4 fast queries
    att_rows = (
        (
            await session.execute(
                select(StaffAttendanceRecord).where(
                    StaffAttendanceRecord.school_id == school_id,
                    StaffAttendanceRecord.staff_id == staff.id,
                    StaffAttendanceRecord.attendance_date >= year_start,
                    StaffAttendanceRecord.attendance_date <= year_end,
                )
            )
        )
        .scalars()
        .all()
    )
    beh_rows = (
        (
            await session.execute(
                select(TeacherBehaviourRecord).where(
                    TeacherBehaviourRecord.school_id == school_id,
                    TeacherBehaviourRecord.staff_id == staff.id,
                    TeacherBehaviourRecord.record_date >= year_start,
                    TeacherBehaviourRecord.record_date <= year_end,
                )
            )
        )
        .scalars()
        .all()
    )
    dl_rows = (
        (
            await session.execute(
                select(TeacherSyllabusDeadline).where(
                    TeacherSyllabusDeadline.school_id == school_id,
                    TeacherSyllabusDeadline.staff_id == staff.id,
                    TeacherSyllabusDeadline.deadline_date >= year_start,
                    TeacherSyllabusDeadline.deadline_date <= year_end,
                )
            )
        )
        .scalars()
        .all()
    )
    cmp_rows = (
        (
            await session.execute(
                select(Complaint).where(
                    Complaint.school_id == school_id,
                    Complaint.status == "closed",
                    Complaint.deadline_date.is_not(None),
                    Complaint.resolution_date.is_not(None),
                    Complaint.resolution_date >= year_start,
                    Complaint.resolution_date <= year_end,
                )
            )
        )
        .scalars()
        .all()
    )
    st_name_lc = staff.full_name.strip().lower()
    on_time_cmps = [
        c
        for c in cmp_rows
        if c.resolution_date is not None
        and c.deadline_date is not None
        and c.resolution_date <= c.deadline_date
        and (
            (staff.user_id is not None and c.assigned_to_user_id == staff.user_id)
            or (c.assigned_to_name or "").strip().lower() == st_name_lc
        )
    ]

    months: list[dict[str, Any]] = []
    for m in range(1, max_month + 1):
        leaves = 0.0
        for a in att_rows:
            if a.attendance_date.month != m:
                continue
            if a.status in {"absent", "on_leave"}:
                leaves += 1.0
            elif a.status == "half_day":
                leaves += 0.5
        leave_score = (
            1.0 if leaves == 0.0 else round(-max(0.0, leaves - CL_ALLOWANCE_PER_MONTH) * 0.5, 2)
        )
        missed_dls = sum(
            1
            for d in dl_rows
            if d.deadline_date.month == m and (not d.is_completed) and (d.deadline_date < today)
        )
        syllabus_score = round(-float(missed_dls), 2)
        behaviour_score = round(
            sum(float(b.score_delta) for b in beh_rows if b.record_date.month == m), 2
        )
        complaint_score = round(
            float(
                sum(
                    1
                    for c in on_time_cmps
                    if c.resolution_date is not None and c.resolution_date.month == m
                )
            ),
            2,
        )
        total_score = round(leave_score + syllabus_score + behaviour_score + complaint_score, 2)
        months.append(
            {
                "month": f"{target_year:04d}-{m:02d}",
                "month_num": m,
                "label": MONTH_LABELS[m - 1],
                "leaves_count": leaves,
                "leave_score": leave_score,
                "syllabus_score": syllabus_score,
                "behaviour_score": behaviour_score,
                "complaint_score": complaint_score,
                "total_score": total_score,
            }
        )

    trend = "flat"
    if len(months) >= 2:
        diff = months[-1]["total_score"] - months[-2]["total_score"]
        if diff > 0:
            trend = "increasing"
        elif diff < 0:
            trend = "decreasing"

    return {
        "year": target_year,
        "staff_id": str(staff.id),
        "staff_name": staff.full_name,
        "employee_code": staff.employee_code,
        "trend": trend,
        "yearly_total": round(sum(m["total_score"] for m in months), 2),
        "months": months,
    }
