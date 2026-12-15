from __future__ import annotations

import base64
import io
import zipfile

import pytest
from httpx import AsyncClient

from app.core.database import get_session_factory, set_tenant_context
from app.core.security import hash_password
from app.modules.auth.models import User
from app.modules.tenancy.models import School, SchoolSettings


def _build_sparse_gurukul_xlsx(rows: list[dict[str, str]]) -> str:
    """Build a valid OpenXML .xlsx in memory that omits empty cells like Excel does."""
    headers = [
        "Sr No.",
        "Admission No",
        "Name",
        "Class",
        "Section",
        "Gender",
        "Contact No.",
        "Address",
        "Father Name",
        "Mother Name",
        "Category",
        "Financial",
        "Status",
    ]
    col_letters = ["A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M"]

    def xml_esc(text: str) -> str:
        return (
            text.replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace('"', "&quot;")
        )

    sheet_rows: list[str] = []
    header_cells = "".join(
        f'<c r="{col_letters[i]}1" t="str"><v>{xml_esc(h)}</v></c>'
        for i, h in enumerate(headers)
    )
    sheet_rows.append(f'<row r="1">{header_cells}</row>')

    for r_idx, row in enumerate(rows, start=2):
        cells_xml: list[str] = []
        for c_idx, h in enumerate(headers):
            val = row.get(h, "")
            # Intentionally omit empty cells to test sparse coordinate alignment!
            if val == "":
                continue
            ref = f"{col_letters[c_idx]}{r_idx}"
            if h in {"Sr No.", "Contact No."} and val.isdigit():
                cells_xml.append(f'<c r="{ref}"><v>{val}</v></c>')
            else:
                cells_xml.append(f'<c r="{ref}" t="str"><v>{xml_esc(val)}</v></c>')
        sheet_rows.append(f'<row r="{r_idx}">{"".join(cells_xml)}</row>')

    worksheet_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        f"<sheetData>{''.join(sheet_rows)}</sheetData>"
        "</worksheet>"
    )

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("xl/worksheets/sheet1.xml", worksheet_xml)
    return base64.b64encode(buf.getvalue()).decode("ascii")


async def _login_school_admin(client: AsyncClient) -> dict[str, str]:
    session_factory = get_session_factory()
    async with session_factory() as session:
        await set_tenant_context(session, school_id=None, is_platform_admin=True)
        school = School(
            name="Cosmonaut International School",
            slug="cis-bulk-test",
            code="CIS-BULK",
            status="active",
            currency_code="INR",
            timezone="Asia/Kolkata",
        )
        session.add(school)
        await session.flush()
        session.add(SchoolSettings(school_id=school.id, attendance_mode="both"))
        admin = User(
            school_id=school.id,
            email="admin@cis-bulk.edu",
            password_hash=hash_password("AdminPass#2026!"),
            full_name="CIS Bulk Admin",
            primary_role="school_admin",
            is_platform_admin=False,
            is_active=True,
        )
        session.add(admin)
        await session.commit()

    resp = await client.post(
        "/api/v1/auth/login",
        json={
            "email": "admin@cis-bulk.edu",
            "password": "AdminPass#2026!",
            "school_slug": "cis-bulk-test",
        },
    )
    assert resp.status_code == 200, resp.text
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


@pytest.mark.asyncio
async def test_gurukul_excel_bulk_student_import_and_upsert(client: AsyncClient) -> None:
    headers = await _login_school_admin(client)

    # Pass 1: Import sparse .xlsx with 1-char Admission No, blank Mother Name, blank Contact No.
    xlsx_b64 = _build_sparse_gurukul_xlsx(
        [
            {
                "Sr No.": "1",
                "Admission No": "B152",
                "Name": "Aradhya",
                "Class": "1st",
                "Section": "Neptune",
                "Gender": "female",
                "Contact No.": "8307142030",
                "Address": "Ludesar",
                "Father Name": "Chandgi Ram",
                "Mother Name": "Soni",
                "Category": "general",
                "Financial": "APL",
                "Status": "active",
            },
            {
                "Sr No.": "714",
                "Admission No": "4",
                "Name": "lokesh",
                "Class": "Nursery",
                "Section": "Uranus",
                "Gender": "male",
                "Contact No.": "9467898444",
                "Address": "Dhukra",
                "Father Name": "Sunil Soni",
                "Mother Name": "",  # Sparse empty cell J
                "Category": "General",
                "Financial": "apl",
                "Status": "active",
            },
            {
                "Sr No.": "726",
                "Admission No": "20",
                "Name": "SAANVI",
                "Class": "2nd",
                "Section": "Uranus",
                "Gender": "female",
                "Contact No.": "",  # Sparse empty cell G
                "Address": "HARYANA",
                "Father Name": "SAGAR /PAWAN",
                "Mother Name": "",  # Sparse empty cell J
                "Category": "OBC",
                "Financial": "apl",
                "Status": "active",
            },
        ]
    )

    imp1 = await client.post(
        "/api/v1/academics/students/import-csv",
        headers=headers,
        json={"xlsx_base64": xlsx_b64, "mode": "upsert"},
    )
    assert imp1.status_code == 200, imp1.text
    res1 = imp1.json()
    assert res1["created_count"] == 3
    assert res1["updated_count"] == 0
    assert res1["classes_created"] == 3
    assert res1["sections_created"] == 3
    assert res1["error_count"] == 0

    students_resp = await client.get("/api/v1/academics/students", headers=headers)
    assert students_resp.status_code == 200
    by_adm = {s["admission_no"]: s for s in students_resp.json()}
    assert set(by_adm.keys()) == {"B152", "4", "20"}

    # Verify sparse columns did NOT shift Category/Financial/Address
    assert by_adm["4"]["mother_name"] is None
    assert by_adm["4"]["category"] == "General"
    assert by_adm["4"]["financial_status"] == "APL"
    assert by_adm["4"]["section_label"] == "Nursery - Uranus"

    assert by_adm["20"]["phone"] is None
    assert by_adm["20"]["address"] == "HARYANA"
    assert by_adm["20"]["category"] == "OBC"
    assert by_adm["20"]["financial_status"] == "APL"

    # Pass 2: Bulk update via Excel/CSV (promote Aradhya to 2nd - Uranus, fill Lokesh mother_name,
    # update Saanvi phone & financial_status, and add 1 new 10th - A student with 1-char Adm No "1")
    xlsx_update_b64 = _build_sparse_gurukul_xlsx(
        [
            {
                "Sr No.": "1",
                "Admission No": "B152",
                "Name": "Aradhya Verma",
                "Class": "2nd",
                "Section": "Uranus",
                "Gender": "female",
                "Contact No.": "",  # Blank should preserve existing 8307142030!
                "Address": "Ludesar Ward 4",
                "Father Name": "Chandgi Ram",
                "Mother Name": "Soni Devi",
                "Category": "general",
                "Financial": "BPL",
                "Status": "active",
            },
            {
                "Sr No.": "2",
                "Admission No": "4",
                "Name": "Lokesh Soni",
                "Class": "Nursery",
                "Section": "Uranus",
                "Gender": "male",
                "Contact No.": "9467898444",
                "Address": "Dhukra",
                "Father Name": "Sunil Soni",
                "Mother Name": "Kavita Soni",
                "Category": "General",
                "Financial": "APL",
                "Status": "active",
            },
            {
                "Sr No.": "3",
                "Admission No": "1",
                "Name": "Dipesh",
                "Class": "10th",
                "Section": "A",
                "Gender": "male",
                "Contact No.": "9588704131",
                "Address": "Barasari",
                "Father Name": "Sunil Kumar",
                "Mother Name": "Dimple",
                "Category": "general",
                "Financial": "APL",
                "Status": "active",
            },
        ]
    )

    imp2 = await client.post(
        "/api/v1/academics/students/import-csv",
        headers=headers,
        json={"xlsx_base64": xlsx_update_b64, "mode": "upsert"},
    )
    assert imp2.status_code == 200, imp2.text
    res2 = imp2.json()
    assert res2["created_count"] == 1
    assert res2["updated_count"] == 2
    assert res2["error_count"] == 0

    prof_resp = await client.get(
        f"/api/v1/academics/students/{by_adm['B152']['id']}/profile",
        headers=headers,
    )
    assert prof_resp.status_code == 200
    prof = prof_resp.json()
    assert prof["student"]["full_name"] == "Aradhya Verma"
    assert prof["student"]["mother_name"] == "Soni Devi"
    assert prof["student"]["financial_status"] == "BPL"
    assert prof["student"]["phone"] == "8307142030"
    assert prof["student"]["address"] == "Ludesar Ward 4"
    assert prof["enrollments"][0]["section_label"] == "2nd - Uranus"
