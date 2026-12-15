from __future__ import annotations

import pytest
from httpx import AsyncClient


async def _login(
    client: AsyncClient, email: str, password: str, school_slug: str | None = None
) -> str:
    resp = await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password, "school_slug": school_slug},
    )
    assert resp.status_code == 200, resp.text
    return str(resp.json()["access_token"])


def _hdrs(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.asyncio
async def test_phase7_notifications_and_rbac_grounded_ai_assistant(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    sa_tok = await _login(client, "superadmin@scholaos.edu", "SuperPass#2026!")
    for slug, name, code, email in [
        ("ai-alpha", "AI Alpha", "AA01", "admin@aialpha.edu"),
        ("ai-beta", "AI Beta", "AB01", "admin@aibeta.edu"),
    ]:
        r = await client.post(
            "/api/v1/platform/schools",
            headers=_hdrs(sa_tok),
            json={
                "name": name,
                "slug": slug,
                "code": code,
                "initial_admin": {
                    "full_name": f"{name} Admin",
                    "email": email,
                    "password": "Pass!12345",
                },
            },
        )
        assert r.status_code == 201

    a_admin = await _login(client, "admin@aialpha.edu", "Pass!12345", "ai-alpha")
    b_admin = await _login(client, "admin@aibeta.edu", "Pass!12345", "ai-beta")

    pr_u = await client.post(
        "/api/v1/users",
        headers=_hdrs(a_admin),
        json={
            "full_name": "Alpha Principal",
            "email": "pr@aialpha.edu",
            "password": "Pass!12345",
            "role_slug": "principal",
        },
    )
    assert pr_u.status_code == 201
    pr_tok = await _login(client, "pr@aialpha.edu", "Pass!12345", "ai-alpha")

    s1_u = await client.post(
        "/api/v1/users",
        headers=_hdrs(a_admin),
        json={
            "full_name": "Student One",
            "email": "s1@aialpha.edu",
            "password": "Pass!12345",
            "role_slug": "student",
        },
    )
    assert s1_u.status_code == 201
    s1_tok = await _login(client, "s1@aialpha.edu", "Pass!12345", "ai-alpha")

    s2_u = await client.post(
        "/api/v1/users",
        headers=_hdrs(a_admin),
        json={
            "full_name": "Student Two",
            "email": "s2@aialpha.edu",
            "password": "Pass!12345",
            "role_slug": "student",
        },
    )
    assert s2_u.status_code == 201

    st1 = (
        await client.post(
            "/api/v1/academics/students",
            headers=_hdrs(a_admin),
            json={
                "user_id": s1_u.json()["id"],
                "admission_no": "AI-01",
                "full_name": "Student One",
                "admission_date": "2026-04-01",
            },
        )
    ).json()
    st2 = (
        await client.post(
            "/api/v1/academics/students",
            headers=_hdrs(a_admin),
            json={
                "user_id": s2_u.json()["id"],
                "admission_no": "AI-02",
                "full_name": "Student Two",
                "admission_date": "2026-04-01",
            },
        )
    ).json()

    # 1. Announcement -> Notification -> Mark Read -> Preferences -> FCM Token
    ann = await client.post(
        "/api/v1/notifications/announcements",
        headers=_hdrs(a_admin),
        json={
            "title": "Science Fair",
            "body": "Submit projects by Friday.",
            "target_role": "student",
        },
    )
    assert ann.status_code == 201
    assert ann.json()["notified_users"] == 2

    notifs = (await client.get("/api/v1/notifications", headers=_hdrs(s1_tok))).json()
    assert len(notifs) == 1
    assert notifs[0]["is_read"] is False

    rd = await client.post(
        f"/api/v1/notifications/{notifs[0]['id']}/read",
        headers=_hdrs(s1_tok),
    )
    assert rd.status_code == 200
    assert rd.json()["is_read"] is True

    pref = await client.put(
        "/api/v1/notifications/preferences",
        headers=_hdrs(s1_tok),
        json={
            "in_app_enabled": True,
            "push_enabled": True,
            "email_enabled": False,
            "sms_enabled": True,
        },
    )
    assert pref.status_code == 200

    tok = await client.post(
        "/api/v1/notifications/device-tokens",
        headers=_hdrs(s1_tok),
        json={"platform": "android", "fcm_token": "fcm_android_token_123456"},
    )
    assert tok.status_code == 201

    # 2. AI Assistant: Student queries own student_id -> 200
    conv_st = (await client.post("/api/v1/ai/conversations", headers=_hdrs(s1_tok))).json()
    ask_own = await client.post(
        f"/api/v1/ai/conversations/{conv_st['id']}/ask",
        headers=_hdrs(s1_tok),
        json={"prompt": "How am I performing?", "student_id": st1["id"]},
    )
    assert ask_own.status_code == 200, ask_own.text
    assert ask_own.json()["provider"] == "mock"
    assert f"analytics.student:{st1['id']}" in ask_own.json()["verified_sources"]

    # 3. AI RBAC Guard: Student cannot query another student or school finance
    ask_other = await client.post(
        f"/api/v1/ai/conversations/{conv_st['id']}/ask",
        headers=_hdrs(s1_tok),
        json={"prompt": "Show Student Two marks", "student_id": st2["id"]},
    )
    assert ask_other.status_code == 403

    ask_fin_deny = await client.post(
        f"/api/v1/ai/conversations/{conv_st['id']}/ask",
        headers=_hdrs(s1_tok),
        json={"prompt": "Show school revenue", "include_finance": True},
    )
    assert ask_fin_deny.status_code == 403

    # 4. Principal can query finance summary via AI
    conv_pr = (await client.post("/api/v1/ai/conversations", headers=_hdrs(pr_tok))).json()
    ask_fin_ok = await client.post(
        f"/api/v1/ai/conversations/{conv_pr['id']}/ask",
        headers=_hdrs(pr_tok),
        json={"prompt": "Summarize fee collection", "include_finance": True},
    )
    assert ask_fin_ok.status_code == 200
    assert "finance.reconciliation" in ask_fin_ok.json()["verified_sources"]

    # 5. Cross-tenant isolation: School Beta cannot use Alpha's AI conversation
    ask_cross = await client.post(
        f"/api/v1/ai/conversations/{conv_pr['id']}/ask",
        headers=_hdrs(b_admin),
        json={"prompt": "Leak data"},
    )
    assert ask_cross.status_code == 404
