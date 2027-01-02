from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Any, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.exceptions import AppError
from app.modules.academics.models import Enrollment, Staff, Student
from app.modules.academics.scopes import (
    assert_can_access_section,
    assert_can_access_student,
)
from app.modules.attendance.models import StaffAttendanceRecord, StudentAttendanceRecord
from app.modules.attendance.schemas import (
    AttendanceConflictItem,
    AttendanceDraftResponse,
    AttendanceRecordItem,
    AttendanceTodayResponse,
    MarkStaffAttendanceRequest,
    MarkStudentAttendanceRequest,
    OfflineAttendanceSyncRequest,
    OfflineAttendanceSyncResponse,
    StaffAttendanceItem,
    StudentAttendanceSummaryResponse,
)
from app.modules.audit.service import record_audit_event
from app.modules.auth.dependencies import AuthPrincipal, get_current_principal
from app.modules.rbac.evaluator import EffectiveAccess, require_permission
from app.modules.tenancy.models import School

router = APIRouter(prefix="/attendance", tags=["Comprehensive Attendance (Students & Staff)"])


def _require_school(principal: AuthPrincipal) -> uuid.UUID:
    if principal.school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="School Context Required",
            detail="Attendance requires a school-scoped user.",
        )
    return principal.school_id


async def _get_school_today(session: AsyncSession, school_id: uuid.UUID) -> tuple[date, str]:
    tz_name = (
        await session.execute(select(School.timezone).where(School.id == school_id))
    ).scalar_one_or_none() or "Asia/Kolkata"
    try:
        tz = ZoneInfo(tz_name)
    except ZoneInfoNotFoundError:
        tz_name = "Asia/Kolkata"
        tz = ZoneInfo(tz_name)
    return datetime.now(tz).date(), tz_name


@router.get("/today", response_model=AttendanceTodayResponse)
async def get_attendance_today(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> AttendanceTodayResponse:
    """Return the school's authoritative current date for locked daily attendance registers."""
    school_id = _require_school(principal)
    today_date, tz_name = await _get_school_today(session, school_id)
    return AttendanceTodayResponse(today=today_date, timezone=tz_name)


async def _find_existing_student_attendance(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    student_id: uuid.UUID,
    attendance_date: date,
    class_subject_id: uuid.UUID | None,
) -> StudentAttendanceRecord | None:
    stmt = select(StudentAttendanceRecord).where(
        StudentAttendanceRecord.school_id == school_id,
        StudentAttendanceRecord.student_id == student_id,
        StudentAttendanceRecord.attendance_date == attendance_date,
    )
    if class_subject_id is None:
        stmt = stmt.where(StudentAttendanceRecord.class_subject_id.is_(None))
    else:
        stmt = stmt.where(StudentAttendanceRecord.class_subject_id == class_subject_id)
    return (await session.execute(stmt)).scalar_one_or_none()


@router.post("/students/mark", response_model=list[AttendanceRecordItem])
async def mark_student_attendance(
    payload: MarkStudentAttendanceRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("attendance.student.mark")
    ),
    session: AsyncSession = Depends(get_db),
) -> list[AttendanceRecordItem]:
    """Mark daily homeroom or period-wise student attendance (strictly current-date & immutable)."""
    principal, access = auth
    school_id = _require_school(principal)
    await assert_can_access_section(
        session,
        principal,
        access,
        payload.section_id,
        class_subject_id=payload.class_subject_id,
        allow_all_teachers=True,
    )

    today_date, tz_name = await _get_school_today(session, school_id)
    target_date = payload.attendance_date or today_date
    if target_date != today_date:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="Attendance Date Locked",
            detail=(
                f"Attendance can only be submitted for the current date "
                f"({today_date.isoformat()}, {tz_name}). Past or future dates are not allowed."
            ),
        )

    student_ids = [e.student_id for e in payload.entries]
    lock_stmt = select(StudentAttendanceRecord.id).where(
        StudentAttendanceRecord.school_id == school_id,
        StudentAttendanceRecord.attendance_date == today_date,
        (
            (StudentAttendanceRecord.section_id == payload.section_id)
            | (StudentAttendanceRecord.student_id.in_(student_ids))
        ),
    )
    if payload.class_subject_id is None:
        lock_stmt = lock_stmt.where(StudentAttendanceRecord.class_subject_id.is_(None))
    else:
        lock_stmt = lock_stmt.where(
            StudentAttendanceRecord.class_subject_id == payload.class_subject_id
        )
    already_submitted = (await session.execute(lock_stmt.limit(1))).scalar_one_or_none()
    if already_submitted is not None:
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            title="Attendance Already Submitted",
            detail=(
                f"Attendance for {today_date.isoformat()} has already been submitted and locked. "
                "Submitted attendance cannot be modified."
            ),
        )

    students_map = {
        s.id: s
        for s in (
            await session.execute(
                select(Student).where(Student.school_id == school_id, Student.id.in_(student_ids))
            )
        )
        .scalars()
        .all()
    }

    results: list[AttendanceRecordItem] = []
    saved_pairs: list[tuple[StudentAttendanceRecord, Student]] = []
    for entry in payload.entries:
        st = students_map.get(entry.student_id)
        if st is None:
            raise AppError(
                status_code=404,
                title="Student Not Found",
                detail=f"Student {entry.student_id} not found in this school.",
            )

        rec = StudentAttendanceRecord(
            school_id=school_id,
            academic_session_id=payload.academic_session_id,
            section_id=payload.section_id,
            student_id=entry.student_id,
            class_subject_id=payload.class_subject_id,
            attendance_date=today_date,
            status=entry.status,
            remarks=entry.remarks,
            homework_completed=entry.homework_completed,
            book_completed=entry.book_completed,
            uniform_proper=entry.uniform_proper,
            uniform_remark=entry.uniform_remark,
            marked_by_user_id=principal.user.id,
            sync_version=1,
        )
        session.add(rec)
        await session.flush()
        await session.refresh(rec)
        saved_pairs.append((rec, st))
        results.append(
            AttendanceRecordItem(
                id=rec.id,
                student_id=rec.student_id,
                student_name=st.full_name,
                admission_no=st.admission_no,
                section_id=rec.section_id,
                class_subject_id=rec.class_subject_id,
                attendance_date=rec.attendance_date,
                status=rec.status,
                remarks=rec.remarks,
                homework_completed=rec.homework_completed,
                book_completed=rec.book_completed,
                uniform_proper=rec.uniform_proper,
                uniform_remark=rec.uniform_remark,
                sync_version=rec.sync_version,
                updated_at=rec.updated_at,
            )
        )

    await record_audit_event(
        session,
        actor=principal.user,
        action="attendance.student.mark",
        resource_type="section_attendance",
        resource_id=payload.section_id,
        school_id=school_id,
        after_state={
            "date": today_date.isoformat(),
            "count": len(results),
            "locked": True,
        },
        request=request,
    )

    # Clear any saved draft for this section/date once final attendance is locked
    try:
        from sqlalchemy.orm.attributes import flag_modified

        from app.modules.tenancy.models import SchoolSettings

        settings_obj = (
            await session.execute(
                select(SchoolSettings).where(SchoolSettings.school_id == school_id)
            )
        ).scalar_one_or_none()
        if settings_obj and isinstance(settings_obj.notification_defaults, dict):
            drafts = settings_obj.notification_defaults.get("attendance_drafts")
            draft_key = f"{payload.section_id}:{today_date.isoformat()}"
            if isinstance(drafts, dict) and draft_key in drafts:
                drafts.pop(draft_key, None)
                flag_modified(settings_obj, "notification_defaults")
                await session.flush()
    except Exception:
        pass

    # Dispatch WhatsApp alerts for Absent, Half Day, Incomplete HW/Book, or Improper Uniform/Hygiene
    try:
        from app.modules.academics.homework_whatsapp import (
            dispatch_student_daily_attendance_whatsapp,
        )

        await dispatch_student_daily_attendance_whatsapp(
            session,
            school_id=school_id,
            section_id=payload.section_id,
            attendance_date=today_date,
            entries_with_students=saved_pairs,
        )
    except Exception:
        pass

    return results


@router.get("/students/draft", response_model=AttendanceDraftResponse)
async def get_student_attendance_draft(
    section_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("attendance.student.mark")
    ),
    session: AsyncSession = Depends(get_db),
) -> AttendanceDraftResponse:
    """Fetch the editable morning attendance draft for today (before Final Submit & Lock)."""
    from app.modules.tenancy.models import SchoolSettings

    principal, access = auth
    school_id = _require_school(principal)
    await assert_can_access_section(
        session, principal, access, section_id, allow_all_teachers=True
    )
    today_date, _ = await _get_school_today(session, school_id)

    settings_obj = (
        await session.execute(
            select(SchoolSettings).where(SchoolSettings.school_id == school_id)
        )
    ).scalar_one_or_none()
    notif = settings_obj.notification_defaults if settings_obj else None
    drafts = notif.get("attendance_drafts") if isinstance(notif, dict) else None
    draft_key = f"{section_id}:{today_date.isoformat()}"
    saved = drafts.get(draft_key) if isinstance(drafts, dict) else None
    if not isinstance(saved, dict):
        return AttendanceDraftResponse(
            section_id=section_id,
            attendance_date=today_date,
            entries=[],
        )
    return AttendanceDraftResponse(
        section_id=section_id,
        attendance_date=today_date,
        saved_at=saved.get("saved_at"),
        saved_by_name=saved.get("saved_by_name"),
        entries=saved.get("entries") or [],
    )


@router.post("/students/draft", response_model=AttendanceDraftResponse)
async def save_student_attendance_draft(
    payload: MarkStudentAttendanceRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("attendance.student.mark")
    ),
    session: AsyncSession = Depends(get_db),
) -> AttendanceDraftResponse:
    """Save or update today's editable attendance draft without locking or sending WhatsApp."""
    from datetime import UTC, datetime

    from sqlalchemy.orm.attributes import flag_modified

    from app.modules.tenancy.models import SchoolSettings

    principal, access = auth
    school_id = _require_school(principal)
    await assert_can_access_section(
        session, principal, access, payload.section_id, allow_all_teachers=True
    )
    today_date, tz_name = await _get_school_today(session, school_id)

    target_date = payload.attendance_date or today_date
    if target_date != today_date:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="Attendance Date Locked",
            detail=(
                f"Draft attendance can only be saved for today "
                f"({today_date.isoformat()}, {tz_name})."
            ),
        )

    # Disallow editing draft if final attendance is already locked
    already_submitted = (
        await session.execute(
            select(StudentAttendanceRecord.id)
            .where(
                StudentAttendanceRecord.school_id == school_id,
                StudentAttendanceRecord.section_id == payload.section_id,
                StudentAttendanceRecord.attendance_date == today_date,
                StudentAttendanceRecord.class_subject_id.is_(None),
            )
            .limit(1)
        )
    ).scalar_one_or_none()
    if already_submitted is not None:
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            title="Attendance Already Submitted",
            detail=(
                f"Final attendance for {today_date.isoformat()} "
                "is already submitted and locked."
            ),
        )

    settings_obj = (
        await session.execute(
            select(SchoolSettings).where(SchoolSettings.school_id == school_id)
        )
    ).scalar_one_or_none()
    if settings_obj is None:
        settings_obj = SchoolSettings(school_id=school_id, notification_defaults={})
        session.add(settings_obj)
        await session.flush()

    notif = dict(settings_obj.notification_defaults or {})
    drafts = dict(notif.get("attendance_drafts") or {})
    # Prune stale drafts older than 2 days so settings JSON stays compact
    today_iso = today_date.isoformat()
    drafts = {
        k: v
        for k, v in drafts.items()
        if isinstance(k, str) and ":" in k and k.rsplit(":", 1)[1] >= today_iso
    }

    now_iso = datetime.now(UTC).isoformat()
    saved_by = getattr(principal.user, "full_name", None) or getattr(principal.user, "email", "")
    serialized_entries = [e.model_dump(mode="json") for e in payload.entries]
    draft_key = f"{payload.section_id}:{today_iso}"
    drafts[draft_key] = {
        "saved_at": now_iso,
        "saved_by_name": saved_by,
        "entries": serialized_entries,
    }
    notif["attendance_drafts"] = drafts
    settings_obj.notification_defaults = notif
    flag_modified(settings_obj, "notification_defaults")
    await session.flush()

    return AttendanceDraftResponse(
        section_id=payload.section_id,
        attendance_date=today_date,
        saved_at=now_iso,
        saved_by_name=saved_by,
        entries=payload.entries,
    )


class AttendanceCorrectionRequest(BaseModel):
    record_id: uuid.UUID
    status: Literal["present", "absent", "late", "excused", "half_day"] | None = None
    remarks: str | None = Field(default=None, max_length=500)
    homework_completed: bool | None = None
    book_completed: bool | None = None
    uniform_proper: bool | None = None
    uniform_remark: str | None = Field(default=None, max_length=255)
    reason: str = Field(min_length=3, max_length=300)


@router.post("/students/correction-request")
async def request_attendance_correction(
    payload: AttendanceCorrectionRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("attendance.student.mark")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Request an edit to a locked attendance record (applied immediately for Admins)."""
    from app.modules.approvals.service import create_approval_request, is_admin_approver

    principal, access = auth
    school_id = _require_school(principal)
    rec = (
        await session.execute(
            select(StudentAttendanceRecord).where(
                StudentAttendanceRecord.school_id == school_id,
                StudentAttendanceRecord.id == payload.record_id,
            )
        )
    ).scalar_one_or_none()
    if rec is None:
        raise AppError(status_code=404, title="Not Found", detail="Attendance record not found.")

    await assert_can_access_section(
        session, principal, access, rec.section_id, class_subject_id=rec.class_subject_id
    )
    st_name = (
        await session.execute(select(Student.full_name).where(Student.id == rec.student_id))
    ).scalar_one_or_none() or "Student"

    if is_admin_approver(principal.user):
        if payload.status is not None:
            rec.status = payload.status
        if payload.remarks is not None:
            rec.remarks = payload.remarks
        if payload.homework_completed is not None:
            rec.homework_completed = payload.homework_completed
        if payload.book_completed is not None:
            rec.book_completed = payload.book_completed
        if payload.uniform_proper is not None:
            rec.uniform_proper = payload.uniform_proper
        if payload.uniform_remark is not None:
            rec.uniform_remark = payload.uniform_remark
        rec.sync_version = int(rec.sync_version or 1) + 1
        await session.flush()
        await record_audit_event(
            session,
            actor=principal.user,
            action="attendance.student.correction_applied",
            resource_type="attendance_record",
            resource_id=rec.id,
            school_id=school_id,
            after_state={"status": rec.status, "reason": payload.reason},
            request=request,
        )
        return {"status": "approved", "record_id": str(rec.id), "attendance_status": rec.status}

    req = await create_approval_request(
        session,
        school_id=school_id,
        request_type="attendance_correction",
        target_table="student_attendance_records",
        target_id=rec.id,
        title=f"{st_name} ({rec.attendance_date.isoformat()})",
        summary=(
            f"{rec.status} -> {payload.status or rec.status} | Reason: {payload.reason.strip()}"
        ),
        payload_json={
            "status": payload.status,
            "remarks": payload.remarks,
            "homework_completed": payload.homework_completed,
            "book_completed": payload.book_completed,
            "uniform_proper": payload.uniform_proper,
            "uniform_remark": payload.uniform_remark,
            "reason": payload.reason.strip(),
        },
        actor=principal.user,
    )
    return {
        "status": "pending_approval",
        "approval_request_id": str(req.id),
        "message": "Correction request sent to Administrator for approval.",
    }


@router.post("/students/sync", response_model=OfflineAttendanceSyncResponse)
async def sync_offline_student_attendance(
    payload: OfflineAttendanceSyncRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("attendance.student.mark")
    ),
    session: AsyncSession = Depends(get_db),
) -> OfflineAttendanceSyncResponse:
    """Sync mobile offline attendance queue enforcing current-date lock and immutability."""
    principal, access = auth
    school_id = _require_school(principal)
    today_date, tz_name = await _get_school_today(session, school_id)

    synced: list[AttendanceRecordItem] = []
    conflicts: list[AttendanceConflictItem] = []

    for item in payload.items:
        await assert_can_access_section(
            session,
            principal,
            access,
            item.section_id,
            class_subject_id=item.class_subject_id,
        )
        st = (
            await session.execute(
                select(Student).where(Student.school_id == school_id, Student.id == item.student_id)
            )
        ).scalar_one_or_none()
        if st is None:
            continue

        existing = await _find_existing_student_attendance(
            session,
            school_id=school_id,
            student_id=item.student_id,
            attendance_date=item.attendance_date,
            class_subject_id=item.class_subject_id,
        )

        if item.attendance_date != today_date:
            conflicts.append(
                AttendanceConflictItem(
                    student_id=item.student_id,
                    attendance_date=item.attendance_date,
                    server_status=existing.status if existing is not None else "locked_date",
                    server_sync_version=existing.sync_version if existing is not None else 0,
                    reason=(
                        f"Attendance date locked: only today's current date "
                        f"({today_date.isoformat()}, {tz_name}) can be submitted."
                    ),
                )
            )
            continue

        if existing is not None:
            conflicts.append(
                AttendanceConflictItem(
                    student_id=item.student_id,
                    attendance_date=item.attendance_date,
                    server_status=existing.status,
                    server_sync_version=existing.sync_version,
                    reason=(
                        "Attendance has already been submitted and locked for today "
                        "and cannot be modified."
                    ),
                )
            )
            continue

        rec = StudentAttendanceRecord(
            school_id=school_id,
            academic_session_id=item.academic_session_id,
            section_id=item.section_id,
            student_id=item.student_id,
            class_subject_id=item.class_subject_id,
            attendance_date=today_date,
            status=item.status,
            remarks=item.remarks,
            marked_by_user_id=principal.user.id,
            sync_version=1,
            client_updated_at=item.client_updated_at,
            source_device_id=item.source_device_id,
        )
        session.add(rec)
        await session.flush()
        await session.refresh(rec)
        synced.append(
            AttendanceRecordItem(
                id=rec.id,
                student_id=rec.student_id,
                student_name=st.full_name,
                admission_no=st.admission_no,
                section_id=rec.section_id,
                class_subject_id=rec.class_subject_id,
                attendance_date=rec.attendance_date,
                status=rec.status,
                remarks=rec.remarks,
                sync_version=rec.sync_version,
                updated_at=rec.updated_at,
            )
        )

    await record_audit_event(
        session,
        actor=principal.user,
        action="attendance.student.offline_sync",
        resource_type="attendance_sync",
        school_id=school_id,
        after_state={"synced": len(synced), "conflicts": len(conflicts)},
        request=request,
    )
    return OfflineAttendanceSyncResponse(synced=synced, conflicts=conflicts)


@router.get("/students/class/{section_id}", response_model=list[AttendanceRecordItem])
async def get_class_attendance(
    section_id: uuid.UUID,
    attendance_date: date | None = Query(default=None),
    class_subject_id: uuid.UUID | None = Query(default=None),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("attendance.student.view")
    ),
    session: AsyncSession = Depends(get_db),
) -> list[AttendanceRecordItem]:
    principal, access = auth
    school_id = _require_school(principal)
    await assert_can_access_section(
        session,
        principal,
        access,
        section_id,
        class_subject_id=class_subject_id,
        allow_all_teachers=True,
    )
    resolved_date = attendance_date
    if resolved_date is None:
        resolved_date, _ = await _get_school_today(session, school_id)

    stmt = (
        select(StudentAttendanceRecord, Student.full_name, Student.admission_no)
        .join(Student, Student.id == StudentAttendanceRecord.student_id)
        .where(
            StudentAttendanceRecord.school_id == school_id,
            StudentAttendanceRecord.section_id == section_id,
            StudentAttendanceRecord.attendance_date == resolved_date,
        )
    )
    if class_subject_id is None:
        stmt = stmt.where(StudentAttendanceRecord.class_subject_id.is_(None))
    else:
        stmt = stmt.where(StudentAttendanceRecord.class_subject_id == class_subject_id)

    rows = (await session.execute(stmt.order_by(Student.full_name))).all()
    return [
        AttendanceRecordItem(
            id=rec.id,
            student_id=rec.student_id,
            student_name=s_name,
            admission_no=adm_no,
            section_id=rec.section_id,
            class_subject_id=rec.class_subject_id,
            attendance_date=rec.attendance_date,
            status=rec.status,
            remarks=rec.remarks,
            homework_completed=rec.homework_completed,
            book_completed=rec.book_completed,
            uniform_proper=rec.uniform_proper,
            uniform_remark=rec.uniform_remark,
            sync_version=rec.sync_version,
            updated_at=rec.updated_at,
        )
        for rec, s_name, adm_no in rows
    ]


@router.get("/students/{student_id}", response_model=StudentAttendanceSummaryResponse)
async def get_student_attendance_summary(
    student_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("attendance.student.view")
    ),
    session: AsyncSession = Depends(get_db),
) -> StudentAttendanceSummaryResponse:
    """Return a student's attendance history and percentage (strictly isolated by role & scope)."""
    principal, access = auth
    school_id = _require_school(principal)
    await assert_can_access_student(
        session, principal, access, student_id, allow_all_teachers=True
    )

    rows = (
        await session.execute(
            select(StudentAttendanceRecord, Student.full_name, Student.admission_no)
            .join(Student, Student.id == StudentAttendanceRecord.student_id)
            .where(
                StudentAttendanceRecord.school_id == school_id,
                StudentAttendanceRecord.student_id == student_id,
            )
            .order_by(StudentAttendanceRecord.attendance_date.desc())
        )
    ).all()

    counts = {"present": 0, "absent": 0, "late": 0, "excused": 0, "half_day": 0}
    items: list[AttendanceRecordItem] = []
    for rec, s_name, adm_no in rows:
        if rec.status in counts:
            counts[rec.status] += 1
        items.append(
            AttendanceRecordItem(
                id=rec.id,
                student_id=rec.student_id,
                student_name=s_name,
                admission_no=adm_no,
                section_id=rec.section_id,
                class_subject_id=rec.class_subject_id,
                attendance_date=rec.attendance_date,
                status=rec.status,
                remarks=rec.remarks,
                homework_completed=rec.homework_completed,
                book_completed=rec.book_completed,
                uniform_proper=rec.uniform_proper,
                uniform_remark=rec.uniform_remark,
                sync_version=rec.sync_version,
                updated_at=rec.updated_at,
            )
        )

    total = len(items)
    pct: float | None = None
    if total > 0:
        effective_present = counts["present"] + counts["late"] + (counts["half_day"] * 0.5)
        pct = round((effective_present / total) * 100.0, 2)

    return StudentAttendanceSummaryResponse(
        student_id=student_id,
        total_records=total,
        present=counts["present"],
        absent=counts["absent"],
        late=counts["late"],
        excused=counts["excused"],
        half_day=counts["half_day"],
        attendance_percentage=pct,
        records=items,
    )


@router.get("/students/section-roster/{section_id}")
async def get_section_roster_for_marking(
    section_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("attendance.student.view")
    ),
    session: AsyncSession = Depends(get_db),
) -> list[dict]:
    """Return active students enrolled in a section for attendance marking."""
    principal, access = auth
    school_id = _require_school(principal)
    await assert_can_access_section(
        session, principal, access, section_id, allow_all_teachers=True
    )
    rows = (
        await session.execute(
            select(
                Student.id,
                Student.admission_no,
                Student.full_name,
                Student.father_name,
                Student.mother_name,
                Student.phone,
                Student.guardian_emergency_phone,
                Enrollment.roll_number,
            )
            .join(Enrollment, Enrollment.student_id == Student.id)
            .where(
                Enrollment.school_id == school_id,
                Enrollment.section_id == section_id,
                Enrollment.status == "active",
            )
            .order_by(Enrollment.roll_number.asc().nulls_last(), Student.full_name.asc())
        )
    ).all()
    out: list[dict] = []
    for sid, adm, name, f_name, m_name, phone, emerg_phone, roll in rows:
        guardian = ""
        for raw in (f_name, m_name):
            cleaned = (raw or "").replace(" undefined", "").strip()
            if cleaned and cleaned.lower() not in {"n/a", "na", "none", "-"}:
                guardian = cleaned
                break
        best_phone = str(phone or emerg_phone or "").strip()
        out.append(
            {
                "student_id": str(sid),
                "admission_no": adm,
                "full_name": (name or "").replace(" undefined", "").strip() or name,
                "father_name": (f_name or "").strip(),
                "guardian_name": guardian,
                "phone": best_phone or None,
                "roll_number": roll,
            }
        )
    return out


@router.post("/staff/mark", response_model=list[StaffAttendanceItem])
async def mark_staff_attendance(
    payload: MarkStaffAttendanceRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("attendance.staff.mark")
    ),
    session: AsyncSession = Depends(get_db),
) -> list[StaffAttendanceItem]:
    """Record daily teacher and staff attendance (strictly current-date & immutable)."""
    principal, _ = auth
    school_id = _require_school(principal)

    today_date, tz_name = await _get_school_today(session, school_id)
    target_date = payload.attendance_date or today_date
    if target_date != today_date:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="Attendance Date Locked",
            detail=(
                f"Staff attendance can only be submitted for the current date "
                f"({today_date.isoformat()}, {tz_name}). Past or future dates are not allowed."
            ),
        )

    staff_ids = [e.staff_id for e in payload.entries]
    already_staff_submitted = (
        await session.execute(
            select(StaffAttendanceRecord.id)
            .where(
                StaffAttendanceRecord.school_id == school_id,
                StaffAttendanceRecord.attendance_date == today_date,
                StaffAttendanceRecord.staff_id.in_(staff_ids),
            )
            .limit(1)
        )
    ).scalar_one_or_none()
    if already_staff_submitted is not None:
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            title="Staff Attendance Already Submitted",
            detail=(
                f"Staff attendance for {today_date.isoformat()} has already been submitted and "
                "locked. Submitted attendance cannot be modified."
            ),
        )

    staff_map = {
        s.id: s
        for s in (
            await session.execute(
                select(Staff).where(Staff.school_id == school_id, Staff.id.in_(staff_ids))
            )
        )
        .scalars()
        .all()
    }

    items: list[StaffAttendanceItem] = []
    for entry in payload.entries:
        st = staff_map.get(entry.staff_id)
        if st is None:
            raise AppError(
                status_code=404,
                title="Staff Not Found",
                detail=f"Staff {entry.staff_id} not found.",
            )
        rec = StaffAttendanceRecord(
            school_id=school_id,
            staff_id=entry.staff_id,
            attendance_date=today_date,
            status=entry.status,
            check_in_at=entry.check_in_at,
            check_out_at=entry.check_out_at,
            leave_type=entry.leave_type,
            remarks=entry.remarks,
            recorded_by_user_id=principal.user.id,
        )
        session.add(rec)
        await session.flush()

        items.append(
            StaffAttendanceItem(
                id=rec.id,
                staff_id=st.id,
                employee_code=st.employee_code,
                full_name=st.full_name,
                designation=st.designation,
                attendance_date=rec.attendance_date,
                status=rec.status,
                check_in_at=rec.check_in_at,
                check_out_at=rec.check_out_at,
                leave_type=rec.leave_type,
                remarks=rec.remarks,
            )
        )

    await record_audit_event(
        session,
        actor=principal.user,
        action="attendance.staff.mark",
        resource_type="staff_attendance",
        school_id=school_id,
        after_state={"date": today_date.isoformat(), "count": len(items), "locked": True},
        request=request,
    )
    return items


@router.get("/staff", response_model=list[StaffAttendanceItem])
async def list_staff_attendance(
    attendance_date: date | None = Query(default=None),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("attendance.staff.view")
    ),
    session: AsyncSession = Depends(get_db),
) -> list[StaffAttendanceItem]:
    """List staff & teacher attendance (teachers/staff see own records unless school-wide role)."""
    principal, _ = auth
    school_id = _require_school(principal)

    stmt = (
        select(StaffAttendanceRecord, Staff)
        .join(Staff, Staff.id == StaffAttendanceRecord.staff_id)
        .where(StaffAttendanceRecord.school_id == school_id)
    )
    if principal.user.primary_role not in {
        "school_admin",
        "principal",
        "vice_principal",
        "hr_manager",
        "accountant",
    }:
        stmt = stmt.where(Staff.user_id == principal.user.id)

    if attendance_date is not None:
        stmt = stmt.where(StaffAttendanceRecord.attendance_date == attendance_date)

    rows = (
        await session.execute(stmt.order_by(StaffAttendanceRecord.attendance_date.desc()))
    ).all()
    return [
        StaffAttendanceItem(
            id=rec.id,
            staff_id=st.id,
            employee_code=st.employee_code,
            full_name=st.full_name,
            designation=st.designation,
            attendance_date=rec.attendance_date,
            status=rec.status,
            check_in_at=rec.check_in_at,
            check_out_at=rec.check_out_at,
            leave_type=rec.leave_type,
            remarks=rec.remarks,
        )
        for rec, st in rows
    ]
