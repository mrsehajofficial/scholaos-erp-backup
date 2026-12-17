"""Cloud (Google Drive / OneDrive) & local .xlsx/.csv auto-sync engine for school fee records."""

from __future__ import annotations

import asyncio
import base64
import csv
import difflib
import hashlib
import io
import ipaddress
import logging
import re
import socket
import urllib.parse
import urllib.request
import uuid
import xml.etree.ElementTree as ET
import zipfile
from datetime import UTC, date, datetime, time, timedelta
from decimal import Decimal, InvalidOperation
from typing import Any

from sqlalchemy import delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.core.database import get_session_factory, set_tenant_context
from app.core.exceptions import AppError
from app.modules.academics.models import (
    AcademicSession,
    Enrollment,
    SchoolClass,
    Section,
    Student,
)
from app.modules.audit.models import AuditLog
from app.modules.auth.models import User
from app.modules.finance.models import (
    FeeHead,
    FinancialLedgerEntry,
    Invoice,
    InvoiceLine,
    Payment,
)
from app.modules.notifications.models import Notification
from app.modules.tenancy.models import SchoolSettings

logger = logging.getLogger(__name__)

_NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
_REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"

_MONTH_OR_INST_TOKENS = frozenset(
    {
        "april",
        "apr",
        "may",
        "june",
        "jun",
        "july",
        "jul",
        "august",
        "aug",
        "september",
        "sep",
        "sept",
        "october",
        "oct",
        "november",
        "nov",
        "december",
        "dec",
        "january",
        "jan",
        "february",
        "feb",
        "march",
        "mar",
        "inst 1",
        "inst 2",
        "inst 3",
        "inst 4",
        "1st inst",
        "2nd inst",
        "3rd inst",
        "4th inst",
        "installment 1",
        "installment 2",
        "installment 3",
        "installment 4",
        "1st installment",
        "2nd installment",
        "3rd installment",
        "4th installment",
        "term 1",
        "term 2",
        "term 3",
        "term 4",
        "q1",
        "q2",
        "q3",
        "q4",
    }
)

_HONORIFIC_RE = re.compile(
    r"^(?:mr\.?|mrs\.?|ms\.?|sh\.?|shri\.?|smt\.?|late\.?|dr\.?)\s+",
    re.IGNORECASE,
)
_PAREN_TAG_RE = re.compile(r"\([^)]*\)")
_TRAILING_COMMON_SURNAME_RE = re.compile(
    r"\b(?:kumar|kumari|singh|ram|lal|devi|chander|parkash|prakash)\b",
    re.IGNORECASE,
)
_DISCOUNT_NOTE_RE = re.compile(r"(\d+(?:\.\d+)?)\s*discount", re.IGNORECASE)
_DATE_TOKEN_RE = re.compile(
    r"(?<!\d)(\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,3}[-/]\d{1,2}[-/]\d{2,5})[a-zA-Z]?(?!\d)"
)
_PAREN_AMOUNT_RE = re.compile(r"\(\s*(\d{2,7}(?:\.\d+)?)\s*(?:[a-zA-Z]*)\s*\)?")


def _q2(val: Decimal) -> Decimal:
    return val.quantize(Decimal("0.01"))


def _parse_money(raw: Any) -> Decimal | None:
    if raw is None:
        return None
    s = str(raw).strip()
    if not s or s.lower() in {
        "-",
        "—",
        "na",
        "n/a",
        "nil",
        "nill",
        "none",
        "null",
        "nan",
        "#value!",
        "#ref!",
        "`",
        "``",
    }:
        return None
    cleaned = re.sub(r"[₹$,\s`]", "", s)
    cleaned = re.sub(r"(?i)^(rs\.?|inr)", "", cleaned).strip()
    if not cleaned:
        return None
    try:
        val = Decimal(cleaned)
        if not val.is_finite():
            return None
        return _q2(val)
    except (InvalidOperation, ValueError):
        return None


def _norm_header(h: Any) -> str:
    s = str(h or "").strip().lower()
    s = re.sub(r"[^a-z0-9]+", " ", s).strip()
    return s


def _clean_student_name(raw: str) -> str:
    s = (raw or "").replace(" undefined", "").strip()
    s = _PAREN_TAG_RE.sub(" ", s)
    s = re.sub(r"[^a-zA-Z0-9\s]", " ", s)
    return re.sub(r"\s+", " ", s).strip().lower()


def _clean_father_name(raw: str) -> str:
    s = (raw or "").replace(" undefined", "").strip()
    s = _HONORIFIC_RE.sub("", s)
    s = _PAREN_TAG_RE.sub(" ", s)
    s = re.sub(r"[^a-zA-Z0-9\s]", " ", s)
    return re.sub(r"\s+", " ", s).strip().lower()


def _base_given_name(cleaned: str) -> str:
    s = _TRAILING_COMMON_SURNAME_RE.sub(" ", cleaned)
    s = re.sub(r"\s+", "", s).strip().lower()
    return s or re.sub(r"\s+", "", cleaned)


def _phonetic_token(word: str) -> str:
    """Normalize common Hindi/Punjabi romanization variants (Aahan/Ahan, Manvit/Manveet)."""
    s = (word or "").strip().lower()
    if not s:
        return ""
    for src, dst in (
        ("rudar", "rudra"),
        ("ruder", "rudra"),
        ("anvi", "avni"),
        ("chh", "ch"),
        ("sh", "s"),
        ("bh", "b"),
        ("ph", "f"),
        ("dh", "d"),
        ("th", "t"),
        ("kh", "k"),
        ("gh", "g"),
        ("aa", "a"),
        ("ee", "i"),
        ("oo", "u"),
        ("ou", "o"),
        ("au", "o"),
        ("ai", "e"),
        ("ei", "e"),
        ("v", "b"),
        ("w", "b"),
    ):
        s = s.replace(src, dst)
    # Collapse repeated adjacent letters ('ahan', 'mannat' -> 'manat')
    s = re.sub(r"(.)\1+", r"\1", s)
    return s


def _consonant_key(word: str) -> str:
    p = _phonetic_token(word)
    if not p:
        return ""
    return p[0] + re.sub(r"[aeiouy]", "", p[1:])


def _extract_phones(raw: str) -> set[str]:
    if not raw:
        return set()
    # Collapse spaces/hyphens inside phone numbers, split on separators if 2 numbers exist
    out: set[str] = set()
    # First split on ' / ', ',', ' - ' when flanking 10-digit groups
    cleaned = re.sub(r"(\d)[-\s](\d{5})\b", r"\1\2", raw)
    for m in re.finditer(r"\d{10,12}", re.sub(r"[ \t\-]", "", cleaned)):
        digits = m.group(0)
        if len(digits) == 10:
            out.add(digits)
        elif len(digits) in (11, 12) and digits.startswith(("0", "91")):
            out.add(digits[-10:])
        elif len(digits) == 20:
            out.add(digits[:10])
            out.add(digits[10:])
    if not out:
        all_d = re.sub(r"\D", "", raw)
        if len(all_d) == 10:
            out.add(all_d)
        elif len(all_d) == 20:
            out.add(all_d[:10])
            out.add(all_d[10:])
    return out


def parse_class_and_section(raw_cls: str, raw_sec: str = "") -> tuple[str, str]:
    """Normalize school class + section cells such as 'Nursery (U)', 'Lkg(N)', '1st (N)', '10th'."""
    sec_norm = raw_sec.strip()
    cls_work = (raw_cls or "").strip()

    # Check parenthesized section code inside Class column: e.g. 'Nursery (U)', 'Lkg(N)', '1st (N)'
    paren_matches = re.findall(r"\(\s*([a-zA-Z0-9\s\-]+?)\s*\)", cls_work)
    if not sec_norm and paren_matches:
        first_p = paren_matches[0].strip().upper()
        if first_p in {"N", "NEPTUNE"}:
            sec_norm = "Neptune"
        elif first_p in {"U", "URANUS"}:
            sec_norm = "Uranus"
        elif first_p in {"A", "B", "C"}:
            sec_norm = first_p

    if sec_norm:
        su = sec_norm.strip().upper()
        if su in {"N", "NEPTUNE"}:
            sec_norm = "Neptune"
        elif su in {"U", "URANUS"}:
            sec_norm = "Uranus"

    base_cls = _PAREN_TAG_RE.sub(" ", cls_work)
    base_cls = re.sub(r"\s+", " ", base_cls).strip().lower()

    cls_map = {
        "nursery": "Nursery",
        "nur": "Nursery",
        "lkg": "LKG",
        "l.k.g": "LKG",
        "ukg": "UKG",
        "u.k.g": "UKG",
        "1": "1st",
        "1st": "1st",
        "first": "1st",
        "grade 1": "1st",
        "2": "2nd",
        "2nd": "2nd",
        "second": "2nd",
        "3": "3rd",
        "3rd": "3rd",
        "third": "3rd",
        "4": "4th",
        "4th": "4th",
        "5": "5th",
        "5th": "5th",
        "6": "6th",
        "6th": "6th",
        "7": "7th",
        "7th": "7th",
        "8": "8th",
        "8th": "8th",
        "9": "9th",
        "9th": "9th",
        "10": "10th",
        "10th": "10th",
    }
    canonical_cls = cls_map.get(base_cls, raw_cls.strip())
    if canonical_cls == "10th" and not sec_norm:
        sec_norm = "A"
    return canonical_cls, sec_norm


def _parse_single_date_token(tok: str) -> date | None:
    s = re.sub(r"[a-zA-Z]+$", "", tok.strip())
    parts = re.split(r"[-/]", s)
    if len(parts) != 3:
        return None
    try:
        p0, p1, p2 = parts[0].strip(), parts[1].strip(), parts[2].strip()
        if len(p0) == 4:
            yr, mo, dy = int(p0), int(p1), int(p2)
        else:
            # Handle clerk year typos: '26'->2026, '026'/'206'/'202'/'20206'->2026
            if len(p2) == 2:
                yr = 2000 + int(p2)
            elif p2 in {"026", "206", "202", "20206"}:
                yr = 2026
            elif len(p2) == 5 and p2.startswith("2020"):
                yr = int("202" + p2[-1])
            else:
                yr = int(p2)
            # Handle clerk 3-digit day typos like '004'->4, '085'->8, '063'->6
            if len(p0) == 3:
                d_int = int(p0)
                if d_int > 31:
                    d_int = int(p0[:2]) if int(p0[:2]) <= 31 else int(p0[0])
            else:
                d_int = int(p0)
            m_int = int(p1)
            # Support US M/DD/YYYY like '5/22/2026' when second token > 12
            if m_int > 12 and 1 <= d_int <= 12:
                dy, mo = m_int, d_int
            else:
                dy, mo = d_int, m_int
        if yr < 2015 or yr > 2035:
            # Clerk occasionally typed 2016 instead of 2026 (e.g. '2016-10-04')
            if yr == 2016:
                yr = 2026
            else:
                return None
        mo = max(1, min(12, mo))
        max_day = 28 if mo == 2 else (30 if mo in {4, 6, 9, 11} else 31)
        dy = max(1, min(max_day, dy))
        return date(yr, mo, dy)
    except ValueError:
        return None


def parse_payment_installments(
    raw_date_cell: str, total_paid: Decimal | None
) -> list[dict[str, Any]]:
    """Parse single or compound installment dates/amounts from school Excel Date cell."""
    s = (raw_date_cell or "").strip()
    if not s:
        return []

    # Excel numeric serial date when stored as raw integer/float in .xlsx (e.g. 46218 -> 2026-07-15)
    if re.fullmatch(r"\d{5}(?:\.0+)?", s):
        serial = int(float(s))
        if 40000 <= serial <= 55000:
            dt = date(1899, 12, 30) + timedelta(days=serial)
            return [{"date": dt.isoformat(), "amount": total_paid}]

    # Split into installment segments on '+' or ',' OR when a new date immediately follows ')'
    normalized = re.sub(r"\)\s*(?=\d{1,4}[-/]\d{1,2}[-/]\d{2,5})", ") + ", s)
    segments = [seg.strip() for seg in re.split(r"[+,]", normalized) if seg.strip()]

    installments: list[dict[str, Any]] = []
    for seg in segments:
        dt_match = _DATE_TOKEN_RE.search(seg)
        parsed_dt = _parse_single_date_token(dt_match.group(1)) if dt_match else None

        # Strip matched date token before looking for amount so year '2026' isn't read as ₹2,026
        rem = (seg[: dt_match.start()] + " " + seg[dt_match.end() :]) if dt_match else seg
        amt: Decimal | None = None
        pm = _PAREN_AMOUNT_RE.search(rem)
        if pm:
            amt = _parse_money(pm.group(1))
        else:
            bare_num = re.search(r"\b(\d{3,7}(?:\.\d+)?)\b", rem)
            if bare_num:
                amt = _parse_money(bare_num.group(1))

        if parsed_dt is not None or amt is not None:
            installments.append(
                {
                    "date": parsed_dt.isoformat() if parsed_dt else None,
                    "amount": amt,
                }
            )

    if len(installments) == 1 and installments[0]["amount"] is None and total_paid is not None:
        installments[0]["amount"] = total_paid
    return installments


def normalize_payment_mode(raw_mode: str) -> tuple[str, str]:
    """Map school Excel Mode cell ('Online', 'Cash + Online', 'DRIVER SALARY') to DB method."""
    clean = re.sub(r"\s+", " ", (raw_mode or "").replace("`", "")).strip()
    low = clean.lower()
    if not low or low in {"nill", "nil", "-"}:
        return "cash", "EXCEL-AUTO-SYNC"
    if any(k in low for k in ("salary", "van rent", "bank", "neft", "rtgs")):
        return "bank_transfer", f"EXCEL-SYNC ({clean[:48]})"
    if "cheque" in low or "check" in low:
        return "cheque", f"EXCEL-SYNC ({clean[:48]})"
    if ("online" in low or "onlione" in low or "upi" in low) and "cash" not in low:
        return "upi", f"EXCEL-SYNC ({clean[:48]})"
    return "cash", f"EXCEL-SYNC ({clean[:48]})"


def _extract_discount_from_notes(
    erp_note: str, mode_raw: str, tot_val: Decimal | None, paid_val: Decimal | None
) -> Decimal:
    combined = f"{erp_note or ''} {mode_raw or ''}".strip()
    if not combined:
        return Decimal("0.00")
    m = _DISCOUNT_NOTE_RE.search(combined)
    if m:
        d = _parse_money(m.group(1))
        if d is not None and d > Decimal("0.00"):
            return d
    if (
        "one time all clear" in combined.lower()
        and tot_val is not None
        and paid_val is not None
        and tot_val > paid_val > Decimal("0.00")
    ):
        return _q2(tot_val - paid_val)
    return Decimal("0.00")


def _assert_safe_public_https_url(url: str) -> None:
    """Reject non-HTTPS or private/loopback/internal IP targets (SSRF guard)."""
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme.lower() != "https" or not parsed.hostname:
        raise AppError(
            status_code=422,
            title="Invalid Cloud URL",
            detail="Only HTTPS Google Drive, Google Sheets, or OneDrive share links are allowed.",
        )
    host = parsed.hostname.lower()
    if host in {"localhost", "0.0.0.0"} or host.endswith(".local") or host.endswith(".internal"):
        raise AppError(
            status_code=422,
            title="Blocked Host",
            detail="Local or internal network URLs are not permitted.",
        )
    try:
        infos = socket.getaddrinfo(host, 443, proto=socket.IPPROTO_TCP)
    except socket.gaierror as exc:
        raise AppError(
            status_code=502,
            title="DNS Resolution Failed",
            detail=f"Could not resolve cloud host '{host}'.",
        ) from exc
    for info in infos:
        ip_str = info[4][0]
        addr = ipaddress.ip_address(ip_str)
        if (
            addr.is_private
            or addr.is_loopback
            or addr.is_link_local
            or addr.is_multicast
            or addr.is_reserved
        ):
            raise AppError(
                status_code=422,
                title="Blocked IP Address",
                detail="Cloud sync URL resolved to a non-public IP address.",
            )


def resolve_cloud_excel_download_url(share_url: str) -> str:
    """Convert Google Drive / Google Sheets / OneDrive share URL into direct .xlsx download URL."""
    url = share_url.strip()
    if not url:
        raise AppError(status_code=422, title="Missing URL", detail="Provide a shared file link.")

    m_gsheet = re.search(r"docs\.google\.com/spreadsheets/d/([a-zA-Z0-9_-]+)", url)
    if m_gsheet:
        fid = m_gsheet.group(1)
        return f"https://docs.google.com/spreadsheets/d/{fid}/export?format=xlsx"

    m_gdrive = re.search(r"drive\.google\.com/file/d/([a-zA-Z0-9_-]+)", url)
    if m_gdrive:
        fid = m_gdrive.group(1)
        return f"https://drive.google.com/uc?export=download&confirm=t&id={fid}"

    parsed = urllib.parse.urlparse(url)
    if parsed.hostname and "drive.google.com" in parsed.hostname.lower():
        qs = urllib.parse.parse_qs(parsed.query)
        if "id" in qs and qs["id"]:
            return f"https://drive.google.com/uc?export=download&confirm=t&id={qs['id'][0]}"

    if parsed.hostname and any(
        d in parsed.hostname.lower() for d in ("1drv.ms", "onedrive.live.com", "sharepoint.com")
    ):
        if "1drv.ms" in parsed.hostname.lower():
            b64 = base64.urlsafe_b64encode(url.encode("utf-8")).decode("ascii").rstrip("=")
            return f"https://api.onedrive.com/v1.0/shares/u!{b64}/root/content"
        sep = "&" if parsed.query else "?"
        if "download=1" not in url.lower():
            return f"{url}{sep}download=1"

    return url


def download_cloud_excel_bytes(share_url: str) -> bytes:
    """Download .xlsx/.csv bytes safely from a public-shared Google Drive / OneDrive link."""
    _assert_safe_public_https_url(share_url)
    dl_url = resolve_cloud_excel_download_url(share_url)
    _assert_safe_public_https_url(dl_url)

    class _SafeRedirectHandler(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, req, fp, code, msg, headers, newurl):  # type: ignore[no-untyped-def]
            _assert_safe_public_https_url(newurl)
            return super().redirect_request(req, fp, code, msg, headers, newurl)

    opener = urllib.request.build_opener(_SafeRedirectHandler())
    req = urllib.request.Request(
        dl_url,
        headers={"User-Agent": "ScholaOS-FeeSync/1.0"},
    )
    try:
        with opener.open(req, timeout=30) as resp:
            raw = resp.read(25 * 1024 * 1024 + 1)
    except AppError:
        raise
    except Exception as exc:
        raise AppError(
            status_code=502,
            title="Cloud Download Failed",
            detail=f"Failed to fetch file from shared link: {exc}",
        ) from exc

    if len(raw) > 25 * 1024 * 1024:
        raise AppError(status_code=413, title="File Too Large", detail="Excel file exceeds 25 MB.")
    if not raw:
        raise AppError(status_code=422, title="Empty File", detail="Downloaded file is empty.")
    head_low = raw.lstrip()[:15].lower()
    if head_low.startswith(b"<!doctype html") or head_low.startswith(b"<html"):
        raise AppError(
            status_code=422,
            title="Link Not Publicly Downloadable",
            detail=(
                "The cloud link returned an HTML sign-in/preview page instead of the Excel file. "
                "Set link sharing in Google Drive / OneDrive to 'Anyone with the link can view'."
            ),
        )
    return raw


def _col_letters_to_index(cell_ref: str) -> int:
    letters = "".join(ch for ch in cell_ref if ch.isalpha()).upper()
    idx = 0
    for ch in letters:
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return max(0, idx - 1)


def _extract_sheets_from_xlsx(raw: bytes) -> list[tuple[str, list[list[str]]]]:
    """Read all worksheets from an .xlsx archive using stdlib zipfile + ElementTree."""
    with zipfile.ZipFile(io.BytesIO(raw)) as zf:
        names = set(zf.namelist())
        shared_strings: list[str] = []
        if "xl/sharedStrings.xml" in names:
            ss_root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in ss_root.findall("m:si", _NS):
                parts = [t.text or "" for t in si.findall(".//m:t", _NS)]
                shared_strings.append("".join(parts))

        sheet_entries: list[tuple[str, str]] = []
        if "xl/workbook.xml" in names and "xl/_rels/workbook.xml.rels" in names:
            rels_root = ET.fromstring(zf.read("xl/_rels/workbook.xml.rels"))
            rel_map: dict[str, str] = {}
            for rel in rels_root:
                rid = rel.attrib.get("Id", "")
                target = rel.attrib.get("Target", "").lstrip("/")
                if not target.startswith("xl/"):
                    target = f"xl/{target}"
                rel_map[rid] = target
            wb_root = ET.fromstring(zf.read("xl/workbook.xml"))
            for sh in wb_root.findall(".//m:sheet", _NS):
                sh_name = sh.attrib.get("name", "Sheet")
                rid = sh.attrib.get(f"{{{_REL_NS}}}id", "")
                target = rel_map.get(rid, "")
                if target in names:
                    sheet_entries.append((sh_name, target))

        if not sheet_entries:
            for n in sorted(names):
                if n.startswith("xl/worksheets/sheet") and n.endswith(".xml"):
                    sheet_entries.append((n.rsplit("/", 1)[-1].replace(".xml", ""), n))

        out: list[tuple[str, list[list[str]]]] = []
        for sh_name, path in sheet_entries:
            root = ET.fromstring(zf.read(path))
            rows_out: list[list[str]] = []
            for row_el in root.findall(".//m:sheetData/m:row", _NS):
                cells = row_el.findall("m:c", _NS)
                if not cells:
                    continue
                row_dict: dict[int, str] = {}
                max_col = 0
                for seq_i, c in enumerate(cells):
                    ref = c.attrib.get("r", "")
                    col_idx = _col_letters_to_index(ref) if ref else seq_i
                    max_col = max(max_col, col_idx)
                    ctype = c.attrib.get("t", "")
                    v_el = c.find("m:v", _NS)
                    val = ""
                    if ctype == "s" and v_el is not None and v_el.text is not None:
                        s_idx = int(v_el.text)
                        val = shared_strings[s_idx] if 0 <= s_idx < len(shared_strings) else ""
                    elif ctype == "inlineStr":
                        val = "".join(t.text or "" for t in c.findall(".//m:t", _NS))
                    elif ctype == "e":
                        # Formula evaluation error (#VALUE!, #REF!, NaN) -> treat as blank
                        val = ""
                    elif v_el is not None and v_el.text is not None:
                        val = v_el.text
                    row_dict[col_idx] = val.strip()
                row_vals = [row_dict.get(i, "") for i in range(max_col + 1)]
                if any(cell for cell in row_vals):
                    rows_out.append(row_vals)
            if rows_out:
                out.append((sh_name, rows_out))
        return out


def _classify_column(norm: str) -> str | None:
    if not norm:
        return None
    if norm in {"sr no", "s no", "sno", "sr", "serial no", "sl no"}:
        return "sr_no"
    if norm in {
        "admission no",
        "adm no",
        "admission id",
        "admission",
        "adm id",
        "adm",
        "reg no",
        "registration no",
        "scholar no",
        "enroll no",
    }:
        return "admission_no"
    if norm in {"student name", "name", "full name", "student", "pupil name", "candidate name"}:
        return "student_name"
    if norm in {"father name", "father", "father s name", "fathers name", "guardian", "parent"}:
        return "father_name"
    if norm in {"contact", "contact no", "phone", "phone no", "mobile", "mobile no"}:
        return "phone"
    if norm in {"village", "address", "city", "town", "location"}:
        return "village"
    if norm in {"class", "grade", "std", "standard", "class name", "class section"}:
        return "class_name"
    if norm in {"section", "sec", "division"}:
        return "section_name"
    if norm in {"previous balance", "prev balance", "old balance", "arrears", "previous dues"}:
        return "prev_balance"
    if norm in {
        "opening balance",
        "opening fee",
        "opening fees",
        "total fee",
        "total fees",
        "annual fee",
        "gross fee",
        "gross amount",
        "total amount",
        "fee amount",
        "net fee",
        "net amount",
        "payable fee",
    }:
        return "total_fee"
    if norm in {"date", "dates", "payment date", "paid date", "receipt date", "installment date"}:
        return "payment_dates"
    if norm in {"concession", "discount", "rebate", "waiver", "scholarship", "less"}:
        return "concession"
    if norm in {"transport", "transport fee", "bus fee", "van fee", "bus charges", "route charges"}:
        return "transport_fee"
    if norm in {"misc", "misc fee", "miscellaneous", "miscellaneous fee", "extra fee", "other fee"}:
        return "misc_fee"
    if norm in {
        "paid fess",
        "paid fees",
        "paid fee",
        "paid",
        "paid amount",
        "total paid",
        "fee paid",
        "fees paid",
        "received",
        "received amount",
        "amount paid",
        "deposited",
        "deposit",
        "collected",
    }:
        return "paid_amount"
    if norm in {
        "pending fees",
        "pending fee",
        "pending fess",
        "balance",
        "pending",
        "balance fee",
        "due",
        "dues",
        "due amount",
        "outstanding",
        "remaining",
        "remaining balance",
    }:
        return "balance"
    if norm in {"mode", "payment mode", "payment method", "pay mode"}:
        return "payment_mode"
    if norm in {"erp", "remarks", "remark", "note", "notes", "erp note", "erp status"}:
        return "erp_note"
    month_prefixes = (
        "apr",
        "may",
        "jun",
        "jul",
        "aug",
        "sep",
        "oct",
        "nov",
        "dec",
        "jan",
        "feb",
        "mar",
    )
    if norm in _MONTH_OR_INST_TOKENS or any(norm.startswith(f"{m} ") for m in month_prefixes):
        return "installment_col"
    return None


def _is_header_row(row: list[str]) -> bool:
    roles = {_classify_column(_norm_header(c)) for c in row if c}
    roles.discard(None)
    has_person = "student_name" in roles or "admission_no" in roles
    has_money = bool(roles & {"total_fee", "paid_amount", "balance", "installment_col"})
    return has_person and has_money and len(roles) >= 3


def _extract_sheets_any(raw: bytes) -> list[tuple[str, list[list[str]]]]:
    if raw[:4] == b"PK\x03\x04":
        return _extract_sheets_from_xlsx(raw)
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise AppError(
            status_code=422,
            title="Unsupported File Format",
            detail="Expected a valid .xlsx Excel workbook or UTF-8 .csv file.",
        ) from exc
    reader = csv.reader(io.StringIO(text))
    all_rows = [[c.strip() for c in r] for r in reader if any(c.strip() for c in r)]
    if not all_rows:
        return []

    # Support multi-sheet CSV exports where 'Sr NO.,Name,Father Name,...' repeats mid-file
    tables: list[tuple[str, list[list[str]]]] = []
    cur_rows: list[list[str]] = []
    for r in all_rows:
        if cur_rows and _is_header_row(r):
            tables.append((f"CSV_Sheet_{len(tables) + 1}", cur_rows))
            cur_rows = [r]
        else:
            cur_rows.append(r)
    if cur_rows:
        label = "CSV" if not tables else f"CSV_Sheet_{len(tables) + 1}"
        tables.append((label, cur_rows))
    return tables


def _row_cell(row: list[str], role_map: dict[str, int], role_name: str) -> str:
    ci = role_map.get(role_name)
    return row[ci].strip() if (ci is not None and ci < len(row)) else ""


def parse_fee_workbook(raw: bytes) -> dict[str, Any]:
    """Parse all sheets in an Excel/CSV fee workbook into normalized student fee records."""
    sheets = _extract_sheets_any(raw)
    if not sheets:
        raise AppError(
            status_code=422, title="Empty Workbook", detail="No data rows found in file."
        )

    parsed_rows: list[dict[str, Any]] = []
    detected_sheets: list[dict[str, Any]] = []

    for sheet_idx, (sheet_name, rows) in enumerate(sheets):
        best_hdr_idx = -1
        best_score = 0
        best_map: dict[int, str] = {}
        best_inst_cols: list[int] = []

        for idx, candidate in enumerate(rows[:15]):
            col_map: dict[int, str] = {}
            inst_cols: list[int] = []
            for c_i, cell in enumerate(candidate):
                role = _classify_column(_norm_header(cell))
                if role == "installment_col":
                    inst_cols.append(c_i)
                elif role and role not in col_map.values():
                    col_map[c_i] = role
            has_id_or_name = (
                "admission_no" in col_map.values() or "student_name" in col_map.values()
            )
            has_money = (
                any(
                    k in col_map.values()
                    for k in ("total_fee", "paid_amount", "balance", "transport_fee")
                )
                or len(inst_cols) > 0
            )
            score = len(col_map) * 2 + len(inst_cols)
            if has_id_or_name and has_money and score > best_score:
                best_score = score
                best_hdr_idx = idx
                best_map = col_map
                best_inst_cols = inst_cols

        if best_hdr_idx < 0:
            continue

        role_to_col = {role: c_i for c_i, role in best_map.items()}
        raw_headers = [c for c in rows[best_hdr_idx] if c]
        sheet_rows_tmp: list[dict[str, Any]] = []
        distinct_classes: set[str] = set()

        for r in rows[best_hdr_idx + 1 :]:
            if _is_header_row(r):
                continue
            adm_no = _row_cell(r, role_to_col, "admission_no")
            st_name = _row_cell(r, role_to_col, "student_name")
            father = _row_cell(r, role_to_col, "father_name")
            phone_raw = _row_cell(r, role_to_col, "phone")
            if not adm_no and not st_name and not _extract_phones(phone_raw):
                continue
            if st_name.lower() in {"total", "grand total", "sub total", "subtotal", "name"}:
                continue
            if adm_no.lower() in {"total", "grand total", "admission no"}:
                continue

            village = _row_cell(r, role_to_col, "village")
            raw_cls = _row_cell(r, role_to_col, "class_name") or (
                sheet_name
                if sheet_name.lower() not in {"sheet1", "csv", "fees", "ledger", "master"}
                and not sheet_name.startswith("CSV_Sheet_")
                else ""
            )
            raw_sec = _row_cell(r, role_to_col, "section_name")
            cls_name, sec_name = parse_class_and_section(raw_cls, raw_sec)

            raw_tot_str = _row_cell(r, role_to_col, "total_fee")
            prev_val = _parse_money(_row_cell(r, role_to_col, "prev_balance")) or Decimal("0.00")
            tot_val = _parse_money(raw_tot_str)
            conc_val = _parse_money(_row_cell(r, role_to_col, "concession")) or Decimal("0.00")
            trans_val = _parse_money(_row_cell(r, role_to_col, "transport_fee")) or Decimal("0.00")
            misc_val = _parse_money(_row_cell(r, role_to_col, "misc_fee")) or Decimal("0.00")
            paid_val = _parse_money(_row_cell(r, role_to_col, "paid_amount"))
            bal_val = _parse_money(_row_cell(r, role_to_col, "balance"))

            date_raw = _row_cell(r, role_to_col, "payment_dates")
            mode_raw = _row_cell(r, role_to_col, "payment_mode")
            erp_note = _row_cell(r, role_to_col, "erp_note")

            # Skip withdrawn students marked 'Left' in ERP remarks (e.g. '01-09-2026 Left')
            if re.search(r"\bleft\b", erp_note, re.IGNORECASE):
                continue

            # Skip unbilled placeholder rows where Opening Balance & Paid are blank
            # (Excel's =Opening-Paid formula leaves '0' in Pending Fees on blank rows)
            if (
                tot_val is None
                and (paid_val is None or paid_val == Decimal("0.00"))
                and (bal_val is None or bal_val == Decimal("0.00"))
                and not best_inst_cols
            ):
                continue

            inst_sum = Decimal("0.00")
            has_inst = False
            for ic in best_inst_cols:
                if ic < len(r):
                    m_amt = _parse_money(r[ic])
                    if m_amt is not None and m_amt > 0:
                        inst_sum += m_amt
                        has_inst = True

            if paid_val is None and has_inst:
                paid_val = _q2(inst_sum)

            # Parse Date column installment breakdown ('17-09-2026 (10000) + 18/11/2026(10000)')
            installments = parse_payment_installments(date_raw, paid_val)
            date_inst_amounts = [
                i["amount"] for i in installments if isinstance(i.get("amount"), Decimal)
            ]
            date_inst_sum = sum(date_inst_amounts, Decimal("0.00"))

            # Guard against 10x extra-zero typo in Paid Fess (e.g. 270000 when installments=27000)
            if (
                paid_val is not None
                and tot_val is not None
                and tot_val > Decimal("0.00")
                and paid_val >= tot_val * Decimal("5")
                and date_inst_sum > Decimal("0.00")
                and date_inst_sum <= tot_val * Decimal("1.5")
            ):
                paid_val = _q2(date_inst_sum)
                if bal_val is not None and bal_val < Decimal("0.00"):
                    bal_val = _q2(tot_val - paid_val)

            # Extract discount notes from ERP / Mode columns ('800 DISCOUNT', '1300 Discount')
            if conc_val == Decimal("0.00"):
                note_disc = _extract_discount_from_notes(erp_note, mode_raw, tot_val, paid_val)
                if note_disc > Decimal("0.00"):
                    conc_val = note_disc

            # Reconcile Previous Balance if separate from Opening Balance
            if (
                prev_val > Decimal("0.00")
                and tot_val is not None
                and bal_val is not None
                and abs((prev_val + tot_val - (paid_val or Decimal("0.00"))) - bal_val)
                < Decimal("1.00")
            ):
                tot_val = _q2(tot_val + prev_val)

            # Reconcile total / paid / discount / extra(misc) / balance
            if tot_val is not None:
                gross_base = max(Decimal("0.00"), _q2(tot_val))
                paid_fee = max(Decimal("0.00"), _q2(paid_val or Decimal("0.00")))
                if conc_val > Decimal("0.00") and conc_val <= gross_base:
                    # Check if Opening Balance is pre-discount gross
                    if (
                        bal_val is not None
                        and bal_val >= Decimal("0.00")
                        and abs((gross_base - paid_fee) - bal_val) < Decimal("1.00")
                    ):
                        # Excel Pending = Opening - Paid; ERP note marks pending as Discount
                        gross_fee = gross_base
                        net_fee = max(Decimal("0.00"), _q2(gross_base - conc_val))
                    elif bal_val is not None and abs(
                        (gross_base - conc_val - paid_fee) - bal_val
                    ) < Decimal("1.00"):
                        gross_fee = gross_base
                        net_fee = max(Decimal("0.00"), _q2(gross_base - conc_val))
                    else:
                        gross_fee = _q2(gross_base + conc_val)
                        net_fee = gross_base
                else:
                    conc_val = Decimal("0.00")
                    gross_fee = gross_base
                    net_fee = gross_base
            elif paid_val is not None and bal_val is not None:
                paid_fee = max(Decimal("0.00"), _q2(paid_val))
                pos_bal = max(Decimal("0.00"), _q2(bal_val))
                net_fee = _q2(paid_fee + pos_bal)
                gross_fee = _q2(net_fee + conc_val)
            elif bal_val is not None and bal_val > Decimal("0.00"):
                paid_fee = Decimal("0.00")
                net_fee = _q2(bal_val)
                gross_fee = _q2(net_fee + conc_val)
            elif paid_val is not None:
                paid_fee = max(Decimal("0.00"), _q2(paid_val))
                net_fee = paid_fee
                gross_fee = _q2(net_fee + conc_val)
            else:
                continue

            if trans_val > Decimal("0.00") and tot_val is None:
                net_fee = _q2(net_fee + trans_val)
                gross_fee = _q2(gross_fee + trans_val)

            # Negative pending / overpayment ('-200' with '200 extra' / '2400 foundation ke')
            if paid_fee > net_fee:
                extra_misc = _q2(paid_fee - net_fee)
                misc_val = _q2(misc_val + extra_misc)
                gross_fee = _q2(gross_fee + extra_misc)
                net_fee = _q2(net_fee + extra_misc)

            bal_fee = max(Decimal("0.00"), _q2(net_fee - paid_fee))
            pmt_method, pmt_ref = normalize_payment_mode(mode_raw)
            dated_list = sorted(
                i["date"] for i in installments if isinstance(i.get("date"), str) and i["date"]
            )
            latest_pmt_date = dated_list[-1] if dated_list else ""

            if cls_name:
                distinct_classes.add(cls_name)

            sheet_rows_tmp.append(
                {
                    "sheet": sheet_name,
                    "sheet_index": sheet_idx,
                    "is_master_sheet": False,
                    "admission_no": adm_no,
                    "student_name": st_name,
                    "father_name": father,
                    "phone": phone_raw,
                    "village": village,
                    "class_name": cls_name,
                    "section_name": sec_name,
                    "raw_class": raw_cls,
                    "gross_amount": gross_fee,
                    "concession_amount": conc_val,
                    "misc_amount": misc_val,
                    "net_amount": net_fee,
                    "paid_amount": paid_fee,
                    "balance": bal_fee,
                    "payment_method": pmt_method,
                    "payment_mode_label": mode_raw.strip(),
                    "payment_ref": pmt_ref,
                    "date_raw": date_raw.strip(),
                    "erp_note": erp_note.strip(),
                    "installments": installments,
                    "latest_payment_date": latest_pmt_date,
                }
            )

        is_master = len(distinct_classes) >= 4
        for item in sheet_rows_tmp:
            item["is_master_sheet"] = is_master
            parsed_rows.append(item)

        detected_sheets.append(
            {
                "sheet": sheet_name,
                "is_master_sheet": is_master,
                "headers": raw_headers,
                "mapped_roles": sorted(
                    list(best_map.values())
                    + ([f"installments({len(best_inst_cols)})"] if best_inst_cols else [])
                ),
                "rows_parsed": len(sheet_rows_tmp),
            }
        )

    if not parsed_rows:
        raise AppError(
            status_code=422,
            title="No Fee Columns Recognized",
            detail=(
                "Could not find recognizable student + fee columns (e.g. Name / Father Name / "
                "Opening Balance / Paid Fess / Pending Fees) in the workbook."
            ),
        )

    return {
        "detected_sheets": detected_sheets,
        "rows": parsed_rows,
    }


def _build_name_tokens(
    raw_student_name: str, raw_father_name: str, raw_phone: str, raw_village: str
) -> dict[str, Any]:
    r_name = _clean_student_name(raw_student_name)
    r_first = r_name.split()[0] if r_name else ""
    r_father = _clean_father_name(raw_father_name)
    rf_base = _base_given_name(r_father) if r_father else ""
    vil = re.sub(r"[^a-z0-9\s]", " ", (raw_village or "").lower()).strip()
    return {
        "name": r_name,
        "name_base": _base_given_name(r_name) if r_name else "",
        "first": r_first,
        "first_ph": _phonetic_token(r_first),
        "first_ck": _consonant_key(r_first),
        "father": r_father,
        "father_base": rf_base,
        "father_ph": _phonetic_token(rf_base),
        "father_ck": _consonant_key(rf_base),
        "phones": _extract_phones(raw_phone),
        "vil_first": vil.split()[0] if vil else "",
    }


def _score_precomputed_pair(
    rt: dict[str, Any],
    row_cls_low: str,
    row_sec_low: str,
    raw_cls_low: str,
    st_t: dict[str, Any],
    st_cls_low: str,
    st_sec_low: str,
    st_addr_low: str,
) -> int:
    row_name: str = rt["name"]
    st_clean_name: str = st_t["name"]
    if not row_name or not st_clean_name:
        return 0

    # Fast early prune: cross-class candidates need phone match or raw_cls hint to reach >= 82
    phones_overlap = bool(rt["phones"] and st_t["phones"] and (rt["phones"] & st_t["phones"]))
    if (
        row_cls_low
        and st_cls_low
        and row_cls_low != st_cls_low
        and st_cls_low not in raw_cls_low
        and not phones_overlap
    ):
        return 0

    r_first: str = rt["first"]
    s_first: str = st_t["first"]
    r_ph: str = rt["first_ph"]
    s_ph: str = st_t["first_ph"]
    r_ck: str = rt["first_ck"]
    s_ck: str = st_t["first_ck"]

    if row_name == st_clean_name:
        name_score = 55
    elif rt["name_base"] == st_t["name_base"]:
        name_score = 50
    elif r_first and r_first == s_first:
        name_score = 46
    elif r_ph and r_ph == s_ph:
        name_score = 45
    elif len(r_ck) >= 3 and r_ck == s_ck:
        name_score = 42
    elif (
        len(r_first) >= 4
        and len(s_first) >= 4
        and (s_first.startswith(r_first) or r_first.startswith(s_first))
    ):
        name_score = 40
    else:
        first_ratio = difflib.SequenceMatcher(None, r_ph, s_ph).ratio() if r_ph and s_ph else 0.0
        if first_ratio >= 0.74:
            name_score = 38
        elif difflib.SequenceMatcher(None, row_name, st_clean_name).ratio() >= 0.80:
            name_score = 40
        else:
            return 0

    score = name_score

    if row_cls_low and st_cls_low:
        if row_cls_low == st_cls_low:
            score += 25
            if row_sec_low and st_sec_low:
                score += 14 if row_sec_low == st_sec_low else -6
        elif st_cls_low in raw_cls_low:
            score += 12
        else:
            score -= 32

    if rt["phones"] and st_t["phones"]:
        score += 48 if phones_overlap else -4

    row_father: str = rt["father"]
    st_clean_father: str = st_t["father"]
    if row_father and st_clean_father and st_clean_father not in {"n a", "na"}:
        if row_father == st_clean_father:
            score += 38
        elif rt["father_base"] == st_t["father_base"] or (
            rt["father_ph"] and rt["father_ph"] == st_t["father_ph"]
        ):
            score += 34
        elif len(rt["father_ck"]) >= 3 and rt["father_ck"] == st_t["father_ck"]:
            score += 30
        else:
            f_ratio = difflib.SequenceMatcher(None, rt["father_ph"], st_t["father_ph"]).ratio()
            if f_ratio >= 0.75:
                score += 24
            elif f_ratio < 0.45:
                score -= 18

    v_first: str = rt["vil_first"]
    if v_first and st_addr_low:
        st_v0 = st_addr_low.split()[0]
        if v_first in st_addr_low or difflib.SequenceMatcher(None, v_first, st_v0).ratio() >= 0.80:
            score += 10

    return score


def _row_freshness_key(r: dict[str, Any]) -> tuple[Any, ...]:
    """Choose the most up-to-date row when a student appears on both Master and Class sheets."""
    return (
        r["paid_amount"],
        r.get("latest_payment_date") or "",
        1 if (r["concession_amount"] > 0 or r["misc_amount"] > 0) else 0,
        1 if r.get("is_master_sheet") else 0,
        -int(r.get("sheet_index", 0)),
    )


async def _resolve_default_head_and_session(
    session: AsyncSession, school_id: uuid.UUID
) -> tuple[AcademicSession, FeeHead]:
    acad_sess = (
        await session.execute(
            select(AcademicSession)
            .where(AcademicSession.school_id == school_id)
            .order_by(AcademicSession.is_active.desc(), AcademicSession.start_date.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if acad_sess is None:
        acad_sess = AcademicSession(
            school_id=school_id,
            name="2026-2027",
            start_date=date(2026, 4, 1),
            end_date=date(2027, 3, 31),
            is_active=True,
        )
        session.add(acad_sess)
        await session.flush()

    head = (
        await session.execute(
            select(FeeHead).where(FeeHead.school_id == school_id).order_by(FeeHead.name).limit(1)
        )
    ).scalar_one_or_none()
    if head is None:
        head = FeeHead(school_id=school_id, name="Annual Tuition & School Fee", code="TUITION")
        session.add(head)
        await session.flush()

    return acad_sess, head


def format_unmatched_critical_alert(
    *,
    unmatched_rows: list[dict[str, Any]],
    matched_count: int,
    source_label: str,
    dry_run: bool,
    sha256: str,
) -> tuple[str, str]:
    """Build critical alert title and detailed forensic body for unmatched Excel fee rows."""
    count = len(unmatched_rows)
    title = f"CRITICAL ALERT: {count} Unmatched Fee Record(s) in Excel Sync"
    mode_lbl = "Dry-Run Preview / Drop Check" if dry_run else "Live Fee Sync"

    unmatched_net = sum(
        (Decimal(str(u.get("net_amount") or "0")) for u in unmatched_rows), Decimal("0.00")
    )
    unmatched_paid = sum(
        (Decimal(str(u.get("paid_amount") or "0")) for u in unmatched_rows), Decimal("0.00")
    )
    unmatched_bal = sum(
        (Decimal(str(u.get("balance") or "0")) for u in unmatched_rows), Decimal("0.00")
    )

    lines = [
        f"CRITICAL DATA MISMATCH: {count} fee entry/entries from '{source_label}' ({mode_lbl}) "
        "could not be matched to any existing ERP student record after checking Admission No, "
        "Student Name, Father Name, Contact Number, Class/Section, and Village.",
        "",
        f"• Matched ERP Students: {matched_count}",
        f"• Unmatched Fee Entries: {count}",
        f"• Unmatched Totals — Net Fee: ₹{unmatched_net:,.2f} | "
        f"Paid: ₹{unmatched_paid:,.2f} | Pending: ₹{unmatched_bal:,.2f}",
        "",
        "Unmatched Entries Requiring Immediate Verification:",
    ]
    for idx, u in enumerate(unmatched_rows[:15], start=1):
        nm = u.get("student_name") or "Missing Name"
        fa = u.get("father_name") or "—"
        cls = u.get("class_name") or "—"
        adm = u.get("admission_no") or "—"
        sh = u.get("sheet") or "Sheet"
        lines.append(
            f"{idx}. [{sh}] {nm} (Father: {fa} | Class: {cls} | Adm#: {adm}) — "
            f"Net ₹{u.get('net_amount', '0')}, Paid ₹{u.get('paid_amount', '0')}, "
            f"Bal ₹{u.get('balance', '0')}"
        )
    if count > 15:
        lines.append(f"...and {count - 15} additional unmatched row(s).")

    lines.extend(
        [
            "",
            "Required Action: Open Fees → Cloud Excel Auto-Sync to inspect unmatched rows, "
            "or register/correct the missing student profile under Students before re-syncing.",
            f"[Ref SHA: {sha256[:10]}]",
        ]
    )
    return title[:180], "\n".join(lines)


async def dispatch_unmatched_fee_critical_alert(
    school_id: uuid.UUID,
    *,
    sha256: str,
    source_label: str,
    dry_run: bool,
    unmatched_rows: list[dict[str, Any]],
    matched_count: int,
    actor_user_id: uuid.UUID | None = None,
) -> int:
    """Send critical alert to active School Admins & Super Admins + log critical audit."""
    if not unmatched_rows:
        return 0

    title, body = format_unmatched_critical_alert(
        unmatched_rows=unmatched_rows,
        matched_count=matched_count,
        source_label=source_label,
        dry_run=dry_run,
        sha256=sha256,
    )
    sha_marker = f"[Ref SHA: {sha256[:10]}]"
    sf = get_session_factory()
    async with sf() as alert_sess:
        # Platform-admin RLS context so both school_admin AND hidden super_admin recipients resolve
        await set_tenant_context(alert_sess, school_id=None, is_platform_admin=True)
        recip_rows = (
            (
                await alert_sess.execute(
                    select(User.id).where(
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
        recipient_ids = list(dict.fromkeys(recip_rows))
        if not recipient_ids:
            return 0

        existing_unread = (
            (
                await alert_sess.execute(
                    select(Notification).where(
                        Notification.school_id == school_id,
                        Notification.recipient_user_id.in_(recipient_ids),
                        Notification.category == "critical_alert",
                        Notification.is_read.is_(False),
                        Notification.body.contains(sha_marker),
                    )
                )
            )
            .scalars()
            .all()
        )
        by_recip = {n.recipient_user_id: n for n in existing_unread}
        now_dt = datetime.now(UTC)
        new_inserts = 0
        for uid in recipient_ids:
            existing_n = by_recip.get(uid)
            if existing_n is not None:
                existing_n.title = title
                existing_n.body = body
                existing_n.created_at = now_dt
            else:
                alert_sess.add(
                    Notification(
                        school_id=school_id,
                        recipient_user_id=uid,
                        channel="in_app",
                        category="critical_alert",
                        title=title,
                        body=body,
                        is_read=False,
                    )
                )
                new_inserts += 1

        if new_inserts > 0 or not dry_run:
            actor_obj: User | None = None
            if actor_user_id is not None:
                actor_obj = (
                    await alert_sess.execute(select(User).where(User.id == actor_user_id))
                ).scalar_one_or_none()
            alert_sess.add(
                AuditLog(
                    school_id=school_id,
                    actor_user_id=actor_obj.id if actor_obj else None,
                    actor_email=actor_obj.email if actor_obj else "system@auto-sync",
                    actor_role=actor_obj.primary_role if actor_obj else "system",
                    action="finance.excel_sync.critical_unmatched_records",
                    resource_type="fee_excel_sync",
                    resource_id=sha256[:16],
                    after_state={
                        "severity": "CRITICAL",
                        "source": source_label,
                        "dry_run": dry_run,
                        "unmatched_count": len(unmatched_rows),
                        "matched_students": matched_count,
                        "sample_unmatched": unmatched_rows[:5],
                    },
                    metadata_json={"notified_admins": len(recipient_ids)},
                )
            )

        await alert_sess.commit()
        return len(recipient_ids)


async def sync_excel_bytes_for_school(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    raw_bytes: bytes,
    dry_run: bool = False,
    actor_user_id: uuid.UUID | None = None,
    source_label: str = "cloud_link",
    commit: bool = True,
    include_autofilled_rows: bool = False,
    alert_on_unmatched: bool = True,
) -> dict[str, Any]:
    """Parse, sort, match students, and preview or apply fee updates for a school."""
    sha256 = hashlib.sha256(raw_bytes).hexdigest()
    parsed = parse_fee_workbook(raw_bytes)
    all_rows: list[dict[str, Any]] = parsed["rows"]

    students = (
        (await session.execute(select(Student).where(Student.school_id == school_id)))
        .scalars()
        .all()
    )
    enr_rows = (
        await session.execute(
            select(Enrollment.student_id, SchoolClass.name, Section.name, SchoolClass.numeric_order)
            .join(Section, Section.id == Enrollment.section_id)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(Enrollment.school_id == school_id, Enrollment.status == "active")
        )
    ).all()
    stu_cls_sec: dict[uuid.UUID, tuple[str, str, int]] = {
        sid: (cname, sname, int(cord or 0)) for sid, cname, sname, cord in enr_rows
    }

    by_adm: dict[str, Student] = {}
    stu_meta: list[tuple[Student, str, str, dict[str, Any], str]] = []
    for st in students:
        adm_key = (st.admission_no or "").strip().upper()
        if adm_key:
            by_adm[adm_key] = st
        c_nm, s_nm, _ = stu_cls_sec.get(st.id, ("", "", 0))
        addr_l = re.sub(r"[^a-z0-9\s]", " ", f"{st.address or ''} {st.city or ''}".lower()).strip()
        st_toks = _build_name_tokens(st.full_name or "", st.father_name or "", st.phone or "", "")
        stu_meta.append((st, c_nm.lower(), s_nm.lower(), st_toks, addr_l))

    # Group rows by sheet so within any single sheet each student can only be claimed once (1-to-1)
    rows_by_sheet: dict[int, list[dict[str, Any]]] = {}
    for r in all_rows:
        rows_by_sheet.setdefault(int(r.get("sheet_index", 0)), []).append(r)

    best_row_for_student: dict[uuid.UUID, tuple[Student, dict[str, Any]]] = {}
    unmatched_by_sheet: list[tuple[int, dict[str, Any]]] = []

    for sh_idx, sh_rows in rows_by_sheet.items():
        claimed_in_sheet: set[uuid.UUID] = set()
        row_Matched: dict[int, Student] = {}

        # Pass 1: Exact admission_no matches
        for r_i, r in enumerate(sh_rows):
            adm_k = str(r["admission_no"] or "").strip().upper()
            if adm_k and adm_k in by_adm:
                st_m = by_adm[adm_k]
                row_Matched[r_i] = st_m
                claimed_in_sheet.add(st_m.id)

        # Pass 2: Score (unmatched_row, candidate_student) pairs >= 82 and assign greedily
        row_toks_cache: list[dict[str, Any]] = [
            _build_name_tokens(
                r["student_name"],
                r.get("father_name") or "",
                r.get("phone") or "",
                r.get("village") or "",
            )
            for r in sh_rows
        ]
        scored_pairs: list[tuple[int, int, Student]] = []
        for r_i, r in enumerate(sh_rows):
            if r_i in row_Matched:
                continue
            rt = row_toks_cache[r_i]
            r_cls_l = (r["class_name"] or "").lower()
            r_sec_l = (r["section_name"] or "").lower()
            raw_cls_l = f"{r.get('raw_class', '')} {r.get('student_name', '')}".lower()
            for st, c_l, s_l, st_t, addr_l in stu_meta:
                sc = _score_precomputed_pair(
                    rt, r_cls_l, r_sec_l, raw_cls_l, st_t, c_l, s_l, addr_l
                )
                if sc >= 82:
                    scored_pairs.append((sc, r_i, st))

        scored_pairs.sort(key=lambda x: x[0], reverse=True)
        for _sc, r_i, st in scored_pairs:
            if r_i in row_Matched or st.id in claimed_in_sheet:
                continue
            row_Matched[r_i] = st
            claimed_in_sheet.add(st.id)

        # Pass 3: Disambiguated unique-student match when multiple details are missing in Excel
        for r_i, r in enumerate(sh_rows):
            if r_i in row_Matched:
                continue
            rt = row_toks_cache[r_i]
            r_cls_l = (r["class_name"] or "").lower()
            r_sec_l = (r["section_name"] or "").lower()

            unclaimed_pool = [
                (st, c_l, s_l, st_t)
                for st, c_l, s_l, st_t, _addr_l in stu_meta
                if st.id not in claimed_in_sheet
            ]

            cands: list[Student] = []
            # 3a: Name present, Father & Phone missing -> unique name in Class/Section/school
            if rt["name"] and not rt["father"] and not rt["phones"]:
                cands = [
                    st
                    for st, c_l, s_l, st_t in unclaimed_pool
                    if (not r_cls_l or c_l == r_cls_l)
                    and (not r_sec_l or s_l == r_sec_l)
                    and (
                        st_t["name"] == rt["name"]
                        or (rt["first_ph"] and st_t["first_ph"] == rt["first_ph"])
                    )
                ]
            # 3b: Name missing/nicknamed, Father + 10-digit Phone (+ Class if given) uniquely match
            elif rt["father_ph"] and rt["phones"]:
                cands = [
                    st
                    for st, c_l, s_l, st_t in unclaimed_pool
                    if (not r_cls_l or c_l == r_cls_l)
                    and (not r_sec_l or s_l == r_sec_l)
                    and bool(rt["phones"] & st_t["phones"])
                    and (
                        st_t["father_ph"] == rt["father_ph"]
                        or (len(rt["father_ck"]) >= 3 and st_t["father_ck"] == rt["father_ck"])
                    )
                ]
            # 3c: Name & Father missing, 10-digit Phone (+ Class/Section if given) uniquely matches
            elif not rt["name"] and rt["phones"]:
                cands = [
                    st
                    for st, c_l, s_l, st_t in unclaimed_pool
                    if (not r_cls_l or c_l == r_cls_l)
                    and (not r_sec_l or s_l == r_sec_l)
                    and bool(rt["phones"] & st_t["phones"])
                ]
            # 3d: Name + Father phonetic match when Phone & Class are missing (scored just below 82)
            elif rt["first_ph"] and rt["father_ph"] and not rt["phones"]:
                cands = [
                    st
                    for st, c_l, s_l, st_t in unclaimed_pool
                    if (not r_cls_l or c_l == r_cls_l)
                    and (not r_sec_l or s_l == r_sec_l)
                    and st_t["first_ph"] == rt["first_ph"]
                    and st_t["father_ph"] == rt["father_ph"]
                ]

            if len(cands) == 1:
                row_Matched[r_i] = cands[0]
                claimed_in_sheet.add(cands[0].id)

        for r_i, r in enumerate(sh_rows):
            st_m = row_Matched.get(r_i)
            if st_m is None:
                unmatched_by_sheet.append((sh_idx, r))
            else:
                prev_entry = best_row_for_student.get(st_m.id)
                if prev_entry is None or _row_freshness_key(r) > _row_freshness_key(prev_entry[1]):
                    best_row_for_student[st_m.id] = (st_m, r)

    # Filter unmatched_rows: if a master sheet exists, only report unmatched rows from master sheet
    # (or deduplicate identical unmatched student names across tabs)
    has_master = any(sh.get("is_master_sheet") for sh in parsed["detected_sheets"])
    unmatched_rows: list[dict[str, Any]] = []
    seen_unmatched_keys: set[tuple[str, str, str]] = set()
    for _sh_idx, r in unmatched_by_sheet:
        if has_master and not r.get("is_master_sheet"):
            continue
        uk = (
            _clean_student_name(r["student_name"]),
            _clean_father_name(r["father_name"]),
            r["class_name"].lower(),
        )
        if uk in seen_unmatched_keys:
            continue
        seen_unmatched_keys.add(uk)
        unmatched_rows.append(
            {
                "sheet": r["sheet"],
                "admission_no": r["admission_no"],
                "student_name": r["student_name"],
                "father_name": r["father_name"],
                "class_name": f"{r['class_name']} ({r['section_name']})"
                if r["section_name"]
                else r["class_name"],
                "net_amount": str(r["net_amount"]),
                "paid_amount": str(r["paid_amount"]),
                "balance": str(r["balance"]),
            }
        )

    # Sort matched students deterministically: Class order -> Section -> Student Name -> Adm#
    matched_items = sorted(
        best_row_for_student.values(),
        key=lambda pair: (
            stu_cls_sec.get(pair[0].id, ("", "", 999))[2],
            stu_cls_sec.get(pair[0].id, ("", "", 999))[1].lower(),
            (pair[0].full_name or "").lower(),
            (pair[0].admission_no or "").lower(),
        ),
    )

    existing_invs = (
        (
            await session.execute(
                select(Invoice)
                .where(Invoice.school_id == school_id)
                .order_by(Invoice.due_date.asc())
            )
        )
        .scalars()
        .all()
    )
    invs_by_student: dict[uuid.UUID, list[Invoice]] = {}
    for inv in existing_invs:
        invs_by_student.setdefault(inv.student_id, []).append(inv)

    misc_head_ids = set(
        (
            await session.execute(
                select(FeeHead.id).where(FeeHead.school_id == school_id, FeeHead.code == "MISC")
            )
        )
        .scalars()
        .all()
    )
    existing_line_rows = (
        (await session.execute(select(InvoiceLine).where(InvoiceLine.school_id == school_id)))
        .scalars()
        .all()
    )
    existing_lines_by_inv: dict[uuid.UUID, list[InvoiceLine]] = {}
    for ln in existing_line_rows:
        existing_lines_by_inv.setdefault(ln.invoice_id, []).append(ln)

    updated_count = 0
    created_count = 0
    unchanged_count = 0
    auto_filled_records_count = 0
    erp_profiles_enriched_count = 0
    auto_filled_breakdown: dict[str, int] = {}
    preview_rows: list[dict[str, Any]] = []
    autofilled_rows: list[dict[str, Any]] = []

    acad_sess: AcademicSession | None = None
    fee_head: FeeHead | None = None
    misc_fee_head: FeeHead | None = None
    if not dry_run:
        acad_sess, fee_head = await _resolve_default_head_and_session(session, school_id)
        misc_fee_head = (
            await session.execute(
                select(FeeHead).where(FeeHead.school_id == school_id, FeeHead.code == "MISC")
            )
        ).scalar_one_or_none()
        if misc_fee_head is None:
            misc_fee_head = FeeHead(
                school_id=school_id,
                name="Miscellaneous Fee",
                code="MISC",
                description="Miscellaneous / Round-off Fee",
                is_recurring=False,
            )
            session.add(misc_fee_head)
            await session.flush()

    total_net_sum = Decimal("0.00")
    total_paid_sum = Decimal("0.00")
    total_bal_sum = Decimal("0.00")

    for st_obj, r in matched_items:
        conc_amt: Decimal = r["concession_amount"]
        misc_amt: Decimal = r["misc_amount"]
        net_amt: Decimal = r["net_amount"]
        paid_amt: Decimal = r["paid_amount"]
        bal_amt: Decimal = max(Decimal("0.00"), _q2(net_amt - paid_amt))

        total_net_sum += net_amt
        total_paid_sum += paid_amt
        total_bal_sum += bal_amt

        cls_lbl, sec_lbl, _ = stu_cls_sec.get(
            st_obj.id, (r["class_name"] or "—", r["section_name"] or "—", 0)
        )

        # Auto-fill missing Excel cells from matched existing ERP Student + Enrollment record
        auto_filled_fields: list[str] = []
        raw_adm = (r.get("admission_no") or "").strip()
        filled_adm = raw_adm or (st_obj.admission_no or "").strip()
        if not raw_adm and filled_adm:
            auto_filled_fields.append("Admission No")

        raw_nm = (r.get("student_name") or "").strip()
        erp_nm = (st_obj.full_name or "").replace(" undefined", "").strip()
        filled_nm = erp_nm or raw_nm
        if not raw_nm and erp_nm:
            auto_filled_fields.append("Name")

        raw_fa = (r.get("father_name") or "").strip()
        erp_fa = (st_obj.father_name or "").strip()
        if erp_fa.upper() in {"N/A", "NA", "-"}:
            erp_fa = ""
        filled_fa = erp_fa or raw_fa
        if not raw_fa and erp_fa:
            auto_filled_fields.append("Father Name")

        raw_ph_set = _extract_phones(r.get("phone") or "")
        raw_ph_clean = sorted(raw_ph_set)[0] if raw_ph_set else ""
        erp_ph = (st_obj.phone or "").strip()
        filled_ph = raw_ph_clean or erp_ph
        if not raw_ph_clean and erp_ph:
            auto_filled_fields.append("Contact")

        raw_vil = (r.get("village") or "").strip()
        erp_vil = (st_obj.address or st_obj.city or "").strip()
        filled_vil = raw_vil or erp_vil
        if not raw_vil and erp_vil:
            auto_filled_fields.append("Village")

        if not (r.get("class_name") or "").strip() and cls_lbl and cls_lbl != "—":
            auto_filled_fields.append("Class")
        if not (r.get("section_name") or "").strip() and sec_lbl and sec_lbl != "—":
            auto_filled_fields.append("Section")

        if auto_filled_fields:
            auto_filled_records_count += 1
            for fld in auto_filled_fields:
                auto_filled_breakdown[fld] = auto_filled_breakdown.get(fld, 0) + 1

        # Enrich blank fields on existing ERP Student record if Excel provided them
        if not dry_run:
            profile_touched = False
            if not erp_ph and raw_ph_clean:
                st_obj.phone = raw_ph_clean
                profile_touched = True
            if not erp_fa and raw_fa:
                st_obj.father_name = _HONORIFIC_RE.sub("", raw_fa).strip()
                profile_touched = True
            if not (st_obj.address or "").strip() and raw_vil:
                st_obj.address = raw_vil
                profile_touched = True
            if profile_touched:
                erp_profiles_enriched_count += 1

        st_invs = invs_by_student.get(st_obj.id, [])
        primary_inv = next(
            (i for i in st_invs if i.invoice_number.startswith("LED-")),
            st_invs[0] if st_invs else None,
        )
        other_invs = [i for i in st_invs if primary_inv is None or i.id != primary_inv.id]
        other_net = sum((i.net_amount for i in other_invs), Decimal("0.00"))
        other_paid = sum((i.paid_amount for i in other_invs), Decimal("0.00"))

        target_net = max(Decimal("0.00"), _q2(net_amt - other_net))
        target_paid = max(Decimal("0.00"), _q2(paid_amt - other_paid))
        target_gross = _q2(target_net + conc_amt)
        is_fully_settled = (target_net > 0 and target_paid >= target_net) or (
            target_net == 0 and target_paid == 0
        )
        target_status = (
            "paid" if is_fully_settled else ("partial" if target_paid > 0 else "pending")
        )

        prev_misc_lns = (
            [
                ln
                for ln in existing_lines_by_inv.get(primary_inv.id, [])
                if ln.fee_head_id in misc_head_ids or "misc" in (ln.description or "").lower()
            ]
            if primary_inv is not None
            else []
        )
        prev_misc_amt = sum((_q2(ln.amount) for ln in prev_misc_lns), Decimal("0.00"))
        if (
            misc_amt == Decimal("0.00")
            and prev_misc_amt > Decimal("0.00")
            and prev_misc_amt <= target_gross
        ):
            eff_misc_amt = prev_misc_amt
            eff_misc_desc = prev_misc_lns[0].description or "Miscellaneous / Round-off Fee"
        else:
            eff_misc_amt = misc_amt
            eff_misc_desc = (
                f"Miscellaneous / Extra Amount ({r['erp_note']})"
                if r.get("erp_note")
                else "Miscellaneous / Round-off Amount"
            )

        if primary_inv is None:
            action_tag = "create"
            created_count += 1
        elif (
            _q2(primary_inv.subtotal) == target_gross
            and _q2(primary_inv.concession_amount) == conc_amt
            and _q2(primary_inv.net_amount) == target_net
            and _q2(primary_inv.paid_amount) == target_paid
        ):
            action_tag = "unchanged"
            unchanged_count += 1
        else:
            action_tag = "update"
            updated_count += 1

        row_summary_obj = {
            "admission_no": filled_adm,
            "student_name": filled_nm,
            "father_name": filled_fa or "—",
            "phone": filled_ph or "—",
            "village": filled_vil or "—",
            "class_name": cls_lbl,
            "section_name": sec_lbl,
            "class_section": f"{cls_lbl} - {sec_lbl}",
            "gross_amount": str(target_gross),
            "concession_amount": str(conc_amt),
            "misc_amount": str(eff_misc_amt),
            "net_amount": str(net_amt),
            "paid_amount": str(paid_amt),
            "balance": str(bal_amt),
            "date_raw": r.get("date_raw") or r.get("latest_payment_date") or "",
            "payment_mode": r.get("payment_mode_label") or r.get("payment_method") or "—",
            "erp_note": r.get("erp_note") or "",
            "auto_filled_fields": auto_filled_fields,
            "action": action_tag,
        }
        if len(preview_rows) < 1000:
            preview_rows.append(row_summary_obj)
        if include_autofilled_rows:
            autofilled_rows.append(row_summary_obj)

        if dry_run or action_tag == "unchanged":
            continue

        assert acad_sess is not None and fee_head is not None and misc_fee_head is not None
        today = date.today()

        if primary_inv is None:
            inv_no = f"LED-XLSX-{st_obj.admission_no[:16].upper()}-{uuid.uuid4().hex[:4].upper()}"
            primary_inv = Invoice(
                school_id=school_id,
                student_id=st_obj.id,
                academic_session_id=acad_sess.id,
                invoice_number=inv_no[:40],
                issue_date=today,
                due_date=today,
                subtotal=target_gross,
                concession_amount=conc_amt,
                net_amount=target_net,
                paid_amount=target_paid,
                status=target_status,
            )
            session.add(primary_inv)
            await session.flush()
            paid_delta = target_paid
        else:
            paid_delta = _q2(target_paid - _q2(primary_inv.paid_amount))
            primary_inv.subtotal = target_gross
            primary_inv.concession_amount = conc_amt
            primary_inv.net_amount = target_net
            primary_inv.paid_amount = target_paid
            primary_inv.status = target_status
            await session.execute(
                delete(InvoiceLine).where(
                    InvoiceLine.school_id == school_id,
                    InvoiceLine.invoice_id == primary_inv.id,
                )
            )

        base_line = max(Decimal("0.00"), _q2(target_gross - eff_misc_amt))
        if base_line > 0 or eff_misc_amt == 0:
            session.add(
                InvoiceLine(
                    school_id=school_id,
                    invoice_id=primary_inv.id,
                    fee_head_id=fee_head.id,
                    description="Annual Fee (Excel Sync)",
                    amount=base_line,
                )
            )
        if eff_misc_amt > 0:
            session.add(
                InvoiceLine(
                    school_id=school_id,
                    invoice_id=primary_inv.id,
                    fee_head_id=misc_fee_head.id,
                    description=eff_misc_desc[:140],
                    amount=eff_misc_amt,
                )
            )

        if paid_delta > Decimal("0.00"):
            rcp_no = f"XLSX-{sha256[:6].upper()}-{uuid.uuid4().hex[:6].upper()}"
            idem = f"xlsx-{sha256[:12]}-{str(st_obj.id)[:8]}-{target_paid}"
            existing_pmt = (
                await session.execute(
                    select(Payment).where(
                        Payment.school_id == school_id,
                        Payment.idempotency_key == idem[:80],
                    )
                )
            ).scalar_one_or_none()
            if existing_pmt is None:
                pmt_kwargs: dict[str, Any] = {}
                if r.get("latest_payment_date"):
                    try:
                        p_dt = date.fromisoformat(str(r["latest_payment_date"]))
                        pmt_kwargs["paid_at"] = datetime.combine(p_dt, time(10, 0), tzinfo=UTC)
                    except ValueError:
                        pass
                pmt_misc = (
                    paid_delta
                    if (eff_misc_amt > 0 and paid_delta == eff_misc_amt)
                    else Decimal("0.00")
                )
                pmt_part = eff_misc_desc[:200] if pmt_misc > 0 else ""
                pmt = Payment(
                    school_id=school_id,
                    invoice_id=primary_inv.id,
                    student_id=st_obj.id,
                    receipt_number=rcp_no,
                    idempotency_key=idem[:80],
                    amount=paid_delta,
                    misc_amount=pmt_misc,
                    particulars=pmt_part,
                    payment_method=r.get("payment_method") or "cash",
                    reference_no=r.get("payment_ref") or "EXCEL-AUTO-SYNC",
                    collected_by=actor_user_id,
                    status="completed",
                    **pmt_kwargs,
                )
                session.add(pmt)
                await session.flush()
                grp = uuid.uuid4()
                zero = Decimal("0.00")
                session.add_all(
                    [
                        FinancialLedgerEntry(
                            school_id=school_id,
                            entry_group_id=grp,
                            account_code="1000-CASH-BANK",
                            debit=paid_delta,
                            credit=zero,
                            reference_type="payment",
                            reference_id=pmt.id,
                            narration=f"Excel auto-sync receipt {rcp_no}",
                            created_by=actor_user_id,
                        ),
                        FinancialLedgerEntry(
                            school_id=school_id,
                            entry_group_id=grp,
                            account_code="1200-ACCOUNTS-RECEIVABLE",
                            debit=zero,
                            credit=paid_delta,
                            reference_type="payment",
                            reference_id=pmt.id,
                            narration=f"Excel auto-sync receivable settled ({rcp_no})",
                            created_by=actor_user_id,
                        ),
                    ]
                )

    critical_alert_recipients = 0
    if alert_on_unmatched and len(unmatched_rows) > 0:
        try:
            critical_alert_recipients = await dispatch_unmatched_fee_critical_alert(
                school_id,
                sha256=sha256,
                source_label=source_label,
                dry_run=dry_run,
                unmatched_rows=unmatched_rows,
                matched_count=len(matched_items),
                actor_user_id=actor_user_id,
            )
        except Exception as exc:
            logger.warning("Failed to dispatch unmatched fee critical alert: %s", exc)

    unique_rows_count = len(matched_items) + len(unmatched_rows)
    now_iso = datetime.now(UTC).isoformat()
    summary: dict[str, Any] = {
        "sha256": sha256,
        "source": source_label,
        "dry_run": dry_run,
        "synced_at": now_iso,
        "detected_sheets": parsed["detected_sheets"],
        "total_excel_rows": unique_rows_count,
        "raw_sheet_rows_scanned": len(all_rows),
        "matched_students": len(matched_items),
        "auto_filled_records_count": auto_filled_records_count,
        "auto_filled_breakdown": auto_filled_breakdown,
        "erp_profiles_enriched_count": erp_profiles_enriched_count,
        "created_count": created_count,
        "updated_count": updated_count,
        "unchanged_count": unchanged_count,
        "unmatched_count": len(unmatched_rows),
        "unmatched_rows": unmatched_rows[:25],
        "critical_alert_triggered": bool(len(unmatched_rows) > 0 and critical_alert_recipients > 0),
        "critical_alert_recipients": critical_alert_recipients,
        "preview_rows": preview_rows,
        "totals": {
            "net_amount": str(_q2(total_net_sum)),
            "paid_amount": str(_q2(total_paid_sum)),
            "balance": str(_q2(total_bal_sum)),
        },
    }
    if include_autofilled_rows:
        summary["autofilled_rows"] = autofilled_rows
        summary["all_unmatched_rows"] = unmatched_rows

    if not dry_run:
        settings_row = (
            await session.execute(
                select(SchoolSettings).where(SchoolSettings.school_id == school_id)
            )
        ).scalar_one_or_none()
        if settings_row is not None:
            nd = dict(settings_row.notification_defaults or {})
            cfg = dict(nd.get("fee_excel_sync") or {})
            cfg["last_sha256"] = sha256
            cfg["last_checked_at"] = now_iso
            cfg["last_synced_at"] = now_iso
            cfg["last_status"] = "ok"
            cfg["last_error"] = None
            cfg["last_summary"] = {
                k: v
                for k, v in summary.items()
                if k
                not in {"preview_rows", "unmatched_rows", "autofilled_rows", "all_unmatched_rows"}
            }
            nd["fee_excel_sync"] = cfg
            settings_row.notification_defaults = nd
            flag_modified(settings_row, "notification_defaults")
        if commit:
            await session.commit()

    return summary


def _index_to_col_letters(idx: int) -> str:
    n = idx + 1
    chars: list[str] = []
    while n > 0:
        n, rem = divmod(n - 1, 26)
        chars.append(chr(ord("A") + rem))
    return "".join(reversed(chars))


def _xml_esc(val: str) -> str:
    return (
        val.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace('"', "&quot;")
    )


def build_autofilled_fee_xlsx(
    autofilled_rows: list[dict[str, Any]],
    unmatched_rows: list[dict[str, Any]] | None = None,
) -> bytes:
    """Build a standard OpenXML .xlsx workbook with all missing student fields auto-filled."""
    headers = [
        "Sr NO.",
        "Admission No",
        "Name",
        "Father Name",
        "Contact",
        "Village",
        "Class",
        "Opening Balance",
        "Date",
        "Paid Fess",
        "Pending Fees",
        "Mode",
        "ERP",
        "Auto-Filled From ERP",
    ]
    sheet_rows: list[list[tuple[str, Any]]] = [[("s", h) for h in headers]]

    sr = 1
    for r in autofilled_rows:
        sec = r.get("section_name") or ""
        cls = r.get("class_name") or ""
        if cls == "10th":
            cls_cell = "10th"
        elif sec.lower() == "neptune":
            cls_cell = f"{cls} (N)"
        elif sec.lower() == "uranus":
            cls_cell = f"{cls} (U)"
        elif sec and sec != "—":
            cls_cell = f"{cls} ({sec})"
        else:
            cls_cell = cls

        opening_num = float(Decimal(str(r.get("gross_amount") or r.get("net_amount") or "0")))
        paid_num = float(Decimal(str(r.get("paid_amount") or "0")))
        bal_num = float(Decimal(str(r.get("balance") or "0")))
        note_parts: list[str] = []
        if Decimal(str(r.get("concession_amount") or "0")) > 0:
            disc_i = int(Decimal(str(r["concession_amount"])))
            note_parts.append(f"{disc_i} DISCOUNT")
        elif r.get("erp_note"):
            note_parts.append(str(r["erp_note"]))

        fa_cell = "" if r.get("father_name") == "—" else str(r.get("father_name") or "")
        ph_cell = "" if r.get("phone") == "—" else str(r.get("phone") or "")
        vil_cell = "" if r.get("village") == "—" else str(r.get("village") or "")
        mode_cell = "" if r.get("payment_mode") == "—" else str(r.get("payment_mode") or "")
        filled_tag = ", ".join(r.get("auto_filled_fields") or [])

        sheet_rows.append(
            [
                ("n", sr),
                ("s", str(r.get("admission_no") or "")),
                ("s", str(r.get("student_name") or "")),
                ("s", fa_cell),
                ("s", ph_cell),
                ("s", vil_cell),
                ("s", cls_cell),
                ("n", opening_num),
                ("s", str(r.get("date_raw") or "")),
                ("n", paid_num),
                ("n", bal_num),
                ("s", mode_cell),
                ("s", " | ".join(note_parts)),
                ("s", filled_tag),
            ]
        )
        sr += 1

    for u in unmatched_rows or []:
        sheet_rows.append(
            [
                ("n", sr),
                ("s", str(u.get("admission_no") or "")),
                ("s", str(u.get("student_name") or "")),
                ("s", str(u.get("father_name") or "")),
                ("s", ""),
                ("s", ""),
                ("s", str(u.get("class_name") or "")),
                ("n", float(Decimal(str(u.get("net_amount") or "0")))),
                ("s", ""),
                ("n", float(Decimal(str(u.get("paid_amount") or "0")))),
                ("n", float(Decimal(str(u.get("balance") or "0")))),
                ("s", ""),
                ("s", ""),
                ("s", "UNMATCHED"),
            ]
        )
        sr += 1

    xml_rows: list[str] = []
    for r_idx, row_cells in enumerate(sheet_rows, start=1):
        c_xml: list[str] = []
        for c_idx, (kind, val) in enumerate(row_cells):
            ref = f"{_index_to_col_letters(c_idx)}{r_idx}"
            if kind == "n":
                c_xml.append(f'<c r="{ref}"><v>{val}</v></c>')
            else:
                c_xml.append(
                    f'<c r="{ref}" t="inlineStr"><is><t xml:space="preserve">'
                    f"{_xml_esc(str(val))}</t></is></c>"
                )
        xml_rows.append(f'<row r="{r_idx}">{"".join(c_xml)}</row>')

    sheet_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        f"<sheetData>{''.join(xml_rows)}</sheetData>"
        "</worksheet>"
    )
    workbook_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        "<sheets>"
        '<sheet name="FEE RECORD" sheetId="1" r:id="rId1"/>'
        "</sheets>"
        "</workbook>"
    )
    wb_rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
        'Target="worksheets/sheet1.xml"/>'
        "</Relationships>"
    )
    root_rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" '
        'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" '
        'Target="xl/workbook.xml"/>'
        "</Relationships>"
    )
    content_types_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" '
        'ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        '<Override PartName="/xl/worksheets/sheet1.xml" '
        'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        "</Types>"
    )

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types_xml)
        zf.writestr("_rels/.rels", root_rels_xml)
        zf.writestr("xl/workbook.xml", workbook_xml)
        zf.writestr("xl/_rels/workbook.xml.rels", wb_rels_xml)
        zf.writestr("xl/worksheets/sheet1.xml", sheet_xml)
    return buf.getvalue()


async def poll_all_schools_cloud_excel_once() -> None:
    """Check all schools with enabled Cloud Excel Auto-Sync and sync if file SHA-256 changed."""
    sf = get_session_factory()
    async with sf() as session:
        await set_tenant_context(session, school_id=None, is_platform_admin=True)
        all_settings = (await session.execute(select(SchoolSettings))).scalars().all()
        targets: list[tuple[uuid.UUID, dict[str, Any]]] = []
        now = datetime.now(UTC)
        for s_row in all_settings:
            cfg = (s_row.notification_defaults or {}).get("fee_excel_sync")
            if not isinstance(cfg, dict) or not cfg.get("enabled") or not cfg.get("source_url"):
                continue
            interval_min = max(1, int(cfg.get("poll_interval_minutes", 5)))
            last_chk_raw = cfg.get("last_checked_at")
            if last_chk_raw:
                try:
                    last_chk = datetime.fromisoformat(str(last_chk_raw))
                    if (now - last_chk).total_seconds() < interval_min * 60:
                        continue
                except ValueError:
                    pass
            targets.append((s_row.school_id, dict(cfg)))

    for school_id, cfg in targets:
        url = str(cfg["source_url"])
        try:
            raw = await asyncio.to_thread(download_cloud_excel_bytes, url)
            sha = hashlib.sha256(raw).hexdigest()
            async with sf() as session:
                await set_tenant_context(session, school_id=school_id, is_platform_admin=False)
                s_row = (
                    await session.execute(
                        select(SchoolSettings).where(SchoolSettings.school_id == school_id)
                    )
                ).scalar_one_or_none()
                if s_row is None:
                    continue
                if sha == cfg.get("last_sha256"):
                    nd = dict(s_row.notification_defaults or {})
                    c2 = dict(nd.get("fee_excel_sync") or {})
                    c2["last_checked_at"] = datetime.now(UTC).isoformat()
                    c2["last_status"] = "unchanged"
                    c2["last_error"] = None
                    nd["fee_excel_sync"] = c2
                    s_row.notification_defaults = nd
                    flag_modified(s_row, "notification_defaults")
                    await session.commit()
                    continue
                await sync_excel_bytes_for_school(
                    session,
                    school_id=school_id,
                    raw_bytes=raw,
                    dry_run=False,
                    actor_user_id=None,
                    source_label="auto_poller",
                )
                logger.info(
                    "Auto-synced cloud fee Excel for school %s (sha=%s)", school_id, sha[:10]
                )
        except Exception as exc:
            logger.warning("Cloud fee Excel auto-sync error for school %s: %s", school_id, exc)
            async with sf() as session:
                await set_tenant_context(session, school_id=school_id, is_platform_admin=False)
                s_row = (
                    await session.execute(
                        select(SchoolSettings).where(SchoolSettings.school_id == school_id)
                    )
                ).scalar_one_or_none()
                if s_row is not None:
                    nd = dict(s_row.notification_defaults or {})
                    c2 = dict(nd.get("fee_excel_sync") or {})
                    c2["last_checked_at"] = datetime.now(UTC).isoformat()
                    c2["last_status"] = "error"
                    c2["last_error"] = str(exc)[:300]
                    nd["fee_excel_sync"] = c2
                    s_row.notification_defaults = nd
                    flag_modified(s_row, "notification_defaults")
                    await session.commit()


async def excel_sync_poller_loop(stop_event: asyncio.Event) -> None:
    """Background loop running inside FastAPI lifespan every 60 seconds."""
    while not stop_event.is_set():
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=60.0)
            break
        except TimeoutError:
            pass
        try:
            await poll_all_schools_cloud_excel_once()
        except Exception as exc:
            logger.warning("Excel sync poller iteration failed: %s", exc)
