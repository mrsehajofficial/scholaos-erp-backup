from __future__ import annotations

import uuid
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any

from fastapi import Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.modules.academics.models import StudentBehaviourRecord
from app.modules.approvals.models import ApprovalRequest
from app.modules.attendance.models import StudentAttendanceRecord
from app.modules.audit.service import record_audit_event
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.auth.models import User
from app.modules.finance.models import Concession, FinancialLedgerEntry, Invoice, Payment
from app.modules.notifications.models import Notification
from app.modules.operations.models import StudentCertificate, StudentGatepass

REQUEST_TYPE_LABELS: dict[str, str] = {
    "syllabus_mark": "Syllabus Milestone",
    "attendance_correction": "Attendance Correction",
    "behaviour_record": "Student Behaviour",
    "fee_concession": "Fee Concession",
    "payment_void": "Receipt Cancellation",
    "certificate_issue": "Certificate / TC",
    "gatepass_issue": "Student Gatepass",
}


def is_admin_approver(user: User) -> bool:
    """Only School Admins and Super Admin may bypass or decide approvals."""
    return bool(user.is_platform_admin or user.primary_role in {"super_admin", "school_admin"})


async def notify_school_admins(
    session: AsyncSession,
    school_id: uuid.UUID,
    *,
    title: str,
    body: str,
    exclude_user_id: uuid.UUID | None = None,
) -> int:
    """Create in-app notifications for all active school admins."""
    stmt = select(User.id).where(
        User.school_id == school_id,
        User.is_active.is_(True),
        User.primary_role == "school_admin",
    )
    if exclude_user_id is not None:
        stmt = stmt.where(User.id != exclude_user_id)
    admin_ids = list((await session.execute(stmt)).scalars().all())
    for uid in admin_ids:
        session.add(
            Notification(
                school_id=school_id,
                recipient_user_id=uid,
                channel="in_app",
                category="approval",
                title=title[:180],
                body=body,
            )
        )
    return len(admin_ids)


async def notify_user(
    session: AsyncSession,
    school_id: uuid.UUID,
    user_id: uuid.UUID | None,
    *,
    title: str,
    body: str,
) -> None:
    if user_id is None:
        return
    session.add(
        Notification(
            school_id=school_id,
            recipient_user_id=user_id,
            channel="in_app",
            category="approval",
            title=title[:180],
            body=body,
        )
    )


async def create_approval_request(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    request_type: str,
    target_table: str,
    target_id: uuid.UUID | None,
    title: str,
    summary: str,
    payload_json: dict[str, Any],
    actor: User,
) -> ApprovalRequest:
    req = ApprovalRequest(
        school_id=school_id,
        request_type=request_type,
        target_table=target_table,
        target_id=target_id,
        title=title[:200],
        summary=summary[:500],
        payload_json=payload_json,
        status="pending",
        requested_by_user_id=actor.id,
    )
    session.add(req)
    await session.flush()
    label = REQUEST_TYPE_LABELS.get(request_type, request_type)
    await notify_school_admins(
        session,
        school_id,
        title=f"Approval Needed: {label}",
        body=f"{actor.full_name}: {title} — {summary}".strip(" —"),
        exclude_user_id=actor.id,
    )
    return req


async def void_payment_atomic(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    payment: Payment,
    actor_id: uuid.UUID,
    reason: str,
) -> dict[str, Any]:
    """Void a completed payment, restore invoice balance, and post reversing ledger entries."""
    if payment.status == "voided":
        raise AppError(status_code=409, title="Already Voided", detail="Receipt is already voided.")
    inv = (
        await session.execute(
            select(Invoice).where(Invoice.school_id == school_id, Invoice.id == payment.invoice_id)
        )
    ).scalar_one_or_none()
    if inv is None:
        raise AppError(status_code=404, title="Not Found", detail="Linked invoice not found.")

    amt = Decimal(str(payment.amount)).quantize(Decimal("0.01"))
    payment.status = "voided"
    inv.paid_amount = max(Decimal("0.00"), (inv.paid_amount - amt).quantize(Decimal("0.01")))
    inv.status = (
        "paid"
        if inv.paid_amount >= inv.net_amount
        else ("partial" if inv.paid_amount > Decimal("0.00") else "pending")
    )
    grp = uuid.uuid4()
    session.add_all(
        [
            FinancialLedgerEntry(
                school_id=school_id,
                entry_group_id=grp,
                account_code="1200-ACCOUNTS-RECEIVABLE",
                debit=amt,
                credit=Decimal("0.00"),
                reference_type="payment_void",
                reference_id=payment.id,
                narration=f"Void receipt {payment.receipt_number}: {reason}".strip(": "),
                created_by=actor_id,
            ),
            FinancialLedgerEntry(
                school_id=school_id,
                entry_group_id=grp,
                account_code="1000-CASH-BANK",
                debit=Decimal("0.00"),
                credit=amt,
                reference_type="payment_void",
                reference_id=payment.id,
                narration=f"Reversal for {payment.receipt_number}",
                created_by=actor_id,
            ),
        ]
    )
    await session.flush()
    return {
        "payment_id": str(payment.id),
        "receipt_number": payment.receipt_number,
        "invoice_id": str(inv.id),
        "invoice_status": inv.status,
        "new_paid_amount": str(inv.paid_amount),
    }


async def apply_concession_atomic(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    inv: Invoice,
    amount: Decimal,
    reason: str,
    actor_id: uuid.UUID,
) -> dict[str, Any]:
    amt = amount.quantize(Decimal("0.01"))
    if inv.concession_amount + amt > inv.subtotal:
        raise AppError(status_code=400, title="Invalid Concession", detail="Exceeds subtotal.")
    conc = Concession(
        school_id=school_id,
        invoice_id=inv.id,
        student_id=inv.student_id,
        reason=reason,
        amount=amt,
        approved_by=actor_id,
    )
    session.add(conc)
    inv.concession_amount = (inv.concession_amount + amt).quantize(Decimal("0.01"))
    inv.net_amount = (inv.subtotal - inv.concession_amount).quantize(Decimal("0.01"))
    if inv.paid_amount >= inv.net_amount:
        inv.status = "paid"

    grp = uuid.uuid4()
    session.add_all(
        [
            FinancialLedgerEntry(
                school_id=school_id,
                entry_group_id=grp,
                account_code="4100-FEE-CONCESSIONS",
                debit=amt,
                credit=Decimal("0.00"),
                reference_type="concession",
                reference_id=inv.id,
                narration=f"Concession on {inv.invoice_number}: {reason}",
                created_by=actor_id,
            ),
            FinancialLedgerEntry(
                school_id=school_id,
                entry_group_id=grp,
                account_code="1200-ACCOUNTS-RECEIVABLE",
                debit=Decimal("0.00"),
                credit=amt,
                reference_type="concession",
                reference_id=inv.id,
                narration=f"Receivable reduced for {inv.invoice_number}",
                created_by=actor_id,
            ),
        ]
    )
    await session.flush()
    return {
        "invoice_id": str(inv.id),
        "concession_amount": str(inv.concession_amount),
        "net_amount": str(inv.net_amount),
        "balance": str(inv.net_amount - inv.paid_amount),
    }


async def decide_central_approval(
    session: AsyncSession,
    *,
    principal: AuthPrincipal,
    school_id: uuid.UUID,
    approval_id: uuid.UUID,
    approve: bool,
    remark: str,
    request: Request,
) -> dict[str, Any]:
    if not is_admin_approver(principal.user):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Admin Required",
            detail="Only Administrators can approve or reject requests.",
        )
    req = (
        await session.execute(
            select(ApprovalRequest).where(
                ApprovalRequest.school_id == school_id,
                ApprovalRequest.id == approval_id,
            )
        )
    ).scalar_one_or_none()
    if req is None:
        raise AppError(status_code=404, title="Not Found", detail="Approval request not found.")
    if req.status != "pending":
        raise AppError(
            status_code=409,
            title="Already Reviewed",
            detail=f"This request is already {req.status}.",
        )
    clean_remark = remark.strip()
    if not approve and not clean_remark:
        raise AppError(
            status_code=422,
            title="Remark Required",
            detail="Provide a short reason when rejecting a request.",
        )

    new_status = "approved" if approve else "rejected"
    p = req.payload_json or {}

    if req.request_type == "attendance_correction" and approve:
        rec = (
            await session.execute(
                select(StudentAttendanceRecord).where(
                    StudentAttendanceRecord.school_id == school_id,
                    StudentAttendanceRecord.id == req.target_id,
                )
            )
        ).scalar_one_or_none()
        if rec is None:
            raise AppError(status_code=404, title="Not Found", detail="Attendance record missing.")
        if p.get("status"):
            rec.status = str(p["status"])
        if "remarks" in p and p["remarks"] is not None:
            rec.remarks = str(p["remarks"])
        for bool_f in ("homework_completed", "book_completed", "uniform_proper"):
            if bool_f in p and p[bool_f] is not None:
                setattr(rec, bool_f, bool(p[bool_f]))
        if "uniform_remark" in p and p["uniform_remark"] is not None:
            rec.uniform_remark = str(p["uniform_remark"])
        rec.sync_version = int(rec.sync_version or 1) + 1
        rec.updated_at = datetime.now(UTC)

    elif req.request_type == "behaviour_record":
        ids_raw = p.get("record_ids") or ([str(req.target_id)] if req.target_id else [])
        rec_uuids = [uuid.UUID(str(x)) for x in ids_raw]
        if rec_uuids:
            rows = (
                (
                    await session.execute(
                        select(StudentBehaviourRecord).where(
                            StudentBehaviourRecord.school_id == school_id,
                            StudentBehaviourRecord.id.in_(rec_uuids),
                        )
                    )
                )
                .scalars()
                .all()
            )
            for r in rows:
                r.approval_status = new_status

            if approve and rows:
                try:
                    from app.modules.academics.homework_whatsapp import (
                        _append_dispatch_log,
                        extract_all_whatsapp_phones,
                        read_hw_whatsapp_config,
                        send_whatsapp_template_batch,
                    )
                    from app.modules.academics.models import SchoolClass, Section, Student
                    from app.modules.schools.models import School, SchoolSettings

                    s_row = (
                        await session.execute(
                            select(SchoolSettings).where(SchoolSettings.school_id == school_id)
                        )
                    ).scalar_one_or_none()
                    cfg = read_hw_whatsapp_config(s_row) if s_row else {}
                    if cfg.get("enabled"):
                        school = (
                            await session.execute(select(School).where(School.id == school_id))
                        ).scalar_one_or_none()
                        school_name = school.name if school else "School"
                        cc = cfg["default_country_code"]
                        tpl_name = str(
                            cfg.get("tpl_student_daily_alert") or "erp_student_daily_alert_v2"
                        )
                        for r in rows:
                            st = (
                                await session.execute(
                                    select(Student).where(
                                        Student.school_id == school_id,
                                        Student.id == r.student_id,
                                    )
                                )
                            ).scalar_one_or_none()
                            if st is None:
                                continue
                            sec_label = "Class"
                            if r.section_id:
                                sr = (
                                    await session.execute(
                                        select(SchoolClass.name, Section.name)
                                        .select_from(Section)
                                        .join(SchoolClass, SchoolClass.id == Section.class_id)
                                        .where(
                                            Section.school_id == school_id,
                                            Section.id == r.section_id,
                                        )
                                    )
                                ).first()
                                if sr:
                                    sec_label = f"{sr[0]} - {sr[1]}"
                            raw_phone = " ".join(
                                str(x or "")
                                for x in (
                                    getattr(st, "phone", None),
                                    getattr(st, "guardian_emergency_phone", None),
                                )
                            )
                            phones = extract_all_whatsapp_phones(raw_phone, cc)
                            dt_str = r.observed_date.strftime("%d %b %Y")
                            cat_label = str(r.category or "").replace("_", " ").title()
                            eval_label = str(r.evaluation_type or "").replace("_", " ").title()
                            summary = (
                                f"Behaviour ({eval_label} - {cat_label}): "
                                f"{r.title or 'Observation'}"
                                f"{f' | Remark: {r.remarks}' if r.remarks else ''}"
                            )
                            res = await send_whatsapp_template_batch(
                                cfg,
                                phones,
                                template_name=tpl_name,
                                body_params=[
                                    st.full_name,
                                    sec_label,
                                    dt_str,
                                    summary[:800],
                                    school_name,
                                ],
                                fallback_text=(
                                    f"*{school_name} — Behaviour Update*\n\n"
                                    f"Student: *{st.full_name}* ({sec_label})\n"
                                    f"Date: *{dt_str}*\n{summary}"
                                ),
                            )
                            _append_dispatch_log(
                                cfg,
                                kind="behaviour_approval_alert",
                                section_label=sec_label,
                                subject_name=cat_label,
                                teacher_name=st.full_name[:80],
                                batch_res=res,
                                preview_text=summary[:250],
                            )
                        from sqlalchemy.orm.attributes import flag_modified

                        nd = dict(s_row.notification_defaults or {})
                        nd["homework_whatsapp"] = cfg
                        s_row.notification_defaults = nd
                        flag_modified(s_row, "notification_defaults")
                except Exception:  # noqa: BLE001
                    pass

    elif req.request_type == "fee_concession" and approve:
        inv = (
            await session.execute(
                select(Invoice).where(Invoice.school_id == school_id, Invoice.id == req.target_id)
            )
        ).scalar_one_or_none()
        if inv is None:
            raise AppError(status_code=404, title="Not Found", detail="Invoice not found.")
        await apply_concession_atomic(
            session,
            school_id=school_id,
            inv=inv,
            amount=Decimal(str(p["amount"])),
            reason=str(p.get("reason", "")),
            actor_id=principal.user.id,
        )

    elif req.request_type == "payment_void" and approve:
        pmt = (
            await session.execute(
                select(Payment).where(Payment.school_id == school_id, Payment.id == req.target_id)
            )
        ).scalar_one_or_none()
        if pmt is None:
            raise AppError(status_code=404, title="Not Found", detail="Payment receipt not found.")
        await void_payment_atomic(
            session,
            school_id=school_id,
            payment=pmt,
            actor_id=principal.user.id,
            reason=str(p.get("reason", clean_remark)),
        )

    elif req.request_type == "certificate_issue":
        cert = (
            await session.execute(
                select(StudentCertificate).where(
                    StudentCertificate.school_id == school_id,
                    StudentCertificate.id == req.target_id,
                )
            )
        ).scalar_one_or_none()
        if cert is not None:
            cert.approval_status = new_status

    elif req.request_type == "gatepass_issue":
        gp = (
            await session.execute(
                select(StudentGatepass).where(
                    StudentGatepass.school_id == school_id,
                    StudentGatepass.id == req.target_id,
                )
            )
        ).scalar_one_or_none()
        if gp is not None:
            gp.approval_status = new_status
            gp.status = "issued" if approve else "rejected"

    req.status = new_status
    req.reviewed_by_user_id = principal.user.id
    req.reviewed_at = datetime.now(UTC)
    req.review_remark = clean_remark
    await session.flush()

    type_lbl = REQUEST_TYPE_LABELS.get(req.request_type, req.request_type)
    await notify_user(
        session,
        school_id,
        req.requested_by_user_id,
        title=f"Request {new_status.title()}: {req.title}",
        body=clean_remark or f"Your {type_lbl} request was {new_status}.",
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action=f"approvals.{req.request_type}.{new_status}",
        resource_type="approval_request",
        resource_id=req.id,
        school_id=school_id,
        after_state={"status": new_status, "remark": clean_remark},
        request=request,
    )
    return {"id": str(req.id), "status": new_status}
