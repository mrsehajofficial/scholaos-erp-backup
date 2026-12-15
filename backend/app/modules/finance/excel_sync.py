"""Cloud (Google Drive / OneDrive) & local .xlsx auto-sync engine for school fee records."""

from __future__ import annotations

import asyncio
import base64
import csv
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
from datetime import UTC, date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any

from sqlalchemy import select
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
from app.modules.finance.models import (
    FeeHead,
    FinancialLedgerEntry,
    Invoice,
    InvoiceLine,
    Payment,
)
from app.modules.tenancy.models import SchoolSettings

logger = logging.getLogger(__name__)

_NS = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
_REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"

_MONTH_OR_INST_TOKENS = frozenset(
    {
        "april", "apr", "may", "june", "jun", "july", "jul", "august", "aug",
        "september", "sep", "sept", "october", "oct", "november", "nov",
        "december", "dec", "january", "jan", "february", "feb", "march", "mar",
        "inst 1", "inst 2", "inst 3", "inst 4",
        "1st inst", "2nd inst", "3rd inst", "4th inst",
        "installment 1", "installment 2", "installment 3", "installment 4",
        "1st installment", "2nd installment", "3rd installment", "4th installment",
        "term 1", "term 2", "term 3", "term 4", "q1", "q2", "q3", "q4",
    }
)


def _q2(val: Decimal) -> Decimal:
    return val.quantize(Decimal("0.01"))


def _parse_money(raw: Any) -> Decimal | None:
    if raw is None:
        return None
    s = str(raw).strip()
    if not s or s.lower() in {"-", "—", "na", "n/a", "nil", "none", "null"}:
        return None
    cleaned = re.sub(r"[₹$,\s]", "", s)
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

    # Google Sheets: https://docs.google.com/spreadsheets/d/<ID>/edit...
    m_gsheet = re.search(r"docs\.google\.com/spreadsheets/d/([a-zA-Z0-9_-]+)", url)
    if m_gsheet:
        fid = m_gsheet.group(1)
        return f"https://docs.google.com/spreadsheets/d/{fid}/export?format=xlsx"

    # Google Drive file: https://drive.google.com/file/d/<ID>/view...
    m_gdrive = re.search(r"drive\.google\.com/file/d/([a-zA-Z0-9_-]+)", url)
    if m_gdrive:
        fid = m_gdrive.group(1)
        return f"https://drive.google.com/uc?export=download&id={fid}"

    # Google Drive ?id=<ID>
    parsed = urllib.parse.urlparse(url)
    if parsed.hostname and "drive.google.com" in parsed.hostname.lower():
        qs = urllib.parse.parse_qs(parsed.query)
        if "id" in qs and qs["id"]:
            return f"https://drive.google.com/uc?export=download&id={qs['id'][0]}"

    # OneDrive / SharePoint links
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
                    elif v_el is not None and v_el.text is not None:
                        val = v_el.text
                    row_dict[col_idx] = val.strip()
                row_vals = [row_dict.get(i, "") for i in range(max_col + 1)]
                if any(cell for cell in row_vals):
                    rows_out.append(row_vals)
            if rows_out:
                out.append((sh_name, rows_out))
        return out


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
    rows = [[c.strip() for c in r] for r in reader if any(c.strip() for c in r)]
    return [("CSV", rows)] if rows else []


def _classify_column(norm: str) -> str | None:
    if not norm:
        return None
    if norm in {
        "admission no", "adm no", "admission id", "admission", "adm id",
        "adm", "reg no", "registration no", "scholar no", "enroll no",
    }:
        return "admission_no"
    if norm in {"student name", "name", "full name", "student", "pupil name", "candidate name"}:
        return "student_name"
    if norm in {"father name", "father", "father s name", "fathers name", "guardian", "parent"}:
        return "father_name"
    if norm in {"class", "grade", "std", "standard", "class name"}:
        return "class_name"
    if norm in {"section", "sec", "division"}:
        return "section_name"
    if norm in {
        "total fee", "total fees", "annual fee", "gross fee", "gross amount",
        "total amount", "fee amount", "net fee", "net amount", "payable fee",
    }:
        return "total_fee"
    if norm in {"concession", "discount", "rebate", "waiver", "scholarship", "less"}:
        return "concession"
    if norm in {"transport", "transport fee", "bus fee", "van fee", "bus charges", "route charges"}:
        return "transport_fee"
    if norm in {"misc", "misc fee", "miscellaneous", "miscellaneous fee", "extra fee", "other fee"}:
        return "misc_fee"
    if norm in {
        "paid", "paid amount", "total paid", "fee paid", "fees paid",
        "received", "received amount", "amount paid", "deposited", "deposit", "collected",
    }:
        return "paid_amount"
    if norm in {
        "balance", "pending", "pending fee", "pending fees", "balance fee",
        "due", "dues", "due amount", "outstanding", "remaining", "remaining balance",
    }:
        return "balance"
    month_prefixes = (
        "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec", "jan", "feb", "mar",
    )
    if norm in _MONTH_OR_INST_TOKENS or any(norm.startswith(f"{m} ") for m in month_prefixes):
        return "installment_col"
    return None


def _row_cell(row: list[str], role_map: dict[str, int], role_name: str) -> str:
    ci = role_map.get(role_name)
    return row[ci].strip() if (ci is not None and ci < len(row)) else ""


def parse_fee_workbook(raw: bytes) -> dict[str, Any]:
    """Parse all sheets in an Excel/CSV fee workbook into normalized, sorted student fee records."""
    sheets = _extract_sheets_any(raw)
    if not sheets:
        raise AppError(
            status_code=422, title="Empty Workbook", detail="No data rows found in file."
        )

    parsed_rows: list[dict[str, Any]] = []
    detected_sheets: list[dict[str, Any]] = []

    for sheet_name, rows in sheets:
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
        sheet_row_count = 0

        for r in rows[best_hdr_idx + 1 :]:
            adm_no = _row_cell(r, role_to_col, "admission_no")
            st_name = _row_cell(r, role_to_col, "student_name")
            if not adm_no and not st_name:
                continue
            if st_name.lower() in {"total", "grand total", "sub total", "subtotal"}:
                continue
            if adm_no.lower() in {"total", "grand total"}:
                continue

            father = _row_cell(r, role_to_col, "father_name")
            cls_name = _row_cell(r, role_to_col, "class_name") or (
                sheet_name if sheet_name.lower() not in {"sheet1", "csv", "fees", "ledger"} else ""
            )
            sec_name = _row_cell(r, role_to_col, "section_name")

            tot_val = _parse_money(_row_cell(r, role_to_col, "total_fee"))
            conc_val = _parse_money(_row_cell(r, role_to_col, "concession")) or Decimal("0.00")
            trans_val = _parse_money(_row_cell(r, role_to_col, "transport_fee")) or Decimal("0.00")
            misc_val = _parse_money(_row_cell(r, role_to_col, "misc_fee")) or Decimal("0.00")
            paid_val = _parse_money(_row_cell(r, role_to_col, "paid_amount"))
            bal_val = _parse_money(_row_cell(r, role_to_col, "balance"))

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

            # Reconcile total / paid / balance cleanly across different school Excel styles
            if tot_val is not None and paid_val is not None:
                net_fee = max(Decimal("0.00"), _q2(tot_val))
                paid_fee = max(Decimal("0.00"), _q2(paid_val))
                # If concession wasn't already subtracted in tot_val and balance column proves it:
                if (
                    conc_val > 0
                    and bal_val is not None
                    and abs((tot_val - conc_val - paid_fee) - bal_val) < Decimal("1.00")
                ):
                    gross_fee = _q2(tot_val)
                    net_fee = max(Decimal("0.00"), _q2(tot_val - conc_val))
                else:
                    gross_fee = _q2(net_fee + conc_val)
                bal_fee = (
                    max(Decimal("0.00"), _q2(bal_val))
                    if bal_val is not None
                    else max(Decimal("0.00"), _q2(net_fee - paid_fee))
                )
            elif tot_val is not None and bal_val is not None:
                net_fee = max(Decimal("0.00"), _q2(tot_val))
                gross_fee = _q2(net_fee + conc_val)
                bal_fee = max(Decimal("0.00"), _q2(bal_val))
                paid_fee = max(Decimal("0.00"), _q2(net_fee - bal_fee))
            elif paid_val is not None and bal_val is not None:
                paid_fee = max(Decimal("0.00"), _q2(paid_val))
                bal_fee = max(Decimal("0.00"), _q2(bal_val))
                net_fee = _q2(paid_fee + bal_fee)
                gross_fee = _q2(net_fee + conc_val)
            elif tot_val is not None:
                net_fee = max(Decimal("0.00"), _q2(tot_val))
                gross_fee = _q2(net_fee + conc_val)
                paid_fee = Decimal("0.00")
                bal_fee = net_fee
            elif paid_val is not None:
                paid_fee = max(Decimal("0.00"), _q2(paid_val))
                bal_fee = Decimal("0.00")
                net_fee = paid_fee
                gross_fee = _q2(net_fee + conc_val)
            else:
                continue

            if trans_val > 0 and tot_val is None:
                net_fee = _q2(net_fee + trans_val)
                gross_fee = _q2(gross_fee + trans_val)

            parsed_rows.append(
                {
                    "sheet": sheet_name,
                    "admission_no": adm_no,
                    "student_name": st_name,
                    "father_name": father,
                    "class_name": cls_name,
                    "section_name": sec_name,
                    "gross_amount": gross_fee,
                    "concession_amount": conc_val,
                    "misc_amount": misc_val,
                    "net_amount": net_fee,
                    "paid_amount": paid_fee,
                    "balance": bal_fee,
                }
            )
            sheet_row_count += 1

        detected_sheets.append(
            {
                "sheet": sheet_name,
                "headers": raw_headers,
                "mapped_roles": sorted(
                    list(best_map.values())
                    + ([f"installments({len(best_inst_cols)})"] if best_inst_cols else [])
                ),
                "rows_parsed": sheet_row_count,
            }
        )

    if not parsed_rows:
        raise AppError(
            status_code=422,
            title="No Fee Columns Recognized",
            detail=(
                "Could not find recognizable student + fee columns (e.g. Admission No / "
                "Student Name + Total Fee / Paid / Balance / Monthly columns) in the workbook."
            ),
        )

    # Sort deterministically: Class -> Section -> Student Name -> Admission No
    parsed_rows.sort(
        key=lambda x: (
            str(x["class_name"]).lower(),
            str(x["section_name"]).lower(),
            str(x["student_name"]).lower(),
            str(x["admission_no"]).lower(),
        )
    )
    return {
        "detected_sheets": detected_sheets,
        "rows": parsed_rows,
    }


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


async def sync_excel_bytes_for_school(
    session: AsyncSession,
    *,
    school_id: uuid.UUID,
    raw_bytes: bytes,
    dry_run: bool = False,
    actor_user_id: uuid.UUID | None = None,
    source_label: str = "cloud_link",
    commit: bool = True,
) -> dict[str, Any]:
    """Parse, sort, match students, and preview or apply fee updates for a school."""
    sha256 = hashlib.sha256(raw_bytes).hexdigest()
    parsed = parse_fee_workbook(raw_bytes)
    rows: list[dict[str, Any]] = parsed["rows"]

    students = (
        (await session.execute(select(Student).where(Student.school_id == school_id)))
        .scalars()
        .all()
    )
    enr_rows = (
        await session.execute(
            select(Enrollment.student_id, SchoolClass.name, Section.name)
            .join(Section, Section.id == Enrollment.section_id)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(Enrollment.school_id == school_id, Enrollment.status == "active")
        )
    ).all()
    stu_cls_sec: dict[uuid.UUID, tuple[str, str]] = {
        sid: (cname, sname) for sid, cname, sname in enr_rows
    }

    by_adm: dict[str, Student] = {}
    by_name_father: dict[tuple[str, str], list[Student]] = {}
    by_name_only: dict[str, list[Student]] = {}
    for st in students:
        adm_key = (st.admission_no or "").strip().upper()
        if adm_key:
            by_adm[adm_key] = st
        clean_nm = (st.full_name or "").replace(" undefined", "").strip().lower()
        clean_fa = (st.father_name or "").strip().lower()
        if clean_nm:
            by_name_only.setdefault(clean_nm, []).append(st)
            if clean_fa:
                by_name_father.setdefault((clean_nm, clean_fa), []).append(st)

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

    matched_items: list[tuple[Student, dict[str, Any]]] = []
    unmatched_rows: list[dict[str, Any]] = []
    seen_students: set[uuid.UUID] = set()

    for r in rows:
        st_match: Student | None = None
        adm_k = str(r["admission_no"] or "").strip().upper()
        if adm_k and adm_k in by_adm:
            st_match = by_adm[adm_k]
        else:
            nm_k = str(r["student_name"] or "").replace(" undefined", "").strip().lower()
            fa_k = str(r["father_name"] or "").strip().lower()
            if nm_k and fa_k:
                cands = by_name_father.get((nm_k, fa_k), [])
                if len(cands) == 1:
                    st_match = cands[0]
            if st_match is None and nm_k:
                cands = by_name_only.get(nm_k, [])
                if len(cands) == 1:
                    st_match = cands[0]

        if st_match is None:
            unmatched_rows.append(
                {
                    "sheet": r["sheet"],
                    "admission_no": r["admission_no"],
                    "student_name": r["student_name"],
                    "father_name": r["father_name"],
                    "class_name": r["class_name"],
                    "net_amount": str(r["net_amount"]),
                    "paid_amount": str(r["paid_amount"]),
                    "balance": str(r["balance"]),
                }
            )
            continue

        # If duplicate row for same student exists across sheets, keep latest/last row
        if st_match.id in seen_students:
            matched_items = [(s, d) for (s, d) in matched_items if s.id != st_match.id]
        seen_students.add(st_match.id)
        matched_items.append((st_match, r))

    updated_count = 0
    created_count = 0
    unchanged_count = 0
    preview_rows: list[dict[str, Any]] = []

    acad_sess: AcademicSession | None = None
    fee_head: FeeHead | None = None
    if not dry_run:
        acad_sess, fee_head = await _resolve_default_head_and_session(session, school_id)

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

        cls_lbl, sec_lbl = stu_cls_sec.get(
            st_obj.id, (r["class_name"] or "—", r["section_name"] or "—")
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

        if len(preview_rows) < 40:
            preview_rows.append(
                {
                    "admission_no": st_obj.admission_no,
                    "student_name": (st_obj.full_name or "").replace(" undefined", "").strip(),
                    "class_section": f"{cls_lbl} - {sec_lbl}",
                    "net_amount": str(net_amt),
                    "paid_amount": str(paid_amt),
                    "balance": str(bal_amt),
                    "action": action_tag,
                }
            )

        if dry_run or action_tag == "unchanged":
            continue

        assert acad_sess is not None and fee_head is not None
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
            base_line = max(Decimal("0.00"), _q2(target_gross - misc_amt))
            if base_line > 0 or misc_amt == 0:
                session.add(
                    InvoiceLine(
                        school_id=school_id,
                        invoice_id=primary_inv.id,
                        fee_head_id=fee_head.id,
                        description="Annual Fee (Excel Sync)",
                        amount=base_line,
                    )
                )
            if misc_amt > 0:
                session.add(
                    InvoiceLine(
                        school_id=school_id,
                        invoice_id=primary_inv.id,
                        fee_head_id=fee_head.id,
                        description="Miscellaneous / Round-off Amount",
                        amount=misc_amt,
                    )
                )
            paid_delta = target_paid
        else:
            paid_delta = _q2(target_paid - _q2(primary_inv.paid_amount))
            primary_inv.subtotal = target_gross
            primary_inv.concession_amount = conc_amt
            primary_inv.net_amount = target_net
            primary_inv.paid_amount = target_paid
            primary_inv.status = target_status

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
                pmt = Payment(
                    school_id=school_id,
                    invoice_id=primary_inv.id,
                    student_id=st_obj.id,
                    receipt_number=rcp_no,
                    idempotency_key=idem[:80],
                    amount=paid_delta,
                    payment_method="cash",
                    reference_no="EXCEL-AUTO-SYNC",
                    collected_by=actor_user_id,
                    status="completed",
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

    now_iso = datetime.now(UTC).isoformat()
    summary = {
        "sha256": sha256,
        "source": source_label,
        "dry_run": dry_run,
        "synced_at": now_iso,
        "detected_sheets": parsed["detected_sheets"],
        "total_excel_rows": len(rows),
        "matched_students": len(matched_items),
        "created_count": created_count,
        "updated_count": updated_count,
        "unchanged_count": unchanged_count,
        "unmatched_count": len(unmatched_rows),
        "unmatched_rows": unmatched_rows[:25],
        "preview_rows": preview_rows,
        "totals": {
            "net_amount": str(_q2(total_net_sum)),
            "paid_amount": str(_q2(total_paid_sum)),
            "balance": str(_q2(total_bal_sum)),
        },
    }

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
                k: v for k, v in summary.items() if k not in {"preview_rows", "unmatched_rows"}
            }
            nd["fee_excel_sync"] = cfg
            settings_row.notification_defaults = nd
            flag_modified(settings_row, "notification_defaults")
        if commit:
            await session.commit()

    return summary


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
