from __future__ import annotations

from datetime import date

import pytest
from httpx import AsyncClient

from app.core.database import get_session_factory, set_tenant_context
from app.core.security import hash_password
from app.modules.academics.models import Staff, Student, Teacher
from app.modules.auth.models import User
from app.modules.tenancy.models import School, SchoolSettings


@pytest.mark.asyncio
async def test_student_behaviour_improvement_trajectory_and_enriched_360_profile(
    client: AsyncClient,
) -> None:
    sf = get_session_factory()
    async with sf() as session:
        await set_tenant_context(session, school_id=None, is_platform_admin=True)
        school = School(
            name="Cosmonaut Behaviour & 360 School",
            slug="cis-beh-360",
            code="CIS-B360",
            status="active",
            currency_code="INR",
            timezone="Asia/Kolkata",
        )
        session.add(school)
        await session.flush()
        session.add(SchoolSettings(school_id=school.id, attendance_mode="both"))

        admin_u = User(
            school_id=school.id,
            email="admin@cis-beh.edu",
            password_hash=hash_password("AdminPass#2026!"),
            full_name="Behaviour Admin",
            primary_role="school_admin",
            is_platform_admin=False,
            is_active=True,
        )
        teacher_u = User(
            school_id=school.id,
            email="teacher@cis-beh.edu",
            password_hash=hash_password("TeacherPass#2026!"),
            full_name="Class Teacher",
            primary_role="teacher",
            is_platform_admin=False,
            is_active=True,
        )
        student_u = User(
            school_id=school.id,
            email="arav@cis-beh.edu",
            password_hash=hash_password("StudentPass#2026!"),
            full_name="Arav Sharma",
            primary_role="student",
            is_platform_admin=False,
            is_active=True,
        )
        other_u = User(
            school_id=school.id,
            email="other@cis-beh.edu",
            password_hash=hash_password("StudentPass#2026!"),
            full_name="Other Student",
            primary_role="student",
            is_platform_admin=False,
            is_active=True,
        )
        session.add_all([admin_u, teacher_u, student_u, other_u])
        await session.flush()

        staff_rec = Staff(
            school_id=school.id,
            user_id=teacher_u.id,
            employee_code="TCH-BEH-01",
            full_name="Class Teacher",
            department="Academics",
            designation="PGT",
            joining_date=date(2025, 4, 1),
        )
        session.add(staff_rec)
        await session.flush()

        teacher_rec = Teacher(
            school_id=school.id,
            staff_id=staff_rec.id,
            user_id=teacher_u.id,
            qualification="B.Ed",
            specialization="Science",
        )
        st_rec = Student(
            school_id=school.id,
            user_id=student_u.id,
            admission_no="BEH-001",
            full_name="Arav Sharma",
            father_name="Rajesh Sharma",
            mother_name="Meena Sharma",
            admission_date=date(2026, 4, 1),
            status="active",
        )
        other_st = Student(
            school_id=school.id,
            user_id=other_u.id,
            admission_no="BEH-002",
            full_name="Other Student",
            admission_date=date(2026, 4, 1),
            status="active",
        )
        session.add_all([teacher_rec, st_rec, other_st])
        await session.commit()
        teacher_id_str = str(teacher_rec.id)
        student_id_str = str(st_rec.id)
        other_student_id_str = str(other_st.id)

    async def login(email: str, password: str) -> dict[str, str]:
        res = await client.post(
            "/api/v1/auth/login",
            json={"email": email, "password": password, "school_slug": "cis-beh-360"},
        )
        assert res.status_code == 200, res.text
        return {"Authorization": f"Bearer {res.json()['access_token']}"}

    ah = await login("admin@cis-beh.edu", "AdminPass#2026!")
    th = await login("teacher@cis-beh.edu", "TeacherPass#2026!")
    sh = await login("arav@cis-beh.edu", "StudentPass#2026!")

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
            json={"name": "8th", "numeric_order": 8},
        )
    ).json()
    sec = (
        await client.post(
            "/api/v1/academics/sections",
            headers=ah,
            json={
                "class_id": cls["id"],
                "name": "Neptune",
                "capacity": 40,
                "class_teacher_id": teacher_id_str,
            },
        )
    ).json()

    # Enroll both students in 8th - Neptune
    for sid, roll in [(student_id_str, 1), (other_student_id_str, 2)]:
        enr_res = await client.post(
            f"/api/v1/academics/students/{sid}/enroll",
            headers=ah,
            json={
                "academic_session_id": sess["id"],
                "section_id": sec["id"],
                "roll_number": roll,
            },
        )
        assert enr_res.status_code == 200, enr_res.text

    # Student cannot record behaviour
    forbidden_beh = await client.post(
        "/api/v1/academics/behaviour",
        headers=sh,
        json={
            "student_id": student_id_str,
            "category": "classroom_conduct",
            "evaluation_type": "exemplary",
        },
    )
    assert forbidden_beh.status_code == 403

    # Student cannot view another student's 360 profile
    forbidden_360 = await client.get(
        f"/api/v1/academics/students/{other_student_id_str}/profile",
        headers=sh,
    )
    assert forbidden_360.status_code == 403

    # Teacher marks warning (-3) Day 1, Improving (+3) Day 2, Exemplary (+5) Day 3
    r1 = await client.post(
        "/api/v1/academics/behaviour",
        headers=th,
        json={
            "student_id": student_id_str,
            "observed_date": "2026-12-01",
            "category": "punctuality",
            "evaluation_type": "needs_improvement",
            "title": "Late arrival to homeroom",
        },
    )
    assert r1.status_code == 201, r1.text

    r2 = await client.post(
        "/api/v1/academics/behaviour",
        headers=th,
        json={
            "student_id": student_id_str,
            "observed_date": "2026-12-04",
            "category": "punctuality",
            "evaluation_type": "improving",
            "title": "On time all week",
            "remarks": "Great turnaround in morning punctuality",
        },
    )
    assert r2.status_code == 201, r2.text

    # Batch mark Exemplary (+5) for Arav and Improving (+3) for Other Student on Day 3
    r3 = await client.post(
        "/api/v1/academics/behaviour/batch",
        headers=th,
        json={
            "section_id": sec["id"],
            "observed_date": "2026-12-08",
            "entries": [
                {
                    "student_id": student_id_str,
                    "evaluation_type": "exemplary",
                    "category": "academic_effort",
                    "remarks": "Led science lab group effectively",
                },
                {
                    "student_id": other_student_id_str,
                    "evaluation_type": "improving",
                    "category": "classroom_conduct",
                },
            ],
        },
    )
    assert r3.status_code == 201, r3.text
    assert r3.json()["recorded_count"] == 2

    # Admin approves teacher-submitted behaviour entries before they count in trajectory
    pend_beh = (
        await client.get(
            "/api/v1/approvals?status=pending&request_type=behaviour_record",
            headers=ah,
        )
    ).json()
    for item in pend_beh:
        ap = await client.post(
            f"/api/v1/approvals/{item['source']}/{item['id']}/approve",
            headers=ah,
            json={"remark": "Verified"},
        )
        assert ap.status_code == 200, ap.text

    # Verify 360 profile returns ascending behaviour trajectory: 75 -> 72 -> 75 -> 80
    prof_res = await client.get(
        f"/api/v1/academics/students/{student_id_str}/profile",
        headers=ah,
    )
    assert prof_res.status_code == 200, prof_res.text
    prof = prof_res.json()
    assert prof["can_edit_profile"] is True
    beh = prof["behaviour"]
    assert beh["baseline_score"] == 75
    assert beh["current_score"] == 80
    assert beh["net_delta"] == 5
    assert beh["trend_direction"] == "improving"
    scores = [pt["score"] for pt in beh["trajectory"]]
    assert scores == [75, 72, 75, 80]

    # Student can view their own enriched 360 profile (read-only)
    self_prof = await client.get(
        f"/api/v1/academics/students/{student_id_str}/profile",
        headers=sh,
    )
    assert self_prof.status_code == 200
    assert self_prof.json()["can_edit_profile"] is False
    assert self_prof.json()["behaviour"]["current_score"] == 80

    # Behaviour overview shows upward cohort progression & 2 improving students
    ov_res = await client.get(
        f"/api/v1/academics/behaviour/overview?section_id={sec['id']}",
        headers=th,
    )
    assert ov_res.status_code == 200
    ov = ov_res.json()
    assert ov["summary"]["improving_students_count"] == 2
    assert ov["summary"]["average_score"] == 79.0
    assert ov["trend_series"][-1]["score"] > ov["trend_series"][0]["score"]
