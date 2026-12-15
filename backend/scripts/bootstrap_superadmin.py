"""Production-safe idempotent bootstrapper for RBAC catalog and initial Super Admin."""

from __future__ import annotations

import asyncio
import os

from sqlalchemy import select

import app.modules.tenancy.models  # noqa: F401
from app.core.database import dispose_engine, get_session_factory, set_tenant_context
from app.core.security import hash_password
from app.modules.auth.models import User
from app.modules.rbac.catalog import ensure_rbac_catalog
from app.modules.rbac.models import Role, UserRole


async def bootstrap() -> None:
    email = os.environ.get("BOOTSTRAP_SUPERADMIN_EMAIL", "").strip().lower()
    password = os.environ.get("BOOTSTRAP_SUPERADMIN_PASSWORD", "")
    full_name = os.environ.get("BOOTSTRAP_SUPERADMIN_NAME", "Platform Super Admin").strip()

    if not email or len(password) < 12:
        raise RuntimeError(
            "Set BOOTSTRAP_SUPERADMIN_EMAIL and BOOTSTRAP_SUPERADMIN_PASSWORD (min 12 chars)."
        )

    try:
        session_factory = get_session_factory()
        async with session_factory() as session:
            await set_tenant_context(session, school_id=None, is_platform_admin=True)
            await ensure_rbac_catalog(session)

            sa_role = (
                await session.execute(
                    select(Role).where(Role.school_id.is_(None), Role.slug == "super_admin")
                )
            ).scalar_one()

            existing = (
                await session.execute(
                    select(User).where(User.school_id.is_(None), User.email == email)
                )
            ).scalar_one_or_none()
            if existing is None:
                user = User(
                    school_id=None,
                    email=email,
                    password_hash=hash_password(password),
                    full_name=full_name,
                    primary_role="super_admin",
                    is_platform_admin=True,
                    is_active=True,
                )
                session.add(user)
                await session.flush()
                session.add(UserRole(school_id=None, user_id=user.id, role_id=sa_role.id))
                print(f"Bootstrapped production Super Admin: {email}")
            else:
                print(f"RBAC catalog verified; Super Admin already exists: {email}")
            await session.commit()
    finally:
        await dispose_engine()


if __name__ == "__main__":
    asyncio.run(bootstrap())
