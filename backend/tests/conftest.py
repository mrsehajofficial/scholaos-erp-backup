from __future__ import annotations

import os
from collections.abc import AsyncGenerator

import pytest_asyncio
from asgi_lifespan import LifespanManager
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import create_async_engine

# Override settings BEFORE importing app modules
os.environ["ENVIRONMENT"] = "test"
os.environ["DATABASE_URL"] = os.environ.get(
    "TEST_DATABASE_URL",
    "postgresql+asyncpg://erp_app:erp_app_dev_pass@127.0.0.1:5432/erp_test",
)
os.environ["DATABASE_MIGRATION_URL"] = os.environ.get(
    "TEST_DATABASE_MIGRATION_URL",
    "postgresql+asyncpg://erp_owner:erp_owner_dev_pass@127.0.0.1:5432/erp_test",
)
os.environ["REDIS_URL"] = os.environ.get("TEST_REDIS_URL", "redis://127.0.0.1:6379/1")
os.environ["LOGIN_RATE_LIMIT_REQUESTS"] = "50"

from app.core.config import get_settings
from app.core.database import dispose_engine, get_session_factory, set_tenant_context
from app.core.redis import close_redis, get_redis
from app.core.security import hash_password
from app.main import create_app
from app.modules.auth.models import User
from app.modules.rbac.catalog import ensure_rbac_catalog
from app.modules.tenancy.models import School, SchoolSettings


@pytest_asyncio.fixture(autouse=True)
async def clean_state() -> AsyncGenerator[None, None]:
    """Reset test database rows (using owner engine) and Redis test DB around each test."""
    get_settings.cache_clear()
    await dispose_engine()
    await close_redis()

    redis = get_redis()
    await redis.flushdb()

    # Use owner connection only for TRUNCATE so erp_app stays strictly non-privileged on audit_logs.
    owner_engine = create_async_engine(os.environ["DATABASE_MIGRATION_URL"], pool_pre_ping=True)
    async with owner_engine.begin() as conn:
        await conn.execute(
            text(
                "TRUNCATE TABLE ai_messages, ai_conversations, direct_messages, "
                "announcements, device_tokens, notification_preferences, notifications, "
                "inventory_items, student_transport_allocations, "
                "transport_routes, library_issues, library_books, "
                "financial_ledger_entries, payroll_runs, expenses, refunds, "
                "concessions, payments, invoice_lines, invoices, fee_structures, fee_heads, "
                "mark_amendments, assessment_workflow_events, "
                "marks, assessment_topic_coverage, assessments, examinations, "
                "grading_bands, grading_systems, assessment_types, "
                "timetable_slots, learning_materials, homework, "
                "assignments, attendance_records, staff_attendance_records, "
                "class_register_progress_notes, class_register_sheets, "
                "student_behaviour_records, "
                "approval_requests, syllabus_mark_requests, "
                "syllabus_topic_section_progress, class_curriculum_subjects, "
                "syllabus_semester_schedules, syllabus_topics, "
                "enrollments, class_subjects, sections, "
                "subjects, classes, academic_sessions, student_parent_links, "
                "parents, students, teachers, staff, "
                "audit_logs, delegated_permissions, user_permission_overrides, "
                "user_role_scopes, user_roles, role_permissions, roles, "
                "permissions, school_settings, refresh_tokens, users, schools CASCADE"
            )
        )
    await owner_engine.dispose()

    session_factory = get_session_factory()
    async with session_factory() as session:
        await set_tenant_context(session, school_id=None, is_platform_admin=True)
        await ensure_rbac_catalog(session)
        await session.commit()

    yield

    redis = get_redis()
    await redis.flushdb()
    await close_redis()
    await dispose_engine()


@pytest_asyncio.fixture
async def client() -> AsyncGenerator[AsyncClient, None]:
    app = create_app()
    async with (
        LifespanManager(app),
        AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as async_client,
    ):
        yield async_client


@pytest_asyncio.fixture
async def seeded_tenants() -> dict[str, str]:
    """Create a Platform Super Admin, Active School + Teacher, and Suspended School."""
    session_factory = get_session_factory()
    async with session_factory() as session:
        await set_tenant_context(session, school_id=None, is_platform_admin=True)

        super_admin = User(
            school_id=None,
            email="superadmin@scholaos.edu",
            password_hash=hash_password("SuperPass#2026!"),
            full_name="Platform Admin",
            primary_role="super_admin",
            is_platform_admin=True,
            is_active=True,
        )
        session.add(super_admin)

        active_school = School(
            name="Oakridge High",
            slug="oakridge",
            code="OAK-01",
            status="active",
            currency_code="INR",
            timezone="Asia/Kolkata",
            branding_json={"primary_color": "#2563EB"},
        )
        suspended_school = School(
            name="Dormant Academy",
            slug="dormant",
            code="DRM-02",
            status="suspended",
            currency_code="INR",
            timezone="Asia/Kolkata",
        )
        session.add_all([active_school, suspended_school])
        await session.flush()

        session.add_all(
            [
                SchoolSettings(school_id=active_school.id, attendance_mode="both"),
                SchoolSettings(school_id=suspended_school.id, attendance_mode="daily"),
            ]
        )

        teacher = User(
            school_id=active_school.id,
            email="teacher@oakridge.edu",
            password_hash=hash_password("TeacherPass#2026!"),
            full_name="Ananya Sharma",
            primary_role="teacher",
            is_platform_admin=False,
            is_active=True,
        )
        principal = User(
            school_id=active_school.id,
            email="principal@oakridge.edu",
            password_hash=hash_password("PrincipalPass#2026!"),
            full_name="Dr. Meera Nair",
            primary_role="principal",
            is_platform_admin=False,
            is_active=True,
        )
        suspended_user = User(
            school_id=suspended_school.id,
            email="admin@dormant.edu",
            password_hash=hash_password("DormantPass#2026!"),
            full_name="Dormant Admin",
            primary_role="school_admin",
            is_platform_admin=False,
            is_active=True,
        )
        session.add_all([teacher, principal, suspended_user])
        await session.commit()

        return {
            "active_school_id": str(active_school.id),
            "active_school_slug": active_school.slug,
            "suspended_school_slug": suspended_school.slug,
        }
