from __future__ import annotations

import pytest
from httpx import AsyncClient

from app.core.database import get_session_factory, set_tenant_context
from app.core.security import hash_password
from app.modules.auth.models import User


async def _login(
    client: AsyncClient, email: str, password: str, school_slug: str | None = None
) -> dict:
    payload = {"email": email, "password": password}
    if school_slug is not None:
        payload["school_slug"] = school_slug
    r = await client.post("/api/v1/auth/login", json=payload)
    assert r.status_code == 200, r.text
    return r.json()


@pytest.mark.asyncio
async def test_designations_profile_fields_bulk_staff_and_performance_explorer(
    client: AsyncClient, clean_state: None
) -> None:
    async with get_session_factory()() as db:
        await set_tenant_context(db, school_id=None, is_platform_admin=True)
        sa = User(
            school_id=None,
            email="sa@redesign.edu",
            password_hash=hash_password("SuperPass#2026!"),
            full_name="SA",
            primary_role="super_admin",
            is_platform_admin=True,
            is_active=True,
        )
        db.add(sa)
        await db.commit()

    sa_tok = (await _login(client, "sa@redesign.edu", "SuperPass#2026!"))["access_token"]
    r_sch = await client.post(
        "/api/v1/platform/schools",
        headers={"Authorization": f"Bearer {sa_tok}"},
        json={
            "name": "Cosmonaut International School",
            "slug": "cosmonaut-redesign",
            "code": "CIS-01",
            "initial_admin": {
                "full_name": "School Admin",
                "email": "admin@cosmonaut.edu",
                "password": "AdminPass#2026!",
            },
        },
    )
    assert r_sch.status_code == 201

    admin_tok = (await _login(client, "admin@cosmonaut.edu", "AdminPass#2026!"))["access_token"]
    ah = {"Authorization": f"Bearer {admin_tok}"}

    # 1. Designations auto-seed + create + delete guard
    des_list = await client.get("/api/v1/academics/designations", headers=ah)
    assert des_list.status_code == 200
    des_names = {d["name"] for d in des_list.json()}
    assert {"PGT Teacher", "PRT Teacher", "TGT Teacher", "Clerk"} <= des_names

    prt = next(d for d in des_list.json() if d["name"] == "PRT Teacher")
    new_des = await client.post(
        "/api/v1/academics/designations",
        headers=ah,
        json={"name": "Lab Assistant", "category": "non_teacher"},
    )
    assert new_des.status_code == 201
    lab_id = new_des.json()["id"]

    # 2. Custom Profile Field creation + rename preservation
    pf = await client.post(
        "/api/v1/academics/profile-fields",
        headers=ah,
        json={
            "entity_type": "teacher",
            "label": "Experience",
            "field_type": "text",
            "is_required": False,
        },
    )
    assert pf.status_code == 201
    pf_id = pf.json()["id"]
    pf_key = pf.json()["field_key"]

    # Create teacher staff bound to PRT Teacher & custom field
    t_staff = await client.post(
        "/api/v1/academics/staff",
        headers=ah,
        json={
            "email": "gurpreet@cosmonaut.edu",
            "password": "TeacherPass#2026!",
            "employee_code": "EMP-101",
            "full_name": "Gurpreet Kaur",
            "department": "Academics",
            "designation_id": prt["id"],
            "phone": "8930170866",
            "gender": "Female",
            "state": "Haryana",
            "city": "Sirsa",
            "address": "Huda sector 20",
            "category": "General",
            "financial_status": "APL",
            "joining_date": "2026-04-01",
            "is_teacher": True,
            "qualification": "BA",
            "custom_fields": {pf_key: "5 Years"},
        },
    )
    assert t_staff.status_code == 201
    assert t_staff.json()["designation"] == "PRT Teacher"

    # Cannot delete PRT Teacher while Gurpreet is active
    del_prt = await client.delete(f"/api/v1/academics/designations/{prt['id']}", headers=ah)
    assert del_prt.status_code == 409

    # Can delete unused Lab Assistant designation
    del_lab = await client.delete(f"/api/v1/academics/designations/{lab_id}", headers=ah)
    assert del_lab.status_code == 204

    # Rename field label -> value preserved
    upd_pf = await client.patch(
        f"/api/v1/academics/profile-fields/{pf_id}",
        headers=ah,
        json={"label": "Teaching Experience"},
    )
    assert upd_pf.status_code == 200
    assert upd_pf.json()["label"] == "Teaching Experience"

    # Teacher views own profile -> sees designation name + preserved custom field value
    t_tok = (await _login(client, "gurpreet@cosmonaut.edu", "TeacherPass#2026!"))["access_token"]
    th = {"Authorization": f"Bearer {t_tok}"}
    my_prof = await client.get("/api/v1/academics/me/profile", headers=th)
    assert my_prof.status_code == 200
    assert my_prof.json()["staff"]["designation"] == "PRT Teacher"
    assert my_prof.json()["custom_fields"][0]["label"] == "Teaching Experience"
    assert my_prof.json()["custom_fields"][0]["value"] == "5 Years"

    # 3. Bulk Staff CSV Import with duplicate detection
    imp = await client.post(
        "/api/v1/academics/staff/import-csv",
        headers=ah,
        json={
            "csv_text": (
                "employee_code,full_name,department,designation,joining_date\n"
                "EMP-102,Rohan Mehta,Admin,Clerk,2026-04-02\n"
                "EMP-101,Duplicate Emp,Academics,PRT Teacher,2026-04-02\n"
                ",Missing Code,Admin,Clerk,2026-04-02\n"
            ),
            "dry_run": False,
        },
    )
    assert imp.status_code == 200
    assert imp.json()["created_count"] == 1
    assert imp.json()["error_count"] == 2

    # 4. Enriched Admin Dashboard
    dash = await client.get("/api/v1/school/dashboard", headers=ah)
    assert dash.status_code == 200
    assert dash.json()["counts"]["staff"] == 2
    assert "non_teaching_staff" in dash.json()["counts"]
    assert "class_distribution" in dash.json()

    # 5. Performance Explorer category isolation (unit_test vs weekly_test)
    exp_ut = await client.get(
        "/api/v1/analytics/performance/explorer?category=unit_test", headers=th
    )
    assert exp_ut.status_code == 200
    assert exp_ut.json()["category"] == "unit_test"
    assert exp_ut.json()["marked_dates"] == []
