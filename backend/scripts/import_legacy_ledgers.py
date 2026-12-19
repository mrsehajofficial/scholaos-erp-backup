"""Import extracted legacy student fee ledgers (2026-27) into ScholaOS PostgreSQL."""

from __future__ import annotations

import asyncio
import json
import sys
import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

import app.modules.auth.models  # noqa: F401
import app.modules.tenancy.models  # noqa: F401
from app.core.database import set_tenant_context
from app.modules.academics.models import AcademicSession, Student
from app.modules.finance.models import (
    Concession,
    FeeHead,
    FinancialLedgerEntry,
    Invoice,
    InvoiceLine,
    Payment,
)
from app.modules.tenancy.models import School

DEFAULT_DB_URL = "postgresql+asyncpg://erp_owner:erp_owner_dev_pass@127.0.0.1:5432/erp_prod"
DEFAULT_JSON = (
    "/storage/emulated/10/Documents/Projects/.gemini/antigravity/brain/"
    "0ba6fd5c-dd6f-4033-a132-f6220713679b/scratch/cis_ledgers_2026_27.json"
)


def _q2(val: object) -> Decimal:
    return Decimal(str(val or 0)).quantize(Decimal("0.01"))


def _parse_dt(iso: str | None) -> datetime:
    if not iso:
        return datetime.now(UTC)
    return datetime.fromisoformat(iso.replace("Z", "+00:00"))


async def run_import(json_path: str, db_url: str) -> None:
    rows = json.loads(Path(json_path).read_text())
    engine = create_async_engine(db_url)
    Session = async_sessionmaker(engine, expire_on_commit=False)

    try:
        async with Session() as session:
            await set_tenant_context(session, school_id=None, is_platform_admin=True)
            school = (await session.execute(select(School).limit(1))).scalar_one()
            school_id = school.id

            acad_sess = (
                await session.execute(
                    select(AcademicSession)
                    .where(AcademicSession.school_id == school_id)
                    .order_by(AcademicSession.is_active.desc(), AcademicSession.start_date.desc())
                    .limit(1)
                )
            ).scalar_one()

            fee_head = (
                await session.execute(
                    select(FeeHead)
                    .where(FeeHead.school_id == school_id)
                    .order_by(FeeHead.created_at.asc())
                    .limit(1)
                )
            ).scalar_one()

            students_by_adm = {
                s.admission_no.strip().lower(): s
                for s in (
                    await session.execute(select(Student).where(Student.school_id == school_id))
                )
                .scalars()
                .all()
            }
            existing_inv_students = set(
                (
                    await session.execute(
                        select(Invoice.student_id).where(
                            Invoice.school_id == school_id,
                            Invoice.academic_session_id == acad_sess.id,
                        )
                    )
                )
                .scalars()
                .all()
            )
            used_receipts = set(
                (
                    await session.execute(
                        select(Payment.receipt_number).where(Payment.school_id == school_id)
                    )
                )
                .scalars()
                .all()
            )

            created_invoices = 0
            created_payments = 0
            created_concessions = 0
            skipped_existing = 0
            unmatched: list[str] = []

            for idx, item in enumerate(rows, start=1):
                adm = str(item.get("admission_id") or "").strip()
                st = students_by_adm.get(adm.lower())
                if st is None:
                    unmatched.append(f"{adm} ({item.get('name')})")
                    continue
                if st.id in existing_inv_students:
                    skipped_existing += 1
                    continue

                led = item.get("ledger") or {}
                subtotal = _q2(led.get("totalAmount"))
                target_balance = _q2(led.get("balance"))
                credit_entries = [
                    e
                    for e in (led.get("entries") or [])
                    if _q2(e.get("creditAmount")) > Decimal("0.00")
                ]
                paid_amount = sum(
                    (_q2(e.get("creditAmount")) for e in credit_entries), Decimal("0.00")
                )
                concession_amount = max(
                    Decimal("0.00"),
                    (subtotal - target_balance - paid_amount).quantize(Decimal("0.01")),
                )
                net_amount = (subtotal - concession_amount).quantize(Decimal("0.01"))
                inv_status = (
                    "paid"
                    if paid_amount >= net_amount
                    else ("partial" if paid_amount > Decimal("0.00") else "pending")
                )
                issue_dt = date(2026, 4, 1)
                due_dt = date(2027, 3, 31)
                inv_no = f"LED-2627-{idx:04d}"

                inv = Invoice(
                    school_id=school_id,
                    student_id=st.id,
                    academic_session_id=acad_sess.id,
                    invoice_number=inv_no,
                    issue_date=issue_dt,
                    due_date=due_dt,
                    subtotal=subtotal,
                    concession_amount=concession_amount,
                    net_amount=net_amount,
                    paid_amount=paid_amount,
                    status=inv_status,
                )
                session.add(inv)
                await session.flush()
                created_invoices += 1

                session.add(
                    InvoiceLine(
                        school_id=school_id,
                        invoice_id=inv.id,
                        fee_head_id=fee_head.id,
                        description=f"2026-27 Annual Fee Ledger ({adm})",
                        amount=subtotal,
                    )
                )

                if subtotal > Decimal("0.00"):
                    grp_inv = uuid.uuid4()
                    session.add_all(
                        [
                            FinancialLedgerEntry(
                                school_id=school_id,
                                entry_group_id=grp_inv,
                                account_code="1200-ACCOUNTS-RECEIVABLE",
                                debit=subtotal,
                                credit=Decimal("0.00"),
                                reference_type="invoice",
                                reference_id=inv.id,
                                narration=f"Imported ledger {inv_no} ({adm})",
                            ),
                            FinancialLedgerEntry(
                                school_id=school_id,
                                entry_group_id=grp_inv,
                                account_code="4000-FEE-REVENUE",
                                debit=Decimal("0.00"),
                                credit=subtotal,
                                reference_type="invoice",
                                reference_id=inv.id,
                                narration=f"Imported fee revenue {inv_no}",
                            ),
                        ]
                    )

                if concession_amount > Decimal("0.00"):
                    session.add(
                        Concession(
                            school_id=school_id,
                            invoice_id=inv.id,
                            student_id=st.id,
                            reason="Legacy ledger adjustment / concession",
                            amount=concession_amount,
                        )
                    )
                    created_concessions += 1
                    grp_c = uuid.uuid4()
                    session.add_all(
                        [
                            FinancialLedgerEntry(
                                school_id=school_id,
                                entry_group_id=grp_c,
                                account_code="4100-FEE-CONCESSIONS",
                                debit=concession_amount,
                                credit=Decimal("0.00"),
                                reference_type="concession",
                                reference_id=inv.id,
                                narration=f"Legacy concession {inv_no}",
                            ),
                            FinancialLedgerEntry(
                                school_id=school_id,
                                entry_group_id=grp_c,
                                account_code="1200-ACCOUNTS-RECEIVABLE",
                                debit=Decimal("0.00"),
                                credit=concession_amount,
                                reference_type="concession",
                                reference_id=inv.id,
                                narration=f"Concession receivable reduction {inv_no}",
                            ),
                        ]
                    )

                for e in credit_entries:
                    amt = _q2(e.get("creditAmount"))
                    raw_rcp = str(e.get("receiptNumber") or "").strip()
                    rcp = (
                        raw_rcp
                        if raw_rcp and raw_rcp not in used_receipts
                        else f"LEG-{str(e.get('_id', uuid.uuid4().hex))[-8:].upper()}"
                    )
                    while rcp in used_receipts:
                        rcp = f"LEG-{uuid.uuid4().hex[:8].upper()}"
                    used_receipts.add(rcp)
                    method = str(e.get("paymentType") or "cash").strip().lower() or "cash"
                    paid_at = _parse_dt(e.get("date"))

                    pmt = Payment(
                        school_id=school_id,
                        invoice_id=inv.id,
                        student_id=st.id,
                        receipt_number=rcp,
                        idempotency_key=f"legacy-entry-{e.get('_id') or uuid.uuid4().hex}",
                        amount=amt,
                        payment_method=method,
                        reference_no="",
                        paid_at=paid_at,
                        status="completed",
                    )
                    session.add(pmt)
                    await session.flush()
                    created_payments += 1

                    grp_p = uuid.uuid4()
                    session.add_all(
                        [
                            FinancialLedgerEntry(
                                school_id=school_id,
                                entry_group_id=grp_p,
                                account_code="1000-CASH-BANK",
                                debit=amt,
                                credit=Decimal("0.00"),
                                reference_type="payment",
                                reference_id=pmt.id,
                                narration=f"Legacy receipt {rcp} ({adm})",
                            ),
                            FinancialLedgerEntry(
                                school_id=school_id,
                                entry_group_id=grp_p,
                                account_code="1200-ACCOUNTS-RECEIVABLE",
                                debit=Decimal("0.00"),
                                credit=amt,
                                reference_type="payment",
                                reference_id=pmt.id,
                                narration=f"Legacy settlement {rcp}",
                            ),
                        ]
                    )

            await session.commit()
            print(
                f"Imported: invoices={created_invoices}, payments={created_payments}, "
                f"concessions={created_concessions}, skipped={skipped_existing}, unmatched={len(unmatched)}"
            )
            if unmatched:
                print("Unmatched:", unmatched[:10])
    finally:
        await engine.dispose()


if __name__ == "__main__":
    j_path = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_JSON
    d_url = sys.argv[2] if len(sys.argv) > 2 else DEFAULT_DB_URL
    asyncio.run(run_import(j_path, d_url))
