"""Multi-school sign-in (no school code needed when unambiguous) and per-school branding."""

from __future__ import annotations

import pytest
from httpx import AsyncClient

PNG = (
    "data:image/png;base64,"
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="  # noqa: E501
)


async def _login_raw(client: AsyncClient, email: str, password: str, slug: str | None = None):
    return await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password, "school_slug": slug},
    )


async def _make_school(
    client: AsyncClient, sa_headers: dict[str, str], slug: str, admin: str, pw: str
):
    r = await client.post(
        "/api/v1/platform/schools",
        headers=sa_headers,
        json={
            "name": f"{slug.title()} School",
            "slug": slug,
            "code": slug.upper()[:10],
            "initial_admin": {"full_name": f"{slug} Admin", "email": admin, "password": pw},
        },
    )
    assert r.status_code == 201, r.text
    return r.json()


@pytest.mark.asyncio
async def test_login_without_school_code_with_many_schools_and_branding(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    sa = await _login_raw(client, "superadmin@scholaos.edu", "SuperPass#2026!")
    assert sa.status_code == 200, sa.text
    sa_h = {"Authorization": f"Bearer {sa.json()['access_token']}"}

    await _make_school(client, sa_h, "greenvalley", "head@greenvalley.edu", "GreenPass!2026")
    await _make_school(client, sa_h, "sunrise", "head@sunrise.edu", "SunrisePass!2026")
    # The same person/e-mail is admin in both schools, with different passwords
    await _make_school(client, sa_h, "alpha", "shared@mail.com", "AlphaPass!2026")
    await _make_school(client, sa_h, "beta", "shared@mail.com", "BetaPass!2026")
    # ...and one more pair where the e-mail AND password are identical
    await _make_school(client, sa_h, "gamma", "twin@mail.com", "SamePass!2026")
    await _make_school(client, sa_h, "delta", "twin@mail.com", "SamePass!2026")

    # 1. Several schools exist, no school code: a unique e-mail still signs in
    ok = await _login_raw(client, "head@greenvalley.edu", "GreenPass!2026")
    assert ok.status_code == 200, ok.text
    assert ok.json()["user"]["school"]["slug"] == "greenvalley"

    # 2. Wrong password is rejected as invalid credentials
    bad = await _login_raw(client, "head@greenvalley.edu", "wrong-password")
    assert bad.status_code == 401

    # 3. Shared e-mail, different passwords: the password picks the school
    a = await _login_raw(client, "shared@mail.com", "AlphaPass!2026")
    assert a.status_code == 200 and a.json()["user"]["school"]["slug"] == "alpha"
    b = await _login_raw(client, "shared@mail.com", "BetaPass!2026")
    assert b.status_code == 200 and b.json()["user"]["school"]["slug"] == "beta"

    # 4. Same e-mail and same password in two schools: school code required, and it works
    amb = await _login_raw(client, "twin@mail.com", "SamePass!2026")
    assert amb.status_code == 409
    assert "school code" in amb.text.lower()
    g = await _login_raw(client, "twin@mail.com", "SamePass!2026", "gamma")
    assert g.status_code == 200 and g.json()["user"]["school"]["slug"] == "gamma"

    # 5. Branding: admin sets school profile + logo; /auth/me and the public page reflect it
    h = {"Authorization": f"Bearer {ok.json()['access_token']}"}
    put = await client.put(
        "/api/v1/school/branding",
        headers=h,
        json={
            "school_name": "Green Valley Public School",
            "tagline": "Learn. Grow. Lead.",
            "address": "12 Park Road, Rohtak",
            "phone": "+91 98765 43210",
            "primary_color": "#0F766E",
            "logo_data_url": PNG,
        },
    )
    assert put.status_code == 200, put.text
    me = (await client.get("/api/v1/auth/me", headers=h)).json()
    assert me["school"]["name"] == "Green Valley Public School"
    assert me["school"]["branding_json"]["address"] == "12 Park Road, Rohtak"
    assert me["school"]["branding_json"]["logo_data_url"] == PNG

    info = await client.get("/api/v1/auth/school-info?slug=greenvalley")
    assert info.status_code == 200
    assert info.json()["name"] == "Green Valley Public School"
    assert info.json()["logo_data_url"] == PNG
    assert (await client.get("/api/v1/auth/school-info?slug=nope-school")).status_code == 404

    # 6. Invalid logo / colour rejected; empty string removes the logo
    bad_logo = await client.put(
        "/api/v1/school/branding", headers=h, json={"logo_data_url": "data:text/html;base64,AAAA"}
    )
    assert bad_logo.status_code == 422
    bad_color = await client.put(
        "/api/v1/school/branding", headers=h, json={"primary_color": "red"}
    )
    assert bad_color.status_code == 422
    rm = await client.put("/api/v1/school/branding", headers=h, json={"logo_data_url": ""})
    assert rm.status_code == 200
    assert "logo_data_url" not in rm.json()["branding_json"]

    # 7. Another school's branding is untouched
    other = await client.get("/api/v1/auth/school-info?slug=sunrise")
    assert other.json()["name"] == "Sunrise School"
    assert other.json()["logo_data_url"] == ""
