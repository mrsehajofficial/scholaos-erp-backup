"""LDP Duty Roster WhatsApp dispatch & class-level Admin status report (zero DB migration)."""

from __future__ import annotations

import copy
import re
import uuid
from datetime import UTC, date, datetime
from typing import Any

from fastapi import status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.core.exceptions import AppError
from app.modules.academics.homework_whatsapp import (
    _append_dispatch_log,
    _ensure_school_settings,
    _get_section_class_incharge,
    get_school_now,
    normalize_whatsapp_phone,
    read_hw_whatsapp_config,
    send_whatsapp_batch,
    send_whatsapp_template_batch,
)
from app.modules.academics.models import SchoolClass, Section
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.register.models import LdpObservationSheet
from app.modules.tenancy.models import School

DISPATCH_KEY = "ldp_duty_dispatches"
ADMIN_ROLES = {"super_admin", "school_admin", "principal"}


def _is_admin(principal: AuthPrincipal) -> bool:
    return bool(principal.user.is_platform_admin or principal.user.primary_role in ADMIN_ROLES)


def _date_matches_col(col_date: str, target_day: date) -> bool:
    raw = (col_date or "").strip()
    if not raw:
        return False
    iso = target_day.isoformat()
    dmy_full = target_day.strftime("%d/%m/%Y")
    dmy_short = target_day.strftime("%d/%m/%y")
    dmy_no_zero = f"{target_day.day}/{target_day.month}/{target_day.year}"
    dm_short = target_day.strftime("%d/%m")
    return raw in {iso, dmy_full, dmy_short, dmy_no_zero, dm_short}


def _extract_duties_for_section_date(
    sheets: list[LdpObservationSheet], target_day: date
) -> dict[str, Any]:
    duties: list[tuple[str, str]] = []
    subject = ""
    teacher_on_duty = ""
    for sh in sheets:
        cols = sh.columns_json or []
        cells_by_duty = (sh.entries_json or {}).get("cells") or {}
        if not isinstance(cells_by_duty, dict):
            continue
        matched_cols = [
            c
            for c in cols
            if isinstance(c, dict) and _date_matches_col(str(c.get("date") or ""), target_day)
        ]
        if not matched_cols:
            continue
        col = matched_cols[0]
        cid = str(col.get("id") or "")
        subject = str(col.get("subject") or "").strip()
        for duty_name, col_map in cells_by_duty.items():
            if not isinstance(col_map, dict):
                continue
            val = str(col_map.get(cid) or "").strip()
            if not val:
                continue
            dn = str(duty_name).strip()
            if "teacher" in dn.lower() and "duty" in dn.lower():
                teacher_on_duty = val
            else:
                duties.append((dn, val))
        if duties or teacher_on_duty:
            break
    return {
        "has_duties": bool(duties or teacher_on_duty),
        "duty_count": len(duties),
        "subject": subject,
        "teacher_on_duty": teacher_on_duty,
        "duties": duties,
    }


def _format_ldp_duty_message(
    *,
    school_name: str,
    target_day: date,
    section_label: str,
    subject: str,
    teacher_on_duty: str,
    duties: list[tuple[str, str]],
) -> str:
    date_str = target_day.strftime("%d %b %Y")
    lines = [
        f"🎤 *{school_name} — LDP Duty Roster*",
        f"*Date:* {date_str}",
        f"*Class:* {section_label}",
    ]
    if subject:
        lines.append(f"*Subject:* {subject}")
    if teacher_on_duty:
        lines.append(f"*Teacher On Duty:* {teacher_on_duty}")
    if duties:
        lines.append("")
        for idx, (dn, val) in enumerate(duties, start=1):
            lines.append(f"*{idx}. {dn}:* {val}")
    lines.append("")
    lines.append("_Please ensure all assigned students are prepared for assembly._")
    return "\n".join(lines)


def _get_day_dispatches(settings_row: Any, day_iso: str) -> dict[str, Any]:
    nd = dict(settings_row.notification_defaults or {})
    all_days = dict(nd.get(DISPATCH_KEY) or {})
    return dict(all_days.get(day_iso) or {})


def _save_day_dispatches(settings_row: Any, day_iso: str, day_map: dict[str, Any]) -> None:
    nd = copy.deepcopy(dict(settings_row.notification_defaults or {}))
    all_days = dict(nd.get(DISPATCH_KEY) or {})
    all_days[day_iso] = day_map
    if len(all_days) > 30:
        for old_k in sorted(all_days.keys())[:-30]:
            all_days.pop(old_k, None)
    nd[DISPATCH_KEY] = all_days
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")


async def get_ldp_dispatch_status(
    session: AsyncSession,
    principal: AuthPrincipal,
    target_date: date | None = None,
) -> dict[str, Any]:
    school_id = principal.user.school_id
    if school_id is None:
        raise AppError(status_code=403, title="Forbidden", detail="School context required.")

    settings_row = await _ensure_school_settings(session, school_id)
    school = (
        await session.execute(select(School).where(School.id == school_id))
    ).scalar_one_or_none()
    day = target_date or get_school_now(school.timezone if school else "Asia/Kolkata").date()
    day_iso = day.isoformat()

    day_map = _get_day_dispatches(settings_row, day_iso)
    is_admin = _is_admin(principal)

    sec_rows = (
        await session.execute(
            select(Section, SchoolClass.name, SchoolClass.numeric_order)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(Section.school_id == school_id)
            .order_by(SchoolClass.numeric_order.asc(), Section.name.asc())
        )
    ).all()

    ldp_sheets = (
        (
            await session.execute(
                select(LdpObservationSheet).where(
                    LdpObservationSheet.school_id == school_id,
                    LdpObservationSheet.page_type == "duty_roster",
                )
            )
        )
        .scalars()
        .all()
    )
    sheets_by_sec: dict[uuid.UUID, list[LdpObservationSheet]] = {}
    for sh in ldp_sheets:
        sheets_by_sec.setdefault(sh.section_id, []).append(sh)

    classes_out: list[dict[str, Any]] = []
    for sec, cls_name, _ in sec_rows:
        sec_label = f"{cls_name} - {sec.name}"
        inc = await _get_section_class_incharge(session, school_id, sec.id)
        ext = _extract_duties_for_section_date(sheets_by_sec.get(sec.id, []), day)
        disp = dict(day_map.get(str(sec.id)) or {})
        classes_out.append(
            {
                "section_id": str(sec.id),
                "section_label": sec_label,
                "incharge_name": inc.get("name", "Unassigned"),
                "incharge_phone": inc.get("phone", ""),
                "has_duties": ext["has_duties"],
                "duty_count": ext["duty_count"],
                "subject": ext["subject"],
                "teacher_on_duty": ext["teacher_on_duty"],
                "sent": bool(disp.get("sent")),
                "sent_at": disp.get("sent_at"),
                "sent_to_phone": disp.get("sent_to_phone", ""),
                "whatsapp_status": disp.get("whatsapp_status", ""),
            }
        )

    return {
        "target_date": day_iso,
        "is_admin": is_admin,
        "summary": {
            "total_classes": len(classes_out),
            "duties_ready_count": sum(1 for c in classes_out if c["has_duties"]),
            "sent_count": sum(1 for c in classes_out if c["sent"]),
            "pending_count": sum(1 for c in classes_out if not c["sent"]),
        },
        "classes": classes_out,
    }


async def send_ldp_duty_whatsapp(
    session: AsyncSession,
    principal: AuthPrincipal,
    *,
    section_id: uuid.UUID,
    target_date: date | None = None,
    override_phone: str | None = None,
) -> dict[str, Any]:
    school_id = principal.user.school_id
    if school_id is None:
        raise AppError(status_code=403, title="Forbidden", detail="School context required.")

    settings_row = await _ensure_school_settings(session, school_id)
    cfg = read_hw_whatsapp_config(settings_row)
    school = (
        await session.execute(select(School).where(School.id == school_id))
    ).scalar_one_or_none()
    school_name = school.name if school else "School"
    day = target_date or get_school_now(school.timezone if school else "Asia/Kolkata").date()
    day_iso = day.isoformat()

    sec_row = (
        await session.execute(
            select(Section, SchoolClass.name)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(Section.school_id == school_id, Section.id == section_id)
        )
    ).first()
    if not sec_row:
        raise AppError(status_code=404, title="Section Not Found", detail="Section not found.")
    _, cls_name = sec_row
    sec_label = f"{cls_name} - {sec_row[0].name}"

    is_admin = _is_admin(principal)
    inc = await _get_section_class_incharge(session, school_id, section_id)
    cc = cfg.get("default_country_code") or "91"
    raw_phone = (override_phone or "").strip() if is_admin else ""
    if not raw_phone:
        raw_phone = inc.get("phone") or ""
    target_phone = normalize_whatsapp_phone(raw_phone, cc)
    if not target_phone:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Missing WhatsApp Number",
            detail="Class Incharge WhatsApp phone number is missing. Enter an override number.",
        )

    sheets = (
        (
            await session.execute(
                select(LdpObservationSheet).where(
                    LdpObservationSheet.school_id == school_id,
                    LdpObservationSheet.section_id == section_id,
                    LdpObservationSheet.page_type == "duty_roster",
                )
            )
        )
        .scalars()
        .all()
    )
    ext = _extract_duties_for_section_date(sheets, day)
    message = _format_ldp_duty_message(
        school_name=school_name,
        target_day=day,
        section_label=sec_label,
        subject=ext["subject"],
        teacher_on_duty=ext["teacher_on_duty"],
        duties=ext["duties"],
    )

    raw_teacher = ext["teacher_on_duty"] or inc.get("name", "Teacher")
    clean_teacher = re.sub(r"^Teacher:\s*", "", raw_teacher)
    tpl_params = [
        clean_teacher or "Teacher",
        day.strftime("%d %b %Y"),
        sec_label,
        ext["subject"] or "LDP",
        school_name,
    ]
    wa_res = await send_whatsapp_template_batch(
        cfg,
        [target_phone],
        template_name="erp_ldp_teacher_duty_v1",
        body_params=tpl_params,
        language_code=str(cfg.get("tpl_language") or "en"),
        fallback_text=message,
    )
    if int(wa_res.get("sent_count") or 0) == 0 and str(wa_res.get("status") or "") == "failed":
        wa_res = await send_whatsapp_batch(cfg, [target_phone], message)
    wa_status = str(wa_res.get("status") or ("sent" if wa_res.get("sent_count") else "queued"))

    _append_dispatch_log(
        cfg,
        kind="ldp_duty_dispatch",
        section_label=sec_label,
        subject_name=ext["subject"] or "LDP Duty",
        teacher_name=clean_teacher or "Teacher",
        batch_res=wa_res,
        preview_text=message,
    )
    nd_hw = dict(settings_row.notification_defaults or {})
    nd_hw["homework_whatsapp"] = cfg
    settings_row.notification_defaults = nd_hw
    flag_modified(settings_row, "notification_defaults")

    day_map = _get_day_dispatches(settings_row, day_iso)
    day_map[str(section_id)] = {
        "sent": True,
        "sent_at": datetime.now(UTC).isoformat(),
        "sent_by_name": principal.user.full_name,
        "sent_to_phone": target_phone,
        "whatsapp_status": wa_status,
        "message_preview": message,
    }
    _save_day_dispatches(settings_row, day_iso, day_map)
    await session.commit()

    updated = await get_ldp_dispatch_status(session, principal, day)
    updated["last_dispatch"] = {
        "status": wa_status,
        "to_phone": target_phone,
        "detail": wa_res.get("last_detail", ""),
    }
    return updated
