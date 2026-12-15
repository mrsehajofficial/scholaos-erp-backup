from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import delete, select, update
from sqlalchemy.exc import ProgrammingError

from app.core.database import get_session_factory, set_tenant_context
from app.modules.audit.models import AuditLog
from app.modules.auth.models import User
from app.modules.rbac.models import Role
from app.modules.tenancy.models import SchoolSettings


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
async def test_super_admin_school_lifecycle_and_authorization(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    sa_auth = await _login(
        client, email="superadmin@scholaos.edu", password="SuperPass#2026!"
    )
    sa_headers = {"Authorization": f"Bearer {sa_auth['access_token']}"}

    # Non-super-admin (Principal) must be rejected from /platform/*
    principal_auth = await _login(
        client,
        email="principal@oakridge.edu",
        password="PrincipalPass#2026!",
        school_slug=seeded_tenants["active_school_slug"],
    )
    p_headers = {"Authorization": f"Bearer {principal_auth['access_token']}"}
    assert (await client.get("/api/v1/platform/schools", headers=p_headers)).status_code == 403

    # Create a new school with initial School Admin
    create_res = await client.post(
        "/api/v1/platform/schools",
        headers=sa_headers,
        json={
            "name": "Horizon Public School",
            "slug": "horizon",
            "code": "HPS-01",
            "currency_code": "INR",
            "timezone": "Asia/Kolkata",
            "initial_admin": {
                "full_name": "Horizon Admin",
                "email": "admin@horizon.edu",
                "password": "HorizonPass#2026!",
            },
        },
    )
    assert create_res.status_code == 201, create_res.text
    school_id = create_res.json()["id"]
    assert create_res.json()["user_count"] == 1

    # Initial admin can log in
    admin_auth = await _login(
        client,
        email="admin@horizon.edu",
        password="HorizonPass#2026!",
        school_slug="horizon",
    )
    assert "roles.manage" in admin_auth["user"]["permissions"]

    # Suspend school -> login rejected with 403
    suspend_res = await client.post(
        f"/api/v1/platform/schools/{school_id}/status",
        headers=sa_headers,
        json={"status": "suspended", "reason": "Billing hold"},
    )
    assert suspend_res.status_code == 200
    assert suspend_res.json()["status"] == "suspended"

    blocked_login = await client.post(
        "/api/v1/auth/login",
        json={
            "email": "admin@horizon.edu",
            "password": "HorizonPass#2026!",
            "school_slug": "horizon",
        },
    )
    assert blocked_login.status_code == 403

    # Reactivate school -> login succeeds again
    reactivate_res = await client.post(
        f"/api/v1/platform/schools/{school_id}/status",
        headers=sa_headers,
        json={"status": "active", "reason": "Payment cleared"},
    )
    assert reactivate_res.status_code == 200
    assert (
        await client.post(
            "/api/v1/auth/login",
            json={
                "email": "admin@horizon.edu",
                "password": "HorizonPass#2026!",
                "school_slug": "horizon",
            },
        )
    ).status_code == 200


@pytest.mark.asyncio
async def test_strict_cross_tenant_isolation_api_and_postgres_rls(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    sa_auth = await _login(
        client, email="superadmin@scholaos.edu", password="SuperPass#2026!"
    )
    sa_headers = {"Authorization": f"Bearer {sa_auth['access_token']}"}

    # Create School A and School B with their own School Admins
    school_a = (
        await client.post(
            "/api/v1/platform/schools",
            headers=sa_headers,
            json={
                "name": "Alpha Academy",
                "slug": "alpha",
                "code": "ALP-1",
                "initial_admin": {
                    "full_name": "Alpha Admin",
                    "email": "admin@alpha.edu",
                    "password": "AlphaPass#2026!",
                },
            },
        )
    ).json()
    school_b = (
        await client.post(
            "/api/v1/platform/schools",
            headers=sa_headers,
            json={
                "name": "Beta Academy",
                "slug": "beta",
                "code": "BET-2",
                "initial_admin": {
                    "full_name": "Beta Admin",
                    "email": "admin@beta.edu",
                    "password": "BetaPass#2026!",
                },
            },
        )
    ).json()

    alpha_auth = await _login(
        client, email="admin@alpha.edu", password="AlphaPass#2026!", school_slug="alpha"
    )
    beta_auth = await _login(
        client, email="admin@beta.edu", password="BetaPass#2026!", school_slug="beta"
    )
    alpha_headers = {"Authorization": f"Bearer {alpha_auth['access_token']}"}
    beta_headers = {"Authorization": f"Bearer {beta_auth['access_token']}"}

    # Alpha creates a user in Alpha
    alpha_teacher = (
        await client.post(
            "/api/v1/users",
            headers=alpha_headers,
            json={
                "full_name": "Alpha Teacher",
                "email": "t1@alpha.edu",
                "password": "TeacherPass#2026!",
                "role_slug": "teacher",
            },
        )
    ).json()

    # Beta listing users must NEVER see Alpha's users
    beta_users = (await client.get("/api/v1/users", headers=beta_headers)).json()
    beta_emails = {u["email"] for u in beta_users["items"]}
    assert "admin@beta.edu" in beta_emails
    assert "t1@alpha.edu" not in beta_emails
    assert "admin@alpha.edu" not in beta_emails

    # Beta attempting to mutate Alpha's user ID gets 404 (not visible across tenant boundary)
    cross_patch = await client.patch(
        f"/api/v1/users/{alpha_teacher['id']}",
        headers=beta_headers,
        json={"is_active": False},
    )
    assert cross_patch.status_code == 404

    # Beta reading audit logs must NEVER see Alpha's audit events
    beta_audit = (await client.get("/api/v1/audit", headers=beta_headers)).json()
    assert all(item["school_id"] == school_b["id"] for item in beta_audit["items"])

    # Direct PostgreSQL RLS verification under erp_app role
    session_factory = get_session_factory()
    async with session_factory() as session:
        await set_tenant_context(
            session, school_id=uuid.UUID(school_b["id"]), is_platform_admin=False
        )
        visible_users = (await session.execute(select(User))).scalars().all()
        assert all(str(u.school_id) == school_b["id"] for u in visible_users)

        visible_settings = (await session.execute(select(SchoolSettings))).scalars().all()
        assert len(visible_settings) == 1
        assert str(visible_settings[0].school_id) == school_b["id"]

        # Without tenant context (empty school_id & is_platform_admin=false), RLS fails closed
        await set_tenant_context(session, school_id=None, is_platform_admin=False)
        assert (await session.execute(select(User))).scalars().all() == []
        assert (await session.execute(select(SchoolSettings))).scalars().all() == []
        assert school_a["id"] != school_b["id"]


@pytest.mark.asyncio
async def test_custom_role_overrides_and_delegations(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    sa_auth = await _login(
        client, email="superadmin@scholaos.edu", password="SuperPass#2026!"
    )
    sa_headers = {"Authorization": f"Bearer {sa_auth['access_token']}"}
    await client.post(
        "/api/v1/platform/schools",
        headers=sa_headers,
        json={
            "name": "Apex High",
            "slug": "apex",
            "code": "APX-1",
            "initial_admin": {
                "full_name": "Apex Admin",
                "email": "admin@apex.edu",
                "password": "ApexPass#2026!",
            },
        },
    )

    admin_auth = await _login(
        client, email="admin@apex.edu", password="ApexPass#2026!", school_slug="apex"
    )
    admin_headers = {"Authorization": f"Bearer {admin_auth['access_token']}"}

    # 1. Create a custom school role ("attendance_coordinator") without code changes
    custom_role = await client.post(
        "/api/v1/rbac/roles",
        headers=admin_headers,
        json={
            "slug": "attendance_coordinator",
            "name": "Attendance Coordinator",
            "description": "Manages student & staff attendance without financial/user admin access",
            "workspace_type": "vice_principal",
            "permission_codes": ["attendance.student.view", "attendance.staff.view", "audit.view"],
        },
    )
    assert custom_role.status_code == 201, custom_role.text
    custom_role_id = custom_role.json()["id"]

    # System role mutation must be rejected (403)
    roles_list = (await client.get("/api/v1/rbac/roles", headers=admin_headers)).json()
    teacher_role = next(r for r in roles_list if r["slug"] == "teacher")
    assert (
        await client.delete(f"/api/v1/rbac/roles/{teacher_role['id']}", headers=admin_headers)
    ).status_code == 403

    # Create user with custom role
    coord = (
        await client.post(
            "/api/v1/users",
            headers=admin_headers,
            json={
                "full_name": "Coordinator User",
                "email": "coord@apex.edu",
                "password": "CoordPass#2026!",
                "role_slug": "attendance_coordinator",
            },
        )
    ).json()

    coord_auth = await _login(
        client, email="coord@apex.edu", password="CoordPass#2026!", school_slug="apex"
    )
    coord_headers = {"Authorization": f"Bearer {coord_auth['access_token']}"}

    # Allowed: audit.view; Denied: users.manage
    assert (await client.get("/api/v1/audit", headers=coord_headers)).status_code == 200
    assert (await client.get("/api/v1/users", headers=coord_headers)).status_code == 403

    # 2. Explicit DENY override blocks role-granted audit.view
    deny_res = await client.post(
        f"/api/v1/rbac/users/{coord['id']}/overrides",
        headers=admin_headers,
        json={
            "permission_code": "audit.view",
            "effect": "deny",
            "reason": "Temporary restriction",
        },
    )
    assert deny_res.status_code == 201
    assert (await client.get("/api/v1/audit", headers=coord_headers)).status_code == 403

    # 3. Active delegation grants settings.manage temporarily
    now = datetime.now(UTC)
    deleg_res = await client.post(
        "/api/v1/rbac/delegations",
        headers=admin_headers,
        json={
            "grantee_user_id": coord["id"],
            "permission_code": "settings.manage",
            "starts_at": (now - timedelta(minutes=5)).isoformat(),
            "expires_at": (now + timedelta(hours=2)).isoformat(),
            "reason": "Acting admin",
        },
    )
    assert deleg_res.status_code == 201
    deleg_id = deleg_res.json()["id"]

    patch_settings = await client.patch(
        "/api/v1/school/settings",
        headers=coord_headers,
        json={"attendance_mode": "period"},
    )
    assert patch_settings.status_code == 200
    assert patch_settings.json()["attendance_mode"] == "period"

    # Revoking delegation immediately blocks access again (403)
    assert (
        await client.post(
            f"/api/v1/rbac/delegations/{deleg_id}/revoke", headers=admin_headers
        )
    ).status_code == 200
    assert (
        await client.patch(
            "/api/v1/school/settings",
            headers=coord_headers,
            json={"attendance_mode": "daily"},
        )
    ).status_code == 403

    # Custom role can be updated
    upd_role = await client.put(
        f"/api/v1/rbac/roles/{custom_role_id}/permissions",
        headers=admin_headers,
        json={"permission_codes": ["attendance.student.view", "attendance.staff.view"]},
    )
    assert upd_role.status_code == 200
    assert "audit.view" not in upd_role.json()["permissions"]

    # Verify custom role exists in DB
    session_factory = get_session_factory()
    async with session_factory() as session:
        await set_tenant_context(
            session, school_id=uuid.UUID(admin_auth["user"]["school_id"]), is_platform_admin=False
        )
        found = (
            await session.execute(select(Role).where(Role.id == uuid.UUID(custom_role_id)))
        ).scalar_one_or_none()
        assert found is not None


@pytest.mark.asyncio
async def test_audit_logs_are_append_only_for_erp_app(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    sa_auth = await _login(
        client, email="superadmin@scholaos.edu", password="SuperPass#2026!"
    )
    sa_headers = {"Authorization": f"Bearer {sa_auth['access_token']}"}
    await client.post(
        "/api/v1/platform/schools",
        headers=sa_headers,
        json={"name": "Immutable Check", "slug": "immutable-school", "code": "IMM-1"},
    )

    logs_res = await client.get("/api/v1/audit", headers=sa_headers)
    assert logs_res.status_code == 200
    assert logs_res.json()["total"] >= 1

    session_factory = get_session_factory()
    async with session_factory() as session:
        await set_tenant_context(session, school_id=None, is_platform_admin=True)
        with pytest.raises(ProgrammingError):
            await session.execute(update(AuditLog).values(action="tampered"))
        await session.rollback()

    async with session_factory() as session:
        await set_tenant_context(session, school_id=None, is_platform_admin=True)
        with pytest.raises(ProgrammingError):
            await session.execute(delete(AuditLog))
        await session.rollback()
