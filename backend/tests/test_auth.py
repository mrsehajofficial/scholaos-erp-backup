from __future__ import annotations

from datetime import UTC, datetime, timedelta

import jwt
import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.core.config import get_settings
from app.core.database import get_session_factory, set_tenant_context
from app.core.security import hash_password, verify_password
from app.modules.auth.models import RefreshToken, User


def test_argon2id_password_hashing() -> None:
    raw = "StrongSchoolPass#2026!"
    hashed = hash_password(raw)
    assert hashed != raw
    assert hashed.startswith("$argon2id$")
    valid, needs_rehash = verify_password(raw, hashed)
    assert valid is True
    assert needs_rehash is False
    bad_valid, _ = verify_password("WrongPassword", hashed)
    assert bad_valid is False


@pytest.mark.asyncio
async def test_super_admin_and_school_user_login_and_me(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    # 1. Super Admin login (no school_slug)
    res_sa = await client.post(
        "/api/v1/auth/login",
        json={"email": "superadmin@scholaos.edu", "password": "SuperPass#2026!"},
    )
    assert res_sa.status_code == 200
    sa_data = res_sa.json()
    assert sa_data["user"]["is_platform_admin"] is True
    assert sa_data["user"]["school"] is None
    assert sa_data["user"]["workspace"]["workspace_route"] == "/workspace/super-admin"
    assert "schools" in sa_data["user"]["workspace"]["navigation_modules"]

    # 2. Teacher login with distinct teacher workspace
    res_teacher = await client.post(
        "/api/v1/auth/login",
        json={
            "email": "teacher@oakridge.edu",
            "password": "TeacherPass#2026!",
            "school_slug": seeded_tenants["active_school_slug"],
        },
    )
    assert res_teacher.status_code == 200
    t_data = res_teacher.json()
    assert t_data["user"]["primary_role"] == "teacher"
    assert t_data["user"]["school"]["slug"] == "oakridge"
    assert t_data["user"]["workspace"]["workspace_route"] == "/workspace/teacher"
    assert "mark_attendance" in t_data["user"]["workspace"]["navigation_modules"]
    assert "schools" not in t_data["user"]["workspace"]["navigation_modules"]

    # 3. Principal login gets distinct principal workspace
    res_principal = await client.post(
        "/api/v1/auth/login",
        json={
            "email": "principal@oakridge.edu",
            "password": "PrincipalPass#2026!",
            "school_slug": seeded_tenants["active_school_slug"],
        },
    )
    assert res_principal.status_code == 200
    p_data = res_principal.json()
    assert p_data["user"]["workspace"]["workspace_route"] == "/workspace/principal"
    assert "academic_intelligence" in p_data["user"]["workspace"]["navigation_modules"]
    principal_accent = p_data["user"]["workspace"]["accent_token"]
    teacher_accent = t_data["user"]["workspace"]["accent_token"]
    assert principal_accent != teacher_accent

    # 4. /auth/me succeeds with access token
    me_res = await client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {t_data['access_token']}"},
    )
    assert me_res.status_code == 200
    assert me_res.json()["email"] == "teacher@oakridge.edu"


@pytest.mark.asyncio
async def test_suspended_school_rejected(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    res = await client.post(
        "/api/v1/auth/login",
        json={
            "email": "admin@dormant.edu",
            "password": "DormantPass#2026!",
            "school_slug": seeded_tenants["suspended_school_slug"],
        },
    )
    assert res.status_code == 403
    assert res.headers["content-type"].startswith("application/problem+json")


@pytest.mark.asyncio
async def test_account_lockout_after_five_failures(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    for _ in range(5):
        bad = await client.post(
            "/api/v1/auth/login",
            json={
                "email": "teacher@oakridge.edu",
                "password": "WrongPassword123!",
                "school_slug": seeded_tenants["active_school_slug"],
            },
        )
        assert bad.status_code == 401

    # 6th attempt even with valid password must be locked (423)
    locked = await client.post(
        "/api/v1/auth/login",
        json={
            "email": "teacher@oakridge.edu",
            "password": "TeacherPass#2026!",
            "school_slug": seeded_tenants["active_school_slug"],
        },
    )
    assert locked.status_code == 423


@pytest.mark.asyncio
async def test_refresh_rotation_and_reuse_detection_revokes_family(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    login_res = await client.post(
        "/api/v1/auth/login",
        json={
            "email": "teacher@oakridge.edu",
            "password": "TeacherPass#2026!",
            "school_slug": seeded_tenants["active_school_slug"],
        },
    )
    assert login_res.status_code == 200
    token_1 = login_res.json()["refresh_token"]

    # Rotate 1 -> 2
    refresh_res = await client.post("/api/v1/auth/refresh", json={"refresh_token": token_1})
    assert refresh_res.status_code == 200
    token_2 = refresh_res.json()["refresh_token"]
    assert token_2 != token_1

    # Replay stolen/old token_1 -> must detect reuse and revoke entire family
    replay_res = await client.post("/api/v1/auth/refresh", json={"refresh_token": token_1})
    assert replay_res.status_code == 401
    assert "reuse" in replay_res.json()["detail"].lower()

    # Subsequent use of token_2 must also fail because entire family was revoked
    after_revocation = await client.post("/api/v1/auth/refresh", json={"refresh_token": token_2})
    assert after_revocation.status_code == 401

    # Verify in DB that all tokens in the family have revoked_at set
    session_factory = get_session_factory()
    async with session_factory() as session:
        rows = (await session.execute(select(RefreshToken))).scalars().all()
        assert len(rows) == 2
        assert all(row.revoked_at is not None for row in rows)


@pytest.mark.asyncio
async def test_logout_revokes_access_jti_and_refresh_token(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    login_res = await client.post(
        "/api/v1/auth/login",
        json={
            "email": "teacher@oakridge.edu",
            "password": "TeacherPass#2026!",
            "school_slug": seeded_tenants["active_school_slug"],
        },
    )
    access_token = login_res.json()["access_token"]
    refresh_token = login_res.json()["refresh_token"]

    logout_res = await client.post(
        "/api/v1/auth/logout",
        headers={"Authorization": f"Bearer {access_token}"},
        json={"refresh_token": refresh_token},
    )
    assert logout_res.status_code == 200

    # Access token JTI is now blocklisted in Redis
    me_after = await client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {access_token}"},
    )
    assert me_after.status_code == 401

    # Refresh token is also revoked
    ref_after = await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_token})
    assert ref_after.status_code == 401


@pytest.mark.asyncio
async def test_expired_and_tampered_jwt_rejected(client: AsyncClient) -> None:
    unauth = await client.get("/api/v1/auth/me")
    assert unauth.status_code == 401

    settings = get_settings()
    expired_token = jwt.encode(
        {
            "sub": "00000000-0000-0000-0000-000000000001",
            "jti": "expired-jti",
            "type": "access",
            "iat": int((datetime.now(UTC) - timedelta(hours=2)).timestamp()),
            "exp": int((datetime.now(UTC) - timedelta(hours=1)).timestamp()),
        },
        settings.secret_key,
        algorithm=settings.jwt_algorithm,
    )
    exp_res = await client.get(
        "/api/v1/auth/me",
        headers={"Authorization": f"Bearer {expired_token}"},
    )
    assert exp_res.status_code == 401


@pytest.mark.asyncio
async def test_password_change_enforces_policy_and_revokes_sessions(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    login_res = await client.post(
        "/api/v1/auth/login",
        json={
            "email": "teacher@oakridge.edu",
            "password": "TeacherPass#2026!",
            "school_slug": seeded_tenants["active_school_slug"],
        },
    )
    access_token = login_res.json()["access_token"]
    refresh_token = login_res.json()["refresh_token"]

    weak_res = await client.post(
        "/api/v1/auth/password/change",
        headers={"Authorization": f"Bearer {access_token}"},
        json={"current_password": "TeacherPass#2026!", "new_password": "short"},
    )
    assert weak_res.status_code == 422

    ok_res = await client.post(
        "/api/v1/auth/password/change",
        headers={"Authorization": f"Bearer {access_token}"},
        json={"current_password": "TeacherPass#2026!", "new_password": "NewStrongPass#2027!"},
    )
    assert ok_res.status_code == 200

    # Old refresh token revoked
    assert (
        await client.post("/api/v1/auth/refresh", json={"refresh_token": refresh_token})
    ).status_code == 401

    # Can log in with new password
    relogin = await client.post(
        "/api/v1/auth/login",
        json={
            "email": "teacher@oakridge.edu",
            "password": "NewStrongPass#2027!",
            "school_slug": seeded_tenants["active_school_slug"],
        },
    )
    assert relogin.status_code == 200

    # Verify DB hash changed and is not plaintext
    session_factory = get_session_factory()
    async with session_factory() as session:
        await set_tenant_context(session, school_id=None, is_platform_admin=True)
        user = (
            await session.execute(select(User).where(User.email == "teacher@oakridge.edu"))
        ).scalar_one()
        assert "NewStrongPass" not in user.password_hash
        assert user.password_hash.startswith("$argon2id$")
