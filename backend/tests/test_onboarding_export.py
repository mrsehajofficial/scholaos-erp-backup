"""Onboarding checklist progress and the always-available full data export."""

from __future__ import annotations

import io
import zipfile

import pytest
from httpx import AsyncClient


async def _login(client: AsyncClient, email: str, pw: str, slug: str | None = None):
    r = await client.post(
        "/api/v1/auth/login", json={"email": email, "password": pw, "school_slug": slug}
    )
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


async def _school(client: AsyncClient, sa: dict[str, str], slug: str) -> dict[str, str]:
    r = await client.post(
        "/api/v1/platform/schools",
        headers=sa,
        json={
            "name": f"{slug} School",
            "slug": slug,
            "code": slug.upper()[:10],
            "initial_admin": {
                "full_name": "Admin",
                "email": f"admin@{slug}.edu",
                "password": "OnbPass!2026x",
            },
        },
    )
    assert r.status_code == 201, r.text
    return {
        "id": r.json()["id"],
        "h": await _login(client, f"admin@{slug}.edu", "OnbPass!2026x", slug),
    }


@pytest.mark.asyncio
async def test_onboarding_progress_and_export_even_when_suspended(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    sa = await _login(client, "superadmin@scholaos.edu", "SuperPass#2026!")
    a = await _school(client, sa, "onbalpha")
    b = await _school(client, sa, "onbbeta")

    empty = (await client.get("/api/v1/school/onboarding", headers=a["h"])).json()
    assert empty["completed"] == 0 and empty["total"] == 8 and empty["next_step"] == "profile"

    # Do the first steps for school A
    await client.put(
        "/api/v1/school/branding",
        headers=a["h"],
        json={"address": "1 Main Road", "phone": "99999 00000"},
    )
    sess = await client.post(
        "/api/v1/academics/sessions",
        headers=a["h"],
        json={
            "name": "2026-27",
            "start_date": "2026-04-01",
            "end_date": "2027-03-31",
            "is_active": True,
        },
    )
    assert sess.status_code == 201, sess.text
    cls = (
        await client.post(
            "/api/v1/academics/classes", headers=a["h"], json={"name": "5th", "numeric_order": 5}
        )
    ).json()
    await client.post(
        "/api/v1/academics/sections",
        headers=a["h"],
        json={"class_id": cls["id"], "name": "A", "capacity": 40},
    )
    stu = await client.post(
        "/api/v1/academics/students",
        headers=a["h"],
        json={"admission_no": "ONB-1", "full_name": "Alpha Pupil", "admission_date": "2026-04-01"},
    )
    assert stu.status_code == 201, stu.text
    # School B has its own pupil that must never appear in A's export
    await client.post(
        "/api/v1/academics/students",
        headers=b["h"],
        json={
            "admission_no": "ONB-9",
            "full_name": "Beta Secret Pupil",
            "admission_date": "2026-04-01",
        },
    )

    prog = (await client.get("/api/v1/school/onboarding", headers=a["h"])).json()
    done = {s["id"] for s in prog["steps"] if s["done"]}
    assert {"profile", "session", "classes", "students"} <= done
    assert prog["percent"] == 50 and prog["next_step"] == "fees"

    # Export works, contains only this school's records
    exp = await client.get("/api/v1/school/export", headers=a["h"])
    assert exp.status_code == 200
    assert exp.headers["content-type"] == "application/zip"
    zf = zipfile.ZipFile(io.BytesIO(exp.content))
    assert {
        "students.csv",
        "staff.csv",
        "fee_invoices.csv",
        "fee_payments.csv",
        "school.json",
    } <= set(zf.namelist())
    students_csv = zf.read("students.csv").decode("utf-8-sig")
    assert "Alpha Pupil" in students_csv and "Beta Secret Pupil" not in students_csv

    # Exit guarantee: a suspended school can still download its data
    await client.put(
        f"/api/v1/platform/billing/schools/{a['id']}/subscription",
        headers=sa,
        json={"status": "suspended"},
    )
    assert (await client.get("/api/v1/academics/students", headers=a["h"])).status_code == 402
    assert (await client.get("/api/v1/school/export", headers=a["h"])).status_code == 200
