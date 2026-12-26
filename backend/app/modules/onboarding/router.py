"""School onboarding checklist and full data export (portability / exit guarantee)."""

from __future__ import annotations

import csv
import io
import json
import zipfile
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends, Request
from fastapi.responses import Response
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.exceptions import AppError
from app.modules.academics.models import (
    AcademicSession,
    Enrollment,
    SchoolClass,
    Section,
    Staff,
    Student,
)
from app.modules.audit.service import record_audit_event
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.auth.models import User
from app.modules.finance.models import FeeStructure, Invoice, Payment
from app.modules.rbac.evaluator import EffectiveAccess, require_permission
from app.modules.tenancy.models import School

router = APIRouter(prefix="/school", tags=["School Onboarding"])

TEACHER_ROLES = ("teacher", "class_teacher")


def _school_id(principal: AuthPrincipal):
    if principal.school_id is None or principal.school is None:
        raise AppError(
            status_code=400,
            title="No Tenant Bound",
            detail="Requires a school-scoped user.",
        )
    return principal.school_id


async def _count(session: AsyncSession, model: Any, *conds: Any) -> int:
    return int(
        (await session.execute(select(func.count()).select_from(model).where(*conds))).scalar_one()
    )


@router.get("/onboarding")
async def onboarding_checklist(
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("settings.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Go-live checklist for a new school: what is done and what to do next."""
    principal, _ = auth
    sid = _school_id(principal)
    school: School = principal.school  # type: ignore[assignment]
    b = school.branding_json or {}

    sessions = await _count(session, AcademicSession, AcademicSession.school_id == sid)
    classes = await _count(session, SchoolClass, SchoolClass.school_id == sid)
    sections = await _count(session, Section, Section.school_id == sid)
    structures = await _count(session, FeeStructure, FeeStructure.school_id == sid)
    students = await _count(session, Student, Student.school_id == sid, Student.status == "active")
    staff = await _count(session, Staff, Staff.school_id == sid)
    teacher_logins = await _count(
        session,
        User,
        User.school_id == sid,
        User.is_active.is_(True),
        User.primary_role.in_(TEACHER_ROLES),
    )
    payments = await _count(session, Payment, Payment.school_id == sid)

    steps = [
        {
            "id": "profile",
            "title": "Add school logo, address and phone",
            "hint": "Appears on receipts, reports and WhatsApp messages.",
            "done": bool(b.get("address") and (b.get("logo_data_url") or b.get("phone"))),
            "count": None,
            "tab": "settings",
        },
        {
            "id": "session",
            "title": "Create the academic session",
            "hint": "e.g. 2026-27 with its start and end dates.",
            "done": sessions > 0,
            "count": sessions,
            "tab": "academics",
        },
        {
            "id": "classes",
            "title": "Add classes and sections",
            "hint": "Nursery to 12th, with sections such as A / B.",
            "done": classes > 0 and sections > 0,
            "count": sections,
            "tab": "academics",
        },
        {
            "id": "fees",
            "title": "Set up class fee structures",
            "hint": "Fee heads and yearly amounts per class.",
            "done": structures > 0,
            "count": structures,
            "tab": "fees",
        },
        {
            "id": "students",
            "title": "Import students",
            "hint": "Download the Excel template in Students → Import, fill it, upload.",
            "done": students > 0,
            "count": students,
            "tab": "students",
        },
        {
            "id": "staff",
            "title": "Import staff / teachers",
            "hint": "Use the teacher import template in Staff.",
            "done": staff > 0,
            "count": staff,
            "tab": "staff",
        },
        {
            "id": "logins",
            "title": "Give teachers their logins",
            "hint": "Create users with the Teacher role so they can mark attendance.",
            "done": teacher_logins > 0,
            "count": teacher_logins,
            "tab": "users",
        },
        {
            "id": "payment",
            "title": "Collect a test fee payment",
            "hint": "Print the receipt to check your logo and details.",
            "done": payments > 0,
            "count": payments,
            "tab": "fees",
        },
    ]
    done = sum(1 for s in steps if s["done"])
    return {
        "steps": steps,
        "completed": done,
        "total": len(steps),
        "percent": round(done * 100 / len(steps)),
        "next_step": next((s["id"] for s in steps if not s["done"]), None),
    }


def _csv_bytes(header: list[str], rows: list[list[Any]]) -> bytes:
    buf = io.StringIO()
    w = csv.writer(buf)
    w.writerow(header)
    w.writerows(rows)
    return buf.getvalue().encode("utf-8-sig")  # opens cleanly in Excel


@router.get("/export")
async def export_school_data(
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("settings.manage")),
    session: AsyncSession = Depends(get_db),
) -> Response:
    """Download everything the school owns as a ZIP of Excel-friendly CSV files."""
    principal, _ = auth
    sid = _school_id(principal)
    school: School = principal.school  # type: ignore[assignment]

    active = (
        (
            await session.execute(
                select(AcademicSession).where(
                    AcademicSession.school_id == sid, AcademicSession.is_active.is_(True)
                )
            )
        )
        .scalars()
        .first()
    )
    stmt = (
        select(Student, SchoolClass.name, Section.name)
        .outerjoin(
            Enrollment,
            (Enrollment.student_id == Student.id)
            & (Enrollment.academic_session_id == (active.id if active else None))
            & (Enrollment.status == "active"),
        )
        .outerjoin(Section, Section.id == Enrollment.section_id)
        .outerjoin(SchoolClass, SchoolClass.id == Section.class_id)
        .where(Student.school_id == sid)
        .order_by(Student.admission_no)
    )
    students = [
        [
            s.admission_no,
            s.full_name,
            cls or "",
            sec or "",
            s.father_name or "",
            s.mother_name or "",
            s.phone or "",
            s.guardian_emergency_phone or "",
            s.address or "",
            s.city or "",
            s.state or "",
            s.gender or "",
            s.category or "",
            s.date_of_birth.isoformat() if s.date_of_birth else "",
            s.admission_date.isoformat(),
            s.status,
        ]
        for s, cls, sec in (await session.execute(stmt)).all()
    ]
    staff_rows = [
        [
            st.employee_code,
            st.full_name,
            st.designation,
            st.department,
            st.phone or "",
            st.gender or "",
            st.address or "",
            st.joining_date.isoformat(),
            st.employment_status,
        ]
        for st in (
            await session.execute(
                select(Staff).where(Staff.school_id == sid).order_by(Staff.employee_code)
            )
        )
        .scalars()
        .all()
    ]
    inv_rows = [
        [
            inv.invoice_number,
            adm,
            name,
            inv.issue_date.isoformat(),
            inv.due_date.isoformat(),
            str(inv.subtotal),
            str(inv.concession_amount),
            str(inv.net_amount),
            str(inv.paid_amount),
            inv.status,
        ]
        for inv, adm, name in (
            await session.execute(
                select(Invoice, Student.admission_no, Student.full_name)
                .join(Student, Student.id == Invoice.student_id)
                .where(Invoice.school_id == sid)
                .order_by(Invoice.invoice_number)
            )
        ).all()
    ]
    pay_rows = [
        [
            p.receipt_number,
            adm,
            name,
            p.paid_at.isoformat(),
            str(p.amount),
            str(p.misc_amount),
            p.payment_method,
            p.reference_no,
            p.particulars,
            p.status,
        ]
        for p, adm, name in (
            await session.execute(
                select(Payment, Student.admission_no, Student.full_name)
                .join(Student, Student.id == Payment.student_id)
                .where(Payment.school_id == sid)
                .order_by(Payment.paid_at)
            )
        ).all()
    ]

    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "students.csv",
            _csv_bytes(
                [
                    "admission_no",
                    "full_name",
                    "class",
                    "section",
                    "father_name",
                    "mother_name",
                    "phone",
                    "emergency_phone",
                    "address",
                    "city",
                    "state",
                    "gender",
                    "category",
                    "date_of_birth",
                    "admission_date",
                    "status",
                ],
                students,
            ),
        )
        zf.writestr(
            "staff.csv",
            _csv_bytes(
                [
                    "employee_code",
                    "full_name",
                    "designation",
                    "department",
                    "phone",
                    "gender",
                    "address",
                    "joining_date",
                    "employment_status",
                ],
                staff_rows,
            ),
        )
        zf.writestr(
            "fee_invoices.csv",
            _csv_bytes(
                [
                    "invoice_number",
                    "admission_no",
                    "student",
                    "issue_date",
                    "due_date",
                    "subtotal",
                    "concession",
                    "net_amount",
                    "paid_amount",
                    "status",
                ],
                inv_rows,
            ),
        )
        zf.writestr(
            "fee_payments.csv",
            _csv_bytes(
                [
                    "receipt_number",
                    "admission_no",
                    "student",
                    "paid_at",
                    "amount",
                    "misc_amount",
                    "method",
                    "reference",
                    "particulars",
                    "status",
                ],
                pay_rows,
            ),
        )
        zf.writestr(
            "school.json",
            json.dumps(
                {
                    "name": school.name,
                    "slug": school.slug,
                    "exported_at": datetime.now(UTC).isoformat(),
                    "counts": {
                        "students": len(students),
                        "staff": len(staff_rows),
                        "invoices": len(inv_rows),
                        "payments": len(pay_rows),
                    },
                },
                indent=2,
            ),
        )
        zf.writestr(
            "README.txt",
            "School data export from School OS.\n"
            "Open the .csv files in Excel or Google Sheets. This file is yours to keep.\n",
        )

    await record_audit_event(
        session,
        actor=principal.user,
        action="school.data.export",
        resource_type="school",
        resource_id=sid,
        school_id=sid,
        after_state={"students": len(students), "payments": len(pay_rows)},
        request=request,
    )
    filename = f"{school.slug}-data-export-{datetime.now(UTC):%Y%m%d}.zip"
    return Response(
        content=out.getvalue(),
        media_type="application/zip",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
