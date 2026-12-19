"""Verify Super Admin is blocked from private school data until School Admin grants consent."""

from __future__ import annotations

import uuid

import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
async def test_super_admin_consent_gated_access_flow(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    sa = await client.post(
        "/api/v1/auth/login",
        json={"email": "superadmin@scholaos.edu", "password": "SuperPass#2026!"},
    )
    assert sa.status_code == 200, sa.text
    sa_h = {"Authorization": f"Bearer {sa.json()['access_token']}"}

    suffix = uuid.uuid4().hex[:6]
    slug = f"priv-{suffix}"
    admin_email = f"admin@{slug}.edu"
    admin_password = "PrivPass!2026x"

    created = await client.post(
        "/api/v1/platform/schools",
        headers=sa_h,
        json={
            "name": f"Privacy School {suffix}",
            "slug": slug,
            "code": f"PR{suffix[:4].upper()}",
            "initial_admin": {
                "full_name": "Privacy Admin",
                "email": admin_email,
                "password": admin_password,
            },
        },
    )
    assert created.status_code == 201, created.text
    school_id = created.json()["id"]
    sa_school_h = {**sa_h, "X-School-Id": school_id}

    # 1. Super Admin can always manage platform routes
    assert (await client.get("/api/v1/platform/schools", headers=sa_school_h)).status_code == 200
    assert (
        await client.get("/api/v1/platform/support-access", headers=sa_school_h)
    ).status_code == 200

    # 2. Super Admin is BLOCKED (403) from private school data without consent
    for blocked_path in (
        "/api/v1/academics/students",
        "/api/v1/notifications",
        "/api/v1/finance/invoices",
    ):
        res = await client.get(blocked_path, headers=sa_school_h)
        assert res.status_code == 403, f"Expected 403 on {blocked_path}, got {res.status_code}"

    # 3. Super Admin requests temporary students_write access
    req = await client.post(
        f"/api/v1/platform/support-access/schools/{school_id}/request",
        headers=sa_h,
        json={
            "scopes": ["students_write"],
            "duration_hours": 12,
            "reason": "Help import new admissions",
        },
    )
    assert req.status_code == 201, req.text
    grant_id = req.json()["id"]
    assert req.json()["status"] == "pending"

    # Still blocked while pending!
    assert (await client.get("/api/v1/academics/students", headers=sa_school_h)).status_code == 403

    # 4. School Admin logs in and approves the request
    adm = await client.post(
        "/api/v1/auth/login",
        json={"email": admin_email, "password": admin_password, "school_slug": slug},
    )
    assert adm.status_code == 200, adm.text
    adm_h = {"Authorization": f"Bearer {adm.json()['access_token']}"}

    approve = await client.post(
        f"/api/v1/school/support-access/{grant_id}/approve",
        headers=adm_h,
        json={"admin_note": "Approved for student import"},
    )
    assert approve.status_code == 200, approve.text
    assert approve.json()["status"] == "active"

    # 5. Super Admin can now access students (students_write implies students_read)
    assert (await client.get("/api/v1/academics/students", headers=sa_school_h)).status_code == 200

    # Fees and Notifications remain strictly BLOCKED (403)!
    assert (await client.get("/api/v1/finance/invoices", headers=sa_school_h)).status_code == 403
    assert (await client.get("/api/v1/notifications", headers=sa_school_h)).status_code == 403

    # 6. School Admin revokes access -> Super Admin is blocked IMMEDIATELY
    rev = await client.post(
        f"/api/v1/school/support-access/{grant_id}/revoke",
        headers=adm_h,
        json={"note": "Done importing"},
    )
    assert rev.status_code == 200, rev.text
    assert rev.json()["status"] == "revoked"
    assert (await client.get("/api/v1/academics/students", headers=sa_school_h)).status_code == 403
