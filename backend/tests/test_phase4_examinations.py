from __future__ import annotations

import uuid
from decimal import Decimal

import pytest
from httpx import AsyncClient
from sqlalchemy import update
from sqlalchemy.exc import DBAPIError

from app.core.database import get_session_factory, set_tenant_context
from app.modules.examinations.models import Mark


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
async def test_exam_workflow_missing_vs_zero_and_published_immutability(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    sa_auth = await _login(client, email="superadmin@scholaos.edu", password="SuperPass#2026!")
    sa_h = {"Authorization": f"Bearer {sa_auth['access_token']}"}
    await client.post(
        "/api/v1/platform/schools",
        headers=sa_h,
        json={
            "name": "Beacon High",
            "slug": "beacon",
            "code": "BCN-1",
            "initial_admin": {
                "full_name": "Beacon Admin",
                "email": "admin@beacon.edu",
                "password": "AdminPass#2026!",
            },
        },
    )
    admin_auth = await _login(
        client, email="admin@beacon.edu", password="AdminPass#2026!", school_slug="beacon"
    )
    ah = {"Authorization": f"Bearer {admin_auth['access_token']}"}

    t_u = (
        await client.post(
            "/api/v1/users",
            headers=ah,
            json={
                "full_name": "Math Teacher",
                "email": "math@beacon.edu",
                "password": "TeacherPass#2026!",
                "role_slug": "teacher",
            },
        )
    ).json()
    ec_u = (
        await client.post(
            "/api/v1/users",
            headers=ah,
            json={
                "full_name": "Exam Controller",
                "email": "ec@beacon.edu",
                "password": "ControllerPass#2026!",
                "role_slug": "exam_controller",
            },
        )
    ).json()
    s1_u = (
        await client.post(
            "/api/v1/users",
            headers=ah,
            json={
                "full_name": "Student Alpha",
                "email": "s1@beacon.edu",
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
                "full_name": "Student Beta",
                "email": "s2@beacon.edu",
                "password": "StudentPass#2026!",
                "role_slug": "student",
            },
        )
    ).json()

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
    t_staff = (
        await client.post(
            "/api/v1/academics/staff",
            headers=ah,
            json={
                "user_id": t_u["id"],
                "employee_code": "BT-01",
                "full_name": "Math Teacher",
                "joining_date": "2025-06-01",
                "is_teacher": True,
            },
        )
    ).json()
    sec = (
        await client.post(
            "/api/v1/academics/sections",
            headers=ah,
            json={"class_id": cls["id"], "name": "A", "class_teacher_id": t_staff["teacher_id"]},
        )
    ).json()
    subj = (
        await client.post(
            "/api/v1/academics/subjects",
            headers=ah,
            json={"code": "MATH", "name": "Mathematics"},
        )
    ).json()
    await client.post(
        "/api/v1/academics/allocations",
        headers=ah,
        json={
            "academic_session_id": sess["id"],
            "section_id": sec["id"],
            "subject_id": subj["id"],
            "teacher_id": t_staff["teacher_id"],
        },
    )
    st1 = (
        await client.post(
            "/api/v1/academics/students",
            headers=ah,
            json={
                "user_id": s1_u["id"],
                "admission_no": "B-01",
                "full_name": "Student Alpha",
                "admission_date": "2026-04-01",
                "section_id": sec["id"],
                "academic_session_id": sess["id"],
            },
        )
    ).json()
    st2 = (
        await client.post(
            "/api/v1/academics/students",
            headers=ah,
            json={
                "user_id": s2_u["id"],
                "admission_no": "B-02",
                "full_name": "Student Beta",
                "admission_date": "2026-04-01",
                "section_id": sec["id"],
                "academic_session_id": sess["id"],
            },
        )
    ).json()

    ec_auth = await _login(
        client, email="ec@beacon.edu", password="ControllerPass#2026!", school_slug="beacon"
    )
    ec_h = {"Authorization": f"Bearer {ec_auth['access_token']}"}
    t_auth = await _login(
        client, email="math@beacon.edu", password="TeacherPass#2026!", school_slug="beacon"
    )
    t_h = {"Authorization": f"Bearer {t_auth['access_token']}"}

    await client.post(
        "/api/v1/examinations/grading-systems",
        headers=ec_h,
        json={
            "name": "Standard 100",
            "is_default": True,
            "bands": [
                {"min_pct": "80", "max_pct": "100", "grade_label": "A", "is_passing": True},
                {"min_pct": "40", "max_pct": "79.99", "grade_label": "B", "is_passing": True},
                {"min_pct": "0", "max_pct": "39.99", "grade_label": "F", "is_passing": False},
            ],
        },
    )
    atype = (
        await client.post(
            "/api/v1/examinations/assessment-types",
            headers=ec_h,
            json={"code": "unit_test", "name": "Unit Test", "default_weight": "1.00"},
        )
    ).json()

    assess = (
        await client.post(
            "/api/v1/examinations/assessments",
            headers=t_h,
            json={
                "academic_session_id": sess["id"],
                "assessment_type_id": atype["id"],
                "section_id": sec["id"],
                "subject_id": subj["id"],
                "assigned_teacher_id": t_staff["teacher_id"],
                "name": "Unit Test 1 — Algebra",
                "max_marks": "50",
                "passing_marks": "20",
                "assessment_date": "2026-07-15",
                "difficulty_level": "challenging",
                "difficulty_weight": "1.15",
            },
        )
    ).json()
    aid = assess["id"]

    # Missing mark CANNOT be given 0 (422)
    bad_missing = await client.put(
        f"/api/v1/examinations/assessments/{aid}/marks",
        headers=t_h,
        json={"entries": [{"student_id": st2["id"], "status": "missing", "marks_obtained": "0"}]},
    )
    assert bad_missing.status_code == 422

    # Enter valid marks: st1=42 (present), st2=missing (null)
    marks_res = await client.put(
        f"/api/v1/examinations/assessments/{aid}/marks",
        headers=t_h,
        json={
            "entries": [
                {"student_id": st1["id"], "status": "present", "marks_obtained": "42"},
                {"student_id": st2["id"], "status": "missing", "marks_obtained": None},
            ]
        },
    )
    assert marks_res.status_code == 200
    st1_mark_id = marks_res.json()[0]["id"]

    # Unapproved assessment CANNOT be published (409)
    assert (
        await client.post(f"/api/v1/examinations/assessments/{aid}/publish", headers=ec_h)
    ).status_code == 409

    # Workflow: submit -> review -> approve -> publish
    assert (
        await client.post(f"/api/v1/examinations/assessments/{aid}/submit", headers=t_h)
    ).status_code == 200
    assert (
        await client.post(f"/api/v1/examinations/assessments/{aid}/review", headers=ec_h)
    ).status_code == 200
    assert (
        await client.post(f"/api/v1/examinations/assessments/{aid}/approve", headers=ec_h)
    ).status_code == 200
    assert (
        await client.post(f"/api/v1/examinations/assessments/{aid}/publish", headers=ec_h)
    ).status_code == 200

    # Published marks CANNOT be overwritten via API (409)
    assert (
        await client.put(
            f"/api/v1/examinations/assessments/{aid}/marks",
            headers=t_h,
            json={
                "entries": [
                    {"student_id": st1["id"], "status": "present", "marks_obtained": "49"}
                ]
            },
        )
    ).status_code == 409

    # Published marks CANNOT be overwritten directly in PostgreSQL (trigger blocks it)
    session_factory = get_session_factory()
    async with session_factory() as session:
        await set_tenant_context(
            session, school_id=uuid.UUID(admin_auth["user"]["school_id"]), is_platform_admin=False
        )
        with pytest.raises(DBAPIError):
            await session.execute(
                update(Mark)
                .where(Mark.id == uuid.UUID(st1_mark_id))
                .values(marks_obtained=Decimal("49"))
            )
        await session.rollback()

    # Auditable mark amendment succeeds when approved
    amend_req = await client.post(
        f"/api/v1/examinations/marks/{st1_mark_id}/amendments",
        headers=t_h,
        json={"new_status": "present", "new_marks": "45", "reason": "Re-totalling verified"},
    )
    assert amend_req.status_code == 201
    amend_id = amend_req.json()["id"]

    amend_ok = await client.post(
        f"/api/v1/examinations/amendments/{amend_id}/approve",
        headers=ec_h,
    )
    assert amend_ok.status_code == 200
    assert amend_ok.json()["status"] == "approved"

    # Student 1 sees own published result (45/50 = 90%, grade A), blocked from Student 2 (403)
    s1_auth = await _login(
        client, email="s1@beacon.edu", password="StudentPass#2026!", school_slug="beacon"
    )
    s1_h = {"Authorization": f"Bearer {s1_auth['access_token']}"}
    res_s1 = await client.get(f"/api/v1/examinations/students/{st1['id']}/results", headers=s1_h)
    assert res_s1.status_code == 200
    assert res_s1.json()[0]["percentage"] == 90.0
    assert res_s1.json()[0]["grade"] == "A"
    assert (
        await client.get(f"/api/v1/examinations/students/{st2['id']}/results", headers=s1_h)
    ).status_code == 403
    assert ec_u["id"] != t_u["id"]
