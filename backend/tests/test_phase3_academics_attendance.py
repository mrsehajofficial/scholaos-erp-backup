from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from app.core.database import get_session_factory, set_tenant_context
from app.modules.academics.models import Student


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
async def test_teacher_scope_student_parent_isolation_and_offline_sync(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    sa_auth = await _login(client, email="superadmin@scholaos.edu", password="SuperPass#2026!")
    sa_headers = {"Authorization": f"Bearer {sa_auth['access_token']}"}

    await client.post(
        "/api/v1/platform/schools",
        headers=sa_headers,
        json={
            "name": "St. Jude Academy",
            "slug": "st-jude",
            "code": "SJA-1",
            "initial_admin": {
                "full_name": "St Jude Admin",
                "email": "admin@stjude.edu",
                "password": "AdminPass#2026!",
            },
        },
    )
    admin_auth = await _login(
        client, email="admin@stjude.edu", password="AdminPass#2026!", school_slug="st-jude"
    )
    ah = {"Authorization": f"Bearer {admin_auth['access_token']}"}

    # Provision two teachers, two students, and two parents
    t1_u = (
        await client.post(
            "/api/v1/users",
            headers=ah,
            json={
                "full_name": "Teacher One",
                "email": "t1@stjude.edu",
                "password": "TeacherPass#2026!",
                "role_slug": "teacher",
            },
        )
    ).json()
    t2_u = (
        await client.post(
            "/api/v1/users",
            headers=ah,
            json={
                "full_name": "Teacher Two",
                "email": "t2@stjude.edu",
                "password": "TeacherPass#2026!",
                "role_slug": "teacher",
            },
        )
    ).json()
    s1_u = (
        await client.post(
            "/api/v1/users",
            headers=ah,
            json={
                "full_name": "Student One",
                "email": "s1@stjude.edu",
                "password": "StudentPass#2026!",
                "role_slug": "student",
            },
        )
    ).json()
    s2_u = (
        await client.post(
            "/api/v1/users",
            headers=ah,
            json={
                "full_name": "Student Two",
                "email": "s2@stjude.edu",
                "password": "StudentPass#2026!",
                "role_slug": "student",
            },
        )
    ).json()
    p1_u = (
        await client.post(
            "/api/v1/users",
            headers=ah,
            json={
                "full_name": "Parent One",
                "email": "p1@stjude.edu",
                "password": "ParentPass#2026!",
                "role_slug": "parent",
            },
        )
    ).json()

    # Setup session, class, 2 sections, subject, staff/teachers, allocations
    sess = (
        await client.post(
            "/api/v1/academics/sessions",
            headers=ah,
            json={
                "name": "2026-27",
                "start_date": "2026-04-01",
                "end_date": "2027-03-31",
                "is_active": True,
            },
        )
    ).json()
    cls = (
        await client.post(
            "/api/v1/academics/classes",
            headers=ah,
            json={"name": "Grade 10", "numeric_order": 10},
        )
    ).json()
    t1_staff = (
        await client.post(
            "/api/v1/academics/staff",
            headers=ah,
            json={
                "user_id": t1_u["id"],
                "employee_code": "EMP-01",
                "full_name": "Teacher One",
                "joining_date": "2025-06-01",
                "is_teacher": True,
            },
        )
    ).json()
    t2_staff = (
        await client.post(
            "/api/v1/academics/staff",
            headers=ah,
            json={
                "user_id": t2_u["id"],
                "employee_code": "EMP-02",
                "full_name": "Teacher Two",
                "joining_date": "2025-06-01",
                "is_teacher": True,
            },
        )
    ).json()

    sec_a = (
        await client.post(
            "/api/v1/academics/sections",
            headers=ah,
            json={
                "class_id": cls["id"],
                "name": "A",
                "class_teacher_id": t1_staff["teacher_id"],
            },
        )
    ).json()
    sec_b = (
        await client.post(
            "/api/v1/academics/sections",
            headers=ah,
            json={
                "class_id": cls["id"],
                "name": "B",
                "class_teacher_id": t2_staff["teacher_id"],
            },
        )
    ).json()
    subj = (
        await client.post(
            "/api/v1/academics/subjects",
            headers=ah,
            json={"code": "MATH10", "name": "Mathematics", "subject_type": "core"},
        )
    ).json()
    await client.post(
        "/api/v1/academics/allocations",
        headers=ah,
        json={
            "academic_session_id": sess["id"],
            "section_id": sec_a["id"],
            "subject_id": subj["id"],
            "teacher_id": t1_staff["teacher_id"],
        },
    )

    st1 = (
        await client.post(
            "/api/v1/academics/students",
            headers=ah,
            json={
                "user_id": s1_u["id"],
                "admission_no": "ADM-101",
                "full_name": "Student One",
                "admission_date": "2026-04-01",
                "section_id": sec_a["id"],
                "academic_session_id": sess["id"],
                "roll_number": 1,
            },
        )
    ).json()
    st2 = (
        await client.post(
            "/api/v1/academics/students",
            headers=ah,
            json={
                "user_id": s2_u["id"],
                "admission_no": "ADM-102",
                "full_name": "Student Two",
                "admission_date": "2026-04-01",
                "section_id": sec_b["id"],
                "academic_session_id": sess["id"],
                "roll_number": 1,
            },
        )
    ).json()

    p1_profile = (
        await client.post(
            "/api/v1/academics/parents",
            headers=ah,
            json={
                "user_id": p1_u["id"],
                "full_name": "Parent One",
                "email": "p1@stjude.edu",
            },
        )
    ).json()
    await client.post(
        "/api/v1/academics/parents/links",
        headers=ah,
        json={"student_id": st1["id"], "parent_id": p1_profile["id"], "relationship": "mother"},
    )

    # 1. Teacher 1 checks authoritative today endpoint, fails on past/future date (400),
    # marks today's attendance once (200), and cannot modify once submitted (409)
    t1_auth = await _login(
        client, email="t1@stjude.edu", password="TeacherPass#2026!", school_slug="st-jude"
    )
    t1_h = {"Authorization": f"Bearer {t1_auth['access_token']}"}
    today_res = await client.get("/api/v1/attendance/today", headers=t1_h)
    assert today_res.status_code == 200
    today_iso = today_res.json()["today"]

    # Backdated attendance is strictly rejected (400)
    past_res = await client.post(
        "/api/v1/attendance/students/mark",
        headers=t1_h,
        json={
            "academic_session_id": sess["id"],
            "section_id": sec_a["id"],
            "attendance_date": "2025-01-10",
            "entries": [{"student_id": st1["id"], "status": "present"}],
        },
    )
    assert past_res.status_code == 400

    mark_res = await client.post(
        "/api/v1/attendance/students/mark",
        headers=t1_h,
        json={
            "academic_session_id": sess["id"],
            "section_id": sec_a["id"],
            "attendance_date": today_iso,
            "entries": [{"student_id": st1["id"], "status": "present"}],
        },
    )
    assert mark_res.status_code == 200
    assert mark_res.json()[0]["sync_version"] == 1

    # Re-submitting / changing submitted attendance is strictly rejected (409)
    resubmit_res = await client.post(
        "/api/v1/attendance/students/mark",
        headers=t1_h,
        json={
            "academic_session_id": sess["id"],
            "section_id": sec_a["id"],
            "attendance_date": today_iso,
            "entries": [{"student_id": st1["id"], "status": "absent"}],
        },
    )
    assert resubmit_res.status_code == 409

    # Teacher 1 CANNOT mark or view Teacher 2's unassigned Section B -> 403!
    assert (
        await client.post(
            "/api/v1/attendance/students/mark",
            headers=t1_h,
            json={
                "academic_session_id": sess["id"],
                "section_id": sec_b["id"],
                "attendance_date": today_iso,
                "entries": [{"student_id": st2["id"], "status": "absent"}],
            },
        )
    ).status_code == 403
    assert (
        await client.get(
            f"/api/v1/attendance/students/class/{sec_b['id']}?attendance_date={today_iso}",
            headers=t1_h,
        )
    ).status_code == 403

    # 2. Offline sync immutability & date-lock test:
    # Once submitted, offline sync NEVER overwrites (even if expected_sync_version == 1)
    now = datetime.now(UTC)
    sync_conflict = await client.post(
        "/api/v1/attendance/students/sync",
        headers=t1_h,
        json={
            "items": [
                {
                    "academic_session_id": sess["id"],
                    "section_id": sec_a["id"],
                    "student_id": st1["id"],
                    "attendance_date": today_iso,
                    "status": "absent",
                    "expected_sync_version": 1,
                    "client_updated_at": (now - timedelta(minutes=10)).isoformat(),
                    "source_device_id": "android-device-1",
                },
                {
                    "academic_session_id": sess["id"],
                    "section_id": sec_a["id"],
                    "student_id": st1["id"],
                    "attendance_date": "2025-01-10",
                    "status": "absent",
                    "expected_sync_version": 0,
                    "client_updated_at": now.isoformat(),
                    "source_device_id": "android-device-1",
                },
            ]
        },
    )
    assert sync_conflict.status_code == 200
    assert len(sync_conflict.json()["synced"]) == 0
    assert len(sync_conflict.json()["conflicts"]) == 2
    assert sync_conflict.json()["conflicts"][0]["server_status"] == "present"

    # Teacher 2 syncs today's unsubmitted attendance for Section B -> succeeds once, then locks
    t2_auth = await _login(
        client, email="t2@stjude.edu", password="TeacherPass#2026!", school_slug="st-jude"
    )
    t2_h = {"Authorization": f"Bearer {t2_auth['access_token']}"}
    sync_ok = await client.post(
        "/api/v1/attendance/students/sync",
        headers=t2_h,
        json={
            "items": [
                {
                    "academic_session_id": sess["id"],
                    "section_id": sec_b["id"],
                    "student_id": st2["id"],
                    "attendance_date": today_iso,
                    "status": "late",
                    "expected_sync_version": 0,
                    "client_updated_at": now.isoformat(),
                    "source_device_id": "android-device-2",
                }
            ]
        },
    )
    assert sync_ok.status_code == 200
    assert sync_ok.json()["synced"][0]["status"] == "late"
    assert sync_ok.json()["synced"][0]["sync_version"] == 1

    # 3. Student 1 sees own attendance (200), but CANNOT access Student 2 (403)
    s1_auth = await _login(
        client, email="s1@stjude.edu", password="StudentPass#2026!", school_slug="st-jude"
    )
    s1_h = {"Authorization": f"Bearer {s1_auth['access_token']}"}
    assert (
        await client.get(f"/api/v1/attendance/students/{st1['id']}", headers=s1_h)
    ).status_code == 200
    assert (
        await client.get(f"/api/v1/attendance/students/{st2['id']}", headers=s1_h)
    ).status_code == 403

    # 4. Parent 1 sees linked Student 1 (200), but CANNOT access unlinked Student 2 (403)
    p1_auth = await _login(
        client, email="p1@stjude.edu", password="ParentPass#2026!", school_slug="st-jude"
    )
    p1_h = {"Authorization": f"Bearer {p1_auth['access_token']}"}
    children = (await client.get("/api/v1/academics/parents/me/children", headers=p1_h)).json()
    assert [c["id"] for c in children] == [st1["id"]]
    assert (
        await client.get(f"/api/v1/attendance/students/{st1['id']}", headers=p1_h)
    ).status_code == 200
    assert (
        await client.get(f"/api/v1/attendance/students/{st2['id']}", headers=p1_h)
    ).status_code == 403

    # 5. Staff attendance: past date rejected (400), Admin marks today once (200),
    # re-submission rejected (409), and Teacher 1 sees only own record
    staff_bad_date = await client.post(
        "/api/v1/attendance/staff/mark",
        headers=ah,
        json={
            "attendance_date": "2025-01-10",
            "entries": [{"staff_id": t1_staff["id"], "status": "present"}],
        },
    )
    assert staff_bad_date.status_code == 400

    staff_mark = await client.post(
        "/api/v1/attendance/staff/mark",
        headers=ah,
        json={
            "attendance_date": today_iso,
            "entries": [
                {"staff_id": t1_staff["id"], "status": "present"},
                {"staff_id": t2_staff["id"], "status": "late", "remarks": "Traffic"},
            ],
        },
    )
    assert staff_mark.status_code == 200

    staff_resubmit = await client.post(
        "/api/v1/attendance/staff/mark",
        headers=ah,
        json={
            "attendance_date": today_iso,
            "entries": [{"staff_id": t1_staff["id"], "status": "absent"}],
        },
    )
    assert staff_resubmit.status_code == 409

    t1_staff_view = (await client.get("/api/v1/attendance/staff", headers=t1_h)).json()
    assert len(t1_staff_view) == 1
    assert t1_staff_view[0]["staff_id"] == t1_staff["id"]

    # 6. PostgreSQL RLS isolation: Oakridge context sees 0 St. Jude students
    session_factory = get_session_factory()
    async with session_factory() as session:
        await set_tenant_context(
            session,
            school_id=uuid.UUID(seeded_tenants["active_school_id"]),
            is_platform_admin=False,
        )
        assert (
            await session.execute(select(Student).where(Student.id == uuid.UUID(st1["id"])))
        ).scalar_one_or_none() is None
