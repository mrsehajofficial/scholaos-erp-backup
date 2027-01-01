"""Auto-allocating Fee Deposit service (Admission -> Tuition+Transport -> Misc overflow).

Uses the uploaded Class Fee Structure as the source of truth for Total Fee,
removes manual Monthly / Payment Category selection, and supports optional
Deposit-time Discount with live PostgreSQL Invoice, Payment & Ledger sync.
"""

from __future__ import annotations

import copy
import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any, Literal

from fastapi import Request
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.core.exceptions import AppError
from app.modules.academics.homework_whatsapp import _ensure_school_settings
from app.modules.academics.models import AcademicSession, Enrollment, SchoolClass, Section, Student
from app.modules.academics.student_fee_ledger import LEDGER_KEY
from app.modules.audit.service import record_audit_event
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.finance.ledger_crud import _get_or_create_fee_head
from app.modules.finance.models import (
    FeeHead,
    FeeStructure,
    FinancialLedgerEntry,
    Invoice,
    InvoiceLine,
    Payment,
)

ZERO = Decimal("0.00")


def _q2(val: Decimal | float | int | str | None) -> Decimal:
    try:
        d = Decimal(str(val if val is not None else "0"))
        if d < ZERO:
            return ZERO
        return d.quantize(Decimal("0.01"))
    except Exception:
        return ZERO


class FeeDepositRequest(BaseModel):
    student_id: uuid.UUID
    academic_session_id: uuid.UUID
    amount: Decimal = Field(default=ZERO, ge=ZERO)
    discount_amount: Decimal = Field(default=ZERO, ge=ZERO)
    payment_date: date | None = None
    student_type: str = Field(default="", max_length=40)
    note: str = Field(default="", max_length=160)
    payment_method: Literal["cash", "cheque"] = "cash"
    cheque_no: str = Field(default="", max_length=60)
    idempotency_key: str = Field(
        default_factory=lambda: f"dep-{uuid.uuid4().hex[:16]}", min_length=4, max_length=80
    )


def _classify_head(name: str, code: str) -> Literal["admission", "transport", "tuition"]:
    key = f"{name} {code}".lower()
    if "adm" in key:
        return "admission"
    if "trans" in key or "bus" in key or "convey" in key:
        return "transport"
    return "tuition"


def compute_waterfall(
    *,
    total_fee: Decimal,
    admission_target: Decimal,
    already_paid: Decimal,
    existing_discount: Decimal,
    deposit_amount: Decimal,
    discount_amount: Decimal,
) -> dict[str, Decimal]:
    """Deterministic waterfall: 1. Admission -> 2. Tuition+Transport -> 3. Miscellaneous."""
    total_fee = _q2(total_fee)
    admission_target = _q2(admission_target)
    already_paid = _q2(already_paid)
    existing_discount = _q2(existing_discount)
    deposit_amount = _q2(deposit_amount)
    discount_amount = _q2(discount_amount)

    total_discount = _q2(existing_discount + discount_amount)
    net_fee = _q2(max(ZERO, total_fee - total_discount))
    adm_cap = min(admission_target, net_fee)
    tt_cap = _q2(max(ZERO, net_fee - adm_cap))

    before_adm = min(already_paid, adm_cap)
    before_tt = min(_q2(max(ZERO, already_paid - adm_cap)), tt_cap)
    before_misc = _q2(max(ZERO, already_paid - net_fee))

    new_total_paid = _q2(already_paid + deposit_amount)
    after_adm = min(new_total_paid, adm_cap)
    after_tt = min(_q2(max(ZERO, new_total_paid - adm_cap)), tt_cap)
    after_misc = _q2(max(ZERO, new_total_paid - net_fee))

    return {
        "total_fee": total_fee,
        "existing_discount": existing_discount,
        "discount_amount": discount_amount,
        "total_discount": total_discount,
        "net_fee": net_fee,
        "admission_cap": adm_cap,
        "tuition_transport_cap": tt_cap,
        "before_admission": before_adm,
        "before_tuition_transport": before_tt,
        "before_misc": before_misc,
        "after_admission": after_adm,
        "after_tuition_transport": after_tt,
        "after_misc": after_misc,
        "delta_admission": _q2(max(ZERO, after_adm - before_adm)),
        "delta_tuition_transport": _q2(max(ZERO, after_tt - before_tt)),
        "delta_misc": _q2(max(ZERO, after_misc - before_misc)),
        "already_paid": already_paid,
        "new_total_paid": new_total_paid,
        "pending_balance": _q2(max(ZERO, net_fee - new_total_paid)),
    }


async def get_student_deposit_summary(
    session: AsyncSession,
    school_id: uuid.UUID,
    student_id: uuid.UUID,
    academic_session_id: uuid.UUID | None = None,
    student_type: str | None = None,
) -> dict[str, Any]:
    student = (
        await session.execute(
            select(Student).where(Student.school_id == school_id, Student.id == student_id)
        )
    ).scalar_one_or_none()
    if student is None:
        raise AppError(status_code=404, title="Not Found", detail="Student not found.")

    enr_stmt = (
        select(
            Enrollment.academic_session_id,
            AcademicSession.name,
            SchoolClass.id,
            SchoolClass.name,
            Section.name,
            Section.id,
        )
        .select_from(Enrollment)
        .join(Section, Section.id == Enrollment.section_id)
        .join(SchoolClass, SchoolClass.id == Section.class_id)
        .join(AcademicSession, AcademicSession.id == Enrollment.academic_session_id)
        .where(
            Enrollment.school_id == school_id,
            Enrollment.student_id == student_id,
            Enrollment.status == "active",
        )
    )
    enr = (await session.execute(enr_stmt)).first()
    eff_session_id = academic_session_id or (enr[0] if enr else None)
    class_id = enr[2] if enr else None
    section_id = enr[5] if enr else None
    class_label = f"{enr[3]} - {enr[4]}" if enr else "Unassigned"
    session_name = enr[1] if enr else ""

    if eff_session_id is not None and not session_name:
        s_row = (
            await session.execute(
                select(AcademicSession.name).where(
                    AcademicSession.school_id == school_id,
                    AcademicSession.id == eff_session_id,
                )
            )
        ).scalar_one_or_none()
        session_name = s_row or ""

    # Read uploaded FeeStructure rows for this class & session
    fs_rows: list[tuple[FeeStructure, FeeHead]] = []
    if class_id is not None and eff_session_id is not None:
        rows = (
            await session.execute(
                select(FeeStructure, FeeHead)
                .join(FeeHead, FeeHead.id == FeeStructure.fee_head_id)
                .where(
                    FeeStructure.school_id == school_id,
                    FeeStructure.class_id == class_id,
                    FeeStructure.academic_session_id == eff_session_id,
                )
                .order_by(FeeStructure.student_type.asc(), FeeHead.name.asc())
            )
        ).all()
        fs_rows = [(r[0], r[1]) for r in rows]

    available_types = sorted({fs.student_type for fs, _ in fs_rows if fs.student_type})

    # Pre-load invoices & Excel-synced ledger record to auto-detect NEW vs OLD student
    inv_rows = (
        (
            await session.execute(
                select(Invoice)
                .where(
                    Invoice.school_id == school_id,
                    Invoice.student_id == student_id,
                    Invoice.status != "voided",
                )
                .order_by(Invoice.created_at.asc())
            )
        )
        .scalars()
        .all()
    )
    settings_row = await _ensure_school_settings(session, school_id)
    all_ledgers = dict((settings_row.notification_defaults or {}).get(LEDGER_KEY) or {})
    ledger_rec = dict(all_ledgers.get(str(student_id)) or {})
    ledger_adm = _q2(ledger_rec.get("admission_fee"))
    ledger_new_flag = str(ledger_rec.get("student_type") or "").strip().lower()
    existing_inv_subtotal_probe = _q2(sum((_q2(i.subtotal) for i in inv_rows), ZERO))

    new_type = next((t for t in available_types if "new" in t.lower()), None)
    old_type = next((t for t in available_types if "old" in t.lower()), None)

    chosen_type = ""
    if student_type and student_type.strip() in available_types:
        chosen_type = student_type.strip()
    elif new_type and (ledger_adm > ZERO or "new" in ledger_new_flag):
        chosen_type = new_type
    elif old_type and "old" in ledger_new_flag:
        chosen_type = old_type
    elif new_type and old_type and existing_inv_subtotal_probe > ZERO:
        new_tot = _q2(
            sum((_q2(fs.amount) for fs, _ in fs_rows if fs.student_type == new_type), ZERO)
        )
        old_tot = _q2(
            sum((_q2(fs.amount) for fs, _ in fs_rows if fs.student_type == old_type), ZERO)
        )
        if new_tot > old_tot and existing_inv_subtotal_probe == new_tot:
            chosen_type = new_type
        else:
            chosen_type = old_type
    elif old_type:
        chosen_type = old_type
    elif available_types:
        chosen_type = available_types[0]

    selected_fs = [
        pair for pair in fs_rows if not chosen_type or pair[0].student_type == chosen_type
    ]

    adm_target = ZERO
    tuition_target = ZERO
    transport_target = ZERO
    structure_items: list[dict[str, str]] = []
    for fs, head in selected_fs:
        amt = _q2(fs.amount)
        bucket = _classify_head(head.name, head.code)
        if bucket == "admission":
            adm_target = _q2(adm_target + amt)
        elif bucket == "transport":
            transport_target = _q2(transport_target + amt)
        else:
            tuition_target = _q2(tuition_target + amt)
        structure_items.append(
            {
                "head_name": head.name,
                "head_code": head.code,
                "bucket": bucket,
                "amount": str(amt),
            }
        )

    structure_total = _q2(adm_target + tuition_target + transport_target)

    # Auto-derive Admission Fee for New Student when no separate Admission head is uploaded
    # e.g. New Student ₹18,000 vs Old Student ₹15,000 -> Admission ₹3,000, Tuition ₹15,000
    if adm_target == ZERO and "new" in chosen_type.lower() and old_type:
        old_total = _q2(
            sum(
                (_q2(fs.amount) for fs, _ in fs_rows if fs.student_type == old_type),
                ZERO,
            )
        )
        if ZERO < old_total < structure_total:
            adm_target = _q2(structure_total - old_total)
            tuition_target = _q2(max(ZERO, old_total - transport_target))

    # If Excel sync recorded explicit Transport fee for this student, include it
    ledger_transport = _q2(ledger_rec.get("transport_fee"))
    if transport_target == ZERO and ledger_transport > ZERO:
        transport_target = ledger_transport
        structure_total = _q2(adm_target + tuition_target + transport_target)

    pmt_rows = (
        (
            await session.execute(
                select(Payment).where(
                    Payment.school_id == school_id,
                    Payment.student_id == student_id,
                    Payment.status != "voided",
                )
            )
        )
        .scalars()
        .all()
    )

    existing_inv_subtotal = _q2(sum((_q2(i.subtotal) for i in inv_rows), ZERO))
    existing_inv_discount = _q2(sum((_q2(i.concession_amount) for i in inv_rows), ZERO))
    existing_inv_paid = _q2(sum((_q2(i.paid_amount) for i in inv_rows), ZERO))
    live_pmt_paid = _q2(sum((_q2(p.amount) for p in pmt_rows), ZERO))
    already_paid = live_pmt_paid if pmt_rows else existing_inv_paid

    source = "fee_structure"
    if structure_total > ZERO:
        total_fee = structure_total
    elif existing_inv_subtotal > ZERO:
        total_fee = existing_inv_subtotal
        tuition_target = existing_inv_subtotal
        source = "existing_invoices"
    else:
        total_fee = ZERO
        source = "none"

    wf = compute_waterfall(
        total_fee=total_fee,
        admission_target=adm_target,
        already_paid=already_paid,
        existing_discount=existing_inv_discount,
        deposit_amount=ZERO,
        discount_amount=ZERO,
    )

    return {
        "student_id": str(student.id),
        "student_name": student.full_name,
        "admission_no": student.admission_no,
        "father_name": student.father_name or "",
        "phone": student.phone or "",
        "class_id": str(class_id) if class_id else "",
        "section_id": str(section_id) if section_id else "",
        "class_label": class_label,
        "session_id": str(eff_session_id) if eff_session_id else "",
        "session_name": session_name,
        "source": source,
        "student_type": chosen_type,
        "available_student_types": available_types,
        "structure_items": structure_items,
        "admission_fee_target": str(adm_target),
        "tuition_fee_target": str(tuition_target),
        "transport_fee_target": str(transport_target),
        "tuition_transport_target": str(_q2(tuition_target + transport_target)),
        "total_fee": str(wf["total_fee"]),
        "existing_discount": str(wf["existing_discount"]),
        "net_fee": str(wf["net_fee"]),
        "already_paid": str(wf["already_paid"]),
        "allocated_admission": str(wf["after_admission"]),
        "allocated_tuition_transport": str(wf["after_tuition_transport"]),
        "allocated_misc": str(wf["after_misc"]),
        "pending_balance": str(wf["pending_balance"]),
        "has_open_invoice": any(_q2(i.net_amount - i.paid_amount) > ZERO for i in inv_rows),
    }


async def collect_fee_deposit(
    session: AsyncSession,
    principal: AuthPrincipal,
    school_id: uuid.UUID,
    payload: FeeDepositRequest,
    request: Request,
) -> dict[str, Any]:
    existing_pmt = (
        await session.execute(
            select(Payment).where(
                Payment.school_id == school_id,
                Payment.idempotency_key == payload.idempotency_key,
            )
        )
    ).scalar_one_or_none()
    if existing_pmt is not None:
        return {
            "receipt_number": existing_pmt.receipt_number,
            "student_id": str(existing_pmt.student_id),
            "amount": str(existing_pmt.amount),
            "idempotent_replay": True,
        }

    deposit_amt = _q2(payload.amount)
    discount_amt = _q2(payload.discount_amount)
    if deposit_amt <= ZERO and discount_amt <= ZERO:
        raise AppError(
            status_code=422,
            title="Validation Error",
            detail="Enter a deposit amount or discount amount greater than zero.",
        )
    if payload.payment_method == "cheque" and deposit_amt > ZERO and not payload.cheque_no.strip():
        raise AppError(
            status_code=422, title="Validation Error", detail="Cheque number is required."
        )

    summary = await get_student_deposit_summary(
        session,
        school_id,
        payload.student_id,
        academic_session_id=payload.academic_session_id,
        student_type=payload.student_type or None,
    )

    wf = compute_waterfall(
        total_fee=_q2(summary["total_fee"]),
        admission_target=_q2(summary["admission_fee_target"]),
        already_paid=_q2(summary["already_paid"]),
        existing_discount=_q2(summary["existing_discount"]),
        deposit_amount=deposit_amt,
        discount_amount=discount_amt,
    )

    inv_rows = (
        (
            await session.execute(
                select(Invoice)
                .where(
                    Invoice.school_id == school_id,
                    Invoice.student_id == payload.student_id,
                    Invoice.status != "voided",
                )
                .order_by(Invoice.created_at.asc())
            )
        )
        .scalars()
        .all()
    )

    adm_head = await _get_or_create_fee_head(session, school_id, code="ADM", name="Admission Fee")
    tuition_head = await _get_or_create_fee_head(
        session, school_id, code="TUITION", name="Tuition Fee"
    )
    misc_head = await _get_or_create_fee_head(
        session, school_id, code="MISC", name="Miscellaneous Fee"
    )

    today = payload.payment_date or date.today()
    paid_at_dt = datetime(today.year, today.month, today.day, 12, 0, tzinfo=UTC)
    target_inv: Invoice | None = None

    if inv_rows:
        # Apply discount & payment against existing annual invoice(s) to avoid double-counting fee
        target_inv = inv_rows[0]
        if discount_amt > ZERO:
            new_conc = _q2(target_inv.concession_amount + discount_amt)
            target_inv.concession_amount = new_conc
            target_inv.net_amount = _q2(max(ZERO, target_inv.subtotal - new_conc))
            if target_inv.paid_amount >= target_inv.net_amount:
                target_inv.status = "paid"
            elif target_inv.paid_amount > ZERO:
                target_inv.status = "partial"
            else:
                target_inv.status = "unpaid"
    else:
        # First-time invoice grounded directly in the uploaded Class Fee Structure
        base_subtotal = wf["total_fee"] if wf["total_fee"] > ZERO else deposit_amt
        inv_net = _q2(max(ZERO, base_subtotal - discount_amt))
        target_inv = Invoice(
            school_id=school_id,
            student_id=payload.student_id,
            academic_session_id=payload.academic_session_id,
            invoice_number=f"INV-{uuid.uuid4().hex[:8].upper()}",
            issue_date=today,
            due_date=date(today.year, 4, 30),
            subtotal=base_subtotal,
            concession_amount=discount_amt,
            net_amount=inv_net,
            paid_amount=ZERO,
            status="unpaid",
        )
        session.add(target_inv)
        await session.flush()

        adm_t = _q2(summary["admission_fee_target"])
        tt_t = _q2(summary["tuition_transport_target"])
        if adm_t > ZERO:
            session.add(
                InvoiceLine(
                    school_id=school_id,
                    invoice_id=target_inv.id,
                    fee_head_id=adm_head.id,
                    description="Admission Fee (Fee Structure)",
                    amount=adm_t,
                )
            )
        if tt_t > ZERO:
            session.add(
                InvoiceLine(
                    school_id=school_id,
                    invoice_id=target_inv.id,
                    fee_head_id=tuition_head.id,
                    description="Tuition + Transport Fee (Fee Structure)",
                    amount=tt_t,
                )
            )
        if adm_t <= ZERO and tt_t <= ZERO and base_subtotal > ZERO:
            session.add(
                InvoiceLine(
                    school_id=school_id,
                    invoice_id=target_inv.id,
                    fee_head_id=tuition_head.id,
                    description="Tuition + Transport Fee",
                    amount=base_subtotal,
                )
            )

        grp_inv = uuid.uuid4()
        session.add_all(
            [
                FinancialLedgerEntry(
                    school_id=school_id,
                    entry_group_id=grp_inv,
                    account_code="1200-ACCOUNTS-RECEIVABLE",
                    debit=inv_net,
                    credit=ZERO,
                    reference_type="invoice",
                    reference_id=target_inv.id,
                    narration=f"Annual fee invoice {target_inv.invoice_number}",
                    created_by=principal.user.id,
                ),
                FinancialLedgerEntry(
                    school_id=school_id,
                    entry_group_id=grp_inv,
                    account_code="4000-FEE-REVENUE",
                    debit=ZERO,
                    credit=inv_net,
                    reference_type="invoice",
                    reference_id=target_inv.id,
                    narration=f"Annual fee revenue {target_inv.invoice_number}",
                    created_by=principal.user.id,
                ),
            ]
        )

    # Record overflow miscellaneous line if total paid exceeds net fee
    misc_delta = wf["delta_misc"]
    if misc_delta > ZERO:
        target_inv.subtotal = _q2(target_inv.subtotal + misc_delta)
        target_inv.net_amount = _q2(max(ZERO, target_inv.subtotal - target_inv.concession_amount))
        session.add(
            InvoiceLine(
                school_id=school_id,
                invoice_id=target_inv.id,
                fee_head_id=misc_head.id,
                description="Miscellaneous (Auto overflow above Total Fee)",
                amount=misc_delta,
            )
        )

    receipt_no = f"RCP-{uuid.uuid4().hex[:8].upper()}"
    if deposit_amt > ZERO:
        target_inv.paid_amount = _q2(target_inv.paid_amount + deposit_amt)
        target_inv.status = (
            "paid" if target_inv.paid_amount >= target_inv.net_amount else "partial"
        )
        pmt = Payment(
            school_id=school_id,
            invoice_id=target_inv.id,
            student_id=payload.student_id,
            receipt_number=receipt_no,
            idempotency_key=payload.idempotency_key,
            amount=deposit_amt,
            misc_amount=misc_delta,
            payment_method=payload.payment_method,
            reference_no=payload.cheque_no.strip(),
            collected_by=principal.user.id,
            status="completed",
            paid_at=paid_at_dt,
        )
        session.add(pmt)
        await session.flush()

        grp_pay = uuid.uuid4()
        session.add_all(
            [
                FinancialLedgerEntry(
                    school_id=school_id,
                    entry_group_id=grp_pay,
                    account_code="1000-CASH-BANK",
                    debit=deposit_amt,
                    credit=ZERO,
                    reference_type="payment",
                    reference_id=pmt.id,
                    narration=f"Deposit {receipt_no} for {target_inv.invoice_number}",
                    created_by=principal.user.id,
                ),
                FinancialLedgerEntry(
                    school_id=school_id,
                    entry_group_id=grp_pay,
                    account_code="1200-ACCOUNTS-RECEIVABLE",
                    debit=ZERO,
                    credit=deposit_amt,
                    reference_type="payment",
                    reference_id=pmt.id,
                    narration=f"Receivable settled by {receipt_no}",
                    created_by=principal.user.id,
                ),
            ]
        )

    # Sync per-student fee ledger heads & discount before commit so RLS remains active
    settings_row = await _ensure_school_settings(session, school_id)
    nd = copy.deepcopy(dict(settings_row.notification_defaults or {}))
    all_ledgers = dict(nd.get(LEDGER_KEY) or {})
    rec = dict(all_ledgers.get(str(payload.student_id)) or {})
    rec["admission_fee"] = float(_q2(summary["admission_fee_target"]))
    rec["tuition_fee"] = float(_q2(summary["tuition_fee_target"]))
    rec["transport_fee"] = float(_q2(summary["transport_fee_target"]))
    rec["misc_fee"] = float(wf["after_misc"])
    rec["discount"] = float(wf["total_discount"])
    rec["updated_at"] = datetime.now(UTC).isoformat()
    rec["updated_by"] = principal.user.full_name
    all_ledgers[str(payload.student_id)] = rec
    nd[LEDGER_KEY] = all_ledgers
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")

    parts = []
    if wf["delta_admission"] > ZERO:
        parts.append(f"Admission ₹{wf['delta_admission']}")
    if wf["delta_tuition_transport"] > ZERO:
        parts.append(f"Tuition+Transport ₹{wf['delta_tuition_transport']}")
    if wf["delta_misc"] > ZERO:
        parts.append(f"Misc ₹{wf['delta_misc']}")
    if discount_amt > ZERO:
        parts.append(f"Discount ₹{discount_amt}")
    alloc_desc = " • ".join(parts) or "Fee Deposit"
    if payload.note.strip():
        alloc_desc = f"{alloc_desc} ({payload.note.strip()})"[:160]

    await record_audit_event(
        session,
        actor=principal.user,
        action="finance.payment.deposit",
        resource_type="invoice",
        resource_id=target_inv.id,
        school_id=school_id,
        after_state={
            "receipt_number": receipt_no if deposit_amt > ZERO else "DISCOUNT",
            "invoice_number": target_inv.invoice_number,
            "student_id": str(payload.student_id),
            "deposit_amount": str(deposit_amt),
            "discount_amount": str(discount_amt),
            "allocation": alloc_desc,
            "payment_method": payload.payment_method,
        },
        request=request,
    )
    await session.flush()
    await session.commit()

    return {
        "receipt_number": receipt_no if deposit_amt > ZERO else "DISCOUNT",
        "invoice_number": target_inv.invoice_number,
        "student_id": str(payload.student_id),
        "student_name": summary["student_name"],
        "admission_no": summary["admission_no"],
        "session_name": summary["session_name"],
        "description": alloc_desc,
        "amount": str(deposit_amt),
        "misc_amount": str(wf["delta_misc"]),
        "discount_amount": str(discount_amt),
        "payment_method": payload.payment_method,
        "cheque_no": payload.cheque_no.strip(),
        "paid_at": today.isoformat(),
        "student_total_fee": str(_q2(wf["net_fee"] + wf["after_misc"])),
        "student_total_paid": str(wf["new_total_paid"]),
        "student_pending_balance": str(wf["pending_balance"]),
        "allocation": {
            "delta_admission": str(wf["delta_admission"]),
            "delta_tuition_transport": str(wf["delta_tuition_transport"]),
            "delta_misc": str(wf["delta_misc"]),
            "after_admission": str(wf["after_admission"]),
            "after_tuition_transport": str(wf["after_tuition_transport"]),
            "after_misc": str(wf["after_misc"]),
            "total_discount": str(wf["total_discount"]),
        },
    }
