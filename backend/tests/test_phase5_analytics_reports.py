from __future__ import annotations

import uuid
from datetime import date, timedelta
from decimal import Decimal

import pytest
from httpx import AsyncClient
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_session_factory, set_tenant_context
from app.modules.academics.models import (
    AcademicSession,
    ClassSubject,
    Enrollment,
    Parent,
    SchoolClass,
    Section,
    Staff,
    Student,
    StudentParentLink,
    Subject,
    SyllabusTopic,
    Teacher,
)
from app.modules.attendance.models import StudentAttendanceRecord
from app.modules.examinations.models import (
    Assessment,
    AssessmentTopicCoverage,
    AssessmentType,
    Mark,
)
from app.modules.tenancy.models import School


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


async def _setup_phase5_fixture(
    client: AsyncClient, session: AsyncSession
) -> dict[str, object]:
    sa_tok = await _login(client, "superadmin@scholaos.edu", "SuperPass#2026!")
    mk_school = await client.post(
        "/api/v1/platform/schools",
        headers=_hdrs(sa_tok),
        json={
            "name": "Phase5 Academy",
            "slug": "phase5-academy",
            "code": "P5AC",
            "initial_admin": {
                "full_name": "P5 Admin",
                "email": "admin@p5.demo",
                "password": "Pass!12345",
            },
        },
    )
    assert mk_school.status_code in (200, 201), mk_school.text
    school = (
        await session.execute(select(School).where(School.slug == "phase5-academy"))
    ).scalar_one()

    admin_tok = await _login(client, "admin@p5.demo", "Pass!12345", "phase5-academy")
    await set_tenant_context(
        session, school_id=str(school.id), is_platform_admin=False
    )

    async def _mk_user(email: str, name: str, role_slug: str) -> uuid.UUID:
        r = await client.post(
            "/api/v1/users",
            headers=_hdrs(admin_tok),
            json={
                "full_name": name,
                "email": email,
                "password": "Pass!12345",
                "role_slug": role_slug,
            },
        )
        assert r.status_code in (200, 201), r.text
        return uuid.UUID(r.json()["id"])

    await _mk_user("principal@p5.demo", "Dr. P5 Principal", "principal")
    t1_uid = await _mk_user("t1@p5.demo", "Teacher One", "teacher")
    t2_uid = await _mk_user("t2@p5.demo", "Teacher Two", "teacher")
    s1_uid = await _mk_user("s1@p5.demo", "Student One", "student")
    s2_uid = await _mk_user("s2@p5.demo", "Student Two", "student")
    p1_uid = await _mk_user("p1@p5.demo", "Parent One", "parent")

    staff1 = Staff(
        school_id=school.id,
        user_id=t1_uid,
        employee_code="ST-1",
        full_name="Teacher One",
        department="Science",
        joining_date=date(2025, 4, 1),
    )
    staff2 = Staff(
        school_id=school.id,
        user_id=t2_uid,
        employee_code="ST-2",
        full_name="Teacher Two",
        department="Arts",
        joining_date=date(2025, 4, 1),
    )
    session.add_all([staff1, staff2])
    await session.flush()

    teacher1 = Teacher(
        school_id=school.id, staff_id=staff1.id, user_id=t1_uid, specialization="Physics"
    )
    teacher2 = Teacher(
        school_id=school.id, staff_id=staff2.id, user_id=t2_uid, specialization="History"
    )
    session.add_all([teacher1, teacher2])
    await session.flush()

    acad = AcademicSession(
        school_id=school.id,
        name="2026-2027",
        start_date=date(2026, 4, 1),
        end_date=date(2027, 3, 31),
        is_active=True,
    )
    session.add(acad)
    await session.flush()

    cls = SchoolClass(school_id=school.id, name="Grade 10", numeric_order=10)
    session.add(cls)
    await session.flush()

    sec = Section(school_id=school.id, class_id=cls.id, name="A", capacity=40)
    session.add(sec)
    await session.flush()

    subj = Subject(school_id=school.id, name="Physics", code="PHY")
    session.add(subj)
    await session.flush()

    session.add(
        ClassSubject(
            school_id=school.id,
            academic_session_id=acad.id,
            section_id=sec.id,
            subject_id=subj.id,
            teacher_id=teacher1.id,
        )
    )

    topic = SyllabusTopic(
        school_id=school.id,
        academic_session_id=acad.id,
        subject_id=subj.id,
        class_id=cls.id,
        unit_code="U1",
        title="Kinematics",
        completion_status="completed",
    )
    session.add(topic)
    await session.flush()

    st1 = Student(
        school_id=school.id,
        user_id=s1_uid,
        admission_no="P5-001",
        full_name="Student One",
        admission_date=date(2025, 4, 1),
        status="active",
    )
    st2 = Student(
        school_id=school.id,
        user_id=s2_uid,
        admission_no="P5-002",
        full_name="Student Two",
        admission_date=date(2025, 4, 1),
        status="active",
    )
    parent1 = Parent(
        school_id=school.id,
        user_id=p1_uid,
        full_name="Parent One",
        email="p1@p5.demo",
        phone="555-0101",
    )
    session.add_all([st1, st2, parent1])
    await session.flush()

    session.add(
        StudentParentLink(
            school_id=school.id,
            student_id=st1.id,
            parent_id=parent1.id,
            relationship="mother",
            is_primary_contact=True,
        )
    )
    session.add_all(
        [
            Enrollment(
                school_id=school.id,
                academic_session_id=acad.id,
                student_id=st1.id,
                section_id=sec.id,
                roll_number=1,
                status="active",
            ),
            Enrollment(
                school_id=school.id,
                academic_session_id=acad.id,
                student_id=st2.id,
                section_id=sec.id,
                roll_number=2,
                status="active",
            ),
        ]
    )

    # Attendance for st1
    for i in range(4):
        session.add(
            StudentAttendanceRecord(
                school_id=school.id,
                academic_session_id=acad.id,
                student_id=st1.id,
                section_id=sec.id,
                attendance_date=date(2026, 5, 1) + timedelta(days=i),
                status="present" if i < 3 else "absent",
                marked_by_user_id=t1_uid,
            )
        )

    atype = AssessmentType(school_id=school.id, code="unit_test", name="Unit Test")
    session.add(atype)
    await session.flush()

    # 3 published assessments + 1 absent mark (to prove missing/absent != 0)
    specs = [
        (
            "Unit Test 1",
            Decimal("20.00"),
            Decimal("8.00"),
            date(2026, 5, 10),
            Decimal("12.00"),
            "present",
        ),  # 60%
        (
            "Unit Test 2",
            Decimal("50.00"),
            Decimal("20.00"),
            date(2026, 6, 10),
            Decimal("40.00"),
            "present",
        ),  # 80%
        (
            "Midterm",
            Decimal("100.00"),
            Decimal("40.00"),
            date(2026, 7, 10),
            Decimal("90.00"),
            "present",
        ),  # 90%
        (
            "Quiz Absent",
            Decimal("20.00"),
            Decimal("8.00"),
            date(2026, 7, 15),
            None,
            "absent",
        ),  # excluded
    ]
    for name, max_m, pass_m, dt, s1_val, s1_status in specs:
        a = Assessment(
            school_id=school.id,
            academic_session_id=acad.id,
            assessment_type_id=atype.id,
            section_id=sec.id,
            subject_id=subj.id,
            assigned_teacher_id=teacher1.id,
            name=name,
            max_marks=max_m,
            passing_marks=pass_m,
            assessment_date=dt,
            difficulty_level="moderate",
            difficulty_weight=Decimal("1.00"),
            syllabus_coverage_pct=Decimal("50.00"),
            status="published",
        )
        session.add(a)
        await session.flush()
        session.add(
            AssessmentTopicCoverage(
                school_id=school.id,
                assessment_id=a.id,
                syllabus_topic_id=topic.id,
                max_marks_share=max_m,
            )
        )
        session.add(
            Mark(
                school_id=school.id,
                assessment_id=a.id,
                student_id=st1.id,
                marks_obtained=s1_val,
                status=s1_status,
                entered_by=t1_uid,
            )
        )
        # st2 only has 1 low mark (20%) to test insufficient_data & support list
        if name == "Midterm":
            session.add(
                Mark(
                    school_id=school.id,
                    assessment_id=a.id,
                    student_id=st2.id,
                    marks_obtained=Decimal("25.00"),
                    status="present",
                    entered_by=t1_uid,
                )
            )

    await session.commit()
    return {
        "school_slug": school.slug,
        "section_id": str(sec.id),
        "teacher1_id": str(teacher1.id),
        "teacher2_id": str(teacher2.id),
        "st1_id": str(st1.id),
        "st2_id": str(st2.id),
    }


@pytest.mark.asyncio
async def test_phase5_student_class_teacher_analytics_and_pdf_report(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    async with get_session_factory()() as session:
        fx = await _setup_phase5_fixture(client, session)
    slug = str(fx["school_slug"])

    st1_tok = await _login(client, "s1@p5.demo", "Pass!12345", slug)
    st2_tok = await _login(client, "s2@p5.demo", "Pass!12345", slug)
    p1_tok = await _login(client, "p1@p5.demo", "Pass!12345", slug)
    t1_tok = await _login(client, "t1@p5.demo", "Pass!12345", slug)
    pr_tok = await _login(client, "principal@p5.demo", "Pass!12345", slug)

    # 1. Student 1: 60%, 80%, 90% => mean = 76.67%, absent quiz excluded (not 0)
    r_st1 = await client.get(
        f"/api/v1/analytics/students/{fx['st1_id']}/overview",
        headers=_hdrs(st1_tok),
    )
    assert r_st1.status_code == 200, r_st1.text
    d1 = r_st1.json()
    assert d1["sample_size"] == 3
    assert d1["missing_or_absent_count"] == 1
    assert d1["insufficient_data"] is False
    assert d1["overall_percentage"] == pytest.approx(76.67, abs=0.05)
    assert d1["trend"] == "improving"
    assert d1["attendance_percentage"] == pytest.approx(75.0, abs=0.1)
    assert len(d1["topic_mastery"]) == 1

    # 2. Student 2: only 1 graded assessment => insufficient_data=True
    r_st2 = await client.get(
        f"/api/v1/analytics/students/{fx['st2_id']}/overview",
        headers=_hdrs(st2_tok),
    )
    assert r_st2.status_code == 200
    d2 = r_st2.json()
    assert d2["insufficient_data"] is True
    assert d2["trend"] == "insufficient_data"

    # 3. Parent 1 can view linked child st1, denied unlinked st2
    r_p_ok = await client.get(
        f"/api/v1/analytics/students/{fx['st1_id']}/overview",
        headers=_hdrs(p1_tok),
    )
    assert r_p_ok.status_code == 200
    r_p_deny = await client.get(
        f"/api/v1/analytics/students/{fx['st2_id']}/overview",
        headers=_hdrs(p1_tok),
    )
    assert r_p_deny.status_code == 403

    # 4. Class analytics for Principal
    r_cls = await client.get(
        f"/api/v1/analytics/classes/{fx['section_id']}/overview",
        headers=_hdrs(pr_tok),
    )
    assert r_cls.status_code == 200, r_cls.text
    dc = r_cls.json()
    assert dc["sample_size"] >= 4
    assert dc["students_needing_support_count"] >= 1

    # 5. Teacher 1 can view own performance, denied Teacher 2's performance
    r_t1 = await client.get(
        f"/api/v1/analytics/teachers/{fx['teacher1_id']}/performance",
        headers=_hdrs(t1_tok),
    )
    assert r_t1.status_code == 200, r_t1.text
    r_t1_other = await client.get(
        f"/api/v1/analytics/teachers/{fx['teacher2_id']}/performance",
        headers=_hdrs(t1_tok),
    )
    assert r_t1_other.status_code == 403

    # 6. PDF Report Card download
    r_pdf = await client.get(
        f"/api/v1/report-cards/students/{fx['st1_id']}/download",
        headers=_hdrs(p1_tok),
    )
    assert r_pdf.status_code == 200
    assert r_pdf.headers["content-type"].startswith("application/pdf")
    assert r_pdf.content.startswith(b"%PDF-")
    assert len(r_pdf.content) > 2000

    r_pdf_deny = await client.get(
        f"/api/v1/report-cards/students/{fx['st2_id']}/download",
        headers=_hdrs(p1_tok),
    )
    assert r_pdf_deny.status_code == 403
