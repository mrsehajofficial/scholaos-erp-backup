"""Idempotent backfill of Miscellaneous Fee data across legacy Gurukul & Excel-synced ledgers.

Splits combined InvoiceLine items into Base Fee + Miscellaneous Fee (using FeeHead code='MISC')
without altering Invoice subtotal/net_amount/paid_amount or FinancialLedgerEntry double-entry rows,
and populates Payment.misc_amount (plus real Gurukul misc receipt numbers & dates where available).
"""

from __future__ import annotations

import asyncio
import json
import os
import sys
from datetime import datetime
from decimal import Decimal
from pathlib import Path

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import app.modules.auth.models  # noqa: F401, E402
import app.modules.tenancy.models  # noqa: F401, E402
from app.core.database import set_tenant_context  # noqa: E402
from app.modules.academics.models import Student  # noqa: E402
from app.modules.finance.models import (  # noqa: E402
    FeeHead,
    FinancialLedgerEntry,
    Invoice,
    InvoiceLine,
    Payment,
)
from app.modules.tenancy.models import School  # noqa: E402

DEFAULT_DB_URL = os.environ.get(
    "DATABASE_URL",
    "postgresql+asyncpg://erp_owner:erp_owner_dev_pass@127.0.0.1:5432/erp_prod",
)
DEFAULT_JSON = (
    "/storage/emulated/10/Documents/Projects/.gemini/antigravity/brain/"
    "0ba6fd5c-dd6f-4033-a132-f6220713679b/scratch/cis_ledgers_2026_27.json"
)


def _q2(val: object) -> Decimal:
    return Decimal(str(val or 0)).quantize(Decimal("0.01"))


def _parse_dt(iso: str | None) -> datetime | None:
    if not iso:
        return None
    try:
        return datetime.fromisoformat(iso.replace("Z", "+00:00"))
    except ValueError:
        return None


def _load_legacy_rows(json_path: str) -> list[dict]:
    json_file = Path(json_path)
    return json.loads(json_file.read_text()) if json_file.exists() else []


async def run_backfill(json_path: str = DEFAULT_JSON, db_url: str = DEFAULT_DB_URL) -> None:
    legacy_rows = _load_legacy_rows(json_path)

    engine = create_async_engine(db_url)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)

    try:
        async with session_factory() as session:
            await set_tenant_context(session, school_id=None, is_platform_admin=True)
            school = (await session.execute(select(School).limit(1))).scalar_one()
            school_id = school.id

            base_head = (
                await session.execute(
                    select(FeeHead)
                    .where(FeeHead.school_id == school_id, FeeHead.code != "MISC")
                    .order_by(FeeHead.created_at.asc())
                    .limit(1)
                )
            ).scalar_one()

            misc_head = (
                await session.execute(
                    select(FeeHead).where(
                        FeeHead.school_id == school_id,
                        FeeHead.code == "MISC",
                    )
                )
            ).scalar_one_or_none()
            if misc_head is None:
                misc_head = FeeHead(
                    school_id=school_id,
                    name="Miscellaneous Fee",
                    code="MISC",
                    description="Miscellaneous / Round-off Fee",
                    is_recurring=False,
                )
                session.add(misc_head)
                await session.flush()

            students = (
                (await session.execute(select(Student).where(Student.school_id == school_id)))
                .scalars()
                .all()
            )
            students_by_adm = {s.admission_no.strip().lower(): s for s in students}

            used_receipts = set(
                (
                    await session.execute(
                        select(Payment.receipt_number).where(Payment.school_id == school_id)
                    )
                )
                .scalars()
                .all()
            )

            # First normalize any existing InvoiceLine whose description already mentions 'misc'
            existing_lines = (
                (
                    await session.execute(
                        select(InvoiceLine).where(InvoiceLine.school_id == school_id)
                    )
                )
                .scalars()
                .all()
            )
            normalized_existing = 0
            for ln in existing_lines:
                if "misc" in (ln.description or "").lower() and ln.fee_head_id != misc_head.id:
                    ln.fee_head_id = misc_head.id
                    normalized_existing += 1

            invoices_split = 0
            payments_tagged = 0
            receipts_upgraded = 0

            for item in legacy_rows:
                led = item.get("ledger") or {}
                entries = led.get("entries") or []
                orig_misc = _q2(led.get("originalMiscellaneousAmount"))
                rem_misc = _q2(led.get("miscellaneousAmount"))
                ent_misc = sum(
                    (_q2(e.get("miscellaneousAmount")) for e in entries), Decimal("0.00")
                )
                target_misc = max(orig_misc, rem_misc, ent_misc)
                if target_misc <= Decimal("0.00"):
                    continue

                adm = str(item.get("admission_id") or "").strip()
                st = students_by_adm.get(adm.lower())
                if st is None:
                    continue

                st_invs = (
                    (
                        await session.execute(
                            select(Invoice)
                            .where(Invoice.school_id == school_id, Invoice.student_id == st.id)
                            .order_by(Invoice.issue_date.asc())
                        )
                    )
                    .scalars()
                    .all()
                )
                if not st_invs:
                    continue
                inv = next(
                    (i for i in st_invs if i.invoice_number.startswith("LED-")),
                    st_invs[0],
                )

                inv_lines = (
                    (
                        await session.execute(
                            select(InvoiceLine)
                            .where(
                                InvoiceLine.school_id == school_id,
                                InvoiceLine.invoice_id == inv.id,
                            )
                            .order_by(InvoiceLine.id.asc())
                        )
                    )
                    .scalars()
                    .all()
                )
                misc_lines = [
                    ln
                    for ln in inv_lines
                    if ln.fee_head_id == misc_head.id or "misc" in (ln.description or "").lower()
                ]
                base_lines = [ln for ln in inv_lines if ln not in misc_lines]

                cur_misc = sum((_q2(ln.amount) for ln in misc_lines), Decimal("0.00"))
                if cur_misc == Decimal("0.00") and target_misc <= _q2(inv.subtotal):
                    base_desc = (
                        base_lines[0].description
                        if base_lines and base_lines[0].description
                        else f"2026-27 Annual Fee Ledger ({st.admission_no})"
                    )
                    if base_desc == "Annual Fee (Excel Sync)":
                        base_desc = f"2026-27 Annual Fee Ledger ({st.admission_no})"
                    base_amt = _q2(_q2(inv.subtotal) - target_misc)

                    await session.execute(
                        delete(InvoiceLine).where(
                            InvoiceLine.school_id == school_id,
                            InvoiceLine.invoice_id == inv.id,
                        )
                    )
                    if base_amt > Decimal("0.00"):
                        session.add(
                            InvoiceLine(
                                school_id=school_id,
                                invoice_id=inv.id,
                                fee_head_id=base_head.id,
                                description=base_desc[:160],
                                amount=base_amt,
                            )
                        )
                    session.add(
                        InvoiceLine(
                            school_id=school_id,
                            invoice_id=inv.id,
                            fee_head_id=misc_head.id,
                            description="Miscellaneous / Round-off Fee",
                            amount=target_misc,
                        )
                    )
                    eff_misc = target_misc
                    invoices_split += 1
                else:
                    eff_misc = cur_misc

                # Tag payments on this invoice with exact misc_amount
                pmts = (
                    (
                        await session.execute(
                            select(Payment)
                            .where(
                                Payment.school_id == school_id,
                                Payment.invoice_id == inv.id,
                                Payment.status != "voided",
                            )
                            .order_by(Payment.paid_at.asc())
                        )
                    )
                    .scalars()
                    .all()
                )
                if not pmts or eff_misc <= Decimal("0.00"):
                    continue

                xlsx_pmts = [
                    p
                    for p in pmts
                    if p.receipt_number.startswith("XLSX-") and _q2(p.amount) <= eff_misc
                ]
                misc_json_entries = [
                    e for e in entries if _q2(e.get("miscellaneousAmount")) > Decimal("0.00")
                ]

                if xlsx_pmts:
                    xp = xlsx_pmts[0]
                    if _q2(xp.misc_amount) != _q2(xp.amount):
                        xp.misc_amount = _q2(xp.amount)
                        payments_tagged += 1

                    # Check if Gurukul had a dedicated misc-only receipt (creditAmount == 0)
                    dedicated_ent = next(
                        (
                            e
                            for e in misc_json_entries
                            if _q2(e.get("creditAmount")) == Decimal("0.00")
                            and _q2(e.get("miscellaneousAmount")) == _q2(xp.amount)
                            and str(e.get("receiptNumber") or "").strip()
                        ),
                        None,
                    )
                    if dedicated_ent is not None:
                        real_rcp = str(dedicated_ent["receiptNumber"]).strip()
                        if real_rcp not in used_receipts:
                            used_receipts.discard(xp.receipt_number)
                            xp.receipt_number = real_rcp
                            used_receipts.add(real_rcp)
                            receipts_upgraded += 1
                        ent_dt = _parse_dt(
                            dedicated_ent.get("date") or dedicated_ent.get("createdAt")
                        )
                        if ent_dt is not None:
                            xp.paid_at = ent_dt
                        if not xp.particulars:
                            xp.particulars = f"Miscellaneous / Round-off Fee (Receipt #{real_rcp})"
                    elif misc_json_entries:
                        src_ent = misc_json_entries[-1]
                        src_rcp = str(src_ent.get("receiptNumber") or "").strip()
                        ent_dt = _parse_dt(src_ent.get("date") or src_ent.get("createdAt"))
                        if ent_dt is not None:
                            xp.paid_at = ent_dt
                        if not xp.particulars:
                            xp.particulars = (
                                f"Miscellaneous / Round-off Fee (with Receipt #{src_rcp})"
                                if src_rcp
                                else "Miscellaneous / Round-off Fee"
                            )
                    elif not xp.particulars:
                        xp.particulars = "Miscellaneous / Round-off Fee"
                elif ent_misc > Decimal("0.00"):
                    # Misc was included inside regular Gurukul receipt(s) (no separate XLSX row)
                    matched_any = False
                    for e in misc_json_entries:
                        rcp = str(e.get("receiptNumber") or "").strip()
                        e_misc = min(eff_misc, _q2(e.get("miscellaneousAmount")))
                        target_pmt = next((p for p in pmts if p.receipt_number == rcp), None)
                        if target_pmt is not None and e_misc <= _q2(target_pmt.amount):
                            if _q2(target_pmt.misc_amount) != e_misc:
                                target_pmt.misc_amount = e_misc
                                payments_tagged += 1
                            matched_any = True
                    if (
                        not matched_any
                        and len(pmts) == 1
                        and eff_misc <= _q2(pmts[0].amount)
                        and _q2(pmts[0].misc_amount) != eff_misc
                    ):
                        pmts[0].misc_amount = eff_misc
                        payments_tagged += 1

            # Also tag any non-JSON invoices that already have a MISC InvoiceLine and XLSX payment
            await session.flush()
            all_misc_lines = (
                (
                    await session.execute(
                        select(InvoiceLine).where(
                            InvoiceLine.school_id == school_id,
                            InvoiceLine.fee_head_id == misc_head.id,
                        )
                    )
                )
                .scalars()
                .all()
            )
            for mln in all_misc_lines:
                inv_pmts = (
                    (
                        await session.execute(
                            select(Payment).where(
                                Payment.school_id == school_id,
                                Payment.invoice_id == mln.invoice_id,
                                Payment.status != "voided",
                            )
                        )
                    )
                    .scalars()
                    .all()
                )
                if any(_q2(p.misc_amount) > Decimal("0.00") for p in inv_pmts):
                    continue
                xp = next(
                    (
                        p
                        for p in inv_pmts
                        if p.receipt_number.startswith("XLSX-") and _q2(p.amount) == _q2(mln.amount)
                    ),
                    None,
                )
                if xp is not None:
                    xp.misc_amount = _q2(xp.amount)
                    if not xp.particulars:
                        xp.particulars = mln.description or "Miscellaneous / Round-off Fee"
                    payments_tagged += 1

            await session.commit()
            await set_tenant_context(session, school_id=None, is_platform_admin=True)

            # Verification query
            misc_line_cnt, misc_line_sum = (
                await session.execute(
                    select(
                        func.count(InvoiceLine.id),
                        func.coalesce(func.sum(InvoiceLine.amount), Decimal("0.00")),
                    ).where(
                        InvoiceLine.school_id == school_id,
                        InvoiceLine.fee_head_id == misc_head.id,
                    )
                )
            ).one()
            pmt_misc_cnt, pmt_misc_sum = (
                await session.execute(
                    select(
                        func.count(Payment.id),
                        func.coalesce(func.sum(Payment.misc_amount), Decimal("0.00")),
                    ).where(
                        Payment.school_id == school_id,
                        Payment.misc_amount > Decimal("0.00"),
                    )
                )
            ).one()
            tot_deb, tot_cred = (
                await session.execute(
                    select(
                        func.coalesce(func.sum(FinancialLedgerEntry.debit), Decimal("0.00")),
                        func.coalesce(func.sum(FinancialLedgerEntry.credit), Decimal("0.00")),
                    ).where(FinancialLedgerEntry.school_id == school_id)
                )
            ).one()

            print(
                f"Backfill complete: normalized_existing={normalized_existing}, "
                f"invoices_split={invoices_split}, payments_tagged={payments_tagged}, "
                f"receipts_upgraded={receipts_upgraded}"
            )
            print(
                f"DB totals: misc_invoice_lines={misc_line_cnt} (₹{misc_line_sum}), "
                f"misc_payments={pmt_misc_cnt} (₹{pmt_misc_sum}), "
                f"ledger_balanced={tot_deb == tot_cred} (debit=₹{tot_deb}, credit=₹{tot_cred})"
            )
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(run_backfill())
