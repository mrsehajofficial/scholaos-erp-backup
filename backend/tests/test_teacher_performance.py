"""Tests for teacher monthly number-line scoring, alerts, deadlines, and leaderboard."""

from __future__ import annotations

import uuid
from datetime import date, timedelta

import pytest
from httpx import AsyncClient

from app.core.database import get_session_factory, set_tenant_context
from app.modules.attendance.models import StaffAttendanceRecord


@pytest.mark.asyncio
async def test_teacher_performance_scoring_alerts_and_leaderboard(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    sa = await client.post(
        "/api/v1/auth/login",
        json={"email": "superadmin@scholaos.edu", "password": "SuperPass#2026!"},
    )
    sa_h = {"Authorization": f"Bearer {sa.json()['access_token']}"}
    suffix = uuid.uuid4().hex[:6]
    slug = f"tp-{suffix}"
    admin_email = f"admin@{slug}.edu"
    admin_pwd = "TpPass!2026x"

    created = await client.post(
        "/api/v1/platform/schools",
        headers=sa_h,
        json={
            "name": f"Perf School {suffix}",
            "slug": slug,
            "code": f"TP{suffix[:4].upper()}",
            "initial_admin": {
                "full_name": "Perf Admin",
                "email": admin_email,
                "password": admin_pwd,
            },
        },
    )
    assert created.status_code == 201, created.text
    school_id = uuid.UUID(created.json()["id"])

    adm = await client.post(
        "/api/v1/auth/login",
        json={"email": admin_email, "password": admin_pwd, "school_slug": slug},
    )
    adm_h = {"Authorization": f"Bearer {adm.json()['access_token']}"}

    # Create a teacher staff account
    st_res = await client.post(
        "/api/v1/academics/staff",
        headers=adm_h,
        json={
            "employee_code": "T-101",
            "full_name": "Anita Sharma",
            "department": "Academics",
            "designation": "Teacher",
            "joining_date": date.today().isoformat(),
            "base_salary": 30000,
        },
    )
    assert st_res.status_code == 201, st_res.text
    staff_id = st_res.json()["id"]

    # Seed 3 leave days this month (1 CL free => -(3 - 1) * 0.5 = -1.0)
    today = date.today()
    month_str = f"{today.year:04d}-{today.month:02d}"
    leave_dates = [
        date(today.year, today.month, 1),
        date(today.year, today.month, 2),
        date(today.year, today.month, 3),
    ]
    async with get_session_factory()() as db:
        await set_tenant_context(db, school_id=school_id, is_platform_admin=False)
        for d in leave_dates:
            db.add(
                StaffAttendanceRecord(
                    school_id=school_id,
                    staff_id=uuid.UUID(staff_id),
                    attendance_date=d,
                    status="on_leave",
                )
            )
        await db.commit()

    # Add 1 overdue syllabus deadline (-1.0)
    yesterday = (today - timedelta(days=1)) if today.day > 1 else today
    dl_res = await client.post(
        "/api/v1/teacher-performance/deadlines",
        headers=adm_h,
        json={
            "staff_id": staff_id,
            "title": "Finish Unit 1",
            "deadline_date": yesterday.isoformat(),
        },
    )
    assert dl_res.status_code == 201, dl_res.text

    # Record behaviour: uniform (-1), english (-1), exceptional (+1) => net behaviour -1
    for cat, reason in (
        ("uniform_incomplete", "No blazer"),
        ("english_speaking", "Spoke vernacular in assembly"),
        ("exceptional_performance", "Organized robotics workshop"),
    ):
        b_res = await client.post(
            "/api/v1/teacher-performance/behaviour",
            headers=adm_h,
            json={
                "staff_id": staff_id,
                "record_date": today.isoformat(),
                "category": cat,
                "reason": reason,
            },
        )
        assert b_res.status_code == 201, b_res.text

    lb_res = await client.get(
        f"/api/v1/teacher-performance/leaderboard?month={month_str}",
        headers=adm_h,
    )
    assert lb_res.status_code == 200, lb_res.text
    rows = lb_res.json()["leaderboard"]
    anita = next(r for r in rows if r["staff_id"] == staff_id)
    assert anita["leaves_count"] == 3.0
    assert anita["cl_allowance"] == 1.0
    assert anita["chargeable_leaves"] == 2.0
    assert anita["leave_score"] == -1.0
    assert anita["uniform_score"] == -1.0
    assert anita["english_score"] == -1.0
    assert anita["exceptional_score"] == 1.0
    assert anita["behaviour_score"] == -1.0
    assert anita["syllabus_score"] == (-1.0 if today.day > 1 else 0.0)
    assert anita["total_score"] == round(
        anita["leave_score"] + anita["syllabus_score"] + anita["behaviour_score"], 2
    )
    assert anita["rank"] == 1
