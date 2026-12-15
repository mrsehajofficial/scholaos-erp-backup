from __future__ import annotations

import pytest
from httpx import AsyncClient


async def _login(client: AsyncClient, email: str, pw: str, slug: str | None = None) -> str:
    r = await client.post(
        "/api/v1/auth/login", json={"email": email, "password": pw, "school_slug": slug}
    )
    assert r.status_code == 200, r.text
    return str(r.json()["access_token"])


def _h(t: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {t}"}


@pytest.mark.asyncio
async def test_announcement_audience_unread_and_withdraw(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    sa = await _login(client, "superadmin@scholaos.edu", "SuperPass#2026!")
    r = await client.post(
        "/api/v1/platform/schools",
        headers=_h(sa),
        json={
            "name": "Notif School",
            "slug": "notif-school",
            "code": "NS01",
            "initial_admin": {
                "full_name": "N Admin",
                "email": "admin@notif.edu",
                "password": "Pass!12345",
            },
        },
    )
    assert r.status_code == 201, r.text
    adm = await _login(client, "admin@notif.edu", "Pass!12345", "notif-school")

    for email, role in [("ct@notif.edu", "class_teacher"), ("t@notif.edu", "teacher")]:
        u = await client.post(
            "/api/v1/users",
            headers=_h(adm),
            json={"full_name": email, "email": email, "password": "Pass!12345", "role_slug": role},
        )
        assert u.status_code == 201, u.text
    ct = await _login(client, "ct@notif.edu", "Pass!12345", "notif-school")

    # "teacher" audience must include class teachers; "all" sent as null works.
    a1 = await client.post(
        "/api/v1/notifications/announcements",
        headers=_h(adm),
        json={"title": "Sports Day", "body": "Friday", "target_role": "teacher"},
    )
    assert a1.status_code == 201, a1.text
    assert a1.json()["notified_users"] == 2
    a2 = await client.post(
        "/api/v1/notifications/announcements",
        headers=_h(adm),
        json={"title": "Holiday", "body": "Monday off", "target_role": None},
    )
    assert a2.status_code == 201, a2.text
    assert a2.json()["notified_users"] == 2  # sender excluded

    s = (await client.get("/api/v1/notifications/unread-count", headers=_h(ct))).json()
    assert s["unread"] == 2
    assert s["latest_title"] == "Holiday"

    inbox = (await client.get("/api/v1/notifications", headers=_h(ct))).json()
    nid = inbox[0]["id"]
    one = await client.get(f"/api/v1/notifications/{nid}", headers=_h(ct))
    assert one.status_code == 200 and one.json()["title"] == inbox[0]["title"]
    other = await client.get(f"/api/v1/notifications/{nid}", headers=_h(adm))
    assert other.status_code == 404

    rd = await client.post(f"/api/v1/notifications/{nid}/read", headers=_h(ct))
    assert rd.status_code == 200 and rd.json()["is_read"] is True
    unrd = await client.post(f"/api/v1/notifications/{nid}/unread", headers=_h(ct))
    assert unrd.status_code == 200 and unrd.json()["is_read"] is False

    assert (await client.get("/api/v1/notifications/unread-count", headers=_h(adm))).json()[
        "unread"
    ] == 0

    bad = await client.post(
        "/api/v1/notifications/announcements",
        headers=_h(adm),
        json={"title": "X x x", "body": "y y y", "target_role": "aliens"},
    )
    assert bad.status_code == 422

    sent = (await client.get("/api/v1/notifications/announcements", headers=_h(adm))).json()
    assert [x["audience_label"] for x in sent] == ["Everyone", "Teachers"]
    assert (
        await client.get("/api/v1/notifications/announcements", headers=_h(ct))
    ).status_code == 403

    w = await client.delete(
        f"/api/v1/notifications/announcements/{a1.json()['id']}", headers=_h(adm)
    )
    assert w.status_code == 200
    assert w.json()["removed_notifications"] == 2
    assert (await client.get("/api/v1/notifications/unread-count", headers=_h(ct))).json()[
        "unread"
    ] == 1

    m = await client.post("/api/v1/notifications/read-all", headers=_h(ct))
    assert m.json()["marked"] == 1
    assert (await client.get("/api/v1/notifications/unread-count", headers=_h(ct))).json()[
        "unread"
    ] == 0
