from __future__ import annotations

import base64
import csv
import io
import zipfile

import pytest
from httpx import AsyncClient

from app.core.database import get_session_factory, set_tenant_context
from app.core.security import hash_password
from app.modules.auth.models import User
from app.modules.tenancy.models import School, SchoolSettings

GURUKUL_26_TEACHERS_CSV = "\n".join(
    [
        "Sr No,Name,Gender,Category,Teacher Type,Subjects,Class Incharge,Session",
        '1,Harjot Kaur,Female,General,TGT,"Science, LDP",7th - Uranus,',
        '2,Neha  Saini,Female,General,TGT,"SST, LDP, Science",8th - Neptune,',
        '3,Mohit Verma,Male,General,TGT,"Math, LDP",8th - Uranus,',
        '4,Simran Setia,Female,General,TGT,"Science, LDP",9th - Neptune,',
        '5,Neha Rai,Female,General,PGT,"English, LDP",9th - Uranus,',
        '6,Tamanna Sainn,Female,General,PGT,"SST, LDP",10th - A,',
        '7,Sukhdev Verma,Male,General,PGT,"Hindi, LDP",Nursery - Neptune,',
        '8,Aashna Taneja,Female,OBC,PRT,"Math, LDP",3rd - Uranus,',
        '9,Ritu Chauhan,Female,General,PRT,"SST, LDP",4th - Neptune,',
        '10,Monika Panwar,Female,SC,PRT,"Science, LDP",4th - Uranus,',
        '11,Poonam Luthra,Female,General,PRT,"Hindi, LDP",5th - Neptune,',
        '12,Bhumika Modi,Female,General,PRT,"SST, LDP",5th - Uranus,',
        '13,Gurpreet Kaur,Female,General,PRT,"English, Math, LDP",1st - Uranus,',
        '14,Preeti Verma,Female,General,PRT,"Hindi, LDP",1st - Neptune,',
        '15,Chanchal Verma,Female,General,PRT,"Math, Evs, LDP",2nd - Uranus,',
        '16,Neha Bagri,Female,General,PRT,"Hindi, EVS, LDP",2nd - Neptune,',
        (
            '17,sandeep  verma,Male,OBC,PGT,"LDP, English, Hindi, MATH, ENGLISH ORAL, '
            'HINDI ORAL, MATH ORAL, EVS, Evs Oral ",LKG - Neptune,'
        ),
        "18,Khushi Gandhi,Female,General,TGT,English,6th - Neptune,",
        "19,Simran Dhawan,Female,General,TGT,Hindi,7th - Neptune,",
        '20,Komal Arora,Female,General,PRT,"English, LDP",3rd - Neptune,',
        '21,Geeta Bishnoi,Female,,TGT,"Math, LDP",6th - Uranus,',
        (
            '22,AMANDEEP KAUR,Female,SC,TGT,"ENGLISH ORAL, ENGLISH, HINDI, HINDI ORAL, '
            'MATH ORAL, MATH, EVS, Evs Oral",UKG - Neptune,'
        ),
        (
            '23,Monika  .,Female,,PGT,"English, ENGLISH ORAL, HINDI ORAL, Hindi, '
            'MATH ORAL, MATH, EVS, Evs Oral ",Nursery - Neptune,'
        ),
        (
            '24,khushi .,Female,,,"English, Hindi, MATH, ENGLISH ORAL, HINDI ORAL, '
            'MATH ORAL, EVS, Evs Oral",Nursery - Uranus,'
        ),
        (
            '25,preet arora,Female,,,"English, Hindi, MATH, ENGLISH ORAL, HINDI ORAL, '
            'MATH ORAL, EVS, Evs Oral ",LKG - Uranus,'
        ),
        '26,Jyoti .,Female,,PGT,"ENGLISH, HINDI, MATH, EVS",UKG - Uranus,',
    ]
)


def _csv_to_sparse_xlsx_b64(csv_text: str) -> str:
    reader = list(csv.reader(io.StringIO(csv_text.strip())))
    col_letters = ["A", "B", "C", "D", "E", "F", "G", "H"]

    def xml_esc(text: str) -> str:
        return (
            text.replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace('"', "&quot;")
        )

    rows_xml: list[str] = []
    for r_idx, row in enumerate(reader, start=1):
        cells_xml: list[str] = []
        for c_idx, val in enumerate(row):
            if val == "" and r_idx > 1:
                continue  # Omit blank cells to test sparse coordinate alignment
            ref = f"{col_letters[c_idx]}{r_idx}"
            cells_xml.append(f'<c r="{ref}" t="str"><v>{xml_esc(val)}</v></c>')
        rows_xml.append(f'<row r="{r_idx}">{"".join(cells_xml)}</row>')

    sheet_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        f"<sheetData>{''.join(rows_xml)}</sheetData>"
        "</worksheet>"
    )
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("xl/worksheets/sheet1.xml", sheet_xml)
    return base64.b64encode(buf.getvalue()).decode("ascii")


async def _login_admin(client: AsyncClient) -> dict[str, str]:
    sf = get_session_factory()
    async with sf() as session:
        await set_tenant_context(session, school_id=None, is_platform_admin=True)
        school = School(
            name="Cosmonaut International School",
            slug="cis-teacher-bulk",
            code="CIS-TCH",
            status="active",
            currency_code="INR",
            timezone="Asia/Kolkata",
        )
        session.add(school)
        await session.flush()
        session.add(SchoolSettings(school_id=school.id, attendance_mode="both"))
        admin = User(
            school_id=school.id,
            email="admin@cis-tch.edu",
            password_hash=hash_password("AdminPass#2026!"),
            full_name="CIS Admin",
            primary_role="school_admin",
            is_platform_admin=False,
            is_active=True,
        )
        session.add(admin)
        await session.commit()

    resp = await client.post(
        "/api/v1/auth/login",
        json={
            "email": "admin@cis-tch.edu",
            "password": "AdminPass#2026!",
            "school_slug": "cis-teacher-bulk",
        },
    )
    assert resp.status_code == 200, resp.text
    return {"Authorization": f"Bearer {resp.json()['access_token']}"}


@pytest.mark.asyncio
async def test_gurukul_26_teachers_excel_and_csv_bulk_upsert(client: AsyncClient) -> None:
    headers = await _login_admin(client)
    xlsx_b64 = _csv_to_sparse_xlsx_b64(GURUKUL_26_TEACHERS_CSV)

    # 1. Dry-run preview via sparse .xlsx
    dry = await client.post(
        "/api/v1/academics/staff/import-csv",
        headers=headers,
        json={"xlsx_base64": xlsx_b64, "mode": "upsert", "dry_run": True},
    )
    assert dry.status_code == 200, dry.text
    assert dry.json()["valid_count"] == 26
    assert dry.json()["created_count"] == 0
    assert dry.json()["error_count"] == 0

    # 2. Pass 1: Commit all 26 teachers via .xlsx
    imp1 = await client.post(
        "/api/v1/academics/staff/import-csv",
        headers=headers,
        json={"xlsx_base64": xlsx_b64, "mode": "upsert", "dry_run": False},
    )
    assert imp1.status_code == 200, imp1.text
    res1 = imp1.json()
    assert res1["created_count"] == 26
    assert res1["updated_count"] == 0
    assert res1["error_count"] == 0
    assert res1["subjects_created"] == 11
    assert res1["sections_assigned"] == 26

    # Verify Staff list has all 26 teachers with Teacher IDs, Subjects, and Class Incharge
    staff_resp = await client.get("/api/v1/academics/staff", headers=headers)
    assert staff_resp.status_code == 200
    staff_list = staff_resp.json()
    assert len(staff_list) == 26
    by_name = {s["full_name"]: s for s in staff_list}

    assert "Neha Saini" in by_name  # Double space collapsed
    assert by_name["Harjot Kaur"]["designation"] == "TGT Teacher"
    assert by_name["Harjot Kaur"]["specialization"] == "Science, LDP"
    assert by_name["Harjot Kaur"]["class_incharge"] == "7th - Uranus"
    assert by_name["Harjot Kaur"]["teacher_id"] is not None

    # Blank Teacher Type & blank Category rows (rows 24 & 25)
    assert by_name["khushi ."]["designation"] == "Teacher"
    assert by_name["khushi ."]["category"] is None
    assert by_name["khushi ."]["class_incharge"] == "Nursery - Uranus"

    # Case-insensitive subject deduplication ("EVS" + "Evs Oral" etc.)
    assert "EVS Oral" in (by_name["sandeep verma"]["specialization"] or "")

    # 3. Pass 2: Re-import CSV with bulk update (e.g. update Harjot Kaur to PGT & add Math)
    updated_csv = GURUKUL_26_TEACHERS_CSV.replace(
        '1,Harjot Kaur,Female,General,TGT,"Science, LDP",7th - Uranus,',
        '1,Harjot Kaur,Female,General,PGT,"Science, LDP, Math",7th - Uranus,',
    )
    imp2 = await client.post(
        "/api/v1/academics/staff/import-csv",
        headers=headers,
        json={"csv_text": updated_csv, "mode": "upsert", "dry_run": False},
    )
    assert imp2.status_code == 200, imp2.text
    res2 = imp2.json()
    assert res2["created_count"] == 0
    assert res2["updated_count"] == 26
    assert res2["error_count"] == 0

    staff_resp2 = await client.get("/api/v1/academics/staff", headers=headers)
    assert len(staff_resp2.json()) == 26
    by_name2 = {s["full_name"]: s for s in staff_resp2.json()}
    assert by_name2["Harjot Kaur"]["designation"] == "PGT Teacher"
    assert by_name2["Harjot Kaur"]["specialization"] == "Science, LDP, Math"


@pytest.mark.asyncio
async def test_super_admin_accesses_school_dashboard_and_erp_modules(client: AsyncClient) -> None:
    school_admin_headers = await _login_admin(client)
    # Regular School Admin MUST be rejected from Super Admin–exclusive Forensics API
    forbidden_res = await client.get(
        "/api/v1/audit/forensics/overview",
        headers=school_admin_headers,
    )
    assert forbidden_res.status_code == 403

    sf = get_session_factory()
    async with sf() as session:
        await set_tenant_context(session, school_id=None, is_platform_admin=True)
        sa = User(
            school_id=None,
            email="cis.superadmin@cosmonautschool.in",
            password_hash=hash_password("Cis@SuperPass2026!"),
            full_name="Platform Super Admin",
            primary_role="super_admin",
            is_platform_admin=True,
            is_active=True,
        )
        session.add(sa)
        await session.commit()

    login_res = await client.post(
        "/api/v1/auth/login",
        json={
            "email": "cis.superadmin@cosmonautschool.in",
            "password": "Cis@SuperPass2026!",
        },
    )
    assert login_res.status_code == 200, login_res.text
    sa_headers = {"Authorization": f"Bearer {login_res.json()['access_token']}"}

    me_res = await client.get("/api/v1/auth/me", headers=sa_headers)
    assert me_res.status_code == 200
    assert "announcements.view" in me_res.json()["permissions"]
    assert me_res.json()["school"]["name"] == "Cosmonaut International School"

    dash_res = await client.get("/api/v1/school/dashboard", headers=sa_headers)
    assert dash_res.status_code == 200, dash_res.text
    assert "counts" in dash_res.json()

    st_res = await client.get("/api/v1/academics/students", headers=sa_headers)
    assert st_res.status_code == 200
    stf_res = await client.get("/api/v1/academics/staff", headers=sa_headers)
    assert stf_res.status_code == 200
    cfg_res = await client.get("/api/v1/school/settings", headers=sa_headers)
    assert cfg_res.status_code == 200

    # Super Admin–exclusive Live Security & Forensic Audit Trail + Session Kill Switch
    forensics_res = await client.get("/api/v1/audit/forensics/overview", headers=sa_headers)
    assert forensics_res.status_code == 200, forensics_res.text
    fdata = forensics_res.json()
    assert fdata["kpis"]["active_sessions_now"] >= 2
    assert len(fdata["login_forensics"]) >= 2
    login_audit_rows = [e for e in fdata["audit_stream"] if e["action"] == "auth.login.success"]
    assert len(login_audit_rows) >= 2
    assert all(e["ip_address"] not in ("", "—") for e in login_audit_rows)

    other_sess = next(s for s in fdata["active_sessions"] if not s["is_current_session"])
    kill_res = await client.post(
        f"/api/v1/audit/forensics/sessions/{other_sess['id']}/kill",
        headers=sa_headers,
    )
    assert kill_res.status_code == 200, kill_res.text

    # Killed School Admin session is immediately rejected on subsequent API calls
    killed_me = await client.get("/api/v1/auth/me", headers=school_admin_headers)
    assert killed_me.status_code == 401

    # Super Admin can permanently delete User, Staff, and Student (and self-delete is blocked)
    self_del = await client.delete(f"/api/v1/users/{me_res.json()['id']}", headers=sa_headers)
    assert self_del.status_code == 400

    new_u = await client.post(
        "/api/v1/users",
        headers=sa_headers,
        json={
            "full_name": "Temp Clerk",
            "email": "temp.clerk@cosmonaut.edu",
            "password": "TempPassword#2026!",
            "role_slug": "accountant",
        },
    )
    assert new_u.status_code == 201, new_u.text
    del_u = await client.delete(f"/api/v1/users/{new_u.json()['id']}", headers=sa_headers)
    assert del_u.status_code == 200, del_u.text

    new_stf = await client.post(
        "/api/v1/academics/staff",
        headers=sa_headers,
        json={
            "employee_code": "DEL-001",
            "full_name": "Temp Staff",
            "department": "Admin",
            "designation": "Clerk",
            "joining_date": "2026-04-01",
            "is_teacher": False,
        },
    )
    assert new_stf.status_code == 201, new_stf.text
    del_stf = await client.delete(
        f"/api/v1/academics/staff/{new_stf.json()['id']}",
        headers=sa_headers,
    )
    assert del_stf.status_code == 200, del_stf.text

    new_stu = await client.post(
        "/api/v1/academics/students",
        headers=sa_headers,
        json={
            "admission_no": "DEL-S1",
            "full_name": "Temp Student",
            "admission_date": "2026-04-01",
        },
    )
    assert new_stu.status_code == 201, new_stu.text
    del_stu = await client.delete(
        f"/api/v1/academics/students/{new_stu.json()['id']}",
        headers=sa_headers,
    )
    assert del_stu.status_code == 200, del_stu.text
