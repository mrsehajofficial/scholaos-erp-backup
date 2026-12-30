"""Per-Student Full Fee Ledger with 5 fee heads, 2 installments & WhatsApp reminder.

Stored inside ``SchoolSettings.notification_defaults['student_fee_ledgers']``
so zero database migrations are needed.
"""

from __future__ import annotations

import copy
import uuid
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.core.exceptions import AppError
from app.modules.academics.homework_whatsapp import (
    _append_dispatch_log,
    _ensure_school_settings,
    get_school_now,
    normalize_whatsapp_phone,
    read_hw_whatsapp_config,
    send_whatsapp_batch,
    send_whatsapp_template_batch,
)
from app.modules.academics.models import (
    AcademicSession,
    Enrollment,
    SchoolClass,
    Section,
    Student,
)
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.tenancy.models import School

LEDGER_KEY = "student_fee_ledgers"


def _num(val: Any) -> float:
    try:
        n = float(val or 0)
        return round(n, 2) if n >= 0 else 0.0
    except (TypeError, ValueError):
        return 0.0


def _compute_totals(rec: dict[str, Any], session_year: int, today: date) -> dict[str, Any]:
    admission = _num(rec.get("admission_fee"))
    tuition = _num(rec.get("tuition_fee"))
    transport = _num(rec.get("transport_fee"))
    misc = _num(rec.get("misc_fee"))
    discount = _num(rec.get("discount"))

    total_fees = round(admission + tuition + transport + misc, 2)
    net_payable = round(max(0.0, total_fees - discount), 2)
    first_inst = round(net_payable / 2.0, 2)
    second_inst = round(net_payable - first_inst, 2)

    paid_1st = _num(rec.get("paid_1st"))
    paid_2nd = _num(rec.get("paid_2nd"))
    total_paid = round(paid_1st + paid_2nd, 2)
    balance = round(max(0.0, net_payable - total_paid), 2)

    due_1st = date(session_year, 4, 30)
    inst1_pending = round(max(0.0, first_inst - paid_1st), 2)
    inst2_pending = round(max(0.0, second_inst - paid_2nd), 2)
    inst1_overdue = inst1_pending > 0 and today > due_1st

    return {
        "admission_fee": admission,
        "tuition_fee": tuition,
        "transport_fee": transport,
        "misc_fee": misc,
        "total_fees": total_fees,
        "discount": discount,
        "net_payable": net_payable,
        "first_installment": first_inst,
        "second_installment": second_inst,
        "first_due_date": due_1st.isoformat(),
        "paid_1st": paid_1st,
        "paid_1st_date": str(rec.get("paid_1st_date") or ""),
        "paid_2nd": paid_2nd,
        "paid_2nd_date": str(rec.get("paid_2nd_date") or ""),
        "total_paid": total_paid,
        "balance": balance,
        "inst1_pending": inst1_pending,
        "inst2_pending": inst2_pending,
        "inst1_overdue": inst1_overdue,
        "is_pending": balance > 0,
    }


async def _load_student_context(
    session: AsyncSession, school_id: uuid.UUID, student_id: uuid.UUID
) -> tuple[Student, str, str, int, str]:
    st = (
        await session.execute(
            select(Student).where(Student.school_id == school_id, Student.id == student_id)
        )
    ).scalar_one_or_none()
    if st is None:
        raise AppError(status_code=404, title="Not Found", detail="Student not found.")

    enr = (
        await session.execute(
            select(SchoolClass.name, Section.name, AcademicSession.start_date)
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
    ).first()
    class_label = f"{enr[0]} - {enr[1]}" if enr else "Unassigned"
    session_year = enr[2].year if (enr and enr[2]) else date.today().year
    station = (st.city or st.address or "").strip()
    phone = (st.phone or st.guardian_emergency_phone or "").strip()
    return st, class_label, station, session_year, phone


async def get_student_fee_ledger(
    session: AsyncSession,
    principal: AuthPrincipal,
    school_id: uuid.UUID,
    student_id: uuid.UUID,
) -> dict[str, Any]:
    st, class_label, default_station, session_year, phone = await _load_student_context(
        session, school_id, student_id
    )
    settings_row = await _ensure_school_settings(session, school_id)
    school = (
        await session.execute(select(School).where(School.id == school_id))
    ).scalar_one_or_none()
    today = get_school_now(school.timezone if school else "Asia/Kolkata").date()

    from app.modules.finance.models import Invoice, Payment

    inv_rows = (
        (
            await session.execute(
                select(Invoice).where(
                    Invoice.school_id == school_id,
                    Invoice.student_id == student_id,
                )
            )
        )
        .scalars()
        .all()
    )
    pmt_rows = (
        (
            await session.execute(
                select(Payment)
                .where(
                    Payment.school_id == school_id,
                    Payment.student_id == student_id,
                    Payment.status != "voided",
                )
                .order_by(Payment.paid_at.asc(), Payment.id.asc())
            )
        )
        .scalars()
        .all()
    )

    all_ledgers = dict((settings_row.notification_defaults or {}).get(LEDGER_KEY) or {})
    rec = dict(all_ledgers.get(str(student_id)) or {})
    # Auto-prefill fee heads from existing ERP Invoice rows when no ledger has been saved yet
    if not rec and inv_rows:
        inv_net = sum(float(i.net_amount or 0) for i in inv_rows)
        inv_paid = sum(float(i.paid_amount or 0) for i in inv_rows)
        # Only put round-off/overpayment difference into misc_fee, NOT the whole annual fee
        overpay_misc = round(max(0.0, inv_paid - inv_net), 2)
        rec = {
            "tuition_fee": round(inv_net, 2),
            "misc_fee": overpay_misc,
        }

    # Always derive installment payments & dates directly from live ERP payment/invoice data
    admission = _num(rec.get("admission_fee"))
    tuition = _num(rec.get("tuition_fee"))
    transport = _num(rec.get("transport_fee"))
    misc = _num(rec.get("misc_fee"))
    discount = _num(rec.get("discount"))
    net_payable = round(max(0.0, (admission + tuition + transport + misc) - discount), 2)
    half = round(net_payable / 2.0, 2)

    if pmt_rows:
        live_paid = round(sum(float(p.amount or 0) for p in pmt_rows), 2)
        paid_1st_date = pmt_rows[0].paid_at.date().isoformat() if pmt_rows[0].paid_at else ""
        paid_2nd_date = ""
        running = 0.0
        for p in pmt_rows:
            running += float(p.amount or 0)
            if running > half + 1e-6 and p.paid_at:
                paid_2nd_date = p.paid_at.date().isoformat()
                break
    elif inv_rows:
        live_paid = round(sum(float(i.paid_amount or 0) for i in inv_rows), 2)
        paid_1st_date = ""
        paid_2nd_date = ""
    else:
        live_paid = round(_num(rec.get("paid_1st")) + _num(rec.get("paid_2nd")), 2)
        paid_1st_date = str(rec.get("paid_1st_date") or "")
        paid_2nd_date = str(rec.get("paid_2nd_date") or "")

    rec["paid_1st"] = round(min(live_paid, half), 2)
    rec["paid_1st_date"] = paid_1st_date if rec["paid_1st"] > 0 else ""
    rec["paid_2nd"] = round(max(0.0, live_paid - half), 2)
    rec["paid_2nd_date"] = paid_2nd_date if rec["paid_2nd"] > 0 else ""

    computed = _compute_totals(rec, session_year, today)

    return {
        "student_id": str(st.id),
        "student_name": st.full_name,
        "admission_no": st.admission_no,
        "father_name": st.father_name or "",
        "phone": phone,
        "class_label": class_label,
        "station": str(rec.get("station") or default_station),
        "notes": str(rec.get("notes") or ""),
        "updated_at": rec.get("updated_at"),
        "updated_by": rec.get("updated_by", ""),
        "last_reminder_at": rec.get("last_reminder_at"),
        "last_reminder_status": rec.get("last_reminder_status", ""),
        "today": today.isoformat(),
        **computed,
    }


async def save_student_fee_ledger(
    session: AsyncSession,
    principal: AuthPrincipal,
    school_id: uuid.UUID,
    student_id: uuid.UUID,
    payload: dict[str, Any],
) -> dict[str, Any]:
    await _load_student_context(session, school_id, student_id)
    settings_row = await _ensure_school_settings(session, school_id)
    nd = copy.deepcopy(dict(settings_row.notification_defaults or {}))
    all_ledgers = dict(nd.get(LEDGER_KEY) or {})
    existing = dict(all_ledgers.get(str(student_id)) or {})

    existing.update(
        {
            "station": str(payload.get("station") or existing.get("station") or "").strip(),
            "admission_fee": _num(payload.get("admission_fee")),
            "tuition_fee": _num(payload.get("tuition_fee")),
            "transport_fee": _num(payload.get("transport_fee")),
            "misc_fee": _num(payload.get("misc_fee")),
            "discount": _num(payload.get("discount")),
            "notes": str(payload.get("notes") or "").strip()[:500],
            "updated_at": datetime.now(UTC).isoformat(),
            "updated_by": principal.user.full_name,
        }
    )
    all_ledgers[str(student_id)] = existing
    nd[LEDGER_KEY] = all_ledgers
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")
    await session.flush()
    result = await get_student_fee_ledger(session, principal, school_id, student_id)
    await session.commit()
    return result


async def send_student_fee_reminder(
    session: AsyncSession,
    principal: AuthPrincipal,
    school_id: uuid.UUID,
    student_id: uuid.UUID,
    installment_no: int = 1,
) -> dict[str, Any]:
    ledger = await get_student_fee_ledger(session, principal, school_id, student_id)
    settings_row = await _ensure_school_settings(session, school_id)
    cfg = read_hw_whatsapp_config(settings_row)
    cc = cfg.get("default_country_code") or "91"
    target_phone = normalize_whatsapp_phone(ledger["phone"], cc)
    if not target_phone:
        raise AppError(
            status_code=422,
            title="Missing Parent Phone",
            detail="No parent/guardian WhatsApp phone number is saved for this student.",
        )

    due_amt = ledger["inst1_pending"] if installment_no == 1 else ledger["inst2_pending"]
    if due_amt <= 0:
        due_amt = ledger["balance"]
    school = (
        await session.execute(select(School).where(School.id == school_id))
    ).scalar_one_or_none()
    school_name = school.name if school else "Cosmonaut International School"

    fallback_msg = (
        f"*{school_name} — Fee Reminder*\n"
        f"Student: {ledger['student_name']} ({ledger['class_label']})\n"
        f"Installment #{installment_no} Pending: ₹{due_amt:.2f}\n"
        f"Total Balance: ₹{ledger['balance']:.2f}\n"
        f"1st Installment Due Date: {ledger['first_due_date']}\n"
        "Kindly clear the pending fee at the earliest."
    )

    # Test with already-approved utility template (erp_student_daily_alert_v3)
    tpl_params = [
        datetime.now(UTC).strftime("%d %b %Y"),
        ledger["student_name"],
        ledger["class_label"],
        f"Fee Reminder (Installment {installment_no})",
        f"Pending ₹{due_amt:.2f}",
        f"Due: {ledger['first_due_date']}",
        f"Total Balance ₹{ledger['balance']:.2f}",
    ]
    wa_res = await send_whatsapp_template_batch(
        cfg,
        [target_phone],
        template_name=str(cfg.get("tpl_student_daily_alert") or "erp_student_daily_alert_v3"),
        body_params=tpl_params,
        language_code=str(cfg.get("tpl_language") or "en"),
        fallback_text=fallback_msg,
    )
    if int(wa_res.get("sent_count") or 0) == 0 and str(wa_res.get("status") or "") == "failed":
        wa_res = await send_whatsapp_batch(cfg, [target_phone], fallback_msg)
    wa_status = str(wa_res.get("status") or ("sent" if wa_res.get("sent_count") else "queued"))

    _append_dispatch_log(
        cfg,
        kind="fee_reminder",
        section_label=ledger["class_label"],
        subject_name=ledger["student_name"],
        teacher_name="Accounts / Fee Ledger",
        batch_res=wa_res,
        preview_text=fallback_msg,
    )

    nd = copy.deepcopy(dict(settings_row.notification_defaults or {}))
    nd["homework_whatsapp"] = cfg
    all_ledgers = dict(nd.get(LEDGER_KEY) or {})
    rec = dict(all_ledgers.get(str(student_id)) or {})
    rec["last_reminder_at"] = datetime.now(UTC).isoformat()
    rec["last_reminder_status"] = wa_status
    all_ledgers[str(student_id)] = rec
    nd[LEDGER_KEY] = all_ledgers
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")
    await session.flush()
    updated = await get_student_fee_ledger(session, principal, school_id, student_id)
    await session.commit()
    updated["reminder_dispatch"] = {
        "status": wa_status,
        "to_phone": target_phone,
        "detail": wa_res.get("last_detail", ""),
    }
    return updated
