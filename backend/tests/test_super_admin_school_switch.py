"""Verify Super Admin can switch active school via X-School-Id across endpoints."""

from __future__ import annotations

import uuid

import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
async def test_super_admin_switches_schools_with_header(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    sa = await client.post(
        "/api/v1/auth/login",
        json={"email": "superadmin@scholaos.edu", "password": "SuperPass#2026!"},
    )
    assert sa.status_code == 200, sa.text
    sa_h = {"Authorization": f"Bearer {sa.json()['access_token']}"}

    suffix = uuid.uuid4().hex[:6]
    slug_a = f"sa-a-{suffix}"
    slug_b = f"sa-b-{suffix}"

    res_a = await client.post(
        "/api/v1/platform/schools",
        headers=sa_h,
        json={"name": f"Alpha Academy {suffix}", "slug": slug_a, "code": f"AA{suffix[:4].upper()}"},
    )
    assert res_a.status_code == 201, res_a.text
    school_a = res_a.json()

    res_b = await client.post(
        "/api/v1/platform/schools",
        headers=sa_h,
        json={"name": f"Beta Academy {suffix}", "slug": slug_b, "code": f"BA{suffix[:4].upper()}"},
    )
    assert res_b.status_code == 201, res_b.text
    school_b = res_b.json()

    me_a = await client.get(
        "/api/v1/auth/me",
        headers={**sa_h, "X-School-Id": school_a["id"]},
    )
    assert me_a.status_code == 200, me_a.text
    assert me_a.json()["school"]["id"] == school_a["id"]
    assert me_a.json()["school"]["name"] == school_a["name"]

    me_b = await client.get(
        "/api/v1/auth/me",
        headers={**sa_h, "X-School-Id": school_b["id"]},
    )
    assert me_b.status_code == 200, me_b.text
    assert me_b.json()["school"]["id"] == school_b["id"]
    assert me_b.json()["school"]["name"] == school_b["name"]

    schools_list = await client.get(
        "/api/v1/platform/schools",
        headers={**sa_h, "X-School-Id": school_b["id"]},
    )
    assert schools_list.status_code == 200, schools_list.text
    ids = {s["id"] for s in schools_list.json()["items"]}
    assert school_a["id"] in ids
    assert school_b["id"] in ids
