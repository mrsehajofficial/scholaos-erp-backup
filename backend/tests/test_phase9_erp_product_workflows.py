from __future__ import annotations

import pytest
from httpx import AsyncClient


async def _login(
    client: AsyncClient, email: str, password: str, school_slug: str | None = None
) -> dict:
    resp = await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password, "school_slug": school_slug},
    )
    assert resp.status_code == 200, resp.text
    return resp.json()


@pytest.mark.asyncio
async def test_single_school_login_dashboard_student_360_and_csv_import(
    client: AsyncClient, clean_state: None
) -> None:
    # Create a single Super Admin + single active school to test single-school login
    from app.core.database import get_session_factory, set_tenant_context
    from app.core.security import hash_password
    from app.modules.auth.models import User

    async with get_session_factory()() as db:
        await set_tenant_context(db, school_id=None, is_platform_admin=True)
        sa = User(
            school_id=None,
            email="sa@single.edu",
            password_hash=hash_password("SuperPass#2026!"),
            full_name="SA",
            primary_role="super_admin",
            is_platform_admin=True,
            is_active=True,
        )
        db.add(sa)
        await db.commit()

    sa_tok = (await _login(client, "sa@single.edu", "SuperPass#2026!"))["access_token"]
    r_sch = await client.post(
        "/api/v1/platform/schools",
        headers={"Authorization": f"Bearer {sa_tok}"},
        json={
            "name": "Oakridge Single School",
            "slug": "oakridge-single",
            "code": "OAK-1",
            "initial_admin": {
                "full_name": "Admin One",
                "email": "admin@oakridge.edu",
                "password": "Pass!12345",
            },
        },
    )
    assert r_sch.status_code == 201

    # Single-school login WITHOUT school_slug!
    admin_auth = await _login(client, "admin@oakridge.edu", "Pass!12345", None)
    ah = {"Authorization": f"Bearer {admin_auth['access_token']}"}

    sess = (
        await client.post(
            "/api/v1/academics/sessions",
            headers=ah,
            json={
                "name": "2026-27",
                "start_date": "2026-04-01",
                "end_date": "2027-03-31",
                "is_active": True,
            },
        )
    ).json()
    cls = (
        await client.post(
            "/api/v1/academics/classes",
            headers=ah,
            json={"name": "Grade 9", "numeric_order": 9},
        )
    ).json()
    sec_a = (
        await client.post(
            "/api/v1/academics/sections",
            headers=ah,
            json={"class_id": cls["id"], "name": "A"},
        )
    ).json()
    sec_b = (
        await client.post(
            "/api/v1/academics/sections",
            headers=ah,
            json={"class_id": cls["id"], "name": "B"},
        )
    ).json()

    st = (
        await client.post(
            "/api/v1/academics/students",
            headers=ah,
            json={
                "admission_no": "OAK-101",
                "full_name": "Riya Sharma",
                "admission_date": "2026-04-05",
                "academic_session_id": sess["id"],
                "section_id": sec_a["id"],
                "roll_number": 1,
            },
        )
    ).json()

    # Edit student + promote to Section B
    upd = await client.patch(
        f"/api/v1/academics/students/{st['id']}",
        headers=ah,
        json={"full_name": "Riya S. Sharma", "status": "active"},
    )
    assert upd.status_code == 200
    assert upd.json()["full_name"] == "Riya S. Sharma"

    prom = await client.post(
        f"/api/v1/academics/students/{st['id']}/enroll",
        headers=ah,
        json={
            "academic_session_id": sess["id"],
            "section_id": sec_b["id"],
            "roll_number": 4,
        },
    )
    assert prom.status_code == 200
    assert prom.json()["section_id"] == sec_b["id"]

    # 360 Profile
    prof = await client.get(f"/api/v1/academics/students/{st['id']}/profile", headers=ah)
    assert prof.status_code == 200
    assert len(prof.json()["enrollments"]) == 1
    assert prof.json()["enrollments"][0]["section_label"] == "Grade 9 - B"

    # CSV Import with 1 valid + 1 invalid row
    imp = await client.post(
        "/api/v1/academics/students/import-csv",
        headers=ah,
        json={
            "csv_text": (
                "admission_no,full_name,admission_date\n"
                "OAK-102,Kabir Verma,2026-04-06\n"
                ",Missing AdmNo,2026-04-06\n"
            ),
            "academic_session_id": sess["id"],
            "section_id": sec_a["id"],
        },
    )
    assert imp.status_code == 200
    assert imp.json()["created_count"] == 1
    assert imp.json()["error_count"] == 1

    # Live School Dashboard
    dash = await client.get("/api/v1/school/dashboard", headers=ah)
    assert dash.status_code == 200
    assert dash.json()["counts"]["students"] == 2

    # Daily classroom checks (locked to current date & immutable after submission)
    att = await client.post(
        "/api/v1/attendance/students/mark",
        headers=ah,
        json={
            "academic_session_id": sess["id"],
            "section_id": sec_b["id"],
            "entries": [
                {
                    "student_id": st["id"],
                    "status": "present",
                    "homework_completed": True,
                    "book_completed": False,
                    "uniform_proper": False,
                    "uniform_remark": "Missing school tie",
                }
            ],
        },
    )
    assert att.status_code == 200, att.text
    rec = att.json()[0]
    assert rec["homework_completed"] is True
    assert rec["book_completed"] is False
    assert rec["uniform_proper"] is False
    assert rec["uniform_remark"] == "Missing school tie"

    # Attempting to modify submitted attendance returns 409 Conflict
    att_dup = await client.post(
        "/api/v1/attendance/students/mark",
        headers=ah,
        json={
            "academic_session_id": sess["id"],
            "section_id": sec_b["id"],
            "entries": [{"student_id": st["id"], "status": "absent"}],
        },
    )
    assert att_dup.status_code == 409

    summary = await client.get(f"/api/v1/attendance/students/{st['id']}", headers=ah)
    assert summary.status_code == 200
    assert summary.json()["records"][0]["uniform_remark"] == "Missing school tie"

    # Default exam categories: unit_test, weekly_test, term_1_exam, term_2_exam
    atypes = await client.get("/api/v1/examinations/assessment-types", headers=ah)
    assert atypes.status_code == 200
    codes = {t["code"] for t in atypes.json()}
    assert {"unit_test", "weekly_test", "term_1_exam", "term_2_exam"} <= codes
