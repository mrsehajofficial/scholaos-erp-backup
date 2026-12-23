from __future__ import annotations

import json
import uuid
from datetime import date, timedelta
from decimal import Decimal
from typing import Any

from fastapi import APIRouter, Depends, Query, Request, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.exceptions import AppError
from app.core.security import hash_password, validate_password_strength
from app.modules.audit.service import record_audit_event
from app.modules.auth.dependencies import AuthPrincipal, get_current_principal
from app.modules.auth.models import User
from app.modules.rbac.catalog import ensure_rbac_catalog
from app.modules.rbac.evaluator import EffectiveAccess, require_permission, require_platform_admin
from app.modules.rbac.models import Role, UserRole
from app.modules.tenancy.models import School, SchoolSettings
from app.modules.tenancy.reminder_cycles import (
    ReminderCyclesUpdateRequest,
    read_reminder_cycles,
    save_reminder_cycles,
)
from app.modules.tenancy.schemas import (
    SchoolBrandingRequest,
    SchoolCreateRequest,
    SchoolItem,
    SchoolListResponse,
    SchoolSettingsResponse,
    SchoolSettingsUpdateRequest,
    SchoolStatusRequest,
    SchoolUpdateRequest,
)
from app.modules.tenancy.school_calendar import (
    CalendarBulkUpdateRequest,
    CalendarDayUpdateRequest,
    build_month_calendar_response,
    bulk_update_calendar,
    upsert_calendar_day,
)

platform_router = APIRouter(prefix="/platform/schools", tags=["Platform Tenancy"])
school_router = APIRouter(prefix="/school", tags=["School Configuration"])


@platform_router.get("", response_model=SchoolListResponse)
async def list_schools(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    status_filter: str | None = Query(default=None, alias="status"),
    _: AuthPrincipal = Depends(require_platform_admin),
    session: AsyncSession = Depends(get_db),
) -> SchoolListResponse:
    """List all tenant schools (Platform Super Admin only)."""
    stmt = select(School)
    count_stmt = select(func.count()).select_from(School)
    if status_filter:
        stmt = stmt.where(School.status == status_filter)
        count_stmt = count_stmt.where(School.status == status_filter)

    total = int((await session.execute(count_stmt)).scalar_one())
    schools = (
        (
            await session.execute(
                stmt.order_by(School.created_at.desc())
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        )
        .scalars()
        .all()
    )

    school_ids = [s.id for s in schools]
    counts: dict[uuid.UUID, int] = {}
    if school_ids:
        count_rows = (
            await session.execute(
                select(User.school_id, func.count())
                .where(User.school_id.in_(school_ids))
                .group_by(User.school_id)
            )
        ).all()
        counts = {sid: int(cnt) for sid, cnt in count_rows if sid is not None}

    return SchoolListResponse(
        items=[
            SchoolItem(
                id=s.id,
                name=s.name,
                slug=s.slug,
                code=s.code,
                status=s.status,
                currency_code=s.currency_code,
                timezone=s.timezone,
                branding_json=s.branding_json or {},
                user_count=counts.get(s.id, 0),
                created_at=s.created_at,
                updated_at=s.updated_at,
            )
            for s in schools
        ],
        total=total,
        page=page,
        page_size=page_size,
    )


@platform_router.post("", response_model=SchoolItem, status_code=status.HTTP_201_CREATED)
async def create_school(
    payload: SchoolCreateRequest,
    request: Request,
    principal: AuthPrincipal = Depends(require_platform_admin),
    session: AsyncSession = Depends(get_db),
) -> SchoolItem:
    """Create a new school tenant, default settings, and optional initial School Admin."""
    existing = (
        await session.execute(
            select(School).where((School.slug == payload.slug) | (School.code == payload.code))
        )
    ).scalar_one_or_none()
    if existing is not None:
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            title="School Already Exists",
            detail="A school with this slug or code already exists.",
            error_type="https://scholaos.dev/errors/school-conflict",
        )

    school = School(
        name=payload.name.strip(),
        slug=payload.slug.strip().lower(),
        code=payload.code.strip().upper(),
        status="active",
        currency_code=payload.currency_code.upper(),
        timezone=payload.timezone.strip(),
        branding_json=payload.branding_json,
    )
    session.add(school)
    await session.flush()

    settings_row = SchoolSettings(school_id=school.id, attendance_mode="both")
    session.add(settings_row)

    from app.modules.billing.router import ensure_trial_subscription

    await ensure_trial_subscription(
        session, school.id, plan_code=payload.plan_code, trial_days=payload.trial_days
    )

    user_count = 0
    if payload.initial_admin is not None:
        pw_errors = validate_password_strength(payload.initial_admin.password)
        if pw_errors:
            raise AppError(
                status_code=422,
                title="Weak Password",
                detail="Initial admin password does not meet policy requirements.",
                error_type="https://scholaos.dev/errors/weak-password",
                extra={"errors": pw_errors},
            )
        await ensure_rbac_catalog(session)
        admin_user = User(
            school_id=school.id,
            email=payload.initial_admin.email.strip().lower(),
            password_hash=hash_password(payload.initial_admin.password),
            full_name=payload.initial_admin.full_name.strip(),
            primary_role="school_admin",
            is_platform_admin=False,
            is_active=True,
        )
        session.add(admin_user)
        await session.flush()

        admin_role = (
            await session.execute(
                select(Role).where(Role.school_id.is_(None), Role.slug == "school_admin")
            )
        ).scalar_one()
        session.add(
            UserRole(
                school_id=school.id,
                user_id=admin_user.id,
                role_id=admin_role.id,
                assigned_by=principal.user.id,
            )
        )
        user_count = 1

    await record_audit_event(
        session,
        actor=principal.user,
        action="platform.school.create",
        resource_type="school",
        resource_id=school.id,
        school_id=school.id,
        after_state={
            "name": school.name,
            "slug": school.slug,
            "code": school.code,
            "status": school.status,
            "has_initial_admin": payload.initial_admin is not None,
        },
        request=request,
    )

    return SchoolItem(
        id=school.id,
        name=school.name,
        slug=school.slug,
        code=school.code,
        status=school.status,
        currency_code=school.currency_code,
        timezone=school.timezone,
        branding_json=school.branding_json or {},
        user_count=user_count,
        created_at=school.created_at,
        updated_at=school.updated_at,
    )


@platform_router.patch("/{school_id}", response_model=SchoolItem)
async def update_school(
    school_id: uuid.UUID,
    payload: SchoolUpdateRequest,
    request: Request,
    principal: AuthPrincipal = Depends(require_platform_admin),
    session: AsyncSession = Depends(get_db),
) -> SchoolItem:
    school = (
        await session.execute(select(School).where(School.id == school_id))
    ).scalar_one_or_none()
    if school is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="School Not Found",
            detail="School tenant does not exist.",
            error_type="https://scholaos.dev/errors/not-found",
        )
    before = {
        "name": school.name,
        "currency_code": school.currency_code,
        "timezone": school.timezone,
    }
    if payload.name is not None:
        school.name = payload.name.strip()
    if payload.currency_code is not None:
        school.currency_code = payload.currency_code.upper()
    if payload.timezone is not None:
        school.timezone = payload.timezone.strip()
    if payload.branding_json is not None:
        if len(json.dumps(payload.branding_json)) > 600_000:
            raise AppError(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                title="Branding Too Large",
                detail="School branding data is too large (limit about 600 KB).",
            )
        school.branding_json = payload.branding_json
    await session.flush()
    await session.refresh(school)

    await record_audit_event(
        session,
        actor=principal.user,
        action="platform.school.update",
        resource_type="school",
        resource_id=school.id,
        school_id=school.id,
        before_state=before,
        after_state={
            "name": school.name,
            "currency_code": school.currency_code,
            "timezone": school.timezone,
        },
        request=request,
    )
    user_count = int(
        (
            await session.execute(
                select(func.count()).select_from(User).where(User.school_id == school.id)
            )
        ).scalar_one()
    )
    return SchoolItem(
        id=school.id,
        name=school.name,
        slug=school.slug,
        code=school.code,
        status=school.status,
        currency_code=school.currency_code,
        timezone=school.timezone,
        branding_json=school.branding_json or {},
        user_count=user_count,
        created_at=school.created_at,
        updated_at=school.updated_at,
    )


@platform_router.post("/{school_id}/status", response_model=SchoolItem)
async def set_school_status(
    school_id: uuid.UUID,
    payload: SchoolStatusRequest,
    request: Request,
    principal: AuthPrincipal = Depends(require_platform_admin),
    session: AsyncSession = Depends(get_db),
) -> SchoolItem:
    """Activate, suspend, or deactivate a school tenant (audited)."""
    school = (
        await session.execute(select(School).where(School.id == school_id))
    ).scalar_one_or_none()
    if school is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="School Not Found",
            detail="School tenant does not exist.",
            error_type="https://scholaos.dev/errors/not-found",
        )
    previous = school.status
    school.status = payload.status
    await session.flush()
    await session.refresh(school)

    await record_audit_event(
        session,
        actor=principal.user,
        action="platform.school.status_change",
        resource_type="school",
        resource_id=school.id,
        school_id=school.id,
        before_state={"status": previous},
        after_state={"status": school.status},
        metadata={"reason": payload.reason},
        request=request,
    )

    user_count = int(
        (
            await session.execute(
                select(func.count()).select_from(User).where(User.school_id == school.id)
            )
        ).scalar_one()
    )
    return SchoolItem(
        id=school.id,
        name=school.name,
        slug=school.slug,
        code=school.code,
        status=school.status,
        currency_code=school.currency_code,
        timezone=school.timezone,
        branding_json=school.branding_json or {},
        user_count=user_count,
        created_at=school.created_at,
        updated_at=school.updated_at,
    )


@school_router.get("/settings", response_model=SchoolSettingsResponse)
async def get_school_settings(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> SchoolSettingsResponse:
    """Return active tenant configuration including student/staff attendance mode."""
    if principal.school_id is None or principal.school is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="No Tenant Bound",
            detail="Platform admins do not have a single school settings record.",
            error_type="https://scholaos.dev/errors/invalid-context",
        )
    settings_row = (
        await session.execute(
            select(SchoolSettings).where(SchoolSettings.school_id == principal.school_id)
        )
    ).scalar_one_or_none()
    if settings_row is None:
        settings_row = SchoolSettings(school_id=principal.school_id, attendance_mode="both")
        session.add(settings_row)
        await session.flush()

    school = principal.school
    return SchoolSettingsResponse(
        school_id=school.id,
        school_name=school.name,
        slug=school.slug,
        code=school.code,
        currency_code=school.currency_code,
        timezone=school.timezone,
        branding_json=school.branding_json or {},
        attendance_mode=settings_row.attendance_mode,
        exam_workflow_config=settings_row.exam_workflow_config or {},
        notification_defaults=settings_row.notification_defaults or {},
        academic_calendar_json=settings_row.academic_calendar_json or {},
    )


@school_router.patch("/settings", response_model=SchoolSettingsResponse)
async def update_school_settings(
    payload: SchoolSettingsUpdateRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("settings.manage")),
    session: AsyncSession = Depends(get_db),
) -> SchoolSettingsResponse:
    """Update active tenant settings and attendance mode (audited)."""
    principal, _ = auth
    if principal.school_id is None or principal.school is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="No Tenant Bound",
            detail="Requires a school-scoped user.",
            error_type="https://scholaos.dev/errors/invalid-context",
        )
    school = principal.school
    settings_row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school.id))
    ).scalar_one_or_none()
    if settings_row is None:
        settings_row = SchoolSettings(school_id=school.id, attendance_mode="both")
        session.add(settings_row)
        await session.flush()

    before = {
        "attendance_mode": settings_row.attendance_mode,
        "currency_code": school.currency_code,
        "timezone": school.timezone,
    }
    if payload.attendance_mode is not None:
        settings_row.attendance_mode = payload.attendance_mode
    if payload.currency_code is not None:
        school.currency_code = payload.currency_code.upper()
    if payload.timezone is not None:
        school.timezone = payload.timezone.strip()
    if payload.branding_json is not None:
        school.branding_json = payload.branding_json
    if payload.exam_workflow_config is not None:
        settings_row.exam_workflow_config = payload.exam_workflow_config
    if payload.notification_defaults is not None:
        settings_row.notification_defaults = payload.notification_defaults
    await session.flush()

    await record_audit_event(
        session,
        actor=principal.user,
        action="school.settings.update",
        resource_type="school_settings",
        resource_id=settings_row.id,
        school_id=school.id,
        before_state=before,
        after_state={
            "attendance_mode": settings_row.attendance_mode,
            "currency_code": school.currency_code,
            "timezone": school.timezone,
        },
        request=request,
    )

    return SchoolSettingsResponse(
        school_id=school.id,
        school_name=school.name,
        slug=school.slug,
        code=school.code,
        currency_code=school.currency_code,
        timezone=school.timezone,
        branding_json=school.branding_json or {},
        attendance_mode=settings_row.attendance_mode,
        exam_workflow_config=settings_row.exam_workflow_config or {},
        notification_defaults=settings_row.notification_defaults or {},
        academic_calendar_json=settings_row.academic_calendar_json or {},
    )


_BRANDING_TEXT_KEYS = (
    "tagline",
    "address",
    "phone",
    "email",
    "website",
    "affiliation_no",
    "receipt_footer",
    "primary_color",
    "logo_data_url",
)


@school_router.put("/branding")
async def update_school_branding(
    payload: SchoolBrandingRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("settings.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """School profile used on receipts, report cards, login page, AI and WhatsApp messages."""
    principal, _ = auth
    if principal.school_id is None or principal.school is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="No Tenant Bound",
            detail="Requires a school-scoped user.",
            error_type="https://scholaos.dev/errors/invalid-context",
        )
    school = principal.school
    branding = dict(school.branding_json or {})
    changed: list[str] = []
    if payload.school_name is not None and payload.school_name.strip() != school.name:
        school.name = payload.school_name.strip()
        changed.append("school_name")
    for key in _BRANDING_TEXT_KEYS:
        value = getattr(payload, key)
        if value is None:
            continue
        value = value.strip()
        if value:
            branding[key] = value
        else:
            branding.pop(key, None)
        changed.append(key)
    school.branding_json = branding
    await session.flush()
    await record_audit_event(
        session,
        actor=principal.user,
        action="school.branding.update",
        resource_type="school",
        resource_id=school.id,
        school_id=school.id,
        after_state={"changed": changed},
        request=request,
    )
    return {"school_name": school.name, "branding_json": branding}


@school_router.get("/dashboard")
async def get_school_dashboard(
    target_date: date | None = Query(default=None),
    from_date: date | None = Query(default=None),
    to_date: date | None = Query(default=None),
    academic_session_id: uuid.UUID | None = Query(default=None),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("announcements.view")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Live school-wide dashboard metrics from PostgreSQL (RBAC-filtered)."""
    principal, access = auth
    school_id = principal.school_id
    if school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="School Context Required",
            detail="School dashboard requires a school-scoped user.",
        )

    from app.modules.academics.models import (
        Enrollment,
        SchoolClass,
        Section,
        Staff,
        Student,
        Teacher,
    )
    from app.modules.attendance.models import StaffAttendanceRecord, StudentAttendanceRecord
    from app.modules.examinations.models import Assessment, Mark
    from app.modules.finance.models import Invoice, Payment
    from app.modules.notifications.models import Announcement
    from app.modules.operations.models import DailyThought, SchoolEvent

    ref_date = to_date or target_date or date.today()
    range_start = from_date or (ref_date - timedelta(days=30))

    total_students = (
        await session.execute(
            select(func.count(Student.id)).where(
                Student.school_id == school_id, Student.status == "active"
            )
        )
    ).scalar_one()
    students_boys = (
        await session.execute(
            select(func.count(Student.id)).where(
                Student.school_id == school_id,
                Student.status == "active",
                func.lower(Student.gender).in_(["male", "m", "boy"]),
            )
        )
    ).scalar_one()
    students_girls = (
        await session.execute(
            select(func.count(Student.id)).where(
                Student.school_id == school_id,
                Student.status == "active",
                func.lower(Student.gender).in_(["female", "f", "girl"]),
            )
        )
    ).scalar_one()
    total_events = (
        await session.execute(
            select(func.count(SchoolEvent.id)).where(SchoolEvent.school_id == school_id)
        )
    ).scalar_one()
    total_teachers = (
        await session.execute(select(func.count(Teacher.id)).where(Teacher.school_id == school_id))
    ).scalar_one()
    total_staff = (
        await session.execute(
            select(func.count(Staff.id)).where(
                Staff.school_id == school_id, Staff.employment_status == "active"
            )
        )
    ).scalar_one()
    total_non_teaching = max(0, int(total_staff) - int(total_teachers))
    total_classes = (
        await session.execute(
            select(func.count(SchoolClass.id)).where(SchoolClass.school_id == school_id)
        )
    ).scalar_one()
    total_sections = (
        await session.execute(select(func.count(Section.id)).where(Section.school_id == school_id))
    ).scalar_one()

    day_att = (
        (
            await session.execute(
                select(StudentAttendanceRecord.status).where(
                    StudentAttendanceRecord.school_id == school_id,
                    StudentAttendanceRecord.attendance_date == ref_date,
                )
            )
        )
        .scalars()
        .all()
    )
    present_cnt = sum(1 for s in day_att if s in {"present", "late"})
    absent_cnt = sum(1 for s in day_att if s == "absent")
    late_cnt = sum(1 for s in day_att if s == "late")
    total_marked = len(day_att)
    rate_pct = round((present_cnt / total_marked) * 100.0, 1) if total_marked else None

    # 7-day attendance trend
    start_7d = ref_date - timedelta(days=6)
    trend_rows = (
        await session.execute(
            select(StudentAttendanceRecord.attendance_date, StudentAttendanceRecord.status).where(
                StudentAttendanceRecord.school_id == school_id,
                StudentAttendanceRecord.attendance_date >= start_7d,
                StudentAttendanceRecord.attendance_date <= ref_date,
            )
        )
    ).all()
    trend_map: dict[str, dict[str, int]] = {}
    for d, st in trend_rows:
        key = d.isoformat()
        bucket = trend_map.setdefault(key, {"present": 0, "absent": 0, "total": 0})
        bucket["total"] += 1
        if st in {"present", "late"}:
            bucket["present"] += 1
        elif st == "absent":
            bucket["absent"] += 1
    attendance_trend = [{"date": k, **v} for k, v in sorted(trend_map.items())]

    recent_students = (
        (
            await session.execute(
                select(Student)
                .where(Student.school_id == school_id)
                .order_by(Student.created_at.desc())
                .limit(5)
            )
        )
        .scalars()
        .all()
    )
    upcoming_assess = (
        (
            await session.execute(
                select(Assessment)
                .where(
                    Assessment.school_id == school_id,
                    Assessment.assessment_date >= ref_date,
                )
                .order_by(Assessment.assessment_date.asc())
                .limit(5)
            )
        )
        .scalars()
        .all()
    )
    pending_subs = (
        await session.execute(
            select(func.count(Assessment.id)).where(
                Assessment.school_id == school_id,
                Assessment.status.in_(["draft", "submitted", "reviewed"]),
            )
        )
    ).scalar_one()

    fee_collected: str | None = None
    fee_outstanding: str | None = None
    fee_expected: str | None = None
    monthly_fee_collection: list[dict[str, Any]] = []
    recent_payments: list[dict[str, Any]] = []
    pending_fee_invoices: list[dict[str, Any]] = []
    if (
        "fees.structures.manage" in access.permissions
        or "analytics.school.view" in access.permissions
    ):
        invs = (
            (await session.execute(select(Invoice).where(Invoice.school_id == school_id)))
            .scalars()
            .all()
        )
        billed = sum((i.net_amount for i in invs), Decimal("0.00"))
        collected = sum((i.paid_amount for i in invs), Decimal("0.00"))
        fee_expected = str(billed)
        fee_collected = str(collected)
        fee_outstanding = str(billed - collected)

        pay_rows = (
            await session.execute(
                select(Payment, Student.full_name)
                .join(Invoice, Invoice.id == Payment.invoice_id)
                .join(Student, Student.id == Invoice.student_id)
                .where(Payment.school_id == school_id)
                .order_by(Payment.paid_at.desc())
                .limit(200)
            )
        ).all()
        month_buckets: dict[str, Decimal] = {}
        for p, s_name in pay_rows:
            mk = p.paid_at.strftime("%Y-%m")
            month_buckets[mk] = month_buckets.get(mk, Decimal("0.00")) + p.amount
            if len(recent_payments) < 6:
                recent_payments.append(
                    {
                        "id": str(p.id),
                        "receipt_number": p.receipt_number,
                        "student_name": s_name,
                        "amount": str(p.amount),
                        "method": p.payment_method,
                        "paid_at": p.paid_at.isoformat(),
                    }
                )
        monthly_fee_collection = [
            {"month": k, "amount": float(v)} for k, v in sorted(month_buckets.items())
        ]
        pend_rows = (
            await session.execute(
                select(Invoice, Student.full_name)
                .join(Student, Student.id == Invoice.student_id)
                .where(
                    Invoice.school_id == school_id,
                    Invoice.net_amount > Invoice.paid_amount,
                )
                .order_by(Invoice.due_date.asc())
                .limit(6)
            )
        ).all()
        pending_fee_invoices = [
            {
                "id": str(inv.id),
                "invoice_number": inv.invoice_number,
                "student_name": s_name,
                "due_date": inv.due_date.isoformat(),
                "balance": str(inv.net_amount - inv.paid_amount),
                "status": inv.status,
            }
            for inv, s_name in pend_rows
        ]

    # Staff today attendance & 7-day trend
    staff_day = (
        (
            await session.execute(
                select(StaffAttendanceRecord.status).where(
                    StaffAttendanceRecord.school_id == school_id,
                    StaffAttendanceRecord.attendance_date == ref_date,
                )
            )
        )
        .scalars()
        .all()
    )
    staff_present_today = sum(1 for s in staff_day if s in {"present", "late"})
    staff_absent_today = sum(1 for s in staff_day if s in {"absent", "leave", "on_leave"})
    staff_trend_rows = (
        await session.execute(
            select(StaffAttendanceRecord.attendance_date, StaffAttendanceRecord.status).where(
                StaffAttendanceRecord.school_id == school_id,
                StaffAttendanceRecord.attendance_date >= start_7d,
                StaffAttendanceRecord.attendance_date <= ref_date,
            )
        )
    ).all()
    staff_trend_map: dict[str, dict[str, int]] = {}
    for d, st in staff_trend_rows:
        key = d.isoformat()
        bucket = staff_trend_map.setdefault(key, {"present": 0, "absent": 0, "total": 0})
        bucket["total"] += 1
        if st in {"present", "late"}:
            bucket["present"] += 1
        else:
            bucket["absent"] += 1
    staff_attendance_trend = [{"date": k, **v} for k, v in sorted(staff_trend_map.items())]

    # Class-wise student distribution
    class_dist_rows = (
        await session.execute(
            select(SchoolClass.name, func.count(Enrollment.id))
            .join(Section, Section.class_id == SchoolClass.id)
            .join(Enrollment, Enrollment.section_id == Section.id)
            .where(SchoolClass.school_id == school_id, Enrollment.status == "active")
            .group_by(SchoolClass.name, SchoolClass.numeric_order)
            .order_by(SchoolClass.numeric_order)
        )
    ).all()
    class_distribution = [{"class_name": c, "students": int(cnt)} for c, cnt in class_dist_rows]

    # Exam performance overview (recent published assessments)
    exam_ov_rows = (
        await session.execute(
            select(
                Assessment.name,
                Assessment.max_marks,
                func.avg(Mark.marks_obtained),
            )
            .join(Mark, Mark.assessment_id == Assessment.id)
            .where(
                Assessment.school_id == school_id,
                Assessment.status == "published",
                Mark.status == "present",
                Mark.marks_obtained.is_not(None),
            )
            .group_by(
                Assessment.id, Assessment.name, Assessment.max_marks, Assessment.assessment_date
            )
            .order_by(Assessment.assessment_date.desc())
            .limit(8)
        )
    ).all()
    exam_performance_overview = [
        {
            "name": name,
            "avg_pct": (
                round((float(avg_m) / float(mm)) * 100.0, 1) if mm and avg_m is not None else 0.0
            ),
        }
        for name, mm, avg_m in reversed(exam_ov_rows)
    ]

    announcements = (
        (
            await session.execute(
                select(Announcement)
                .where(Announcement.school_id == school_id)
                .order_by(Announcement.created_at.desc())
                .limit(5)
            )
        )
        .scalars()
        .all()
    )

    # Today's thought
    thought_row = (
        await session.execute(
            select(DailyThought)
            .where(DailyThought.school_id == school_id)
            .order_by(DailyThought.thought_date.desc(), DailyThought.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    todays_thought = (
        {
            "thought_text": thought_row.quote_text,
            "author": thought_row.author_name,
            "thought_date": thought_row.thought_date.isoformat(),
        }
        if thought_row is not None
        else None
    )

    # Fee collected today & payment method distribution
    fee_collected_today = "0.00"
    payment_method_distribution: list[dict[str, Any]] = []
    if (
        "fees.structures.manage" in access.permissions
        or "analytics.school.view" in access.permissions
    ):
        pay_today_val = (
            await session.execute(
                select(func.coalesce(func.sum(Payment.amount), 0)).where(
                    Payment.school_id == school_id,
                    func.date(Payment.paid_at) == ref_date,
                )
            )
        ).scalar_one()
        fee_collected_today = str(pay_today_val)
        pm_rows = (
            await session.execute(
                select(Payment.payment_method, func.sum(Payment.amount))
                .where(
                    Payment.school_id == school_id,
                    func.date(Payment.paid_at) >= range_start,
                    func.date(Payment.paid_at) <= ref_date,
                )
                .group_by(Payment.payment_method)
            )
        ).all()
        payment_method_distribution = [
            {"label": str(m or "Other").upper(), "value": float(amt or 0)} for m, amt in pm_rows
        ]

    # Staff by designation
    staff_desig_rows = (
        await session.execute(
            select(Staff.designation, func.count(Staff.id))
            .where(Staff.school_id == school_id, Staff.employment_status == "active")
            .group_by(Staff.designation)
        )
    ).all()
    staff_by_designation = [
        {"label": str(d or "Staff"), "value": int(cnt)} for d, cnt in staff_desig_rows
    ]

    # Grade distribution across published marks
    grade_rows = (
        await session.execute(
            select(Mark.marks_obtained, Assessment.max_marks)
            .join(Assessment, Assessment.id == Mark.assessment_id)
            .where(
                Assessment.school_id == school_id,
                Assessment.status == "published",
                Mark.status == "present",
                Mark.marks_obtained.is_not(None),
            )
        )
    ).all()
    grade_buckets = {
        "90-100% (A+)": 0,
        "75-89% (A)": 0,
        "60-74% (B)": 0,
        "40-59% (C)": 0,
        "<40% (D)": 0,
    }
    for obt, mm in grade_rows:
        if mm and float(mm) > 0:
            pct = (float(obt) / float(mm)) * 100.0
            if pct >= 90:
                grade_buckets["90-100% (A+)"] += 1
            elif pct >= 75:
                grade_buckets["75-89% (A)"] += 1
            elif pct >= 60:
                grade_buckets["60-74% (B)"] += 1
            elif pct >= 40:
                grade_buckets["40-59% (C)"] += 1
            else:
                grade_buckets["<40% (D)"] += 1
    grade_distribution = [{"label": k, "value": v} for k, v in grade_buckets.items() if v > 0]

    # Monthly admission trends
    adm_dates = (
        (
            await session.execute(
                select(Student.admission_date).where(Student.school_id == school_id)
            )
        )
        .scalars()
        .all()
    )
    adm_buckets: dict[str, int] = {}
    for ad in adm_dates:
        mk = ad.strftime("%Y-%m")
        adm_buckets[mk] = adm_buckets.get(mk, 0) + 1
    monthly_admission_trends = [
        {"label": k, "value": v} for k, v in sorted(adm_buckets.items())[-12:]
    ]

    # Class-wise attendance comparison on ref_date
    class_att_rows = (
        await session.execute(
            select(SchoolClass.name, StudentAttendanceRecord.status)
            .join(Section, Section.class_id == SchoolClass.id)
            .join(StudentAttendanceRecord, StudentAttendanceRecord.section_id == Section.id)
            .where(
                SchoolClass.school_id == school_id,
                StudentAttendanceRecord.attendance_date == ref_date,
            )
        )
    ).all()
    cls_att_map: dict[str, dict[str, int]] = {}
    for cname, st in class_att_rows:
        b = cls_att_map.setdefault(cname, {"present": 0, "absent": 0})
        if st in {"present", "late"}:
            b["present"] += 1
        elif st == "absent":
            b["absent"] += 1
    class_attendance_comparison = [
        {"label": k, "present": v["present"], "absent": v["absent"]} for k, v in cls_att_map.items()
    ]

    return {
        "date": ref_date.isoformat(),
        "range": {"from": range_start.isoformat(), "to": ref_date.isoformat()},
        "counts": {
            "students": total_students,
            "students_boys": int(students_boys),
            "students_girls": int(students_girls),
            "teachers": total_teachers,
            "staff": total_staff,
            "non_teaching_staff": total_non_teaching,
            "classes": total_classes,
            "sections": total_sections,
            "total_events": int(total_events),
            "pending_marks_submissions": pending_subs,
        },
        "today_attendance": {
            "present": present_cnt,
            "absent": absent_cnt,
            "late": late_cnt,
            "total_marked": total_marked,
            "rate_pct": rate_pct,
        },
        "staff_today_attendance": {
            "present": staff_present_today,
            "absent": staff_absent_today,
            "total_marked": len(staff_day),
        },
        "attendance_trend": attendance_trend,
        "staff_attendance_trend": staff_attendance_trend,
        "class_distribution": class_distribution,
        "exam_performance_overview": exam_performance_overview,
        "todays_thought": todays_thought,
        "payment_method_distribution": payment_method_distribution,
        "staff_by_designation": staff_by_designation,
        "grade_distribution": grade_distribution,
        "monthly_admission_trends": monthly_admission_trends,
        "class_attendance_comparison": class_attendance_comparison,
        "recent_admissions": [
            {
                "id": str(s.id),
                "admission_no": s.admission_no,
                "full_name": s.full_name,
                "admission_date": s.admission_date.isoformat(),
                "status": s.status,
            }
            for s in recent_students
        ],
        "upcoming_examinations": [
            {
                "id": str(a.id),
                "name": a.name,
                "assessment_date": a.assessment_date.isoformat(),
                "max_marks": str(a.max_marks),
                "status": a.status,
            }
            for a in upcoming_assess
        ],
        "finance": {
            "fee_expected": fee_expected,
            "fee_collected": fee_collected,
            "fee_collected_today": fee_collected_today,
            "fee_outstanding": fee_outstanding,
            "monthly_collection": monthly_fee_collection,
            "recent_payments": recent_payments,
            "pending_invoices": pending_fee_invoices,
        },
        "recent_announcements": [
            {
                "id": str(n.id),
                "title": n.title,
                "body": n.body,
                "target_role": n.target_role,
                "created_at": n.created_at.isoformat(),
            }
            for n in announcements
        ],
    }


@school_router.get("/calendar")
async def get_school_calendar(
    month: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}$"),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return the school calendar overrides (holidays & staff-only days) for a month or all."""
    if principal.effective_school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            code="SCHOOL_REQUIRED",
            message="Select a school context first.",
        )
    settings_row = (
        await session.execute(
            select(SchoolSettings).where(SchoolSettings.school_id == principal.effective_school_id)
        )
    ).scalar_one_or_none()
    return build_month_calendar_response(settings_row, month)


@school_router.put("/calendar/day")
async def set_school_calendar_day(
    payload: CalendarDayUpdateRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("settings.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Mark a single date as holiday, staff_only, or working (Admin only)."""
    principal, _ = auth
    if principal.effective_school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            code="SCHOOL_REQUIRED",
            message="Select a school context first.",
        )
    actor_name = principal.user.full_name or principal.user.email
    result = await upsert_calendar_day(
        session,
        school_id=principal.effective_school_id,
        payload=payload,
        actor_name=actor_name,
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="school_calendar.day.update",
        resource_type="school_calendar",
        resource_id=principal.effective_school_id,
        school_id=principal.effective_school_id,
        after_state={
            "date": payload.date,
            "day_type": payload.day_type,
            "label": payload.label,
        },
        request=request,
    )
    await session.commit()
    return result


@school_router.post("/calendar/bulk")
async def bulk_set_school_calendar(
    payload: CalendarBulkUpdateRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("settings.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Bulk update holidays or staff-only days (range, Sundays, 2nd/4th Saturdays, clear month)."""
    principal, _ = auth
    if principal.effective_school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            code="SCHOOL_REQUIRED",
            message="Select a school context first.",
        )
    actor_name = principal.user.full_name or principal.user.email
    result = await bulk_update_calendar(
        session,
        school_id=principal.effective_school_id,
        payload=payload,
        actor_name=actor_name,
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="school_calendar.bulk.update",
        resource_type="school_calendar",
        resource_id=principal.effective_school_id,
        school_id=principal.effective_school_id,
        after_state={
            "mode": payload.mode,
            "day_type": payload.day_type,
            "month": payload.month,
            "start_date": payload.start_date,
            "end_date": payload.end_date,
            "affected_days": result["affected_days"],
        },
        request=request,
    )
    await session.commit()
    return result


@school_router.get("/reminder-cycles")
async def get_school_reminder_cycles(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return the school's configured register reminder & update cycles."""
    if principal.effective_school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            code="SCHOOL_REQUIRED",
            message="Select a school context first.",
        )
    settings_row = (
        await session.execute(
            select(SchoolSettings).where(SchoolSettings.school_id == principal.effective_school_id)
        )
    ).scalar_one_or_none()
    nd = (settings_row.notification_defaults if settings_row else None) or {}
    meta = nd.get("reminder_cycles") if isinstance(nd.get("reminder_cycles"), dict) else {}
    return {
        "cycles": read_reminder_cycles(settings_row),
        "updated_at": meta.get("updated_at"),
        "updated_by": meta.get("updated_by"),
    }


@school_router.put("/reminder-cycles")
async def update_school_reminder_cycles(
    payload: ReminderCyclesUpdateRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("settings.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Update the school's register reminder & update cycles (Admin only)."""
    principal, _ = auth
    if principal.effective_school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            code="SCHOOL_REQUIRED",
            message="Select a school context first.",
        )
    actor_name = principal.user.full_name or principal.user.email
    result = await save_reminder_cycles(
        session,
        school_id=principal.effective_school_id,
        payload=payload,
        actor_name=actor_name,
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="school.reminder_cycles.update",
        resource_type="school_settings",
        resource_id=principal.effective_school_id,
        school_id=principal.effective_school_id,
        after_state={"cycles_count": len(result["cycles"])},
        request=request,
    )
    await session.commit()
    return result
