from __future__ import annotations

import base64
import io
import zipfile
from datetime import date

import pytest
from httpx import AsyncClient

from app.core.database import get_session_factory, set_tenant_context
from app.core.security import hash_password
from app.modules.academics.models import Student
from app.modules.auth.models import User
from app.modules.finance.excel_sync import resolve_cloud_excel_download_url
from app.modules.tenancy.models import School, SchoolSettings


def _build_sample_xlsx(rows: list[list[str]]) -> bytes:
    """Build a valid minimal .xlsx workbook in memory."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr(
            "[Content_Types].xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" '
            'ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/xl/workbook.xml" ContentType='
            '"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            '<Override PartName="/xl/worksheets/sheet1.xml" ContentType='
            '"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
            "</Types>",
        )
        zf.writestr(
            "xl/workbook.xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            '<sheets><sheet name="1st" sheetId="1" r:id="rId1"/></sheets></workbook>',
        )
        zf.writestr(
            "xl/_rels/workbook.xml.rels",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" '
            'Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
            'Target="worksheets/sheet1.xml"/>'
            "</Relationships>",
        )
        row_xmls: list[str] = []
        for r_idx, r in enumerate(rows, start=1):
            cells: list[str] = []
            for c_idx, val in enumerate(r):
                col_chr = chr(ord("A") + c_idx)
                esc = (
                    val.replace("&", "&amp;")
                    .replace("<", "&lt;")
                    .replace(">", "&gt;")
                )
                cells.append(
                    f'<c r="{col_chr}{r_idx}" t="inlineStr"><is><t>{esc}</t></is></c>'
                )
            row_xmls.append(f'<row r="{r_idx}">{"".join(cells)}</row>')
        zf.writestr(
            "xl/worksheets/sheet1.xml",
            '<?xml version="1.0" encoding="UTF-8"?>'
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            f'<sheetData>{"".join(row_xmls)}</sheetData></worksheet>',
        )
    return buf.getvalue()


def test_cloud_url_resolution_gdrive_gsheets_onedrive() -> None:
    assert (
        resolve_cloud_excel_download_url(
            "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrSt/view?usp=sharing"
        )
        == "https://drive.google.com/uc?export=download&id=1AbCdEfGhIjKlMnOpQrSt"
    )
    assert (
        resolve_cloud_excel_download_url(
            "https://docs.google.com/spreadsheets/d/1SheetIdXYZ999/edit#gid=0"
        )
        == "https://docs.google.com/spreadsheets/d/1SheetIdXYZ999/export?format=xlsx"
    )
    od = resolve_cloud_excel_download_url("https://1drv.ms/x/s!AmTestLink123")
    assert od.startswith("https://api.onedrive.com/v1.0/shares/u!")
    assert od.endswith("/root/content")


@pytest.mark.asyncio
async def test_excel_fee_sync_preview_sort_idempotent_apply_and_ssrf_guard(
    client: AsyncClient, clean_state: None
) -> None:
    sf = get_session_factory()
    async with sf() as db:
        await set_tenant_context(db, school_id=None, is_platform_admin=True)
        school = School(
            name="Excel Sync School",
            slug="excel-sync-sch",
            code="EXS-01",
            status="active",
            currency_code="INR",
            timezone="Asia/Kolkata",
        )
        db.add(school)
        await db.flush()
        db.add(SchoolSettings(school_id=school.id, attendance_mode="both"))
        admin = User(
            school_id=school.id,
            email="admin@excelsync.edu",
            password_hash=hash_password("AdminPass#2026!"),
            full_name="Fee Admin",
            primary_role="school_admin",
            is_platform_admin=False,
            is_active=True,
        )
        st_z = Student(
            school_id=school.id,
            admission_no="5002",
            full_name="Zoya Khan",
            father_name="Imran Khan",
            admission_date=date(2026, 4, 1),
            status="active",
        )
        st_a = Student(
            school_id=school.id,
            admission_no="5001",
            full_name="Aarav Sharma",
            father_name="Rajesh Sharma",
            admission_date=date(2026, 4, 1),
            status="active",
        )
        db.add_all([admin, st_z, st_a])
        await db.commit()

    login_res = await client.post(
        "/api/v1/auth/login",
        json={
            "email": "admin@excelsync.edu",
            "password": "AdminPass#2026!",
            "school_slug": "excel-sync-sch",
        },
    )
    assert login_res.status_code == 200
    headers = {"Authorization": f"Bearer {login_res.json()['access_token']}"}

    # SSRF guard blocks local/private URLs
    bad_cfg = await client.put(
        "/api/v1/finance/excel-sync/config",
        headers=headers,
        json={
            "enabled": True,
            "source_url": "https://localhost/fees.xlsx",
            "poll_interval_minutes": 5,
        },
    )
    assert bad_cfg.status_code == 422

    # Build .xlsx with title banner + intentionally unsorted rows (Zoya before Aarav)
    xlsx_bytes = _build_sample_xlsx(
        [
            ["Cosmonaut International School — Master Fee Register 2026-27"],
            ["Admission No", "Student Name", "Father Name", "Total Fee", "Paid Amount", "Balance"],
            ["5002", "Zoya Khan", "Imran Khan", "25000", "20000", "5000"],
            ["5001", "Aarav Sharma", "Rajesh Sharma", "22000", "22000", "0"],
            ["9999", "Unknown Kid", "Nobody", "19000", "5000", "14000"],
        ]
    )
    b64 = base64.b64encode(xlsx_bytes).decode("ascii")

    # 1. Dry-run preview sorts Aarav before Zoya and flags 1 unmatched row
    prev_res = await client.post(
        "/api/v1/finance/excel-sync/upload",
        headers=headers,
        json={"filename": "Fees_2026.xlsx", "content_base64": b64, "dry_run": True},
    )
    assert prev_res.status_code == 200, prev_res.text
    p_body = prev_res.json()
    assert p_body["matched_students"] == 2
    assert p_body["unmatched_count"] == 1
    assert [r["student_name"] for r in p_body["preview_rows"]] == ["Aarav Sharma", "Zoya Khan"]

    # 2. Apply sync creates invoices + payments + ledger entries
    apply_res = await client.post(
        "/api/v1/finance/excel-sync/upload",
        headers=headers,
        json={"filename": "Fees_2026.xlsx", "content_base64": b64, "dry_run": False},
    )
    assert apply_res.status_code == 200
    a_body = apply_res.json()
    assert a_body["created_count"] == 2
    assert a_body["totals"]["net_amount"] == "47000.00"
    assert a_body["totals"]["paid_amount"] == "42000.00"
    assert a_body["totals"]["balance"] == "5000.00"

    # 3. Re-running identical file is 100% idempotent (2 unchanged, 0 created/updated)
    idem_res = await client.post(
        "/api/v1/finance/excel-sync/upload",
        headers=headers,
        json={"filename": "Fees_2026.xlsx", "content_base64": b64, "dry_run": False},
    )
    assert idem_res.status_code == 200
    assert idem_res.json()["unchanged_count"] == 2
    assert idem_res.json()["updated_count"] == 0
    assert idem_res.json()["created_count"] == 0
