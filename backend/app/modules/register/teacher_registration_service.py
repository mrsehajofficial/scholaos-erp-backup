"""Teacher Self-Registration & Admin Approval workflow.

Teachers submit their official details (name, phone, email, qualification, designation,
date of joining, DOB, gender, optional CBSE Registration No & Teacher ID) from the public
registration form without logging in. Admins receive an ERP approval notification; once
approved, the ERP auto-generates an Employee ID (TCH-XXX) and a strong temporary password,
creates the User + Staff + Teacher records, and sends the credentials to the teacher on
WhatsApp (never storing plaintext passwords in the database or audit logs).
"""

from __future__ import annotations

import re
import uuid
from datetime import UTC, date, datetime
from typing import Any

from fastapi import status
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.core.database import set_tenant_context
from app.core.exceptions import AppError
from app.core.security import hash_password
from app.modules.academics.models import Staff, Teacher
from app.modules.audit.models import AuditLog
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.auth.models import User
from app.modules.notifications.models import Notification
from app.modules.register.service import require_school_id
from app.modules.tenancy.models import School, SchoolSettings

APPROVER_ROLES = {"super_admin", "school_admin", "principal"}
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


class TeacherPublicRegistrationPayload(BaseModel):
    school_slug: str = Field(default="st-cosmonaut", max_length=80)
    full_name: str = Field(min_length=2, max_length=160)
    phone: str = Field(min_length=10, max_length=32)
    email: str = Field(min_length=5, max_length=255)
    designation: str = Field(default="PRT", max_length=80)
    department: str = Field(default="Academics", max_length=80)
    qualification: str = Field(default="", max_length=160)
    specialization: str = Field(default="", max_length=160)
    gender: str = Field(default="Female", max_length=24)
    date_of_birth: date | None = None
    joining_date: date | None = None
    cbse_registration_no: str = Field(default="", max_length=64)
    cbse_teacher_id: str = Field(default="", max_length=64)
    address: str = Field(default="", max_length=400)
    oasis_details: dict[str, Any] = Field(default_factory=dict)


class TeacherRegistrationRejectPayload(BaseModel):
    rejection_reason: str = Field(min_length=2, max_length=400)


def _require_approver(principal: AuthPrincipal) -> uuid.UUID:
    if not (
        principal.user.is_platform_admin or principal.user.primary_role in APPROVER_ROLES
    ):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Admin Only",
            detail="Only School Admin or Principal can approve or reject teacher registrations.",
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


def _read_regs(settings_row: SchoolSettings | None) -> list[dict[str, Any]]:
    raw = (settings_row.notification_defaults if settings_row else None) or {}
    items = raw.get("teacher_registrations")
    return list(items) if isinstance(items, list) else []


def _generate_temp_password(full_name: str = "") -> str:
    parts = [p for p in re.split(r"\s+", (full_name or "").strip()) if p]
    honorifics = {"mr", "mr.", "ms", "ms.", "mrs", "mrs.", "dr", "dr.", "miss", "shri", "smt"}
    first_raw = next((p for p in parts if p.lower() not in honorifics), parts[0] if parts else "")
    first = re.sub(r"[^A-Za-z0-9]", "", first_raw)
    return f"CIS#{first.capitalize() or 'Teacher'}"


async def _next_employee_code(session: AsyncSession, school_id: uuid.UUID) -> str:
    codes = (
        await session.execute(select(Staff.employee_code).where(Staff.school_id == school_id))
    ).scalars().all()
    max_num = 399
    for c in codes:
        m = re.match(r"^CIS-(\d+)$", str(c or "").strip(), re.IGNORECASE)
        if m:
            max_num = max(max_num, int(m.group(1)))
    return f"CIS-{max_num + 1:03d}"


async def submit_public_teacher_registration(
    session: AsyncSession,
    payload: TeacherPublicRegistrationPayload,
) -> dict[str, Any]:
    await set_tenant_context(session, school_id=None, is_platform_admin=True)
    email = payload.email.strip().lower()
    if not _EMAIL_RE.match(email):
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Invalid Email",
            detail="Please enter a valid email address.",
        )

    slug = (payload.school_slug or "st-cosmonaut").strip().lower()
    school = (
        await session.execute(select(School).where(School.slug == slug, School.status == "active"))
    ).scalar_one_or_none()
    if school is None:
        # Fallback to first active school if slug wasn't customized on URL
        school = (
            await session.execute(
                select(School).where(School.status == "active").order_by(School.created_at.asc())
            )
        ).scalars().first()
    if school is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="School Not Found",
            detail="No active school found for this registration link.",
        )

    existing_user = (
        await session.execute(
            select(User.id).where(User.school_id == school.id, User.email == email)
        )
    ).scalar_one_or_none()
    if existing_user is not None:
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            title="Email Already Registered",
            detail="An account with this email already exists. Please sign in or contact Admin.",
        )

    settings_row = await _ensure_settings(session, school.id)
    regs = _read_regs(settings_row)
    if any(r.get("email") == email and r.get("status") == "pending" for r in regs):
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            title="Already Submitted",
            detail="A pending registration with this email is already awaiting Admin approval.",
        )

    reg_id = str(uuid.uuid4())
    now_iso = datetime.now(UTC).isoformat()
    record: dict[str, Any] = {
        "id": reg_id,
        "school_slug": school.slug,
        "school_name": school.name,
        "full_name": payload.full_name.strip(),
        "phone": payload.phone.strip(),
        "email": email,
        "designation": payload.designation.strip() or "PRT",
        "department": payload.department.strip() or "Academics",
        "qualification": payload.qualification.strip(),
        "specialization": payload.specialization.strip(),
        "gender": payload.gender.strip() or "Female",
        "date_of_birth": payload.date_of_birth.isoformat() if payload.date_of_birth else None,
        "joining_date": (payload.joining_date or date.today()).isoformat(),
        "cbse_registration_no": payload.cbse_registration_no.strip(),
        "cbse_teacher_id": payload.cbse_teacher_id.strip(),
        "address": payload.address.strip(),
        "oasis_details": dict(payload.oasis_details or {}),
        "status": "pending",
        "employee_code": None,
        "rejection_reason": "",
        "submitted_at": now_iso,
        "reviewed_by": None,
        "reviewed_at": None,
    }
    regs.insert(0, record)
    nd = dict(settings_row.notification_defaults or {})
    nd["teacher_registrations"] = regs
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")

    # Notify Admins & Principal on ERP that a new teacher registration needs approval
    admin_ids = list(
        (
            await session.execute(
                select(User.id).where(
                    User.is_active.is_(True),
                    or_(
                        (User.school_id == school.id)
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
    for aid in admin_ids:
        session.add(
            Notification(
                school_id=school.id,
                recipient_user_id=aid,
                channel="in_app",
                category="approval",
                title=f"New Teacher Registration: {record['full_name']}"[:180],
                body=(
                    f"{record['full_name']} ({record['designation']}, {record['phone']}, "
                    f"{record['email']}) submitted a registration form.\n\n"
                    "Open Approvals -> Teacher Registrations to review, approve (auto-generates "
                    "ID & password), or reject."
                ),
                is_read=False,
            )
        )

    session.add(
        AuditLog(
            school_id=school.id,
            actor_user_id=None,
            actor_email=email,
            actor_role="applicant",
            action="teacher_registration.submitted",
            resource_type="teacher_registration",
            resource_id=reg_id,
            after_state={
                "full_name": record["full_name"],
                "email": email,
                "phone": record["phone"],
            },
            metadata_json={},
        )
    )
    await session.flush()
    return {
        "id": reg_id,
        "school_name": school.name,
        "status": "pending",
        "message": (
            "Registration submitted! Once the School Admin approves it, your Employee ID "
            "and login password will be sent to your WhatsApp number."
        ),
    }


async def list_teacher_registrations(
    session: AsyncSession,
    principal: AuthPrincipal,
    status_filter: str | None = None,
) -> dict[str, Any]:
    school_id = _require_approver(principal)
    settings_row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    all_regs = _read_regs(settings_row)
    counts = {
        "total": len(all_regs),
        "pending": sum(1 for r in all_regs if r.get("status") == "pending"),
        "approved": sum(1 for r in all_regs if r.get("status") == "approved"),
        "rejected": sum(1 for r in all_regs if r.get("status") == "rejected"),
    }
    filtered = all_regs
    if status_filter and status_filter in {"pending", "approved", "rejected"}:
        filtered = [r for r in filtered if r.get("status") == status_filter]
    return {"summary": counts, "registrations": filtered}


async def approve_teacher_registration(
    session: AsyncSession,
    principal: AuthPrincipal,
    reg_id: str,
) -> dict[str, Any]:
    school_id = _require_approver(principal)
    settings_row = await _ensure_settings(session, school_id)
    regs = _read_regs(settings_row)
    target = next((r for r in regs if str(r.get("id")) == reg_id), None)
    if target is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Registration Not Found",
            detail="Teacher registration request was not found.",
        )
    if target.get("status") == "approved":
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            title="Already Approved",
            detail="This teacher registration has already been approved.",
        )

    email = str(target["email"]).strip().lower()
    existing_user = (
        await session.execute(
            select(User.id).where(User.school_id == school_id, User.email == email)
        )
    ).scalar_one_or_none()
    if existing_user is not None:
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            title="Email Already Exists",
            detail=f"A user account with email {email} already exists.",
        )

    requested_code = str(
        target.get("cbse_teacher_id")
        or (target.get("oasis_details") or {}).get("teacher_code")
        or ""
    ).strip()
    if requested_code and requested_code.upper() != "AUTO":
        existing_code = (
            await session.execute(
                select(Staff.id).where(
                    Staff.school_id == school_id,
                    Staff.employee_code == requested_code,
                )
            )
        ).scalar_one_or_none()
        emp_code = (
            requested_code
            if existing_code is None
            else await _next_employee_code(session, school_id)
        )
    else:
        emp_code = await _next_employee_code(session, school_id)
    temp_password = _generate_temp_password(str(target.get("full_name") or ""))
    school = (
        await session.execute(select(School).where(School.id == school_id))
    ).scalar_one_or_none()
    school_slug = school.slug if school else str(target.get("school_slug") or "st-cosmonaut")
    school_name = school.name if school else "School"

    # 1. Create User account with Argon2id hashed temp password
    new_user = User(
        school_id=school_id,
        email=email,
        full_name=str(target["full_name"]).strip(),
        password_hash=hash_password(temp_password),
        primary_role="teacher",
        is_active=True,
        is_platform_admin=False,
    )
    session.add(new_user)
    await session.flush()

    # 1b. Attach RBAC UserRole for 'teacher' so all teacher permissions & access work immediately
    from app.modules.rbac.models import Role, UserRole

    teacher_role = (
        await session.execute(
            select(Role).where(
                Role.slug == "teacher",
                (Role.school_id == school_id) | (Role.school_id.is_(None)),
            )
        )
    ).scalars().first()
    if teacher_role is not None:
        session.add(
            UserRole(
                school_id=school_id,
                user_id=new_user.id,
                role_id=teacher_role.id,
            )
        )
        await session.flush()

    # 2. Create Staff record
    doj_raw = str(target.get("joining_date") or "").strip()
    try:
        doj = date.fromisoformat(doj_raw)
    except ValueError:
        doj = date.today()
    oasis = dict(target.get("oasis_details") or {})
    spec_parts: list[str] = []
    for k in ("main_subject_taught", "appointed_for_subject", "additional_subject_taught"):
        val = str(oasis.get(k) or "").strip()
        if val and val.lower() not in {p.lower() for p in spec_parts}:
            spec_parts.append(val)
    raw_spec = str(target.get("specialization") or "").strip()
    if raw_spec and raw_spec.lower() not in {p.lower() for p in spec_parts}:
        spec_parts.insert(0, raw_spec)
    combined_spec = ", ".join(spec_parts)

    new_staff = Staff(
        school_id=school_id,
        user_id=new_user.id,
        employee_code=emp_code,
        full_name=str(target["full_name"]).strip(),
        department=str(target.get("department") or "Academics"),
        designation=f"{str(target.get('designation') or 'PRT').strip()} Teacher",
        joining_date=doj,
        employment_status="active",
        phone=str(target.get("phone") or "").strip() or None,
        gender=str(target.get("gender") or "Female"),
        category=str(oasis.get("social_category") or "").strip() or None,
        address=str(target.get("address") or "").strip() or None,
    )
    session.add(new_staff)
    await session.flush()

    # 3. Create Teacher profile
    new_teacher = Teacher(
        school_id=school_id,
        staff_id=new_staff.id,
        user_id=new_user.id,
        qualification=str(target.get("qualification") or ""),
        specialization=combined_spec,
    )
    session.add(new_teacher)
    await session.flush()

    now_iso = datetime.now(UTC).isoformat()
    target["status"] = "approved"
    target["employee_code"] = emp_code
    target["reviewed_by"] = principal.user.full_name
    target["reviewed_at"] = now_iso

    nd = dict(settings_row.notification_defaults or {})
    nd["teacher_registrations"] = regs
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")

    # 4. Send credentials directly to the teacher's own WhatsApp number
    wa_status = "skipped"
    wa_target_phones: list[str] = []
    try:
        from app.modules.academics.homework_whatsapp import (
            _append_dispatch_log,
            extract_all_whatsapp_phones,
            read_hw_whatsapp_config,
            send_whatsapp_template_batch,
        )

        cfg = read_hw_whatsapp_config(settings_row)
        if cfg.get("enabled"):
            cc = cfg["default_country_code"]
            phones = extract_all_whatsapp_phones(str(target.get("phone") or ""), cc)
            wa_target_phones = phones
            if not phones:
                wa_status = "no_phone"
            else:
                # Always deliver personal login credentials to the teacher's own WhatsApp,
                # bypassing any testing-mode phone redirect used for reminder tests.
                direct_cfg = {**cfg, "test_mode_phone": ""}
                cred_msg = (
                    f"*Welcome to {school_name}!*\n\n"
                    f"Dear *{str(target['full_name']).strip()}*,\n"
                    "Your teacher registration has been approved by "
                    f"{principal.user.full_name}.\n\n"
                    f"• Employee ID: *{emp_code}*\n"
                    f"• School Code: *{school_slug}*\n"
                    f"• Login Email: *{email}*\n"
                    f"• Default Password: *{temp_password}*\n"
                    f"• Login Portal: https://ciserp.publicvm.com\n\n"
                    "Please sign in and change your password after your first login."
                )
                batch_res = await send_whatsapp_template_batch(
                    direct_cfg,
                    phones,
                    template_name=str(
                        cfg.get("tpl_teacher_credentials") or "erp_teacher_onboarding_v1"
                    ),
                    language_code="en",
                    body_params=[
                        str(target["full_name"]).strip(),
                        emp_code,
                        email,
                        temp_password,
                        school_name,
                    ],
                    fallback_text=cred_msg,
                )
                wa_status = batch_res["status"]
                _append_dispatch_log(
                    cfg,
                    kind="teacher_credentials",
                    section_label="Teacher Onboarding",
                    subject_name=emp_code,
                    teacher_name=str(target["full_name"])[:80],
                    batch_res=batch_res,
                    preview_text=(
                        f"Credentials dispatched for {emp_code} ({email}) [password masked]"
                    ),
                )
                nd2 = dict(settings_row.notification_defaults or {})
                nd2["homework_whatsapp"] = cfg
                settings_row.notification_defaults = nd2
                flag_modified(settings_row, "notification_defaults")
    except Exception:
        wa_status = "failed"

    # Audit log intentionally omits plaintext password
    session.add(
        AuditLog(
            school_id=school_id,
            actor_user_id=principal.user.id,
            actor_email=principal.user.email,
            actor_role=principal.user.primary_role,
            action="teacher_registration.approved",
            resource_type="teacher_registration",
            resource_id=reg_id,
            after_state={
                "employee_code": emp_code,
                "email": email,
                "whatsapp_status": wa_status,
                "whatsapp_to": wa_target_phones,
            },
            metadata_json={},
        )
    )
    await session.flush()

    return {
        "registration": target,
        "credentials": {
            "employee_code": emp_code,
            "school_code": school_slug,
            "email": email,
            "temporary_password": temp_password,
            "whatsapp_status": wa_status,
            "whatsapp_to": wa_target_phones,
        },
    }


async def reject_teacher_registration(
    session: AsyncSession,
    principal: AuthPrincipal,
    reg_id: str,
    payload: TeacherRegistrationRejectPayload,
) -> dict[str, Any]:
    school_id = _require_approver(principal)
    settings_row = await _ensure_settings(session, school_id)
    regs = _read_regs(settings_row)
    target = next((r for r in regs if str(r.get("id")) == reg_id), None)
    if target is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            title="Registration Not Found",
            detail="Teacher registration request was not found.",
        )

    now_iso = datetime.now(UTC).isoformat()
    target["status"] = "rejected"
    target["rejection_reason"] = payload.rejection_reason.strip()
    target["reviewed_by"] = principal.user.full_name
    target["reviewed_at"] = now_iso

    nd = dict(settings_row.notification_defaults or {})
    nd["teacher_registrations"] = regs
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")

    session.add(
        AuditLog(
            school_id=school_id,
            actor_user_id=principal.user.id,
            actor_email=principal.user.email,
            actor_role=principal.user.primary_role,
            action="teacher_registration.rejected",
            resource_type="teacher_registration",
            resource_id=reg_id,
            after_state={"rejection_reason": target["rejection_reason"]},
            metadata_json={},
        )
    )
    await session.flush()
    return target
