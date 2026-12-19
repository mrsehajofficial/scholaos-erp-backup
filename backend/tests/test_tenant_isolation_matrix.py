"""Tenant isolation matrix: one school's admin must never see or change another school's data.

Creates two schools with real records, then sweeps EVERY GET route of the API as school A's admin
(without parameters, and with each of school B's IDs substituted into path parameters). Any
response that contains one of school B's IDs or marker strings is a data leak. Finally it fires
every DELETE route at school B's IDs and proves school B's data is still intact.
"""

from __future__ import annotations

import re
from typing import Any

import pytest
from httpx import AsyncClient

from app.main import create_app

MARK_STUDENT = "ZZB Marker Student"
MARK_ADM = "ZZB-ADM-0001"
MARK_COMPLAINT = "ZZB-secret-complaint-text"

SKIP_PATH_PARTS = ("/auth/school-info", "/auth/logout", "/stream", "/download", "/export")


async def _login(client: AsyncClient, email: str, password: str, slug: str) -> dict[str, str]:
    r = await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password, "school_slug": slug},
    )
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


async def _make_school(client: AsyncClient, sa_h: dict[str, str], slug: str) -> dict[str, Any]:
    r = await client.post(
        "/api/v1/platform/schools",
        headers=sa_h,
        json={
            "name": f"{slug.title()} School",
            "slug": slug,
            "code": slug.upper()[:10],
            "initial_admin": {
                "full_name": f"{slug} Admin",
                "email": f"admin@{slug}.edu",
                "password": "IsoPass!2026x",
            },
        },
    )
    assert r.status_code == 201, r.text
    return r.json()


def _resolve_param_values(schema: dict[str, Any], foreign_ids: list[str]) -> list[str]:
    if schema.get("format") == "uuid":
        return foreign_ids
    return ["x"] if schema.get("type") != "integer" else ["1"]


def _routes(method: str) -> list[tuple[str, dict[str, Any]]]:
    spec = create_app().openapi()
    out = []
    for path, ops in spec["paths"].items():
        if any(part in path for part in SKIP_PATH_PARTS):
            continue
        op = ops.get(method)
        if op is None:
            continue
        params = op.get("parameters", [])
        # skip routes that need a mandatory query string we cannot guess
        if any(p["in"] == "query" and p.get("required") for p in params):
            continue
        out.append((path, op))
    return out


def _expand(path: str, op: dict[str, Any], foreign_ids: list[str]) -> list[str]:
    names = re.findall(r"{([^}]+)}", path)
    if not names:
        return [path]
    schemas = {
        p["name"]: p.get("schema", {}) for p in op.get("parameters", []) if p["in"] == "path"
    }
    urls = [path]
    for name in names:
        vals = _resolve_param_values(schemas.get(name, {}), foreign_ids)
        urls = [u.replace("{" + name + "}", v) for u in urls for v in vals]
    return urls[:60]  # cap the combinations per route


@pytest.mark.asyncio
async def test_school_a_can_never_read_or_delete_school_b_data(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    sa = await client.post(
        "/api/v1/auth/login",
        json={"email": "superadmin@scholaos.edu", "password": "SuperPass#2026!"},
    )
    sa_h = {"Authorization": f"Bearer {sa.json()['access_token']}"}
    school_a = await _make_school(client, sa_h, "isoalpha")
    school_b = await _make_school(client, sa_h, "isobeta")
    a_h = await _login(client, "admin@isoalpha.edu", "IsoPass!2026x", "isoalpha")
    b_h = await _login(client, "admin@isobeta.edu", "IsoPass!2026x", "isobeta")

    # ---- School B gets real records of many kinds -------------------------------------------
    sess = (
        await client.post(
            "/api/v1/academics/sessions",
            headers=b_h,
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
            headers=b_h,
            json={"name": "ZZB-Class", "numeric_order": 3},
        )
    ).json()
    sec = (
        await client.post(
            "/api/v1/academics/sections",
            headers=b_h,
            json={"class_id": cls["id"], "name": "ZZB-Sec", "capacity": 30},
        )
    ).json()
    stu = (
        await client.post(
            "/api/v1/academics/students",
            headers=b_h,
            json={
                "admission_no": MARK_ADM,
                "full_name": MARK_STUDENT,
                "admission_date": "2026-04-01",
            },
        )
    ).json()
    pay = await client.post(
        "/api/v1/finance/quick-collect",
        headers=b_h,
        json={
            "student_id": stu["id"],
            "academic_session_id": sess["id"],
            "fee_type": "random",
            "amount": "4321.00",
            "description": "ZZB fee",
            "payment_method": "cash",
        },
    )
    assert pay.status_code == 201, pay.text
    pay_id = (await client.get("/api/v1/finance/payments", headers=b_h)).json()[0]["id"]
    inv_id = (await client.get("/api/v1/finance/invoices", headers=b_h)).json()[0]["id"]
    comp = await client.post(
        "/api/v1/register/complaints",
        headers=b_h,
        json={"student_id": stu["id"], "complaint_details": MARK_COMPLAINT},
    )
    assert comp.status_code == 201, comp.text

    foreign_ids = [
        school_b["id"],
        sess["id"],
        cls["id"],
        sec["id"],
        stu["id"],
        pay_id,
        inv_id,
        comp.json()["id"],
    ]
    markers = [
        *foreign_ids,
        MARK_STUDENT,
        MARK_ADM,
        MARK_COMPLAINT,
        "Isobeta School",
        "isobeta",
        "ZZB-Class",
        "ZZB-Sec",
        "ZZB fee",
        "4321.00",
    ]
    assert school_a["id"] not in foreign_ids

    # Sanity: markers are visible to B itself, so a leak could actually be detected
    own = await client.get("/api/v1/academics/students", headers=b_h)
    assert MARK_STUDENT in own.text

    # ---- 1. GET sweep as school A --------------------------------------------------------------
    leaks: list[str] = []
    checked = 0
    for path, op in _routes("get"):
        for url in _expand(path, op, foreign_ids):
            res = await client.get(url, headers=a_h)
            checked += 1
            if res.status_code == 200:
                # An endpoint merely echoing back the ID we asked for (with empty results) is not
                # a leak; any other ID, name or amount belonging to school B is.
                body = res.text
                for fid in foreign_ids:
                    if fid in url:
                        body = body.replace(fid, "")
                hit = [m for m in markers if m in body]
                if hit:
                    leaks.append(f"GET {url} leaked {hit}")
    assert checked > 100, f"sweep looked too small ({checked} requests)"
    assert not leaks, "\n".join(leaks)

    # ---- 2. DELETE sweep as school A: nothing of B may disappear -------------------------------
    for path, op in _routes("delete"):
        for url in _expand(path, op, foreign_ids):
            await client.delete(url, headers=a_h)

    after = await client.get("/api/v1/academics/students", headers=b_h)
    assert MARK_STUDENT in after.text
    assert (await client.get("/api/v1/finance/payments", headers=b_h)).text.count("4321.00") >= 1
    assert MARK_COMPLAINT in (await client.get("/api/v1/register/complaints", headers=b_h)).text

    # ---- 3. Direct object access by A with B's IDs is refused ----------------------------------
    for url in (
        f"/api/v1/register/complaints/{comp.json()['id']}",
        f"/api/v1/academics/students/{stu['id']}/profile",
    ):
        res = await client.get(url, headers=a_h)
        assert res.status_code in (403, 404), (url, res.status_code, res.text[:200])
