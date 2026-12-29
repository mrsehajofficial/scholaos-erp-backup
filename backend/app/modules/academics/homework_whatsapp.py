"""Daily Homework WhatsApp API dispatcher, subject compliance tracker, and cutoff monitor."""

from __future__ import annotations

import asyncio
import ipaddress
import json
import logging
import re
import socket
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import UTC, date, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from sqlalchemy import or_, select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.core.database import get_session_factory, set_tenant_context
from app.core.exceptions import AppError
from app.modules.academics.models import (
    AcademicSession,
    ClassSubject,
    Enrollment,
    Homework,
    Parent,
    SchoolClass,
    Section,
    Staff,
    Student,
    StudentParentLink,
    Subject,
    Teacher,
)
from app.modules.academics.scopes import (
    get_parent_linked_student_ids,
    get_student_self_id,
    get_teacher_profile,
)
from app.modules.audit.models import AuditLog
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.auth.models import User
from app.modules.notifications.models import Notification
from app.modules.tenancy.models import School, SchoolSettings

logger = logging.getLogger(__name__)

DEFAULT_CUTOFF_TIME = "14:30"
DEFAULT_FINAL_DEADLINE_TIME = "15:30"
DEFAULT_COUNTRY_CODE = "91"
_TIME_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")


def normalize_whatsapp_phone(raw_phone: str | None, default_cc: str = DEFAULT_COUNTRY_CODE) -> str:
    """Normalize raw phone strings into E.164 digit-only format for WhatsApp APIs."""
    if not raw_phone:
        return ""
    cc = re.sub(r"\D", "", default_cc or DEFAULT_COUNTRY_CODE) or DEFAULT_COUNTRY_CODE
    # Split on slashes/commas/spaces if multiple numbers were typed into one cell
    for chunk in re.split(r"[/,;|]+", str(raw_phone)):
        digits = re.sub(r"\D", "", chunk)
        if len(digits) == 11 and digits.startswith("0"):
            digits = digits[1:]
        if len(digits) == 10 and digits[0] in "6789":
            return f"{cc}{digits}"
        if len(digits) == 12 and digits.startswith(cc) and digits[2] in "6789":
            return digits
        if 11 <= len(digits) <= 15:
            return digits
    return ""


def extract_all_whatsapp_phones(
    raw_phone: str | None, default_cc: str = DEFAULT_COUNTRY_CODE
) -> list[str]:
    """Return all unique normalized WhatsApp numbers from a cell."""
    if not raw_phone:
        return []
    out: list[str] = []
    for chunk in re.split(r"[/,;|]+", str(raw_phone)):
        norm = normalize_whatsapp_phone(chunk, default_cc)
        if norm and norm not in out:
            out.append(norm)
    return out


def validate_cutoff_hhmm(raw_hhmm: str) -> str:
    clean = (raw_hhmm or "").strip()
    if not _TIME_RE.match(clean):
        raise AppError(
            status_code=422,
            title="Invalid Cutoff Time",
            detail="Enter daily cutoff time in 24-hour HH:MM format (e.g. 14:30).",
        )
    return clean


def format_hhmm_12h(hhmm: str) -> str:
    m = _TIME_RE.match((hhmm or "").strip())
    if not m:
        return hhmm
    h = int(m.group(1))
    mi = m.group(2)
    ampm = "PM" if h >= 12 else "AM"
    h12 = h % 12 or 12
    return f"{h12:02d}:{mi} {ampm}"


def assert_safe_https_endpoint(url: str) -> None:
    parsed = urllib.parse.urlparse(url.strip())
    if parsed.scheme.lower() != "https" or not parsed.hostname:
        raise AppError(
            status_code=422,
            title="Invalid WhatsApp Endpoint URL",
            detail="WhatsApp API URL must use https:// with a valid public hostname.",
        )
    host = parsed.hostname.lower()
    if host in {"localhost", "127.0.0.1", "::1", "0.0.0.0"}:
        raise AppError(
            status_code=422,
            title="Blocked Local Endpoint",
            detail="Private or loopback addresses are not permitted for WhatsApp webhooks.",
        )
    try:
        infos = socket.getaddrinfo(host, 443)
        for info in infos:
            ip_obj = ipaddress.ip_address(info[4][0])
            if (
                ip_obj.is_private
                or ip_obj.is_loopback
                or ip_obj.is_link_local
                or ip_obj.is_reserved
            ):
                raise AppError(
                    status_code=422,
                    title="Blocked Private Endpoint",
                    detail="WhatsApp webhook hostname resolves to a private network IP.",
                )
    except socket.gaierror:
        pass


def get_school_now(tz_name: str | None) -> datetime:
    try:
        tz = ZoneInfo(tz_name or "Asia/Kolkata")
    except Exception:
        tz = ZoneInfo("Asia/Kolkata")
    return datetime.now(tz)


def school_day_utc_bounds(target_day: date, tz_name: str | None) -> tuple[datetime, datetime]:
    try:
        tz = ZoneInfo(tz_name or "Asia/Kolkata")
    except Exception:
        tz = ZoneInfo("Asia/Kolkata")
    start_local = datetime.combine(target_day, time(0, 0, 0), tzinfo=tz)
    end_local = start_local + timedelta(days=1)
    return start_local.astimezone(UTC), end_local.astimezone(UTC)


def read_hw_whatsapp_config(settings_row: SchoolSettings | None) -> dict[str, Any]:
    raw = dict(
        ((settings_row.notification_defaults if settings_row else None) or {}).get(
            "homework_whatsapp"
        )
        or {}
    )
    return {
        "enabled": bool(raw.get("enabled", False)),
        "provider": str(raw.get("provider") or "meta_cloud"),
        "meta_phone_number_id": str(raw.get("meta_phone_number_id") or ""),
        "meta_waba_id": str(raw.get("meta_waba_id") or ""),
        "meta_access_token": str(raw.get("meta_access_token") or ""),
        "meta_api_version": str(raw.get("meta_api_version") or "v23.0"),
        "tpl_incharge_homework": str(
            raw.get("tpl_incharge_homework") or "erp_daily_homework_incharge_v2"
        ),
        "tpl_teacher_reminder": str(
            raw.get("tpl_teacher_reminder") or "erp_homework_teacher_reminder_v2"
        ),
        "tpl_principal_report": str(
            raw.get("tpl_principal_report") or "erp_homework_principal_report_v2"
        ),
        "tpl_student_daily_alert": str(
            raw.get("tpl_student_daily_alert") or "erp_student_daily_alert_v3"
        ),
        "tpl_language": str(raw.get("tpl_language") or "en"),
        "test_mode_phone": str(raw.get("test_mode_phone") or ""),
        "webhook_url": str(raw.get("webhook_url") or ""),
        "webhook_api_key": str(raw.get("webhook_api_key") or ""),
        "daily_cutoff_time": str(raw.get("daily_cutoff_time") or DEFAULT_CUTOFF_TIME),
        "final_deadline_time": str(raw.get("final_deadline_time") or DEFAULT_FINAL_DEADLINE_TIME),
        "auto_deadline_check_enabled": bool(raw.get("auto_deadline_check_enabled", True)),
        "skip_sundays": bool(raw.get("skip_sundays", True)),
        "admin_whatsapp_phone": str(raw.get("admin_whatsapp_phone") or ""),
        "default_country_code": str(raw.get("default_country_code") or DEFAULT_COUNTRY_CODE),
        "last_cutoff_checked_date": raw.get("last_cutoff_checked_date"),
        "last_cutoff_checked_at": raw.get("last_cutoff_checked_at"),
        "alerted_keys_by_date": dict(raw.get("alerted_keys_by_date") or {}),
        "incharge_sent_sections_by_date": dict(raw.get("incharge_sent_sections_by_date") or {}),
        "escalated_sections_by_date": dict(raw.get("escalated_sections_by_date") or {}),
        "dispatch_logs": list(raw.get("dispatch_logs") or []),
    }


def is_whatsapp_api_configured(cfg: dict[str, Any]) -> bool:
    if not cfg.get("enabled"):
        return False
    prov = cfg.get("provider") or "meta_cloud"
    if prov in {"meta_cloud", "alots_io"}:
        return bool(
            str(cfg.get("meta_phone_number_id") or "").strip()
            and str(cfg.get("meta_access_token") or "").strip()
        )
    return bool(str(cfg.get("webhook_url") or "").strip())


def public_hw_whatsapp_config(cfg: dict[str, Any]) -> dict[str, Any]:
    """Return masked config safe for API responses."""
    return {
        "enabled": bool(cfg.get("enabled", False)),
        "is_configured": is_whatsapp_api_configured(cfg),
        "provider": cfg.get("provider") or "meta_cloud",
        "meta_phone_number_id": cfg.get("meta_phone_number_id") or "",
        "meta_waba_id": cfg.get("meta_waba_id") or "",
        "has_meta_access_token": bool(str(cfg.get("meta_access_token") or "").strip()),
        "meta_api_version": cfg.get("meta_api_version") or "v23.0",
        "tpl_incharge_homework": cfg.get("tpl_incharge_homework") or "erp_daily_homework_incharge",
        "tpl_teacher_reminder": cfg.get("tpl_teacher_reminder") or "erp_homework_teacher_reminder",
        "tpl_principal_report": cfg.get("tpl_principal_report") or "erp_homework_principal_report",
        "tpl_student_daily_alert": cfg.get("tpl_student_daily_alert") or "erp_student_daily_alert",
        "tpl_language": cfg.get("tpl_language") or "en",
        "test_mode_phone": cfg.get("test_mode_phone") or "",
        "webhook_url": cfg.get("webhook_url") or "",
        "has_webhook_api_key": bool(str(cfg.get("webhook_api_key") or "").strip()),
        "daily_cutoff_time": cfg.get("daily_cutoff_time") or DEFAULT_CUTOFF_TIME,
        "daily_cutoff_label": format_hhmm_12h(
            str(cfg.get("daily_cutoff_time") or DEFAULT_CUTOFF_TIME)
        ),
        "final_deadline_time": cfg.get("final_deadline_time") or DEFAULT_FINAL_DEADLINE_TIME,
        "final_deadline_label": format_hhmm_12h(
            str(cfg.get("final_deadline_time") or DEFAULT_FINAL_DEADLINE_TIME)
        ),
        "auto_deadline_check_enabled": bool(cfg.get("auto_deadline_check_enabled", True)),
        "skip_sundays": bool(cfg.get("skip_sundays", True)),
        "admin_whatsapp_phone": cfg.get("admin_whatsapp_phone") or "",
        "default_country_code": cfg.get("default_country_code") or DEFAULT_COUNTRY_CODE,
        "last_cutoff_checked_date": cfg.get("last_cutoff_checked_date"),
        "last_cutoff_checked_at": cfg.get("last_cutoff_checked_at"),
    }


def _sanitize_template_param(raw: str, max_len: int = 900) -> str:
    """Meta rejects newlines, tabs, and >4 consecutive spaces in template body params."""
    text = re.sub(r"[\r\n\t]+", " | ", str(raw or ""))
    text = re.sub(r" {2,}", " ", text).strip(" |")
    if not text:
        text = "N/A"
    return text[:max_len]


def _resolve_dispatch_phones(cfg: dict[str, Any], real_phones: list[str]) -> tuple[list[str], bool]:
    """During a testing session, route all outbound WhatsApp messages to test_mode_phone."""
    test_raw = str(cfg.get("test_mode_phone") or "").strip()
    if test_raw:
        cc = cfg.get("default_country_code") or DEFAULT_COUNTRY_CODE
        norm = normalize_whatsapp_phone(test_raw, cc)
        if norm:
            return [norm], True
    return list(dict.fromkeys(p for p in real_phones if p)), False


def _send_whatsapp_template_sync(
    cfg: dict[str, Any],
    to_phone: str,
    template_name: str,
    language_code: str,
    body_params: list[str],
) -> dict[str, Any]:
    """Send an approved Meta/alots.io v23.0 Utility template message."""
    if not to_phone:
        return {"status": "skipped_no_phone", "to": "", "detail": "No recipient phone number."}
    if not is_whatsapp_api_configured(cfg):
        return {
            "status": "queued_unconfigured",
            "to": to_phone,
            "detail": "Logged in ERP queue (enable WhatsApp API credentials for live delivery).",
        }
    prov = cfg.get("provider") or "meta_cloud"
    if prov not in {"meta_cloud", "alots_io"}:
        # Fallback to plain text for generic custom webhooks
        return _send_whatsapp_sync(cfg, to_phone, " | ".join(body_params))

    ver = (cfg.get("meta_api_version") or "v23.0").strip().strip("/")
    pid = str(cfg["meta_phone_number_id"]).strip()
    tok = str(cfg["meta_access_token"]).strip()
    base = "https://alots.io" if prov == "alots_io" else "https://graph.facebook.com"
    url = f"{base}/{ver}/{urllib.parse.quote(pid)}/messages"
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "ScholaOS-ERP-WhatsApp/2.0",
        "Authorization": tok if tok.lower().startswith("bearer ") else f"Bearer {tok}",
    }
    payload = {
        "messaging_product": "whatsapp",
        "recipient_type": "individual",
        "to": to_phone,
        "type": "template",
        "template": {
            "name": template_name.strip(),
            "language": {"code": (language_code or "en").strip()},
            "components": [
                {
                    "type": "body",
                    "parameters": [
                        {"type": "text", "text": _sanitize_template_param(p)} for p in body_params
                    ],
                }
            ],
        },
    }
    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:  # noqa: S310
            resp_body = resp.read().decode("utf-8", errors="replace")[:350]
            return {
                "status": "sent",
                "to": to_phone,
                "http_status": resp.status,
                "detail": resp_body,
            }
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")[:300]
        return {
            "status": "failed",
            "to": to_phone,
            "http_status": exc.code,
            "detail": f"HTTP {exc.code}: {err_body}",
        }
    except Exception as exc:
        return {"status": "failed", "to": to_phone, "detail": str(exc)[:250]}


async def send_whatsapp_template_batch(
    cfg: dict[str, Any],
    phones: list[str],
    *,
    template_name: str,
    body_params: list[str],
    language_code: str | None = None,
    fallback_text: str = "",
) -> dict[str, Any]:
    """Dispatch an approved WhatsApp template (honoring test_mode_phone override)."""
    target_phones, is_test_override = _resolve_dispatch_phones(cfg, phones)
    if not target_phones:
        return {
            "recipient_count": 0,
            "sent_count": 0,
            "queued_count": 0,
            "failed_count": 0,
            "status": "no_phone_numbers",
            "last_detail": "No valid WhatsApp phone numbers found for recipients.",
            "test_mode_override": is_test_override,
        }
    if not is_whatsapp_api_configured(cfg):
        return {
            "recipient_count": len(target_phones),
            "sent_count": 0,
            "queued_count": len(target_phones),
            "failed_count": 0,
            "status": "queued_unconfigured",
            "last_detail": (
                f"Prepared for {len(target_phones)} WhatsApp number(s); "
                "connect WhatsApp API credentials in Homework Settings for live delivery."
            ),
            "test_mode_override": is_test_override,
        }
    lang = language_code or str(cfg.get("tpl_language") or "en")
    sem = asyncio.Semaphore(8)

    async def _one(ph: str) -> dict[str, Any]:
        async with sem:
            res = await asyncio.to_thread(
                _send_whatsapp_template_sync, cfg, ph, template_name, lang, body_params
            )
            # If a brand-new template is still PENDING approval, try plain text once so
            # nothing is silently dropped during the 24h window.
            if (
                res["status"] == "failed"
                and fallback_text
                and "132001" in str(res.get("detail", ""))
            ):
                txt_res = await asyncio.to_thread(_send_whatsapp_sync, cfg, ph, fallback_text)
                if txt_res["status"] == "sent":
                    txt_res["detail"] = (
                        f"[text fallback while template pending] {txt_res['detail']}"
                    )
                    return txt_res
            return res

    results = await asyncio.gather(*(_one(p) for p in target_phones))
    sent_c = sum(1 for r in results if r["status"] == "sent")
    queued_c = sum(1 for r in results if r["status"] == "queued_unconfigured")
    failed_c = sum(1 for r in results if r["status"] == "failed")
    overall = (
        "sent"
        if sent_c == len(target_phones)
        else ("partial" if sent_c > 0 else ("queued_unconfigured" if queued_c > 0 else "failed"))
    )
    last_err = next((r.get("detail", "") for r in results if r["status"] == "failed"), "")
    prefix = f"[TEST→{target_phones[0]}] " if is_test_override else ""
    return {
        "recipient_count": len(target_phones),
        "sent_count": sent_c,
        "queued_count": queued_c,
        "failed_count": failed_c,
        "status": overall,
        "last_detail": prefix + (last_err or (results[0].get("detail", "") if results else "")),
        "test_mode_override": is_test_override,
    }


def _fetch_alots_account_status_sync(cfg: dict[str, Any]) -> dict[str, Any]:
    """Fetch Wallet Balance, Channels, and Message Templates per v2.0 documentation."""
    tok = str(cfg.get("meta_access_token") or "").strip()
    if not tok:
        return {"connected": False, "error": "No Bearer token configured."}
    auth = tok if tok.lower().startswith("bearer ") else f"Bearer {tok}"
    ver = (cfg.get("meta_api_version") or "v23.0").strip().strip("/")
    waba_id = str(cfg.get("meta_waba_id") or "").strip()
    base = (
        "https://alots.io"
        if cfg.get("provider") == "alots_io"
        else "https://graph.facebook.com"
    )
    headers = {
        "Authorization": auth,
        "Accept": "application/json",
        "User-Agent": "ScholaOS-ERP/2.0",
    }

    def _get(url: str) -> Any:
        req = urllib.request.Request(url, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=10) as resp:  # noqa: S310
                return json.loads(resp.read().decode("utf-8", errors="replace"))
        except urllib.error.HTTPError as exc:
            return {"_error": f"HTTP {exc.code}"}
        except Exception as exc:
            return {"_error": str(exc)[:120]}

    out: dict[str, Any] = {"connected": True, "api_version": ver, "wallet_balance": None}
    if cfg.get("provider") == "alots_io":
        bal = _get(f"{base}/api/v1/user/balance")
        if isinstance(bal, dict) and "walletBalance" in bal:
            out["wallet_balance"] = bal["walletBalance"]
        ch = _get(f"{base}/{ver}/channels")
        if isinstance(ch, dict) and isinstance(ch.get("data"), list):
            out["channels"] = ch["data"]
            if not waba_id and ch["data"]:
                waba_id = str(ch["data"][0].get("wabaBusinessId") or "")
    out["waba_id"] = waba_id
    out["templates"] = []
    if waba_id:
        tpl_res = _get(f"{base}/{ver}/{urllib.parse.quote(waba_id)}/message_templates")
        if isinstance(tpl_res, dict) and isinstance(tpl_res.get("data"), list):
            out["templates"] = [
                {
                    "name": t.get("name"),
                    "status": t.get("status"),
                    "category": t.get("category"),
                    "language": t.get("language"),
                }
                for t in tpl_res["data"]
            ]
    return out


async def fetch_alots_account_status(cfg: dict[str, Any]) -> dict[str, Any]:
    return await asyncio.to_thread(_fetch_alots_account_status_sync, cfg)


def _send_whatsapp_sync(cfg: dict[str, Any], to_phone: str, message: str) -> dict[str, Any]:
    """Perform synchronous HTTPS call to Meta WhatsApp Cloud API or custom WhatsApp Gateway."""
    if not to_phone:
        return {"status": "skipped_no_phone", "to": "", "detail": "No recipient phone number."}

    if not is_whatsapp_api_configured(cfg):
        return {
            "status": "queued_unconfigured",
            "to": to_phone,
            "detail": (
                "Logged in ERP WhatsApp queue (enable WhatsApp API credentials for live push)."
            ),
        }

    prov = cfg.get("provider") or "meta_cloud"
    headers = {
        "Content-Type": "application/json",
        "Accept": "application/json",
        "User-Agent": "ScholaOS-ERP-WhatsApp/1.0",
    }
    if prov in {"meta_cloud", "alots_io"}:
        ver = (cfg.get("meta_api_version") or "v21.0").strip().strip("/")
        pid = str(cfg["meta_phone_number_id"]).strip()
        tok = str(cfg["meta_access_token"]).strip()
        base = "https://alots.io" if prov == "alots_io" else "https://graph.facebook.com"
        url = f"{base}/{ver}/{urllib.parse.quote(pid)}/messages"
        headers["Authorization"] = tok if tok.lower().startswith("bearer ") else f"Bearer {tok}"
        payload = {
            "messaging_product": "whatsapp",
            "recipient_type": "individual",
            "to": to_phone,
            "type": "text",
            "text": {"preview_url": False, "body": message},
        }
    else:
        url = str(cfg["webhook_url"]).strip()
        assert_safe_https_endpoint(url)
        key = str(cfg.get("webhook_api_key") or "").strip()
        if key:
            headers["Authorization"] = key if key.lower().startswith("bearer ") else f"Bearer {key}"
            headers["X-API-Key"] = key
        payload = {
            "to": to_phone,
            "phone": to_phone,
            "number": to_phone,
            "chatId": f"{to_phone}@c.us",
            "message": message,
            "text": message,
            "body": message,
        }

    req = urllib.request.Request(
        url,
        data=json.dumps(payload).encode("utf-8"),
        headers=headers,
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=12) as resp:  # noqa: S310
            resp_body = resp.read().decode("utf-8", errors="replace")[:300]
            return {
                "status": "sent",
                "to": to_phone,
                "http_status": resp.status,
                "detail": resp_body,
            }
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")[:250]
        return {
            "status": "failed",
            "to": to_phone,
            "http_status": exc.code,
            "detail": f"HTTP {exc.code}: {err_body}",
        }
    except Exception as exc:
        return {
            "status": "failed",
            "to": to_phone,
            "detail": str(exc)[:250],
        }


async def send_whatsapp_batch(
    cfg: dict[str, Any], phones: list[str], message: str
) -> dict[str, Any]:
    """Dispatch a WhatsApp text message concurrently (bounded) to a list of normalized phones."""
    unique_phones = list(dict.fromkeys(p for p in phones if p))
    if not unique_phones:
        return {
            "recipient_count": 0,
            "sent_count": 0,
            "queued_count": 0,
            "failed_count": 0,
            "status": "no_phone_numbers",
            "last_detail": "No valid WhatsApp phone numbers found for recipients.",
        }

    if not is_whatsapp_api_configured(cfg):
        return {
            "recipient_count": len(unique_phones),
            "sent_count": 0,
            "queued_count": len(unique_phones),
            "failed_count": 0,
            "status": "queued_unconfigured",
            "last_detail": (
                f"Prepared for {len(unique_phones)} WhatsApp number(s); "
                "connect WhatsApp API credentials in Homework Settings for live delivery."
            ),
        }

    sem = asyncio.Semaphore(8)

    async def _one(ph: str) -> dict[str, Any]:
        async with sem:
            return await asyncio.to_thread(_send_whatsapp_sync, cfg, ph, message)

    results = await asyncio.gather(*(_one(p) for p in unique_phones))
    sent_c = sum(1 for r in results if r["status"] == "sent")
    queued_c = sum(1 for r in results if r["status"] == "queued_unconfigured")
    failed_c = sum(1 for r in results if r["status"] == "failed")
    overall = (
        "sent"
        if sent_c == len(unique_phones)
        else ("partial" if sent_c > 0 else ("queued_unconfigured" if queued_c > 0 else "failed"))
    )
    last_err = next((r.get("detail", "") for r in results if r["status"] == "failed"), "")
    return {
        "recipient_count": len(unique_phones),
        "sent_count": sent_c,
        "queued_count": queued_c,
        "failed_count": failed_c,
        "status": overall,
        "last_detail": last_err or (results[0].get("detail", "") if results else ""),
    }


def format_student_homework_whatsapp_message(
    *,
    school_name: str,
    homework_date: date,
    class_section_label: str,
    subject_name: str,
    teacher_name: str,
    title: str,
    instructions: str,
    due_date: date,
) -> str:
    """Format clean daily homework message sent via WhatsApp to students/parents."""
    dt_str = homework_date.strftime("%d %b %Y")
    due_str = due_date.strftime("%d %b %Y")
    lines = [
        f"📚 *{school_name} — Daily Homework*",
        f"*Date:* {dt_str}",
        f"*Class & Section:* {class_section_label}",
        f"*Subject:* {subject_name}",
        f"*Teacher:* {teacher_name}",
        "",
        f"*Topic:* {title.strip()}",
    ]
    if instructions.strip():
        lines.extend(["*Homework Details:*", instructions.strip()])
    lines.extend(["", f"*Submission Due Date:* {due_str}"])
    return "\n".join(lines)


def format_combined_section_homework_whatsapp_message(
    *,
    school_name: str,
    homework_date: date,
    class_section_label: str,
    teacher_names: list[str],
    subject_entries: list[dict[str, Any]],
    missing_subjects: list[dict[str, Any]] | None = None,
) -> str:
    """Combine all subject homeworks for a section into ONE WhatsApp message for Class Incharge."""
    if len(subject_entries) == 1 and not missing_subjects:
        only = subject_entries[0]
        return format_student_homework_whatsapp_message(
            school_name=school_name,
            homework_date=homework_date,
            class_section_label=class_section_label,
            subject_name=str(only["subject_name"]),
            teacher_name=teacher_names[0] if teacher_names else "Teacher",
            title=str(only["title"]),
            instructions=str(only.get("instructions") or ""),
            due_date=only["due_date"],
        )

    dt_str = homework_date.strftime("%d %b %Y")
    t_lbl = ", ".join(dict.fromkeys(t for t in teacher_names if t)) or "Teacher"
    lines = [
        f"📚 *{school_name} — Daily Homework (For Class Incharge)*",
        f"*Date:* {dt_str}",
        f"*Class & Section:* {class_section_label}",
        f"*Teacher(s):* {t_lbl}",
        f"*Subjects Included:* {len(subject_entries)}",
    ]
    for idx, entry in enumerate(subject_entries, start=1):
        due_obj = entry["due_date"]
        due_str = due_obj.strftime("%d %b %Y") if isinstance(due_obj, date) else str(due_obj)
        lines.append("")
        lines.append(f"*{idx}. {entry['subject_name']}* — {str(entry['title']).strip()}")
        inst = str(entry.get("instructions") or "").strip()
        if inst:
            lines.append(inst)
        lines.append(f"_Due Date: {due_str}_")
    if missing_subjects:
        lines.append("")
        lines.append("⚠️ *Not Submitted Before Final Deadline:*")
        for m in missing_subjects:
            lines.append(f"• {m['subject_name']} (Teacher: {m['teacher_name']})")
    return "\n".join(lines)


def format_admin_missing_homework_whatsapp_message(
    *,
    school_name: str,
    target_day: date,
    cutoff_label: str,
    missing_items: list[dict[str, Any]],
) -> str:
    """Format WhatsApp alert sent to Admin when subject homework was not sent before cutoff."""
    dt_str = target_day.strftime("%d %b %Y")
    if len(missing_items) == 1:
        it = missing_items[0]
        return (
            f"⚠️ *{school_name} — Missing Homework Alert ({dt_str})*\n\n"
            f"Homework of *{it['subject_name']}* ({it['section_label']}) under teacher "
            f"*{it['teacher_name']}* was NOT sent to the students before {cutoff_label}.\n\n"
            "Teacher has been notified on ERP & WhatsApp to submit immediately."
        )

    lines = [
        f"⚠️ *{school_name} — Missing Homework Report ({dt_str})*",
        f"{len(missing_items)} subject homework entry/entries were NOT sent before {cutoff_label}:",
        "",
    ]
    for idx, it in enumerate(missing_items[:25], start=1):
        lines.append(
            f"{idx}. *{it['subject_name']}* ({it['section_label']}) — "
            f"Teacher: *{it['teacher_name']}*"
        )
    if len(missing_items) > 25:
        lines.append(f"...and {len(missing_items) - 25} more subject(s).")
    lines.extend(["", "Respective teachers have been reminded via ERP & WhatsApp."])
    return "\n".join(lines)


def format_teacher_missing_homework_whatsapp_message(
    *,
    school_name: str,
    target_day: date,
    cutoff_label: str,
    teacher_name: str,
    missing_subjects: list[dict[str, Any]],
    final_deadline_label: str | None = None,
) -> str:
    """Format WhatsApp reminder sent directly to the teacher who missed daily homework cutoff."""
    dt_str = target_day.strftime("%d %b %Y")
    dl_note = (
        f" Please submit it through the ERP before the final deadline of *{final_deadline_label}*."
        if final_deadline_label
        else " Please send your homework through the ERP immediately."
    )
    if len(missing_subjects) == 1:
        it = missing_subjects[0]
        return (
            f"⚠️ *Homework Reminder — {school_name} ({dt_str})*\n\n"
            f"Dear {teacher_name}, you didn't send today's homework of *{it['subject_name']}* "
            f"({it['section_label']}) before {cutoff_label}.\n\n"
            f"{dl_note.strip()} After that deadline, the remaining homework will be forwarded "
            "to the Class Incharge and this will be reported to the Principal."
        )

    subj_list = "\n".join(
        f"• *{it['subject_name']}* ({it['section_label']})" for it in missing_subjects
    )
    return (
        f"⚠️ *Homework Reminder — {school_name} ({dt_str})*\n\n"
        f"Dear {teacher_name}, you didn't send today's homework for the following subjects "
        f"before {cutoff_label}:\n{subj_list}\n\n"
        f"{dl_note.strip()} After that deadline, the remaining homework will be forwarded "
        "to the Class Incharge and this will be reported to the Principal."
    )


def format_principal_missed_deadline_whatsapp_message(
    *,
    school_name: str,
    target_day: date,
    final_deadline_label: str,
    missing_items: list[dict[str, Any]],
) -> str:
    """Format escalation WhatsApp sent to Principal/Admin after final deadline passes."""
    dt_str = target_day.strftime("%d %b %Y")
    lines = [
        f"🚨 *{school_name} — Final Homework Deadline Missed ({dt_str})*",
        f"Deadline: *{final_deadline_label}*",
        f"{len(missing_items)} subject(s) were NOT submitted even after the reminder:",
        "",
    ]
    for idx, it in enumerate(missing_items[:30], start=1):
        lines.append(
            f"{idx}. *{it['subject_name']}* ({it['section_label']}) — "
            f"Teacher: *{it['teacher_name']}*"
        )
    if len(missing_items) > 30:
        lines.append(f"...and {len(missing_items) - 30} more subject(s).")
    lines.extend(
        [
            "",
            "The remaining submitted homework has been sent to the respective Class Incharge(s). "
            "This non-submission has been permanently recorded in the ERP.",
        ]
    )
    return "\n".join(lines)


def _append_dispatch_log(
    cfg: dict[str, Any],
    *,
    kind: str,
    section_label: str,
    subject_name: str,
    teacher_name: str,
    batch_res: dict[str, Any],
    preview_text: str,
) -> dict[str, Any]:
    entry = {
        "id": str(uuid.uuid4()),
        "timestamp": datetime.now(UTC).isoformat(),
        "kind": kind,
        "section_label": section_label,
        "subject_name": subject_name,
        "teacher_name": teacher_name,
        "recipient_count": int(batch_res.get("recipient_count", 0)),
        "sent_count": int(batch_res.get("sent_count", 0)),
        "queued_count": int(batch_res.get("queued_count", 0)),
        "failed_count": int(batch_res.get("failed_count", 0)),
        "status": str(batch_res.get("status", "unknown")),
        "detail": str(batch_res.get("last_detail", ""))[:200],
        "preview_text": preview_text[:280],
    }
    logs = list(cfg.get("dispatch_logs") or [])
    logs.insert(0, entry)
    cfg["dispatch_logs"] = logs[:150]
    return entry


async def _ensure_school_settings(session: AsyncSession, school_id: uuid.UUID) -> SchoolSettings:
    row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    if row is None:
        row = SchoolSettings(school_id=school_id, notification_defaults={})
        session.add(row)
        await session.flush()
    return row


async def _get_section_class_incharge(
    session: AsyncSession, school_id: uuid.UUID, section_id: uuid.UUID
) -> dict[str, Any]:
    """Return Class Incharge (class teacher) name, phone, and user_id for a section."""
    row = (
        await session.execute(
            select(Staff.full_name, Staff.phone, Teacher.user_id)
            .select_from(Section)
            .join(Teacher, Teacher.id == Section.class_teacher_id)
            .join(Staff, Staff.id == Teacher.staff_id)
            .where(Section.school_id == school_id, Section.id == section_id)
        )
    ).first()
    if row is None:
        return {"name": "Class Incharge (Unassigned)", "phone": "", "user_id": None}
    clean_name = re.sub(r"\s+\.$", "", (row[0] or "").strip()) or "Class Incharge"
    return {
        "name": clean_name,
        "phone": (row[1] or "").strip(),
        "user_id": row[2],
    }


async def _load_active_class_subjects_for_school(
    session: AsyncSession, school_id: uuid.UUID
) -> list[dict[str, Any]]:
    """Return active session ClassSubjects sorted by Class -> Section -> Subject."""
    active_sess = (
        await session.execute(
            select(AcademicSession)
            .where(AcademicSession.school_id == school_id)
            .order_by(AcademicSession.is_active.desc(), AcademicSession.start_date.desc())
            .limit(1)
        )
    ).scalar_one_or_none()

    stmt = (
        select(
            ClassSubject.id,
            SchoolClass.id,
            SchoolClass.name,
            SchoolClass.numeric_order,
            Section.id,
            Section.name,
            Subject.id,
            Subject.name,
            Subject.code,
            Teacher.id,
            Teacher.user_id,
            Staff.id,
            Staff.full_name,
            Staff.phone,
            Staff.employment_status,
        )
        .select_from(ClassSubject)
        .join(Section, Section.id == ClassSubject.section_id)
        .join(SchoolClass, SchoolClass.id == Section.class_id)
        .join(Subject, Subject.id == ClassSubject.subject_id)
        .join(Teacher, Teacher.id == ClassSubject.teacher_id)
        .join(Staff, Staff.id == Teacher.staff_id)
        .where(ClassSubject.school_id == school_id)
    )
    if active_sess is not None:
        stmt = stmt.where(ClassSubject.academic_session_id == active_sess.id)

    rows = (await session.execute(stmt)).all()
    items: list[dict[str, Any]] = []
    for (
        cs_id,
        cls_id,
        cls_name,
        cls_order,
        sec_id,
        sec_name,
        subj_id,
        subj_name,
        subj_code,
        teacher_id,
        teacher_uid,
        staff_id,
        teacher_name,
        teacher_phone,
        emp_status,
    ) in rows:
        if (emp_status or "active").lower() != "active":
            continue
        clean_t_name = re.sub(r"\s+\.$", "", (teacher_name or "").strip()) or "Teacher"
        items.append(
            {
                "class_subject_id": cs_id,
                "class_id": cls_id,
                "class_name": cls_name,
                "class_order": int(cls_order or 0),
                "section_id": sec_id,
                "section_name": sec_name,
                "section_label": f"{cls_name} - {sec_name}",
                "subject_id": subj_id,
                "subject_name": subj_name,
                "subject_code": subj_code,
                "teacher_id": teacher_id,
                "teacher_user_id": teacher_uid,
                "teacher_staff_id": staff_id,
                "teacher_name": clean_t_name,
                "teacher_phone": (teacher_phone or "").strip(),
            }
        )

    items.sort(
        key=lambda x: (
            x["class_order"],
            x["class_name"].lower(),
            x["section_name"].lower(),
            x["subject_name"].lower(),
        )
    )
    return items


async def get_daily_homework_dashboard(
    session: AsyncSession,
    principal: AuthPrincipal,
    school_id: uuid.UUID,
    target_date: date | None = None,
) -> dict[str, Any]:
    """Return daily homework compliance matrix, teacher subject cards, recent homework, and logs."""
    school = (
        await session.execute(select(School).where(School.id == school_id))
    ).scalar_one_or_none()
    tz_name = school.timezone if school else "Asia/Kolkata"
    now_local = get_school_now(tz_name)
    day = target_date or now_local.date()
    day_iso = day.isoformat()

    settings_row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    cfg = read_hw_whatsapp_config(settings_row)
    cutoff_hhmm = cfg["daily_cutoff_time"]
    final_hhmm = cfg["final_deadline_time"]
    now_hhmm = now_local.strftime("%H:%M")
    is_past_cutoff = (day < now_local.date()) or (
        day == now_local.date() and now_hhmm >= cutoff_hhmm
    )
    is_past_final_deadline = (day < now_local.date()) or (
        day == now_local.date() and now_hhmm >= final_hhmm
    )

    role = principal.user.primary_role
    is_admin = bool(
        principal.user.is_platform_admin
        or role in {"super_admin", "school_admin", "principal", "vice_principal", "exam_controller"}
    )
    is_teacher = role in {"teacher", "class_teacher"}

    all_allocs = await _load_active_class_subjects_for_school(session, school_id)

    teacher_obj: Teacher | None = None
    student_sec_ids: set[uuid.UUID] = set()
    if is_teacher:
        teacher_obj = await get_teacher_profile(session, school_id, principal.user.id)
        scoped_allocs = (
            [a for a in all_allocs if a["teacher_id"] == teacher_obj.id] if teacher_obj else []
        )
    elif role == "student":
        st_id = await get_student_self_id(session, school_id, principal.user.id)
        if st_id is not None:
            student_sec_ids = set(
                (
                    await session.execute(
                        select(Enrollment.section_id).where(
                            Enrollment.school_id == school_id,
                            Enrollment.student_id == st_id,
                            Enrollment.status == "active",
                        )
                    )
                )
                .scalars()
                .all()
            )
        scoped_allocs = [a for a in all_allocs if a["section_id"] in student_sec_ids]
    elif role == "parent":
        c_ids = await get_parent_linked_student_ids(session, school_id, principal.user.id)
        if c_ids:
            student_sec_ids = set(
                (
                    await session.execute(
                        select(Enrollment.section_id).where(
                            Enrollment.school_id == school_id,
                            Enrollment.student_id.in_(c_ids),
                            Enrollment.status == "active",
                        )
                    )
                )
                .scalars()
                .all()
            )
        scoped_allocs = [a for a in all_allocs if a["section_id"] in student_sec_ids]
    else:
        scoped_allocs = all_allocs

    # Student counts & WhatsApp phone counts per section
    enr_rows = (
        await session.execute(
            select(Enrollment.section_id, Student.phone, Student.guardian_emergency_phone)
            .join(Student, Student.id == Enrollment.student_id)
            .where(
                Enrollment.school_id == school_id,
                Enrollment.status == "active",
                Student.status == "active",
            )
        )
    ).all()
    sec_stu_count: dict[uuid.UUID, int] = {}
    sec_phones: dict[uuid.UUID, set[str]] = {}
    cc = cfg["default_country_code"]
    for sec_id, ph1, ph2 in enr_rows:
        sec_stu_count[sec_id] = sec_stu_count.get(sec_id, 0) + 1
        ph_norm = normalize_whatsapp_phone(ph1, cc) or normalize_whatsapp_phone(ph2, cc)
        if ph_norm:
            sec_phones.setdefault(sec_id, set()).add(ph_norm)

    # Homework posted on target_date (school local day bounds)
    utc_start, utc_end = school_day_utc_bounds(day, tz_name)
    day_hws = (
        (
            await session.execute(
                select(Homework)
                .where(
                    Homework.school_id == school_id,
                    Homework.created_at >= utc_start,
                    Homework.created_at < utc_end,
                )
                .order_by(Homework.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    hws_by_cs: dict[uuid.UUID, list[Homework]] = {}
    for hw in day_hws:
        hws_by_cs.setdefault(hw.class_subject_id, []).append(hw)

    alerted_set = set((cfg["alerted_keys_by_date"] or {}).get(day_iso) or [])
    subject_statuses: list[dict[str, Any]] = []
    sent_count = 0
    missing_count = 0

    for a in scoped_allocs:
        cs_id: uuid.UUID = a["class_subject_id"]
        todays_list = hws_by_cs.get(cs_id, [])
        is_sent = len(todays_list) > 0
        if is_sent:
            sent_count += 1
        else:
            missing_count += 1
        t_ph_norm = normalize_whatsapp_phone(a["teacher_phone"], cc)
        sec_id = a["section_id"]
        subject_statuses.append(
            {
                "class_subject_id": str(cs_id),
                "class_id": str(a["class_id"]),
                "class_name": a["class_name"],
                "section_id": str(sec_id),
                "section_name": a["section_name"],
                "section_label": a["section_label"],
                "subject_id": str(a["subject_id"]),
                "subject_name": a["subject_name"],
                "subject_code": a["subject_code"],
                "teacher_id": str(a["teacher_id"]),
                "teacher_staff_id": str(a["teacher_staff_id"]),
                "teacher_name": a["teacher_name"],
                "teacher_phone": a["teacher_phone"],
                "has_teacher_whatsapp": bool(t_ph_norm),
                "student_count": sec_stu_count.get(sec_id, 0),
                "student_whatsapp_count": len(sec_phones.get(sec_id, set())),
                "sent_today": is_sent,
                "is_overdue": (not is_sent) and is_past_cutoff,
                "alerted_today": str(cs_id) in alerted_set,
                "today_entries": [
                    {
                        "id": str(h.id),
                        "title": h.title,
                        "instructions": h.instructions,
                        "due_date": h.due_date.isoformat(),
                        "created_at": h.created_at.isoformat(),
                    }
                    for h in todays_list
                ],
            }
        )

    # Recent homework feed (last 60 entries in user's scope)
    allowed_cs_ids = {a["class_subject_id"] for a in scoped_allocs}
    cs_lookup = {a["class_subject_id"]: a for a in all_allocs}
    recent_items: list[dict[str, Any]] = []
    if allowed_cs_ids:
        recent_rows = (
            (
                await session.execute(
                    select(Homework)
                    .where(
                        Homework.school_id == school_id,
                        Homework.class_subject_id.in_(allowed_cs_ids),
                    )
                    .order_by(Homework.created_at.desc())
                    .limit(60)
                )
            )
            .scalars()
            .all()
        )
        for h in recent_rows:
            meta = cs_lookup.get(h.class_subject_id)
            if not meta:
                continue
            recent_items.append(
                {
                    "id": str(h.id),
                    "class_subject_id": str(h.class_subject_id),
                    "section_label": meta["section_label"],
                    "class_name": meta["class_name"],
                    "section_name": meta["section_name"],
                    "subject_name": meta["subject_name"],
                    "teacher_name": meta["teacher_name"],
                    "title": h.title,
                    "instructions": h.instructions,
                    "due_date": h.due_date.isoformat(),
                    "created_at": h.created_at.isoformat(),
                }
            )

    raw_logs = cfg["dispatch_logs"]
    if is_admin:
        visible_logs = raw_logs[:50]
    elif is_teacher and teacher_obj is not None:
        my_names = {a["teacher_name"] for a in scoped_allocs}
        visible_logs = [lg for lg in raw_logs if lg.get("teacher_name") in my_names][:30]
    else:
        visible_logs = []

    return {
        "target_date": day_iso,
        "school_timezone": tz_name,
        "school_local_time": now_hhmm,
        "school_local_time_label": format_hhmm_12h(now_hhmm),
        "daily_cutoff_time": cutoff_hhmm,
        "daily_cutoff_label": format_hhmm_12h(cutoff_hhmm),
        "final_deadline_time": final_hhmm,
        "final_deadline_label": format_hhmm_12h(final_hhmm),
        "is_past_cutoff": is_past_cutoff,
        "is_past_final_deadline": is_past_final_deadline,
        "can_post_homework": bool(is_admin or is_teacher),
        "can_manage_settings": is_admin,
        "summary": {
            "total_subjects": len(subject_statuses),
            "sent_count": sent_count,
            "missing_count": missing_count,
            "overdue_count": sum(1 for s in subject_statuses if s["is_overdue"]),
            "completion_pct": (
                round((sent_count / len(subject_statuses)) * 100.0, 1)
                if subject_statuses
                else 100.0
            ),
        },
        "whatsapp_config": public_hw_whatsapp_config(cfg),
        "subject_statuses": subject_statuses,
        "recent_homework": recent_items,
        "dispatch_logs": visible_logs,
    }


async def post_homework_and_dispatch_whatsapp(
    session: AsyncSession,
    principal: AuthPrincipal,
    school_id: uuid.UUID,
    *,
    entries: list[dict[str, Any]] | None = None,
    class_subject_ids: list[uuid.UUID] | None = None,
    title: str = "",
    instructions: str = "",
    due_date: date | None = None,
    send_whatsapp: bool = True,
    override_phone: str | None = None,
) -> dict[str, Any]:
    """Save per-subject homework entries in ERP and send ONE combined WhatsApp msg per section."""
    normalized_entries: list[dict[str, Any]] = []
    seen_cs: set[uuid.UUID] = set()
    if entries:
        for e in entries:
            cs_id = e["class_subject_id"]
            if cs_id in seen_cs:
                continue
            seen_cs.add(cs_id)
            t_str = str(e.get("title") or "").strip()
            if not t_str:
                raise AppError(
                    status_code=422,
                    title="Missing Homework Topic",
                    detail="Every drafted subject must include a homework topic/title.",
                )
            normalized_entries.append(
                {
                    "class_subject_id": cs_id,
                    "title": t_str,
                    "instructions": str(e.get("instructions") or "").strip(),
                    "due_date": e["due_date"],
                }
            )
    elif class_subject_ids and due_date is not None:
        for cs_id in dict.fromkeys(class_subject_ids):
            normalized_entries.append(
                {
                    "class_subject_id": cs_id,
                    "title": title.strip(),
                    "instructions": instructions.strip(),
                    "due_date": due_date,
                }
            )

    if not normalized_entries:
        raise AppError(
            status_code=422,
            title="No Homework Filled",
            detail="Fill homework for at least one subject before sending.",
        )

    role = principal.user.primary_role
    is_admin = bool(
        principal.user.is_platform_admin or role in {"super_admin", "school_admin", "principal"}
    )
    teacher_obj: Teacher | None = None
    if not is_admin:
        if role not in {"teacher", "class_teacher"}:
            raise AppError(
                status_code=403,
                title="Permission Denied",
                detail="Only assigned teachers or administrators can send daily homework.",
            )
        teacher_obj = await get_teacher_profile(session, school_id, principal.user.id)
        if teacher_obj is None:
            raise AppError(
                status_code=403,
                title="Teacher Profile Missing",
                detail="No active teacher profile is linked to your account.",
            )

    school = (
        await session.execute(select(School).where(School.id == school_id))
    ).scalar_one_or_none()
    school_name = school.name if school else "School"
    now_local = get_school_now(school.timezone if school else "Asia/Kolkata")

    all_allocs = await _load_active_class_subjects_for_school(session, school_id)
    alloc_by_id = {a["class_subject_id"]: a for a in all_allocs}

    validated_rows: list[tuple[dict[str, Any], dict[str, Any]]] = []
    for entry in normalized_entries:
        cs_id = entry["class_subject_id"]
        meta = alloc_by_id.get(cs_id)
        if meta is None:
            raise AppError(
                status_code=404,
                title="Subject Allocation Not Found",
                detail=f"Allocated class subject {cs_id} does not exist.",
            )
        if not is_admin and teacher_obj is not None and meta["teacher_id"] != teacher_obj.id:
            raise AppError(
                status_code=403,
                title="Subject Scope Denied",
                detail=(
                    f"You are not assigned to teach {meta['subject_name']} in "
                    f"{meta['section_label']}."
                ),
            )
        validated_rows.append((meta, entry))

    settings_row = await _ensure_school_settings(session, school_id)
    cfg = read_hw_whatsapp_config(settings_row)
    cc = cfg["default_country_code"]

    # Step A: Save each individual subject Homework record in DB (1 row per subject)
    by_section: dict[uuid.UUID, list[tuple[Homework, dict[str, Any], dict[str, Any]]]] = {}
    for meta, entry in validated_rows:
        hw = Homework(
            school_id=school_id,
            class_subject_id=meta["class_subject_id"],
            title=entry["title"],
            instructions=entry["instructions"],
            due_date=entry["due_date"],
            created_by_user_id=principal.user.id,
        )
        session.add(hw)
        await session.flush()
        by_section.setdefault(meta["section_id"], []).append((hw, meta, entry))

    # Step B: Group by Class & Section -> Send ONE combined WhatsApp message per section!
    created_items: list[dict[str, Any]] = []
    total_wa_recipients = 0
    total_wa_sent = 0
    total_wa_queued = 0
    overall_wa_status = "skipped"

    for sec_id, sec_group in by_section.items():
        first_meta = sec_group[0][1]
        sec_label = first_meta["section_label"]
        subj_names = [m["subject_name"] for _h, m, _e in sec_group]

        stu_rows = (
            await session.execute(
                select(
                    Student.id,
                    Student.user_id,
                    Student.phone,
                    Student.guardian_emergency_phone,
                )
                .join(Enrollment, Enrollment.student_id == Student.id)
                .where(
                    Enrollment.school_id == school_id,
                    Enrollment.section_id == sec_id,
                    Enrollment.status == "active",
                    Student.status == "active",
                )
            )
        ).all()

        phones: list[str] = []
        stu_ids: list[uuid.UUID] = []
        notif_user_ids: set[uuid.UUID] = set()
        for sid, suid, ph1, ph2 in stu_rows:
            stu_ids.append(sid)
            if suid is not None:
                notif_user_ids.add(suid)
            extracted = extract_all_whatsapp_phones(ph1, cc) or extract_all_whatsapp_phones(ph2, cc)
            for p in extracted:
                if p not in phones:
                    phones.append(p)

        if stu_ids:
            parent_uids = (
                (
                    await session.execute(
                        select(Parent.user_id)
                        .join(StudentParentLink, StudentParentLink.parent_id == Parent.id)
                        .where(
                            StudentParentLink.school_id == school_id,
                            StudentParentLink.student_id.in_(stu_ids),
                        )
                    )
                )
                .scalars()
                .all()
            )
            for puid in parent_uids:
                if puid is not None:
                    notif_user_ids.add(puid)

        # Combined in-app ERP notification for linked student/parent accounts in this section
        joined_subjs = ", ".join(subj_names)
        erp_title = (
            f"New Homework: {subj_names[0]} ({sec_label})"
            if len(subj_names) == 1
            else f"Daily Homework ({len(subj_names)} Subjects): {joined_subjs} ({sec_label})"
        )[:180]
        erp_lines = [
            f"{idx}. {m['subject_name']} — {h.title}\n"
            f"{h.instructions}\nDue: {h.due_date.isoformat()}"
            for idx, (h, m, _e) in enumerate(sec_group, start=1)
        ]
        erp_body = "\n\n".join(erp_lines)
        for uid in notif_user_ids:
            session.add(
                Notification(
                    school_id=school_id,
                    recipient_user_id=uid,
                    channel="in_app",
                    category="homework",
                    title=erp_title,
                    body=erp_body,
                )
            )

        # Send ONE combined WhatsApp message to the Class Incharge ONLY once ALL subjects
        # in this section have submitted today's homework (never blast every student directly).
        if send_whatsapp:
            day_iso = now_local.date().isoformat()
            tz_str = school.timezone if school else "Asia/Kolkata"
            utc_start, utc_end = school_day_utc_bounds(now_local.date(), tz_str)
            sec_allocs = [a for a in all_allocs if a["section_id"] == sec_id]
            sec_cs_ids = {a["class_subject_id"] for a in sec_allocs}
            sec_alloc_by_cs = {a["class_subject_id"]: a for a in sec_allocs}

            sec_day_hws = (
                (
                    await session.execute(
                        select(Homework)
                        .where(
                            Homework.school_id == school_id,
                            Homework.class_subject_id.in_(sec_cs_ids),
                            Homework.created_at >= utc_start,
                            Homework.created_at < utc_end,
                        )
                        .order_by(Homework.created_at.asc())
                    )
                )
                .scalars()
                .all()
            )
            submitted_cs_ids = {hw_row.class_subject_id for hw_row in sec_day_hws}
            missing_cs_ids = sec_cs_ids - submitted_cs_ids
            incharge_sent_map: dict[str, list[str]] = dict(
                cfg.get("incharge_sent_sections_by_date") or {}
            )
            already_sent_secs = set(incharge_sent_map.get(day_iso) or [])

            if not missing_cs_ids and str(sec_id) not in already_sent_secs:
                incharge = await _get_section_class_incharge(session, school_id, sec_id)
                incharge_phones = extract_all_whatsapp_phones(incharge["phone"], cc)
                # Keep latest entry per subject for the combined Class Incharge message
                latest_by_cs: dict[uuid.UUID, Homework] = {}
                for hw_row in sec_day_hws:
                    latest_by_cs[hw_row.class_subject_id] = hw_row
                full_entries = [
                    {
                        "subject_name": sec_alloc_by_cs[cs_id]["subject_name"],
                        "title": hw_row.title,
                        "instructions": hw_row.instructions,
                        "due_date": hw_row.due_date,
                    }
                    for cs_id, hw_row in latest_by_cs.items()
                    if cs_id in sec_alloc_by_cs
                ]
                full_teachers = [
                    sec_alloc_by_cs[cs_id]["teacher_name"]
                    for cs_id in latest_by_cs
                    if cs_id in sec_alloc_by_cs
                ]
                full_wa_msg = format_combined_section_homework_whatsapp_message(
                    school_name=school_name,
                    homework_date=now_local.date(),
                    class_section_label=sec_label,
                    teacher_names=full_teachers,
                    subject_entries=full_entries,
                )
                summary_flat = " | ".join(
                    f"{e['subject_name']}: {e['title']}"
                    + (f" ({e['instructions']})" if e.get("instructions") else "")
                    for e in full_entries
                )
                is_admin_sender = bool(
                    principal.user.is_platform_admin
                    or principal.user.primary_role in {"super_admin", "school_admin", "principal"}
                )
                custom_phones = (
                    extract_all_whatsapp_phones(override_phone, cc)
                    if is_admin_sender and (override_phone or "").strip()
                    else []
                )
                target_phones = custom_phones or incharge_phones
                batch_res = await send_whatsapp_template_batch(
                    cfg,
                    target_phones,
                    template_name=str(
                        cfg.get("tpl_incharge_homework") or "erp_daily_homework_incharge"
                    ),
                    body_params=[
                        now_local.date().strftime("%d %b %Y"),
                        sec_label,
                        summary_flat,
                    ],
                    fallback_text=full_wa_msg,
                )
                total_wa_recipients += batch_res["recipient_count"]
                total_wa_sent += batch_res["sent_count"]
                total_wa_queued += batch_res["queued_count"]
                overall_wa_status = batch_res["status"]
                _append_dispatch_log(
                    cfg,
                    kind="class_incharge_combined",
                    section_label=sec_label,
                    subject_name=f"All {len(full_entries)} Subjects",
                    teacher_name=f"Incharge: {incharge['name']}"[:80],
                    batch_res=batch_res,
                    preview_text=full_wa_msg,
                )
                if incharge.get("user_id") is not None:
                    session.add(
                        Notification(
                            school_id=school_id,
                            recipient_user_id=incharge["user_id"],
                            channel="in_app",
                            category="homework",
                            title=f"All Subjects Homework Ready ({sec_label})",
                            body=full_wa_msg,
                        )
                    )
                updated_secs = sorted(already_sent_secs | {str(sec_id)})
                incharge_sent_map[day_iso] = updated_secs
                recent_dates = sorted(incharge_sent_map.keys())[-7:]
                cfg["incharge_sent_sections_by_date"] = {
                    k: incharge_sent_map[k] for k in recent_dates
                }
            elif str(sec_id) in already_sent_secs:
                batch_res = {
                    "recipient_count": 0,
                    "sent_count": 0,
                    "queued_count": 0,
                    "failed_count": 0,
                    "status": "already_sent_to_incharge",
                }
                overall_wa_status = "already_sent_to_incharge"
            else:
                batch_res = {
                    "recipient_count": 0,
                    "sent_count": 0,
                    "queued_count": 0,
                    "failed_count": 0,
                    "status": "waiting_all_subjects",
                    "last_detail": (
                        f"Waiting for {len(missing_cs_ids)} remaining subject(s) before sending "
                        f"combined homework to Class Incharge."
                    ),
                }
                overall_wa_status = "waiting_all_subjects"
        else:
            batch_res = {
                "recipient_count": 0,
                "sent_count": 0,
                "queued_count": 0,
                "failed_count": 0,
                "status": "erp_only",
            }

        for h, m, _e in sec_group:
            created_items.append(
                {
                    "id": str(h.id),
                    "class_subject_id": str(h.class_subject_id),
                    "section_label": sec_label,
                    "subject_name": m["subject_name"],
                    "teacher_name": m["teacher_name"],
                    "title": h.title,
                    "instructions": h.instructions,
                    "due_date": h.due_date.isoformat(),
                    "whatsapp_recipients": batch_res["recipient_count"],
                    "whatsapp_sent": batch_res["sent_count"],
                    "whatsapp_status": batch_res["status"],
                }
            )

    nd = dict(settings_row.notification_defaults or {})
    nd["homework_whatsapp"] = cfg
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")
    await session.commit()

    return {
        "posted_count": len(created_items),
        "combined_sections_count": len(by_section),
        "items": created_items,
        "whatsapp_summary": {
            "enabled": cfg["enabled"],
            "is_configured": is_whatsapp_api_configured(cfg),
            "combined_messages_count": len(by_section),
            "total_recipients": total_wa_recipients,
            "sent_count": total_wa_sent,
            "queued_count": total_wa_queued,
            "status": overall_wa_status,
        },
    }


async def check_missing_homework_and_alert(
    school_id: uuid.UUID,
    *,
    force: bool = False,
    only_class_subject_id: uuid.UUID | None = None,
    target_date: date | None = None,
    actor_user_id: uuid.UUID | None = None,
    source_label: str = "daily_cutoff_scheduler",
) -> dict[str, Any]:
    """Detect subjects missing today's homework & alert Admin + Teacher via ERP and WhatsApp."""
    sf = get_session_factory()
    async with sf() as sys_sess:
        await set_tenant_context(sys_sess, school_id=None, is_platform_admin=True)
        school = (
            await sys_sess.execute(select(School).where(School.id == school_id))
        ).scalar_one_or_none()
        if school is None or school.status != "active":
            return {"missing_count": 0, "alerted_subjects": 0}

        settings_row = await _ensure_school_settings(sys_sess, school_id)
        cfg = read_hw_whatsapp_config(settings_row)
        cc = cfg["default_country_code"]
        cutoff_label = format_hhmm_12h(cfg["daily_cutoff_time"])
        final_deadline_label = format_hhmm_12h(cfg["final_deadline_time"])

        now_local = get_school_now(school.timezone)
        day = target_date or now_local.date()
        day_iso = day.isoformat()

        if not force:
            from app.modules.tenancy.school_calendar import is_reminder_blocked

            blocked, cal_entry = is_reminder_blocked(settings_row, day, scope="homework")
            if blocked and cal_entry:
                lbl = f" ({cal_entry['label']})" if cal_entry.get("label") else ""
                return {
                    "missing_count": 0,
                    "alerted_subjects": 0,
                    "notified_teachers": 0,
                    "notified_admins": 0,
                    "skipped": cal_entry["day_type"],
                    "message": (
                        f"Reminders paused: {day_iso} is marked as "
                        f"{cal_entry['day_type'].replace('_', ' ').title()}{lbl}."
                    ),
                }

        all_allocs = await _load_active_class_subjects_for_school(sys_sess, school_id)
        if only_class_subject_id is not None:
            all_allocs = [a for a in all_allocs if a["class_subject_id"] == only_class_subject_id]

        utc_start, utc_end = school_day_utc_bounds(day, school.timezone)
        posted_cs_ids = set(
            (
                await sys_sess.execute(
                    select(Homework.class_subject_id).where(
                        Homework.school_id == school_id,
                        Homework.created_at >= utc_start,
                        Homework.created_at < utc_end,
                    )
                )
            )
            .scalars()
            .all()
        )

        missing_all = [a for a in all_allocs if a["class_subject_id"] not in posted_cs_ids]
        alerted_by_date: dict[str, list[str]] = dict(cfg.get("alerted_keys_by_date") or {})
        already_alerted = set(alerted_by_date.get(day_iso) or [])

        to_alert = (
            missing_all
            if force
            else [a for a in missing_all if str(a["class_subject_id"]) not in already_alerted]
        )

        cfg["last_cutoff_checked_date"] = day_iso
        cfg["last_cutoff_checked_at"] = datetime.now(UTC).isoformat()

        if not to_alert:
            nd = dict(settings_row.notification_defaults or {})
            nd["homework_whatsapp"] = cfg
            settings_row.notification_defaults = nd
            flag_modified(settings_row, "notification_defaults")
            await sys_sess.commit()
            return {
                "target_date": day_iso,
                "missing_total": len(missing_all),
                "alerted_subjects": 0,
                "notified_teachers": 0,
                "notified_admins": 0,
                "message": (
                    "All subjects have submitted today's homework!"
                    if not missing_all
                    else (
                        "Missing subjects were already alerted today "
                        "(use Force Resend to nudge again)."
                    )
                ),
            }

        # 1. Notify Admin & Super Admin on ERP (critical_alert)
        admin_users = (
            (
                await sys_sess.execute(
                    select(User).where(
                        User.is_active.is_(True),
                        or_(
                            (User.school_id == school_id) & (User.primary_role == "school_admin"),
                            User.is_platform_admin.is_(True),
                            User.primary_role == "super_admin",
                        ),
                    )
                )
            )
            .scalars()
            .all()
        )
        admin_ids = [u.id for u in admin_users]

        admin_erp_title = (
            f"CRITICAL ALERT: Homework Not Sent for {to_alert[0]['subject_name']} "
            f"({to_alert[0]['section_label']}) — {to_alert[0]['teacher_name']}"
            if len(to_alert) == 1
            else f"CRITICAL ALERT: {len(to_alert)} Subject(s) Missing Daily Homework ({day_iso})"
        )[:180]

        admin_body_lines = [
            f"Daily Homework Cutoff ({cutoff_label}) Passed on {day.strftime('%d %b %Y')}:",
            f"{len(to_alert)} subject allocation(s) have NOT sent today's homework to students:",
            "",
        ]
        for idx, it in enumerate(to_alert[:30], start=1):
            admin_body_lines.append(
                f"{idx}. {it['subject_name']} ({it['section_label']}) — "
                f"Teacher: {it['teacher_name']}"
            )
        if len(to_alert) > 30:
            admin_body_lines.append(f"...and {len(to_alert) - 30} additional subject(s).")
        admin_body_lines.extend(
            [
                "",
                "Each responsible teacher has been notified via ERP & WhatsApp reminder.",
                "Open Homework section to review compliance or resend reminders.",
            ]
        )
        admin_erp_body = "\n".join(admin_body_lines)

        for aid in admin_ids:
            sys_sess.add(
                Notification(
                    school_id=school_id,
                    recipient_user_id=aid,
                    channel="in_app",
                    category="critical_alert",
                    title=admin_erp_title,
                    body=admin_erp_body,
                    is_read=False,
                )
            )

        # 2. Send WhatsApp Missing-Homework Alert to Admin
        admin_phones: list[str] = extract_all_whatsapp_phones(cfg.get("admin_whatsapp_phone"), cc)
        if admin_ids:
            admin_staff_phones = (
                (
                    await sys_sess.execute(
                        select(Staff.phone).where(
                            Staff.school_id == school_id,
                            Staff.user_id.in_(admin_ids),
                            Staff.phone.is_not(None),
                        )
                    )
                )
                .scalars()
                .all()
            )
            for sp in admin_staff_phones:
                for p in extract_all_whatsapp_phones(sp, cc):
                    if p not in admin_phones:
                        admin_phones.append(p)

        admin_wa_msg = format_admin_missing_homework_whatsapp_message(
            school_name=school.name,
            target_day=day,
            cutoff_label=cutoff_label,
            missing_items=to_alert,
        )
        admin_wa_res = await send_whatsapp_template_batch(
            cfg,
            admin_phones,
            template_name=str(cfg.get("tpl_principal_report") or "erp_homework_principal_report"),
            body_params=[
                day.strftime("%d %b %Y"),
                cutoff_label,
                ", ".join(
                    f"{x['subject_name']} ({x['section_label']}) - {x['teacher_name']}"
                    for x in to_alert[:15]
                ),
            ],
            fallback_text=admin_wa_msg,
        )
        _append_dispatch_log(
            cfg,
            kind="admin_missing_alert",
            section_label=(
                to_alert[0]["section_label"]
                if len(to_alert) == 1
                else f"{len(to_alert)} Class Sections"
            ),
            subject_name=(
                to_alert[0]["subject_name"]
                if len(to_alert) == 1
                else f"{len(to_alert)} Missing Subjects"
            ),
            teacher_name=(
                to_alert[0]["teacher_name"] if len(to_alert) == 1 else "Multiple Teachers"
            ),
            batch_res=admin_wa_res,
            preview_text=admin_wa_msg,
        )

        # 3. Group missing subjects by Teacher -> Notify each teacher on ERP + WhatsApp
        by_teacher: dict[uuid.UUID, list[dict[str, Any]]] = {}
        for it in to_alert:
            by_teacher.setdefault(it["teacher_id"], []).append(it)

        notified_teachers = 0
        teacher_wa_sent = 0
        for _tid, t_items in by_teacher.items():
            first = t_items[0]
            t_uid: uuid.UUID | None = first["teacher_user_id"]
            t_name: str = first["teacher_name"]
            t_phones = extract_all_whatsapp_phones(first["teacher_phone"], cc)

            if len(t_items) == 1:
                t_erp_title = (
                    f"Homework Not Sent: {first['subject_name']} ({first['section_label']})"
                )[:180]
                t_erp_body = (
                    f"Dear {t_name}, you didn't send today's homework of {first['subject_name']} "
                    f"({first['section_label']}) to your students before {cutoff_label}. "
                    "Please send your homework to the students through the ERP immediately."
                )
            else:
                subj_summary = ", ".join(
                    f"{x['subject_name']} ({x['section_label']})" for x in t_items
                )
                t_erp_title = (f"Homework Not Sent: {len(t_items)} Assigned Subjects ({day_iso})")[
                    :180
                ]
                t_erp_body = (
                    f"Dear {t_name}, you didn't send today's homework for {subj_summary} "
                    f"to your students before {cutoff_label}. "
                    "Please send your homework to the students through the ERP immediately."
                )

            if t_uid is not None:
                sys_sess.add(
                    Notification(
                        school_id=school_id,
                        recipient_user_id=t_uid,
                        channel="in_app",
                        category="homework",
                        title=t_erp_title,
                        body=t_erp_body,
                        is_read=False,
                    )
                )
                notified_teachers += 1

            t_wa_msg = format_teacher_missing_homework_whatsapp_message(
                school_name=school.name,
                target_day=day,
                cutoff_label=cutoff_label,
                teacher_name=t_name,
                missing_subjects=t_items,
                final_deadline_label=final_deadline_label,
            )
            t_subj_flat = ", ".join(
                f"{x['subject_name']} ({x['section_label']})" for x in t_items
            )
            t_tpl_name = str(
                cfg.get("tpl_teacher_reminder") or "erp_homework_teacher_reminder_v2"
            )
            t_params = (
                [t_name, day.strftime("%d %b %Y"), t_subj_flat, cutoff_label, final_deadline_label]
                if t_tpl_name.endswith("_v2")
                else [
                    day.strftime("%d %b %Y"),
                    t_name,
                    t_subj_flat,
                    cutoff_label,
                    final_deadline_label,
                ]
            )
            t_wa_res = await send_whatsapp_template_batch(
                cfg,
                t_phones,
                template_name=t_tpl_name,
                body_params=t_params,
                fallback_text=t_wa_msg,
            )
            teacher_wa_sent += t_wa_res["sent_count"]
            _append_dispatch_log(
                cfg,
                kind="teacher_missing_reminder",
                section_label=", ".join(x["section_label"] for x in t_items)[:80],
                subject_name=", ".join(x["subject_name"] for x in t_items)[:80],
                teacher_name=t_name,
                batch_res=t_wa_res,
                preview_text=t_wa_msg,
            )

        # Record alerted keys for today (prune history > 7 days)
        updated_today_keys = sorted(
            already_alerted | {str(a["class_subject_id"]) for a in to_alert}
        )
        alerted_by_date[day_iso] = updated_today_keys
        recent_dates = sorted(alerted_by_date.keys())[-7:]
        cfg["alerted_keys_by_date"] = {k: alerted_by_date[k] for k in recent_dates}

        nd = dict(settings_row.notification_defaults or {})
        nd["homework_whatsapp"] = cfg
        settings_row.notification_defaults = nd
        flag_modified(settings_row, "notification_defaults")

        sys_sess.add(
            AuditLog(
                school_id=school_id,
                actor_user_id=actor_user_id,
                actor_email="system@homework-cutoff" if actor_user_id is None else None,
                actor_role="system" if actor_user_id is None else "school_admin",
                action="academics.homework.critical_missing_cutoff",
                resource_type="homework_compliance",
                resource_id=day_iso,
                after_state={
                    "source": source_label,
                    "target_date": day_iso,
                    "cutoff_time": cfg["daily_cutoff_time"],
                    "alerted_subjects": len(to_alert),
                    "notified_teachers": notified_teachers,
                    "notified_admins": len(admin_ids),
                },
                metadata_json={},
            )
        )
        await sys_sess.commit()

        return {
            "target_date": day_iso,
            "missing_total": len(missing_all),
            "alerted_subjects": len(to_alert),
            "notified_teachers": notified_teachers,
            "notified_admins": len(admin_ids),
            "admin_whatsapp_status": admin_wa_res["status"],
            "teacher_whatsapp_sent": teacher_wa_sent,
            "message": (
                f"Alerted Admin ({len(admin_ids)}) & {notified_teachers} Teacher(s) across "
                f"{len(to_alert)} missing subject(s) via ERP + WhatsApp."
            ),
        }


def build_combined_admin_digest_summary(
    *,
    settings_row: SchoolSettings | None,
    day_iso: str,
    missed_hw_items: list[dict[str, Any]],
) -> str:
    """Build a single-line Meta-safe summary combining HW, Adjustments, Printing & Approvals.

    Reuses the approved ``erp_homework_principal_report_v2`` template without creating
    a new template or using forbidden newline/tab characters in template variables.
    """
    parts: list[str] = []
    if missed_hw_items:
        hw_preview = ", ".join(
            f"{m['subject_name']} ({m['section_label']}) - {m['teacher_name']}"
            for m in missed_hw_items[:10]
        )
        more = (
            f" +{len(missed_hw_items) - 10} more" if len(missed_hw_items) > 10 else ""
        )
        parts.append(f"HW Pending ({len(missed_hw_items)}): {hw_preview}{more}")
    else:
        parts.append("HW: All submitted")

    nd = (settings_row.notification_defaults if settings_row else None) or {}

    ta_entries = ((nd.get("teacher_adjustments") or {}).get("entries")) or []
    if isinstance(ta_entries, list):
        today_adj = [e for e in ta_entries if e.get("date") == day_iso]
        if today_adj:
            parts.append(f"Adjustments: {len(today_adj)} assigned")

    print_entries = ((nd.get("printing_register") or {}).get("entries")) or []
    if isinstance(print_entries, list):
        pending_print = [
            e
            for e in print_entries
            if str(e.get("approval_status") or "").lower() == "pending"
        ]
        if pending_print:
            parts.append(f"Printing Approvals: {len(pending_print)} pending")

    treg_entries = ((nd.get("teacher_registrations") or {}).get("entries")) or []
    if isinstance(treg_entries, list):
        pending_treg = [
            e for e in treg_entries if str(e.get("status") or "").lower() == "pending"
        ]
        if pending_treg:
            parts.append(f"Teacher Regs: {len(pending_treg)} pending")

    summary = " | ".join(parts)
    # Strip forbidden whitespace for Meta Cloud API template params
    summary = " ".join(summary.replace("\n", " ").replace("\r", " ").replace("\t", " ").split())
    return summary[:950]


async def finalize_overdue_homework_and_escalate(
    school_id: uuid.UUID,
    *,
    target_date: date | None = None,
    source_label: str = "final_deadline_scheduler",
) -> dict[str, Any]:
    """Stage 2 (past final deadline): send remaining combined HW to Class Incharge,
    permanently record missed teachers, and notify Principal/Admin via ERP + WhatsApp."""
    sf = get_session_factory()
    async with sf() as sys_sess:
        await set_tenant_context(sys_sess, school_id=None, is_platform_admin=True)
        school = (
            await sys_sess.execute(select(School).where(School.id == school_id))
        ).scalar_one_or_none()
        if school is None or school.status != "active":
            return {"escalated_sections": 0, "missed_subjects": 0}

        settings_row = await _ensure_school_settings(sys_sess, school_id)
        cfg = read_hw_whatsapp_config(settings_row)
        cc = cfg["default_country_code"]
        final_deadline_label = format_hhmm_12h(cfg["final_deadline_time"])

        now_local = get_school_now(school.timezone)
        day = target_date or now_local.date()
        day_iso = day.isoformat()

        from app.modules.tenancy.school_calendar import is_reminder_blocked

        blocked, cal_entry = is_reminder_blocked(settings_row, day, scope="homework")
        if blocked and cal_entry:
            return {
                "escalated_sections": 0,
                "missed_subjects": 0,
                "skipped": cal_entry["day_type"],
            }

        all_allocs = await _load_active_class_subjects_for_school(sys_sess, school_id)
        if not all_allocs:
            return {"escalated_sections": 0, "missed_subjects": 0}

        utc_start, utc_end = school_day_utc_bounds(day, school.timezone)
        day_hws = (
            (
                await sys_sess.execute(
                    select(Homework)
                    .where(
                        Homework.school_id == school_id,
                        Homework.created_at >= utc_start,
                        Homework.created_at < utc_end,
                    )
                    .order_by(Homework.created_at.asc())
                )
            )
            .scalars()
            .all()
        )
        latest_hw_by_cs: dict[uuid.UUID, Homework] = {}
        for hw_row in day_hws:
            latest_hw_by_cs[hw_row.class_subject_id] = hw_row

        incharge_sent_map: dict[str, list[str]] = dict(
            cfg.get("incharge_sent_sections_by_date") or {}
        )
        already_sent_secs = set(incharge_sent_map.get(day_iso) or [])

        escalated_map: dict[str, list[str]] = dict(cfg.get("escalated_sections_by_date") or {})
        already_escalated_secs = set(escalated_map.get(day_iso) or [])

        # Group allocations by section
        by_section: dict[uuid.UUID, list[dict[str, Any]]] = {}
        for a in all_allocs:
            by_section.setdefault(a["section_id"], []).append(a)

        sent_incharge_count = 0
        missed_for_principal: list[dict[str, Any]] = []
        newly_sent_secs: set[str] = set()
        newly_escalated_secs: set[str] = set()

        for sec_id, sec_allocs in by_section.items():
            sec_key = str(sec_id)
            if sec_key in already_sent_secs and sec_key in already_escalated_secs:
                continue

            submitted_entries: list[dict[str, Any]] = []
            submitted_teachers: list[str] = []
            missing_in_sec: list[dict[str, Any]] = []
            for a in sec_allocs:
                hw_row = latest_hw_by_cs.get(a["class_subject_id"])
                if hw_row is not None:
                    submitted_entries.append(
                        {
                            "subject_name": a["subject_name"],
                            "title": hw_row.title,
                            "instructions": hw_row.instructions,
                            "due_date": hw_row.due_date,
                        }
                    )
                    submitted_teachers.append(a["teacher_name"])
                else:
                    missing_in_sec.append(a)

            sec_label = sec_allocs[0]["section_label"]

            # 1) Send remaining combined homework to Class Incharge (if not already sent today)
            if sec_key not in already_sent_secs and submitted_entries:
                incharge = await _get_section_class_incharge(sys_sess, school_id, sec_id)
                incharge_phones = extract_all_whatsapp_phones(incharge["phone"], cc)
                msg = format_combined_section_homework_whatsapp_message(
                    school_name=school.name,
                    homework_date=day,
                    class_section_label=sec_label,
                    teacher_names=submitted_teachers,
                    subject_entries=submitted_entries,
                    missing_subjects=missing_in_sec or None,
                )
                sub_flat = " | ".join(
                    f"{e['subject_name']}: {e['title']}"
                    + (f" ({e['instructions']})" if e.get("instructions") else "")
                    for e in submitted_entries
                )
                if missing_in_sec:
                    miss_flat = ", ".join(
                        f"{m['subject_name']} ({m['teacher_name']})" for m in missing_in_sec
                    )
                    sub_flat = f"{sub_flat} | NOT SUBMITTED: {miss_flat}"
                batch_res = await send_whatsapp_template_batch(
                    cfg,
                    incharge_phones,
                    template_name=str(
                        cfg.get("tpl_incharge_homework") or "erp_daily_homework_incharge"
                    ),
                    body_params=[day.strftime("%d %b %Y"), sec_label, sub_flat],
                    fallback_text=msg,
                )
                _append_dispatch_log(
                    cfg,
                    kind="class_incharge_combined",
                    section_label=sec_label,
                    subject_name=(
                        f"{len(submitted_entries)}/{len(sec_allocs)} Subjects (After Deadline)"
                    ),
                    teacher_name=f"Incharge: {incharge['name']}"[:80],
                    batch_res=batch_res,
                    preview_text=msg,
                )
                if incharge.get("user_id") is not None:
                    sys_sess.add(
                        Notification(
                            school_id=school_id,
                            recipient_user_id=incharge["user_id"],
                            channel="in_app",
                            category="homework",
                            title=f"Daily Homework ({sec_label} — Final Deadline Passed)",
                            body=msg,
                            is_read=False,
                        )
                    )
                newly_sent_secs.add(sec_key)
                sent_incharge_count += 1

            # 2) Track missing subjects for permanent record & Principal report
            if sec_key not in already_escalated_secs:
                if missing_in_sec:
                    missed_for_principal.extend(missing_in_sec)
                newly_escalated_secs.add(sec_key)

        if not newly_sent_secs and not newly_escalated_secs:
            return {"escalated_sections": 0, "missed_subjects": 0}

        # 3) Permanently record & notify Principal / Admin of teachers who missed final deadline
        if missed_for_principal:
            admin_users = (
                (
                    await sys_sess.execute(
                        select(User).where(
                            User.is_active.is_(True),
                            or_(
                                (User.school_id == school_id)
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
            admin_ids = [u.id for u in admin_users]
            principal_wa_msg = format_principal_missed_deadline_whatsapp_message(
                school_name=school.name,
                target_day=day,
                final_deadline_label=final_deadline_label,
                missing_items=missed_for_principal,
            )
            principal_phones = extract_all_whatsapp_phones(cfg.get("admin_whatsapp_phone"), cc)
            if admin_ids:
                staff_phones = (
                    (
                        await sys_sess.execute(
                            select(Staff.phone).where(
                                Staff.school_id == school_id,
                                Staff.user_id.in_(admin_ids),
                                Staff.phone.is_not(None),
                            )
                        )
                    )
                    .scalars()
                    .all()
                )
                for sp in staff_phones:
                    for p in extract_all_whatsapp_phones(sp, cc):
                        if p not in principal_phones:
                            principal_phones.append(p)

            miss_summary = build_combined_admin_digest_summary(
                settings_row=settings_row,
                day_iso=day_iso,
                missed_hw_items=missed_for_principal,
            )
            p_wa_res = await send_whatsapp_template_batch(
                cfg,
                principal_phones,
                template_name=str(
                    cfg.get("tpl_principal_report") or "erp_homework_principal_report"
                ),
                body_params=[
                    day.strftime("%d %b %Y"),
                    final_deadline_label,
                    miss_summary,
                ],
                fallback_text=principal_wa_msg,
            )
            _append_dispatch_log(
                cfg,
                kind="principal_missed_deadline_report",
                section_label=f"{len(newly_escalated_secs)} Class Section(s)",
                subject_name=f"{len(missed_for_principal)} Unsubmitted Subject(s)",
                teacher_name="Principal Report",
                batch_res=p_wa_res,
                preview_text=principal_wa_msg,
            )
            p_title = (
                f"PRINCIPAL REPORT: {len(missed_for_principal)} Teacher(s)/Subject(s) "
                f"Missed Final Homework Deadline ({day_iso})"
            )[:180]
            for aid in admin_ids:
                sys_sess.add(
                    Notification(
                        school_id=school_id,
                        recipient_user_id=aid,
                        channel="in_app",
                        category="critical_alert",
                        title=p_title,
                        body=principal_wa_msg,
                        is_read=False,
                    )
                )
            sys_sess.add(
                AuditLog(
                    school_id=school_id,
                    actor_user_id=None,
                    actor_email="system@homework-final-deadline",
                    actor_role="system",
                    action="academics.homework.final_deadline_missed",
                    resource_type="homework_compliance",
                    resource_id=day_iso,
                    after_state={
                        "source": source_label,
                        "target_date": day_iso,
                        "final_deadline_time": cfg["final_deadline_time"],
                        "missed_count": len(missed_for_principal),
                        "missed_records": [
                            {
                                "section": m["section_label"],
                                "subject": m["subject_name"],
                                "teacher": m["teacher_name"],
                                "teacher_id": str(m["teacher_id"]),
                            }
                            for m in missed_for_principal
                        ],
                    },
                    metadata_json={},
                )
            )

        if newly_sent_secs:
            incharge_sent_map[day_iso] = sorted(already_sent_secs | newly_sent_secs)
            recent_s = sorted(incharge_sent_map.keys())[-7:]
            cfg["incharge_sent_sections_by_date"] = {k: incharge_sent_map[k] for k in recent_s}

        if newly_escalated_secs:
            escalated_map[day_iso] = sorted(already_escalated_secs | newly_escalated_secs)
            recent_e = sorted(escalated_map.keys())[-7:]
            cfg["escalated_sections_by_date"] = {k: escalated_map[k] for k in recent_e}

        nd = dict(settings_row.notification_defaults or {})
        nd["homework_whatsapp"] = cfg
        settings_row.notification_defaults = nd
        flag_modified(settings_row, "notification_defaults")
        await sys_sess.commit()

        return {
            "escalated_sections": len(newly_escalated_secs),
            "sent_to_incharge": sent_incharge_count,
            "missed_subjects": len(missed_for_principal),
        }


async def poll_all_schools_homework_cutoff_once() -> None:
    """Check active schools every minute:
    - Stage 1 (local time >= daily_cutoff_time): remind missing teachers with final deadline.
    - Stage 2 (local time >= final_deadline_time): send remaining combined HW to Class Incharge,
      permanently record missed teachers, and notify Principal/Admin."""
    sf = get_session_factory()
    async with sf() as session:
        await set_tenant_context(session, school_id=None, is_platform_admin=True)
        # Ensure only ONE Uvicorn worker runs the cutoff poller at a time
        got_lock = (
            await session.execute(text("SELECT pg_try_advisory_lock(884201937)"))
        ).scalar_one()
        if not got_lock:
            return
        try:
            rows = (
                await session.execute(
                    select(School, SchoolSettings)
                    .outerjoin(SchoolSettings, SchoolSettings.school_id == School.id)
                    .where(School.status == "active")
                )
            ).all()

            cutoff_targets: list[uuid.UUID] = []
            final_targets: list[uuid.UUID] = []
            sf2 = get_session_factory()
            async with sf2() as chk_sess:
                await set_tenant_context(chk_sess, school_id=None, is_platform_admin=True)
                schools_with_hw = set(
                    (await chk_sess.execute(select(Homework.school_id).distinct())).scalars().all()
                )

            for school, s_row in rows:
                raw_hw_cfg = ((s_row.notification_defaults if s_row else None) or {}).get(
                    "homework_whatsapp"
                ) or {}
                cfg = read_hw_whatsapp_config(s_row)
                if not cfg["auto_deadline_check_enabled"]:
                    continue
                if not raw_hw_cfg.get("configured_by_admin") and school.id not in schools_with_hw:
                    continue
                now_local = get_school_now(school.timezone)
                if cfg["skip_sundays"] and now_local.weekday() == 6:
                    continue
                from app.modules.tenancy.school_calendar import is_reminder_blocked

                blocked, _ = is_reminder_blocked(s_row, now_local.date(), scope="homework")
                if blocked:
                    continue
                now_hhmm = now_local.strftime("%H:%M")
                if now_hhmm >= cfg["daily_cutoff_time"]:
                    cutoff_targets.append(school.id)
                if now_hhmm >= cfg["final_deadline_time"]:
                    final_targets.append(school.id)

            for sid in cutoff_targets:
                try:
                    await check_missing_homework_and_alert(
                        sid, force=False, source_label="daily_cutoff_scheduler"
                    )
                except Exception as exc:
                    logger.warning("Daily homework cutoff check failed for school %s: %s", sid, exc)

            for sid in final_targets:
                try:
                    await finalize_overdue_homework_and_escalate(
                        sid, source_label="final_deadline_scheduler"
                    )
                except Exception as exc:
                    logger.warning(
                        "Final homework deadline escalation failed for school %s: %s", sid, exc
                    )
        finally:
            await session.execute(text("SELECT pg_advisory_unlock(884201937)"))


async def dispatch_student_daily_attendance_whatsapp(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    section_id: uuid.UUID,
    attendance_date: date,
    entries_with_students: list[tuple[Any, Student]],
) -> dict[str, Any]:
    """Send WhatsApp alerts to students/parents for Absent, Half Day, Incomplete HW/Book,
    or Improper Uniform & Hygiene (including remarks) once attendance is saved."""
    settings_row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    if settings_row is None:
        return {"sent_students": 0, "skipped": "no_settings"}
    cfg = read_hw_whatsapp_config(settings_row)
    if not cfg.get("enabled"):
        return {"sent_students": 0, "skipped": "disabled"}

    from app.modules.tenancy.school_calendar import is_reminder_blocked

    blocked, cal_entry = is_reminder_blocked(settings_row, attendance_date, scope="student")
    if blocked and cal_entry:
        return {"sent_students": 0, "skipped": cal_entry["day_type"]}

    school = (
        await session.execute(select(School).where(School.id == school_id))
    ).scalar_one_or_none()
    school_name = school.name if school else "School"

    sec_row = (
        await session.execute(
            select(SchoolClass.name, Section.name)
            .select_from(Section)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(Section.school_id == school_id, Section.id == section_id)
        )
    ).first()
    sec_label = f"{sec_row[0]} - {sec_row[1]}" if sec_row else "Class"

    cc = cfg["default_country_code"]
    tpl_name = str(cfg.get("tpl_student_daily_alert") or "erp_student_daily_alert")
    dt_str = attendance_date.strftime("%d %b %Y")

    sent_students = 0
    failed_students = 0
    modified = False

    for rec, st in entries_with_students:
        issues: list[str] = []
        st_status = str(getattr(rec, "status", "") or "").lower()
        att_label = st_status.replace("_", " ").title() or "Present"
        is_absent = st_status == "absent"
        if is_absent:
            issues.append("Attendance: Absent")
            issues.append("Homework: N/A")
            issues.append("Book / Notebook: N/A")
            issues.append("Uniform & Hygiene: N/A")
        elif st_status == "half_day":
            issues.append("Attendance: Half Day")

        hw_ok = getattr(rec, "homework_completed", True) is not False
        bk_ok = getattr(rec, "book_completed", True) is not False
        uni_ok = getattr(rec, "uniform_proper", True) is not False
        u_rem = str(getattr(rec, "uniform_remark", "") or "").strip()
        gen_rem = str(getattr(rec, "remarks", "") or "").strip()

        # Parse structured HW:/Book: notes saved inline by attendance UI
        hw_rem = ""
        bk_rem = ""
        extra_rem_parts: list[str] = []
        if gen_rem:
            for seg in (p.strip() for p in gen_rem.split("|")):
                if not seg:
                    continue
                if seg.lower().startswith("hw:"):
                    hw_rem = seg[3:].strip()
                elif seg.lower().startswith("book:"):
                    bk_rem = seg[5:].strip()
                else:
                    extra_rem_parts.append(seg)
        extra_rem = " | ".join(extra_rem_parts)

        if not is_absent:
            if not hw_ok:
                issues.append(
                    f"Homework: Incomplete ({hw_rem})" if hw_rem else "Homework: Incomplete"
                )
            if not bk_ok:
                issues.append(
                    f"Book / Notebook: Incomplete ({bk_rem})"
                    if bk_rem
                    else "Book / Notebook: Incomplete"
                )
            if not uni_ok:
                issues.append(
                    f"Uniform & Hygiene: Improper ({u_rem})"
                    if u_rem
                    else "Uniform & Hygiene: Improper"
                )

        if not issues:
            continue

        if is_absent:
            hw_label = "N/A"
            bk_label = "N/A"
            uni_label = "N/A"
            rem_label = extra_rem or "Absent"
        else:
            hw_label = (
                "Complete"
                if hw_ok
                else (f"Incomplete ({hw_rem})" if hw_rem else "Incomplete")
            )
            bk_label = (
                "Complete"
                if bk_ok
                else (f"Incomplete ({bk_rem})" if bk_rem else "Incomplete")
            )
            uni_label = "Proper" if uni_ok else (f"Improper ({u_rem})" if u_rem else "Improper")
            rem_parts = [
                f"HW: {hw_rem}" if (not hw_ok and hw_rem) else "",
                f"Book: {bk_rem}" if (not bk_ok and bk_rem) else "",
                f"Uniform: {u_rem}" if (not uni_ok and u_rem) else "",
                extra_rem,
            ]
            rem_label = " | ".join(p for p in rem_parts if p) or "None"

        phones = extract_all_whatsapp_phones(st.phone, cc) or extract_all_whatsapp_phones(
            st.guardian_emergency_phone, cc
        )
        fallback_msg = (
            f"📋 *{school_name} — Daily Update ({dt_str})*\n"
            f"*Student:* {st.full_name} ({sec_label})\n\n"
            + "\n".join(f"• {line}" for line in issues)
            + "\n\nPlease check with your ward."
        )
        if tpl_name.endswith("_v3"):
            body_params = [
                dt_str,
                st.full_name,
                sec_label,
                att_label,
                hw_label,
                bk_label,
                uni_label,
            ]
        elif tpl_name.endswith("_v2"):
            body_params = [
                dt_str,
                st.full_name,
                sec_label,
                att_label,
                hw_label,
                bk_label,
                uni_label,
                rem_label,
            ]
        else:
            body_params = [dt_str, st.full_name, sec_label, " | ".join(issues)]
        batch_res = await send_whatsapp_template_batch(
            cfg,
            phones,
            template_name=tpl_name,
            body_params=body_params,
            fallback_text=fallback_msg,
        )
        _append_dispatch_log(
            cfg,
            kind="student_daily_alert",
            section_label=sec_label,
            subject_name=st.full_name[:80],
            teacher_name="Attendance Alert",
            batch_res=batch_res,
            preview_text=fallback_msg,
        )
        modified = True
        if batch_res["sent_count"] > 0:
            sent_students += 1
        elif batch_res["failed_count"] > 0:
            failed_students += 1

    if modified:
        nd = dict(settings_row.notification_defaults or {})
        nd["homework_whatsapp"] = cfg
        settings_row.notification_defaults = nd
        flag_modified(settings_row, "notification_defaults")
        await session.flush()

    return {"sent_students": sent_students, "failed_students": failed_students}


async def homework_cutoff_poller_loop(stop_event: asyncio.Event) -> None:
    """Background loop running inside FastAPI lifespan every 60 seconds."""
    while not stop_event.is_set():
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=60.0)
            break
        except TimeoutError:
            pass
        try:
            await poll_all_schools_homework_cutoff_once()
        except Exception as exc:
            logger.warning("Homework cutoff poller iteration failed: %s", exc)
