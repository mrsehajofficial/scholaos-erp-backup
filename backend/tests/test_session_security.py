from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.core.database import get_session_factory, set_tenant_context
from app.core.security import extract_client_ip, hash_password
from app.modules.auth.models import RefreshToken, User, UserSession
from app.modules.auth.session_policy import (
    compute_next_daily_refresh,
    evaluate_ip_change,
    is_ip_allowed_for_admin,
    should_enforce_daily_relogin,
)
from app.modules.tenancy.models import SchoolSettings


async def _login(
    client: AsyncClient,
    email: str,
    password: str,
    school_slug: str | None = None,
    headers: dict[str, str] | None = None,
) -> dict:
    payload = {"email": email, "password": password, "client_type": "mobile"}
    if school_slug is not None:
        payload["school_slug"] = school_slug
    r = await client.post("/api/v1/auth/login", json=payload, headers=headers or {})
    assert r.status_code == 200, r.text
    return r.json()


def test_asia_kolkata_daily_refresh_and_ip_policies() -> None:
    sid_a = uuid.UUID("11111111-1111-1111-1111-111111111111")
    sid_b = uuid.UUID("22222222-2222-2222-2222-222222222222")
    # 2026-12-10 18:00 UTC == 2026-12-10 23:30 IST -> next midnight IST is 2026-12-10 18:30 UTC
    now_utc = datetime(2026, 12, 10, 18, 0, tzinfo=UTC)
    r_a = compute_next_daily_refresh(now_utc, timezone_name="Asia/Kolkata", session_id=sid_a)
    r_b = compute_next_daily_refresh(now_utc, timezone_name="Asia/Kolkata", session_id=sid_b)

    base_midnight_utc = datetime(2026, 12, 10, 18, 30, tzinfo=UTC)
    assert base_midnight_utc <= r_a < base_midnight_utc + timedelta(minutes=15)
    assert base_midnight_utc <= r_b < base_midnight_utc + timedelta(minutes=15)
    assert r_a != r_b  # staggered jitter

    assert not should_enforce_daily_relogin(
        next_daily_refresh_at=base_midnight_utc,
        now_utc=base_midnight_utc + timedelta(minutes=5),
        policy={"force_daily_relogin": True, "daily_refresh_grace_minutes": 15},
    )
    assert should_enforce_daily_relogin(
        next_daily_refresh_at=base_midnight_utc,
        now_utc=base_midnight_utc + timedelta(minutes=16),
        policy={"force_daily_relogin": True, "daily_refresh_grace_minutes": 15},
    )

    assert is_ip_allowed_for_admin("10.10.5.4", ["10.10.0.0/16"])
    assert not is_ip_allowed_for_admin("192.168.1.5", ["10.10.0.0/16"])

    lvl, flags, revoke = evaluate_ip_change(
        origin_ip="1.1.1.1",
        current_ip="2.2.2.2",
        policy={"ip_change_action": "require_reauth"},
        is_privileged=True,
    )
    assert lvl == "high"
    assert flags == ["ip_changed"]
    assert revoke is True


def test_trusted_proxy_ip_extraction() -> None:
    untrusted_req = SimpleNamespace(
        client=SimpleNamespace(host="203.0.113.9"),
        headers={"X-Forwarded-For": "10.0.0.1"},
    )
    assert extract_client_ip(untrusted_req) == "203.0.113.9"  # type: ignore[arg-type]

    trusted_req = SimpleNamespace(
        client=SimpleNamespace(host="127.0.0.1"),
        headers={"X-Forwarded-For": "198.51.100.42, 127.0.0.1"},
    )
    assert extract_client_ip(trusted_req) == "198.51.100.42"  # type: ignore[arg-type]


@pytest.mark.asyncio
async def test_server_sessions_revocation_ip_policy_and_tenant_isolation(
    client: AsyncClient, clean_state: None
) -> None:
    async with get_session_factory()() as db:
        await set_tenant_context(db, school_id=None, is_platform_admin=True)
        sa = User(
            school_id=None,
            email="sa@sec.edu",
            password_hash=hash_password("SuperPass#2026!"),
            full_name="SA",
            primary_role="super_admin",
            is_platform_admin=True,
            is_active=True,
        )
        db.add(sa)
        await db.commit()

    sa_tok = (await _login(client, "sa@sec.edu", "SuperPass#2026!"))["access_token"]
    for name, slug, code, adm_email in [
        ("School Alpha", "sec-alpha", "SEC-A", "admin@alpha.edu"),
        ("School Beta", "sec-beta", "SEC-B", "admin@beta.edu"),
    ]:
        r = await client.post(
            "/api/v1/platform/schools",
            headers={"Authorization": f"Bearer {sa_tok}"},
            json={
                "name": name,
                "slug": slug,
                "code": code,
                "initial_admin": {
                    "full_name": f"{name} Admin",
                    "email": adm_email,
                    "password": "AdminPass#2026!",
                },
            },
        )
        assert r.status_code == 201

    # Login as School Alpha admin & verify UserSession + RefreshToken link
    alpha_login = await _login(client, "admin@alpha.edu", "AdminPass#2026!", "sec-alpha")
    alpha_tok = alpha_login["access_token"]
    alpha_sid = alpha_login["session_id"]
    assert alpha_sid is not None
    ah = {"Authorization": f"Bearer {alpha_tok}"}

    async with get_session_factory()() as db:
        await set_tenant_context(db, school_id=None, is_platform_admin=True)
        rt = (
            await db.execute(
                select(RefreshToken).where(RefreshToken.session_id == uuid.UUID(alpha_sid))
            )
        ).scalar_one_or_none()
        assert rt is not None

    # List own sessions & login history
    sess_res = await client.get("/api/v1/auth/sessions", headers=ah)
    assert sess_res.status_code == 200
    assert len(sess_res.json()) == 1

    hist_res = await client.get("/api/v1/auth/login-history", headers=ah)
    assert hist_res.status_code == 200
    assert hist_res.json()[0]["outcome"] == "success"

    # Cross-tenant isolation: Beta admin cannot view or revoke Alpha's sessions
    beta_login = await _login(client, "admin@beta.edu", "AdminPass#2026!", "sec-beta")
    bh = {"Authorization": f"Bearer {beta_login['access_token']}"}
    alpha_uid = alpha_login["user"]["id"]
    cross_res = await client.get(f"/api/v1/users/{alpha_uid}/sessions", headers=bh)
    assert cross_res.status_code == 404

    # Alpha admin creates a teacher, teacher logs in, admin revokes all teacher sessions
    t_res = await client.post(
        "/api/v1/users",
        headers=ah,
        json={
            "email": "teacher@alpha.edu",
            "password": "TeacherPass#2026!",
            "full_name": "Alpha Teacher",
            "role_slug": "teacher",
        },
    )
    assert t_res.status_code == 201
    t_uid = t_res.json()["id"]

    t_login = await _login(client, "teacher@alpha.edu", "TeacherPass#2026!", "sec-alpha")
    th = {"Authorization": f"Bearer {t_login['access_token']}"}
    assert (await client.get("/api/v1/auth/me", headers=th)).status_code == 200

    rev_all = await client.post(f"/api/v1/users/{t_uid}/sessions/revoke-all", headers=ah)
    assert rev_all.status_code == 200
    assert rev_all.json()["revoked_count"] == 1

    # Revoked teacher access & refresh tokens are immediately rejected server-side
    assert (await client.get("/api/v1/auth/me", headers=th)).status_code == 401
    ref_rev = await client.post(
        "/api/v1/auth/refresh", json={"refresh_token": t_login["refresh_token"]}
    )
    assert ref_rev.status_code == 401

    # Enable strict IP-change revocation policy on Alpha & test refresh from different IP
    async with get_session_factory()() as db:
        await set_tenant_context(
            db, school_id=uuid.UUID(alpha_login["user"]["school_id"]), is_platform_admin=False
        )
        ss = (
            await db.execute(
                select(SchoolSettings).where(
                    SchoolSettings.school_id == uuid.UUID(alpha_login["user"]["school_id"])
                )
            )
        ).scalar_one()
        ss.security_policy_json = {"ip_change_action": "require_reauth"}
        await db.commit()

    # Trusted proxy header changes IP from 127.0.0.1 to 203.0.113.55 -> triggers revocation
    ip_ref = await client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": alpha_login["refresh_token"]},
        headers={"X-Forwarded-For": "203.0.113.55"},
    )
    assert ip_ref.status_code == 401

    # Verify session marked revoked in DB
    async with get_session_factory()() as db:
        await set_tenant_context(db, school_id=None, is_platform_admin=True)
        us = (
            await db.execute(select(UserSession).where(UserSession.id == uuid.UUID(alpha_sid)))
        ).scalar_one()
        assert us.revoked_reason == "ip_change_policy_violation"


@pytest.mark.asyncio
async def test_web_httponly_cookies_csrf_and_admin_totp_mfa(
    client: AsyncClient, clean_state: None
) -> None:
    import time

    from app.modules.auth.mfa import _totp_at

    async with get_session_factory()() as db:
        await set_tenant_context(db, school_id=None, is_platform_admin=True)
        sa = User(
            school_id=None,
            email="sa@mfa.edu",
            password_hash=hash_password("SuperPass#2026!"),
            full_name="MFA Admin",
            primary_role="super_admin",
            is_platform_admin=True,
            is_active=True,
        )
        db.add(sa)
        await db.commit()

    # 1. Web login sets HttpOnly cookies and redacts refresh_token from JSON
    web_login = await client.post(
        "/api/v1/auth/login",
        json={"email": "sa@mfa.edu", "password": "SuperPass#2026!", "client_type": "web"},
    )
    assert web_login.status_code == 200
    assert web_login.json()["refresh_token"] == ""
    assert "scholaos_access" in web_login.cookies
    assert "scholaos_csrf" in web_login.cookies
    csrf_val = web_login.cookies["scholaos_csrf"]

    # Cookie-authenticated GET /auth/me works without Bearer header
    me_res = await client.get("/api/v1/auth/me")
    assert me_res.status_code == 200
    assert me_res.json()["email"] == "sa@mfa.edu"

    # 2. CSRF protection blocks state-changing cookie request without X-CSRF-Token
    csrf_fail = await client.post("/api/v1/auth/mfa/setup")
    assert csrf_fail.status_code == 403

    # With X-CSRF-Token, MFA setup succeeds
    setup_res = await client.post(
        "/api/v1/auth/mfa/setup",
        headers={"X-CSRF-Token": csrf_val},
    )
    assert setup_res.status_code == 200
    secret = setup_res.json()["secret"]
    backup_codes = setup_res.json()["backup_codes"]
    assert len(backup_codes) == 8

    # Enable MFA with live TOTP code
    totp_now = _totp_at(secret, int(time.time()) // 30)
    en_res = await client.post(
        "/api/v1/auth/mfa/enable",
        json={"code": totp_now},
        headers={"X-CSRF-Token": csrf_val},
    )
    assert en_res.status_code == 200

    # Logout clears cookies
    lo_res = await client.post(
        "/api/v1/auth/logout",
        json={},
        headers={"X-CSRF-Token": csrf_val},
    )
    assert lo_res.status_code == 200

    # 3. Subsequent login requires MFA challenge
    chal_res = await client.post(
        "/api/v1/auth/login",
        json={"email": "sa@mfa.edu", "password": "SuperPass#2026!", "client_type": "web"},
    )
    assert chal_res.status_code == 200
    assert chal_res.json()["mfa_required"] is True
    chal_tok = chal_res.json()["challenge_token"]
    assert chal_tok

    # Verify with backup code completes login & sets cookies
    ver_res = await client.post(
        "/api/v1/auth/mfa/verify",
        json={"challenge_token": chal_tok, "code": backup_codes[0], "client_type": "web"},
    )
    assert ver_res.status_code == 200
    assert ver_res.json()["access_token"]
    assert "scholaos_access" in ver_res.cookies


@pytest.mark.asyncio
async def test_strict_ip_session_pairing_logs_out_entire_session_on_mismatch(
    client: AsyncClient, clean_state: None
) -> None:
    async with get_session_factory()() as db:
        await set_tenant_context(db, school_id=None, is_platform_admin=True)
        sa = User(
            school_id=None,
            email="strict@ip.edu",
            password_hash=hash_password("SuperPass#2026!"),
            full_name="Strict IP Admin",
            primary_role="super_admin",
            is_platform_admin=True,
        )
        db.add(sa)
        await db.commit()

    # 1. Login from IP A (198.51.100.10 via trusted local proxy)
    login_res = await client.post(
        "/api/v1/auth/login",
        json={"email": "strict@ip.edu", "password": "SuperPass#2026!"},
        headers={"X-Forwarded-For": "198.51.100.10"},
    )
    assert login_res.status_code == 200
    tok = login_res.json()["access_token"]
    ref_tok = login_res.json()["refresh_token"]

    # 2. Action from matching IP A succeeds
    ok_res = await client.get(
        "/api/v1/auth/sessions",
        headers={"Authorization": f"Bearer {tok}", "X-Forwarded-For": "198.51.100.10"},
    )
    assert ok_res.status_code == 200
    assert ok_res.json()[0]["origin_ip"] == "198.51.100.10"

    # 3. Action from mismatched IP B fails and revokes the entire session
    bad_res = await client.get(
        "/api/v1/auth/sessions",
        headers={"Authorization": f"Bearer {tok}", "X-Forwarded-For": "203.0.113.99"},
    )
    assert bad_res.status_code == 401
    assert "IP mismatch" in bad_res.json()["detail"]

    # 4. Even back on original IP A, both access token and refresh token are logged out
    orig_after = await client.get(
        "/api/v1/auth/sessions",
        headers={"Authorization": f"Bearer {tok}", "X-Forwarded-For": "198.51.100.10"},
    )
    assert orig_after.status_code == 401

    ref_after = await client.post(
        "/api/v1/auth/refresh",
        json={"refresh_token": ref_tok},
        headers={"X-Forwarded-For": "198.51.100.10"},
    )
    assert ref_after.status_code == 401
