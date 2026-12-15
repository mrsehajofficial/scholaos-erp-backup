from __future__ import annotations

from datetime import date

import pytest
from httpx import AsyncClient


async def _login(
    client: AsyncClient, *, email: str, password: str, school_slug: str | None = None
) -> dict:
    res = await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password, "school_slug": school_slug},
    )
    assert res.status_code == 200, res.text
    return res.json()


@pytest.mark.asyncio
async def test_teacher_make_remove_admin_and_superadmin_stealth(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    # 1. Super Admin can sign in via single standard login (with or without school_slug)
    sa_auth_no_slug = await _login(
        client, email="superadmin@scholaos.edu", password="SuperPass#2026!", school_slug=None
    )
    assert sa_auth_no_slug["user"]["primary_role"] == "super_admin"
    assert sa_auth_no_slug["user"]["is_platform_admin"] is True

    sa_auth_with_slug = await _login(
        client,
        email="superadmin@scholaos.edu",
        password="SuperPass#2026!",
        school_slug=seeded_tenants["active_school_slug"],
    )
    assert sa_auth_with_slug["user"]["primary_role"] == "super_admin"
    sa_headers = {"Authorization": f"Bearer {sa_auth_with_slug['access_token']}"}

    # Provision a dedicated school with an initial School Admin
    school_res = await client.post(
        "/api/v1/platform/schools",
        headers=sa_headers,
        json={
            "name": "Cosmonaut International School",
            "slug": "cosmonaut-stealth",
            "code": "CIS-ST",
            "currency_code": "INR",
            "timezone": "Asia/Kolkata",
            "initial_admin": {
                "full_name": "Sehaj Varma",
                "email": "sehaj@cosmonaut.edu",
                "password": "AdminPass#2026!",
            },
        },
    )
    assert school_res.status_code == 201, school_res.text

    # Re-login Super Admin so single-school fallback or school context works cleanly
    admin_auth = await _login(
        client,
        email="sehaj@cosmonaut.edu",
        password="AdminPass#2026!",
        school_slug="cosmonaut-stealth",
    )
    admin_headers = {"Authorization": f"Bearer {admin_auth['access_token']}"}
    admin_user_id = admin_auth["user"]["id"]

    # Create a Principal and a Teacher in this school
    prin_create = await client.post(
        "/api/v1/users",
        headers=admin_headers,
        json={
            "full_name": "School Principal",
            "email": "principal@cosmonaut.edu",
            "password": "PrincipalPass#2026!",
            "role_slug": "principal",
        },
    )
    assert prin_create.status_code == 201, prin_create.text

    staff_create = await client.post(
        "/api/v1/academics/staff",
        headers=admin_headers,
        json={
            "employee_code": "TCH-101",
            "full_name": "Harjot Kaur",
            "email": "harjot@cosmonaut.edu",
            "password": "TeacherPass#2026!",
            "department": "Academics",
            "designation": "TGT Teacher",
            "joining_date": date.today().isoformat(),
            "is_teacher": True,
            "qualification": "M.Sc B.Ed",
            "specialization": "Science",
        },
    )
    assert staff_create.status_code == 201, staff_create.text
    staff_item = staff_create.json()
    staff_id = staff_item["id"]
    teacher_user_id = staff_item["user_id"]
    assert staff_item["is_admin"] is False
    assert staff_item["teacher_id"] is not None

    # 2. Unauthorized roles (Teacher & Principal) CANNOT grant or revoke Admin access
    teacher_auth = await _login(
        client,
        email="harjot@cosmonaut.edu",
        password="TeacherPass#2026!",
        school_slug="cosmonaut-stealth",
    )
    teacher_headers = {"Authorization": f"Bearer {teacher_auth['access_token']}"}

    prin_auth = await _login(
        client,
        email="principal@cosmonaut.edu",
        password="PrincipalPass#2026!",
        school_slug="cosmonaut-stealth",
    )
    prin_headers = {"Authorization": f"Bearer {prin_auth['access_token']}"}

    for unauth_hdrs in (teacher_headers, prin_headers):
        r1 = await client.post(
            f"/api/v1/academics/staff/{staff_id}/admin-access",
            headers=unauth_hdrs,
            json={"make_admin": True},
        )
        assert r1.status_code == 403
        assert "super admin" not in r1.text.lower()

        r2 = await client.post(
            f"/api/v1/users/{teacher_user_id}/admin-role",
            headers=unauth_hdrs,
            json={"make_admin": True},
        )
        assert r2.status_code == 403
        assert "super admin" not in r2.text.lower()

    # 3. School Admin CANNOT remove their own Admin privilege
    self_demote = await client.post(
        f"/api/v1/users/{admin_user_id}/admin-role",
        headers=admin_headers,
        json={"make_admin": False},
    )
    assert self_demote.status_code == 400

    # 4. School Admin promotes Teacher -> Make Admin
    promote_res = await client.post(
        f"/api/v1/academics/staff/{staff_id}/admin-access",
        headers=admin_headers,
        json={"make_admin": True},
    )
    assert promote_res.status_code == 200, promote_res.text
    promoted_staff = promote_res.json()
    assert promoted_staff["is_admin"] is True
    assert promoted_staff["primary_role"] == "school_admin"

    # Staff listing reflects is_admin == True and preserves teacher_id
    staff_list_res = await client.get("/api/v1/academics/staff", headers=admin_headers)
    assert staff_list_res.status_code == 200
    matched = [s for s in staff_list_res.json() if s["id"] == staff_id]
    assert len(matched) == 1
    assert matched[0]["is_admin"] is True
    assert matched[0]["teacher_id"] is not None

    # Promoted teacher logs in and now has school_admin primary_role
    promoted_login = await _login(
        client,
        email="harjot@cosmonaut.edu",
        password="TeacherPass#2026!",
        school_slug="cosmonaut-stealth",
    )
    assert promoted_login["user"]["primary_role"] == "school_admin"
    promoted_headers = {"Authorization": f"Bearer {promoted_login['access_token']}"}

    # 5. School Admin removes Admin privilege -> Remove Admin (restores teacher & revokes session)
    demote_res = await client.post(
        f"/api/v1/academics/staff/{staff_id}/admin-access",
        headers=admin_headers,
        json={"make_admin": False},
    )
    assert demote_res.status_code == 200, demote_res.text
    demoted_staff = demote_res.json()
    assert demoted_staff["is_admin"] is False
    assert demoted_staff["primary_role"] == "teacher"

    staff_list_after = await client.get("/api/v1/academics/staff", headers=admin_headers)
    matched_after = [s for s in staff_list_after.json() if s["id"] == staff_id]
    assert len(matched_after) == 1
    assert matched_after[0]["is_admin"] is False
    assert matched_after[0]["teacher_id"] is not None

    # Old admin session of demoted teacher is immediately invalidated
    me_after_demote = await client.get("/api/v1/auth/me", headers=promoted_headers)
    assert me_after_demote.status_code == 401

    # Re-login succeeds as standard Teacher
    restored_login = await _login(
        client,
        email="harjot@cosmonaut.edu",
        password="TeacherPass#2026!",
        school_slug="cosmonaut-stealth",
    )
    assert restored_login["user"]["primary_role"] == "teacher"

    # 6. Complete Super Admin Stealth Checks
    # Trigger a Super Admin forensic action and check that non-Super-Admins see zero trace
    sa_forensics = await client.get("/api/v1/audit/forensics/overview", headers=sa_headers)
    assert sa_forensics.status_code == 200

    # Non-Super-Admin hitting Super Admin endpoints gets generic 403 with NO mention of Super Admin
    for ep in ("/api/v1/audit/forensics/overview", "/api/v1/platform/schools"):
        forbidden_res = await client.get(ep, headers=admin_headers)
        assert forbidden_res.status_code == 403
        lower_body = forbidden_res.text.lower()
        assert "super admin" not in lower_body
        assert "super_admin" not in lower_body
        assert "platform admin" not in lower_body

    # Users directory hides Super Admin completely
    users_res = await client.get("/api/v1/users", headers=admin_headers)
    assert users_res.status_code == 200
    for u in users_res.json()["items"]:
        assert u["primary_role"] != "super_admin"
        assert "super_admin" not in u["roles"]

    # Attempting to provision a super_admin user returns generic error without revealing Super Admin
    bad_role_res = await client.post(
        "/api/v1/users",
        headers=admin_headers,
        json={
            "full_name": "Fake Super",
            "email": "fakesuper@cosmonaut.edu",
            "password": "StrongPass#2026!",
            "role_slug": "super_admin",
        },
    )
    assert bad_role_res.status_code in (400, 403, 404)
    assert "super admin" not in bad_role_res.text.lower()

    # Roles & Permissions catalog hide super_admin and platform.* from School Admin
    roles_res = await client.get("/api/v1/rbac/roles", headers=admin_headers)
    assert roles_res.status_code == 200
    assert all(r["slug"] != "super_admin" for r in roles_res.json())

    perms_res = await client.get("/api/v1/rbac/permissions", headers=admin_headers)
    assert perms_res.status_code == 200
    for p in perms_res.json():
        assert p["domain"] != "platform"
        assert not p["code"].startswith("platform.")

    # Meanwhile Super Admin itself CAN see platform.* permissions
    sa_perms_res = await client.get("/api/v1/rbac/permissions", headers=sa_headers)
    assert sa_perms_res.status_code == 200
    assert any(p["code"].startswith("platform.") for p in sa_perms_res.json())

    # Audit trail hides Super Admin actions from School Admin
    audit_res = await client.get("/api/v1/audit", headers=admin_headers)
    assert audit_res.status_code == 200
    for item in audit_res.json()["items"]:
        assert item.get("actor_role") != "super_admin"
        assert not str(item.get("action", "")).startswith("superadmin.")
