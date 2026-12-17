"""Tests for Student Fee Ledger per-entry edit & delete operations and double-entry balance."""

from __future__ import annotations

import uuid
from datetime import date
from decimal import Decimal

from app.modules.finance.ledger_crud import (
    InvoiceLedgerUpdate,
    PaymentLedgerUpdate,
    _recompute_invoice_status,
    is_misc_invoice_line,
)
from app.modules.finance.models import Invoice, InvoiceLine


def test_recompute_invoice_status_transitions_cleanly() -> None:
    inv = Invoice(
        school_id=uuid.uuid4(),
        student_id=uuid.uuid4(),
        academic_session_id=uuid.uuid4(),
        invoice_number="LED-2627-0586",
        issue_date=date(2026, 4, 1),
        due_date=date(2027, 3, 31),
        subtotal=Decimal("24000.00"),
        concession_amount=Decimal("0.00"),
        net_amount=Decimal("24000.00"),
        paid_amount=Decimal("15000.00"),
        status="pending",
    )
    _recompute_invoice_status(inv)
    assert inv.net_amount == Decimal("24000.00")
    assert inv.status == "partial"

    inv.paid_amount = Decimal("24000.00")
    _recompute_invoice_status(inv)
    assert inv.status == "paid"

    inv.paid_amount = Decimal("0.00")
    _recompute_invoice_status(inv)
    assert inv.status == "pending"


def test_is_misc_invoice_line_detects_misc_head_and_description() -> None:
    misc_head_id = uuid.uuid4()
    tuition_head_id = uuid.uuid4()
    ln1 = InvoiceLine(
        school_id=uuid.uuid4(),
        invoice_id=uuid.uuid4(),
        fee_head_id=misc_head_id,
        description="Extra Round-off",
        amount=Decimal("200.00"),
    )
    ln2 = InvoiceLine(
        school_id=uuid.uuid4(),
        invoice_id=uuid.uuid4(),
        fee_head_id=tuition_head_id,
        description="2026-27 Annual Fee Ledger (A26-85)",
        amount=Decimal("24000.00"),
    )
    assert is_misc_invoice_line(ln1, {misc_head_id}) is True
    assert is_misc_invoice_line(ln2, {misc_head_id}) is False


def test_ledger_update_payload_validation() -> None:
    inv_upd = InvoiceLedgerUpdate(
        entry_date=date(2026, 4, 1),
        invoice_number="LED-2627-0586",
        base_amount=Decimal("24000.00"),
        base_particulars="2026-27 Annual Fee Ledger (A26-85)",
    )
    assert inv_upd.base_amount == Decimal("24000.00")

    pmt_upd = PaymentLedgerUpdate(
        paid_date=date(2026, 11, 25),
        receipt_number="23",
        particulars="1st Installment Cash",
        payment_method="cash",
        amount=Decimal("15000.00"),
    )
    assert pmt_upd.amount == Decimal("15000.00")
