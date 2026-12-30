"""Atomic edit & delete operations for Student Fee Ledger entries (Invoices & Payments)."""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any

from fastapi import status
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import AppError
from app.modules.finance.models import (
    Concession,
    FeeHead,
    FinancialLedgerEntry,
    Invoice,
    InvoiceLine,
    Payment,
    Refund,
)


def _q2(val: Decimal) -> Decimal:
    return val.quantize(Decimal("0.01"))


class InvoiceLedgerUpdate(BaseModel):
    entry_date: date | None = None
    invoice_number: str | None = Field(default=None, min_length=1, max_length=48)
    base_amount: Decimal | None = Field(default=None, ge=Decimal("0.00"))
    base_particulars: str | None = Field(default=None, max_length=160)
    misc_amount: Decimal | None = Field(default=None, ge=Decimal("0.00"))
    misc_particulars: str | None = Field(default=None, max_length=160)
    concession_amount: Decimal | None = Field(default=None, ge=Decimal("0.00"))
    concession_reason: str | None = Field(default=None, max_length=200)


class PaymentLedgerUpdate(BaseModel):
    paid_date: date | None = None
    receipt_number: str | None = Field(default=None, min_length=1, max_length=48)
    particulars: str | None = Field(default=None, max_length=200)
    payment_method: str | None = Field(default=None, min_length=2, max_length=32)
    reference_no: str | None = Field(default=None, max_length=80)
    amount: Decimal | None = Field(default=None, gt=Decimal("0.00"))
    misc_amount: Decimal | None = Field(default=None, ge=Decimal("0.00"))


def is_misc_invoice_line(line: InvoiceLine, misc_head_ids: set[uuid.UUID]) -> bool:
    desc = (line.description or "").strip().lower()
    # Excel Sync creates "Annual Fee (Excel Sync)" lines which may share a default MISC fee_head_id.
    # Never classify the entire Annual Fee line as Miscellaneous.
    if desc.startswith("annual fee"):
        return False
    return line.fee_head_id in misc_head_ids or "misc" in desc


async def _get_or_create_fee_head(
    session: AsyncSession, school_id: uuid.UUID, *, code: str, name: str
) -> FeeHead:
    head = (
        await session.execute(
            select(FeeHead).where(FeeHead.school_id == school_id, FeeHead.code == code)
        )
    ).scalar_one_or_none()
    if head is not None:
        return head
    if code != "MISC":
        fallback = (
            await session.execute(
                select(FeeHead)
                .where(FeeHead.school_id == school_id, FeeHead.code != "MISC")
                .order_by(FeeHead.created_at.asc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if fallback is not None:
            return fallback
    head = FeeHead(
        school_id=school_id,
        name=name,
        code=code,
        description=name,
        is_recurring=code != "MISC",
    )
    session.add(head)
    await session.flush()
    return head


def _recompute_invoice_status(inv: Invoice) -> None:
    inv.net_amount = max(Decimal("0.00"), _q2(inv.subtotal - inv.concession_amount))
    if inv.net_amount == Decimal("0.00"):
        inv.status = "paid" if inv.subtotal > Decimal("0.00") else "pending"
    elif inv.paid_amount >= inv.net_amount:
        inv.status = "paid"
    elif inv.paid_amount > Decimal("0.00"):
        inv.status = "partial"
    else:
        inv.status = "pending"


async def _sync_invoice_double_entry(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    inv: Invoice,
    actor_id: uuid.UUID,
) -> None:
    await session.execute(
        delete(FinancialLedgerEntry).where(
            FinancialLedgerEntry.school_id == school_id,
            FinancialLedgerEntry.reference_id == inv.id,
            FinancialLedgerEntry.reference_type.in_(("invoice", "concession")),
        )
    )
    zero = Decimal("0.00")
    if inv.subtotal > zero:
        grp = uuid.uuid4()
        session.add_all(
            [
                FinancialLedgerEntry(
                    school_id=school_id,
                    entry_group_id=grp,
                    account_code="1200-ACCOUNTS-RECEIVABLE",
                    debit=_q2(inv.subtotal),
                    credit=zero,
                    reference_type="invoice",
                    reference_id=inv.id,
                    narration=f"Invoice {inv.invoice_number} fee charge",
                    created_by=actor_id,
                ),
                FinancialLedgerEntry(
                    school_id=school_id,
                    entry_group_id=grp,
                    account_code="4000-FEE-REVENUE",
                    debit=zero,
                    credit=_q2(inv.subtotal),
                    reference_type="invoice",
                    reference_id=inv.id,
                    narration=f"Invoice {inv.invoice_number} fee revenue",
                    created_by=actor_id,
                ),
            ]
        )
    if inv.concession_amount > zero:
        grp_c = uuid.uuid4()
        session.add_all(
            [
                FinancialLedgerEntry(
                    school_id=school_id,
                    entry_group_id=grp_c,
                    account_code="4100-FEE-CONCESSIONS",
                    debit=_q2(inv.concession_amount),
                    credit=zero,
                    reference_type="concession",
                    reference_id=inv.id,
                    narration=f"Concession on {inv.invoice_number}",
                    created_by=actor_id,
                ),
                FinancialLedgerEntry(
                    school_id=school_id,
                    entry_group_id=grp_c,
                    account_code="1200-ACCOUNTS-RECEIVABLE",
                    debit=zero,
                    credit=_q2(inv.concession_amount),
                    reference_type="concession",
                    reference_id=inv.id,
                    narration=f"Receivable reduced for {inv.invoice_number}",
                    created_by=actor_id,
                ),
            ]
        )


async def _sync_payment_double_entry(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    pmt: Payment,
    inv_number: str,
    actor_id: uuid.UUID,
) -> None:
    await session.execute(
        delete(FinancialLedgerEntry).where(
            FinancialLedgerEntry.school_id == school_id,
            FinancialLedgerEntry.reference_id == pmt.id,
            FinancialLedgerEntry.reference_type.in_(("payment", "payment_void")),
        )
    )
    zero = Decimal("0.00")
    if pmt.status != "voided" and pmt.amount > zero:
        grp = uuid.uuid4()
        session.add_all(
            [
                FinancialLedgerEntry(
                    school_id=school_id,
                    entry_group_id=grp,
                    account_code="1000-CASH-BANK",
                    debit=_q2(pmt.amount),
                    credit=zero,
                    reference_type="payment",
                    reference_id=pmt.id,
                    narration=f"Receipt {pmt.receipt_number} for {inv_number}",
                    created_by=actor_id,
                ),
                FinancialLedgerEntry(
                    school_id=school_id,
                    entry_group_id=grp,
                    account_code="1200-ACCOUNTS-RECEIVABLE",
                    debit=zero,
                    credit=_q2(pmt.amount),
                    reference_type="payment",
                    reference_id=pmt.id,
                    narration=f"Receivable settled by {pmt.receipt_number}",
                    created_by=actor_id,
                ),
            ]
        )


async def update_invoice_ledger_entry(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    invoice_id: uuid.UUID,
    payload: InvoiceLedgerUpdate,
    actor_id: uuid.UUID,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Update an invoice's base fee, misc fee, concession, date, ref #, or particulars."""
    inv = (
        await session.execute(
            select(Invoice).where(Invoice.school_id == school_id, Invoice.id == invoice_id)
        )
    ).scalar_one_or_none()
    if inv is None:
        raise AppError(status_code=404, title="Not Found", detail="Fee ledger invoice not found.")

    before_state = {
        "invoice_number": inv.invoice_number,
        "issue_date": inv.issue_date.isoformat(),
        "due_date": inv.due_date.isoformat(),
        "subtotal": str(inv.subtotal),
        "concession_amount": str(inv.concession_amount),
        "net_amount": str(inv.net_amount),
        "paid_amount": str(inv.paid_amount),
        "status": inv.status,
    }

    if payload.invoice_number is not None:
        clean_no = payload.invoice_number.strip()
        if not clean_no:
            raise AppError(status_code=422, title="Invalid Ref #", detail="Ref # cannot be empty.")
        dup = (
            await session.execute(
                select(Invoice.id).where(
                    Invoice.school_id == school_id,
                    Invoice.invoice_number == clean_no,
                    Invoice.id != inv.id,
                )
            )
        ).scalar_one_or_none()
        if dup is not None:
            raise AppError(
                status_code=409,
                title="Duplicate Ref #",
                detail=f"Another fee ledger invoice already uses ref '{clean_no}'.",
            )
        inv.invoice_number = clean_no

    if payload.entry_date is not None:
        inv.issue_date = payload.entry_date
        if not inv.invoice_number.startswith("LED-") or inv.due_date < payload.entry_date:
            inv.due_date = payload.entry_date

    misc_heads = (
        (
            await session.execute(
                select(FeeHead.id).where(FeeHead.school_id == school_id, FeeHead.code == "MISC")
            )
        )
        .scalars()
        .all()
    )
    misc_head_ids = set(misc_heads)

    lines = (
        (
            await session.execute(
                select(InvoiceLine)
                .where(InvoiceLine.school_id == school_id, InvoiceLine.invoice_id == inv.id)
                .order_by(InvoiceLine.id.asc())
            )
        )
        .scalars()
        .all()
    )
    base_lines = [ln for ln in lines if not is_misc_invoice_line(ln, misc_head_ids)]
    misc_lines = [ln for ln in lines if is_misc_invoice_line(ln, misc_head_ids)]

    cur_misc_amt = sum((_q2(ln.amount) for ln in misc_lines), Decimal("0.00"))
    cur_base_amt = (
        sum((_q2(ln.amount) for ln in base_lines), Decimal("0.00"))
        if lines
        else max(Decimal("0.00"), _q2(inv.subtotal - cur_misc_amt))
    )
    cur_base_desc = " + ".join(ln.description for ln in base_lines if ln.description) or (
        f"Annual Fee Ledger ({inv.invoice_number})"
        if inv.invoice_number.startswith("LED-")
        else "Fee Assigned"
    )
    cur_misc_desc = (
        " + ".join(ln.description for ln in misc_lines if ln.description)
        or "Miscellaneous / Round-off Amount"
    )

    next_base_amt = _q2(payload.base_amount) if payload.base_amount is not None else cur_base_amt
    next_misc_amt = _q2(payload.misc_amount) if payload.misc_amount is not None else cur_misc_amt
    next_base_desc = (
        (payload.base_particulars.strip() or cur_base_desc)[:160]
        if payload.base_particulars is not None
        else cur_base_desc[:160]
    )
    next_misc_desc = (
        (payload.misc_particulars.strip() or cur_misc_desc)[:160]
        if payload.misc_particulars is not None
        else cur_misc_desc[:160]
    )

    next_subtotal = _q2(next_base_amt + next_misc_amt)
    next_conc = (
        _q2(payload.concession_amount)
        if payload.concession_amount is not None
        else _q2(inv.concession_amount)
    )

    if next_conc > next_subtotal:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Invalid Concession / Debit",
            detail=(
                f"Concession (₹{next_conc}) cannot exceed total Debit Fee (₹{next_subtotal}). "
                "Adjust or remove the concession entry first."
            ),
        )

    active_paid = _q2(
        (
            await session.execute(
                select(func.coalesce(func.sum(Payment.amount), Decimal("0.00"))).where(
                    Payment.school_id == school_id,
                    Payment.invoice_id == inv.id,
                    Payment.status != "voided",
                )
            )
        ).scalar_one()
    )
    next_net = _q2(next_subtotal - next_conc)
    if next_net < active_paid:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Net Fee Below Paid Amount",
            detail=(
                f"Net Fee (₹{next_net}) cannot be lower than already recorded payments "
                f"(₹{active_paid}). Edit or delete the payment entry first."
            ),
        )

    # Rebuild invoice lines cleanly so base & misc stay normalized
    for ln in lines:
        await session.delete(ln)
    await session.flush()

    tuition_head = await _get_or_create_fee_head(
        session, school_id, code="TUITION", name="Tuition Fee"
    )
    if next_base_amt > Decimal("0.00") or next_misc_amt == Decimal("0.00"):
        session.add(
            InvoiceLine(
                school_id=school_id,
                invoice_id=inv.id,
                fee_head_id=tuition_head.id,
                description=next_base_desc,
                amount=next_base_amt,
            )
        )
    if next_misc_amt > Decimal("0.00"):
        misc_head = await _get_or_create_fee_head(
            session, school_id, code="MISC", name="Miscellaneous Fee"
        )
        session.add(
            InvoiceLine(
                school_id=school_id,
                invoice_id=inv.id,
                fee_head_id=misc_head.id,
                description=next_misc_desc,
                amount=next_misc_amt,
            )
        )

    # Sync Concession table if concession_amount or concession_reason changed
    if payload.concession_amount is not None or payload.concession_reason is not None:
        existing_concs = (
            (
                await session.execute(
                    select(Concession)
                    .where(Concession.school_id == school_id, Concession.invoice_id == inv.id)
                    .order_by(Concession.created_at.asc())
                )
            )
            .scalars()
            .all()
        )
        prev_reason = existing_concs[-1].reason if existing_concs else "Concession / Adjustment"
        eff_reason = (
            (payload.concession_reason.strip() if payload.concession_reason else "")
            or prev_reason
            or "Concession / Adjustment"
        )[:200]
        for c in existing_concs:
            await session.delete(c)
        await session.flush()
        if next_conc > Decimal("0.00"):
            session.add(
                Concession(
                    school_id=school_id,
                    invoice_id=inv.id,
                    student_id=inv.student_id,
                    reason=eff_reason,
                    amount=next_conc,
                    approved_by=actor_id,
                )
            )

    inv.subtotal = next_subtotal
    inv.concession_amount = next_conc
    inv.paid_amount = active_paid
    _recompute_invoice_status(inv)
    inv.updated_at = datetime.now(UTC)

    await _sync_invoice_double_entry(session, school_id=school_id, inv=inv, actor_id=actor_id)
    await session.flush()

    after_state = {
        "id": str(inv.id),
        "invoice_number": inv.invoice_number,
        "issue_date": inv.issue_date.isoformat(),
        "due_date": inv.due_date.isoformat(),
        "subtotal": str(inv.subtotal),
        "base_amount": str(next_base_amt),
        "misc_amount": str(next_misc_amt),
        "concession_amount": str(inv.concession_amount),
        "net_amount": str(inv.net_amount),
        "paid_amount": str(inv.paid_amount),
        "balance": str(_q2(inv.net_amount - inv.paid_amount)),
        "status": inv.status,
    }
    return before_state, after_state


async def delete_invoice_ledger_entry(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    invoice_id: uuid.UUID,
    cascade_payments: bool,
) -> dict[str, Any]:
    """Delete an invoice fee charge entry (and optionally its linked payment receipts)."""
    inv = (
        await session.execute(
            select(Invoice).where(Invoice.school_id == school_id, Invoice.id == invoice_id)
        )
    ).scalar_one_or_none()
    if inv is None:
        raise AppError(status_code=404, title="Not Found", detail="Fee ledger invoice not found.")

    pmt_rows = (
        (
            await session.execute(
                select(Payment).where(Payment.school_id == school_id, Payment.invoice_id == inv.id)
            )
        )
        .scalars()
        .all()
    )
    active_pmts = [p for p in pmt_rows if p.status != "voided"]
    if active_pmts and not cascade_payments:
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            title="Linked Payments Exist",
            detail=(
                f"Fee entry {inv.invoice_number} has {len(active_pmts)} active payment receipt(s) "
                "linked to it. Confirm cascade delete or delete/edit the payment entry first."
            ),
        )

    ref_ids: list[uuid.UUID] = [inv.id, *(p.id for p in pmt_rows)]
    refund_ids = list(
        (
            await session.execute(
                select(Refund.id).where(Refund.school_id == school_id, Refund.invoice_id == inv.id)
            )
        )
        .scalars()
        .all()
    )
    ref_ids.extend(refund_ids)

    await session.execute(
        delete(FinancialLedgerEntry).where(
            FinancialLedgerEntry.school_id == school_id,
            FinancialLedgerEntry.reference_id.in_(ref_ids),
        )
    )

    summary = {
        "deleted_invoice_id": str(inv.id),
        "invoice_number": inv.invoice_number,
        "student_id": str(inv.student_id),
        "subtotal": str(inv.subtotal),
        "deleted_payments_count": len(pmt_rows),
    }
    await session.delete(inv)
    await session.flush()
    return summary


async def update_payment_ledger_entry(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    payment_id: uuid.UUID,
    payload: PaymentLedgerUpdate,
    actor_id: uuid.UUID,
) -> tuple[dict[str, Any], dict[str, Any]]:
    """Edit a payment receipt's date, receipt #, particulars, mode, or amount."""
    pmt = (
        await session.execute(
            select(Payment).where(Payment.school_id == school_id, Payment.id == payment_id)
        )
    ).scalar_one_or_none()
    if pmt is None:
        raise AppError(status_code=404, title="Not Found", detail="Payment entry not found.")

    inv = (
        await session.execute(
            select(Invoice).where(Invoice.school_id == school_id, Invoice.id == pmt.invoice_id)
        )
    ).scalar_one_or_none()
    if inv is None:
        raise AppError(status_code=404, title="Not Found", detail="Linked invoice not found.")

    before_state = {
        "receipt_number": pmt.receipt_number,
        "amount": str(pmt.amount),
        "misc_amount": str(pmt.misc_amount),
        "payment_method": pmt.payment_method,
        "particulars": pmt.particulars,
        "paid_at": pmt.paid_at.isoformat(),
        "status": pmt.status,
    }

    if payload.receipt_number is not None:
        clean_rcp = payload.receipt_number.strip()
        if not clean_rcp:
            raise AppError(
                status_code=422, title="Invalid Receipt #", detail="Receipt # cannot be empty."
            )
        dup = (
            await session.execute(
                select(Payment.id).where(
                    Payment.school_id == school_id,
                    Payment.receipt_number == clean_rcp,
                    Payment.id != pmt.id,
                )
            )
        ).scalar_one_or_none()
        if dup is not None:
            raise AppError(
                status_code=409,
                title="Duplicate Receipt #",
                detail=f"Another payment already uses receipt number '{clean_rcp}'.",
            )
        pmt.receipt_number = clean_rcp

    if payload.paid_date is not None:
        d = payload.paid_date
        pmt.paid_at = datetime(d.year, d.month, d.day, 12, 0, tzinfo=UTC)

    if payload.particulars is not None:
        pmt.particulars = payload.particulars.strip()[:200]

    if payload.payment_method is not None:
        pmt.payment_method = payload.payment_method.strip().lower()[:32]

    if payload.reference_no is not None:
        pmt.reference_no = payload.reference_no.strip()[:80]

    other_paid = _q2(
        (
            await session.execute(
                select(func.coalesce(func.sum(Payment.amount), Decimal("0.00"))).where(
                    Payment.school_id == school_id,
                    Payment.invoice_id == inv.id,
                    Payment.id != pmt.id,
                    Payment.status != "voided",
                )
            )
        ).scalar_one()
    )

    if payload.amount is not None:
        new_amt = _q2(payload.amount)
        old_amt = _q2(pmt.amount)
        # If this is a 1-to-1 quick-collect counter invoice (INV-...), scale its invoice debit too
        if (
            inv.invoice_number.startswith("INV-")
            and other_paid == Decimal("0.00")
            and _q2(inv.subtotal) == old_amt
            and _q2(inv.concession_amount) == Decimal("0.00")
        ):
            inv_lines = (
                (
                    await session.execute(
                        select(InvoiceLine).where(
                            InvoiceLine.school_id == school_id, InvoiceLine.invoice_id == inv.id
                        )
                    )
                )
                .scalars()
                .all()
            )
            if len(inv_lines) == 1:
                inv_lines[0].amount = new_amt
            inv.subtotal = new_amt
            inv.net_amount = new_amt
            await _sync_invoice_double_entry(
                session, school_id=school_id, inv=inv, actor_id=actor_id
            )

        if pmt.status != "voided" and _q2(other_paid + new_amt) > _q2(inv.net_amount):
            max_allowed = max(Decimal("0.00"), _q2(inv.net_amount - other_paid))
            raise AppError(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                title="Amount Exceeds Total Fee",
                detail=(
                    f"Payment amount ₹{new_amt} exceeds remaining payable fee ₹{max_allowed} on "
                    f"{inv.invoice_number}. Edit the Fee Charge debit entry first if needed."
                ),
            )
        pmt.amount = new_amt
        if payload.misc_amount is None and _q2(pmt.misc_amount) > new_amt:
            pmt.misc_amount = new_amt

    if payload.misc_amount is not None:
        new_misc = _q2(payload.misc_amount)
        if new_misc > _q2(pmt.amount):
            raise AppError(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                title="Invalid Miscellaneous Amount",
                detail=(
                    f"Miscellaneous amount ₹{new_misc} cannot exceed receipt credit amount "
                    f"₹{_q2(pmt.amount)}."
                ),
            )
        pmt.misc_amount = new_misc

    inv.paid_amount = _q2(
        other_paid + (_q2(pmt.amount) if pmt.status != "voided" else Decimal("0.00"))
    )
    _recompute_invoice_status(inv)
    inv.updated_at = datetime.now(UTC)

    await _sync_payment_double_entry(
        session,
        school_id=school_id,
        pmt=pmt,
        inv_number=inv.invoice_number,
        actor_id=actor_id,
    )
    await session.flush()

    after_state = {
        "id": str(pmt.id),
        "invoice_id": str(inv.id),
        "invoice_number": inv.invoice_number,
        "receipt_number": pmt.receipt_number,
        "amount": str(pmt.amount),
        "misc_amount": str(pmt.misc_amount),
        "payment_method": pmt.payment_method,
        "particulars": pmt.particulars,
        "paid_at": pmt.paid_at.isoformat(),
        "status": pmt.status,
        "invoice_paid_amount": str(inv.paid_amount),
        "invoice_balance": str(_q2(inv.net_amount - inv.paid_amount)),
        "invoice_status": inv.status,
    }
    return before_state, after_state


async def delete_payment_ledger_entry(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    payment_id: uuid.UUID,
) -> dict[str, Any]:
    """Permanently delete a payment entry, remove its ledger rows, and restore invoice balance."""
    pmt = (
        await session.execute(
            select(Payment).where(Payment.school_id == school_id, Payment.id == payment_id)
        )
    ).scalar_one_or_none()
    if pmt is None:
        raise AppError(status_code=404, title="Not Found", detail="Payment entry not found.")

    inv = (
        await session.execute(
            select(Invoice).where(Invoice.school_id == school_id, Invoice.id == pmt.invoice_id)
        )
    ).scalar_one_or_none()

    refund_ids = list(
        (
            await session.execute(
                select(Refund.id).where(Refund.school_id == school_id, Refund.payment_id == pmt.id)
            )
        )
        .scalars()
        .all()
    )
    ref_ids = [pmt.id, *refund_ids]
    await session.execute(
        delete(FinancialLedgerEntry).where(
            FinancialLedgerEntry.school_id == school_id,
            FinancialLedgerEntry.reference_id.in_(ref_ids),
        )
    )

    deleted_summary = {
        "deleted_payment_id": str(pmt.id),
        "receipt_number": pmt.receipt_number,
        "amount": str(pmt.amount),
        "payment_method": pmt.payment_method,
        "invoice_id": str(pmt.invoice_id),
        "student_id": str(pmt.student_id),
    }
    await session.delete(pmt)
    await session.flush()

    if inv is not None:
        rem_paid = _q2(
            (
                await session.execute(
                    select(func.coalesce(func.sum(Payment.amount), Decimal("0.00"))).where(
                        Payment.school_id == school_id,
                        Payment.invoice_id == inv.id,
                        Payment.status != "voided",
                    )
                )
            ).scalar_one()
        )
        inv.paid_amount = rem_paid
        _recompute_invoice_status(inv)
        inv.updated_at = datetime.now(UTC)
        deleted_summary["invoice_number"] = inv.invoice_number
        deleted_summary["new_paid_amount"] = str(inv.paid_amount)
        deleted_summary["new_balance"] = str(_q2(inv.net_amount - inv.paid_amount))
        deleted_summary["invoice_status"] = inv.status
        await session.flush()

    return deleted_summary
