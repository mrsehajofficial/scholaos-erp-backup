from __future__ import annotations

import json
import uuid
from datetime import UTC, date, datetime
from decimal import Decimal

import pytest
from httpx import AsyncClient

from app.core.database import get_session_factory, set_tenant_context
from app.core.security import hash_password
from app.modules.academics.models import (
    AcademicSession,
    SchoolClass,
    Section,
    Staff,
    Student,
    Subject,
)
from app.modules.attendance.models import StudentAttendanceRecord
from app.modules.auth.models import User
from app.modules.examinations.models import Assessment, AssessmentType, Mark
from app.modules.finance.models import Invoice, Payment
from app.modules.tenancy.models import School, SchoolSettings


async def _setup_school_admin(client: AsyncClient) -> tuple[str, str, uuid.UUID, uuid.UUID]:
    """Create an active school, school_admin user, and return auth/school info."""
    session_factory = get_session_factory()
    async with session_factory() as session:
        await set_tenant_context(session, school_id=None, is_platform_admin=True)
        school = School(
            name="Cosmonaut International School",
            slug="cosmonaut",
            code="CIS-01",
            status="active",
            currency_code="INR",
            timezone="Asia/Kolkata",
        )
        session.add(school)
        await session.flush()
        session.add(SchoolSettings(school_id=school.id, attendance_mode="both"))
        admin = User(
            school_id=school.id,
            email="admin@cosmonaut.edu",
            password_hash=hash_password("AdminPass#2026!"),
            full_name="CIS Admin",
            primary_role="school_admin",
            is_platform_admin=False,
            is_active=True,
        )
        teacher_user = User(
            school_id=school.id,
            email="teacher1@cosmonaut.edu",
            password_hash=hash_password("TeacherPass#2026!"),
            full_name="Rajesh Teacher",
            primary_role="teacher",
            is_platform_admin=False,
            is_active=True,
        )
        session.add_all([admin, teacher_user])
        await session.commit()
        school_id = school.id
        admin_id = admin.id

    resp = await client.post(
        "/api/v1/auth/login",
        json={
            "email": "admin@cosmonaut.edu",
            "password": "AdminPass#2026!",
            "school_slug": "cosmonaut",
        },
    )
    assert resp.status_code == 200, resp.text
    token = resp.json()["access_token"]
    return token, "cosmonaut", school_id, admin_id


@pytest.mark.asyncio
async def test_legacy_migration_stage_preview_commit_and_rollback(client: AsyncClient) -> None:
    token, _slug, _school_id, _admin_id = await _setup_school_admin(client)
    headers = {"Authorization": f"Bearer {token}"}

    # 1. Stage CSV students with 24-hex ObjectIds, 1 duplicate legacy_id, 1 invalid row
    csv_payload = (
        "legacy_id,admission_no,full_name,gender,admission_date\n"
        "6aa3acca190c9b96db901e01,ADM-901,Aarav Mehta,male,2026-04-01\n"
        "6aa3acca190c9b96db901e02,ADM-902,Diya Verma,female,2026-04-02\n"
        "6aa3acca190c9b96db901e03,ADM-901,Duplicate AdmNo,male,2026-04-03\n"
        "6aa3acca190c9b96db901e04,,Missing AdmNo,female,2026-04-04\n"
    )
    stage_resp = await client.post(
        "/api/v1/migrations/stage",
        headers=headers,
        json={
            "source_system": "gurukul_2_0",
            "entity_type": "students",
            "source_format": "csv",
            "content": csv_payload,
        },
    )
    assert stage_resp.status_code == 201, stage_resp.text
    job = stage_resp.json()
    job_id = job["id"]
    assert job["summary"]["total"] == 4
    assert job["summary"]["ready"] == 2
    assert job["summary"]["duplicate"] == 1
    assert job["summary"]["invalid"] == 1

    # 2. Preview
    prev_resp = await client.get(f"/api/v1/migrations/jobs/{job_id}/preview", headers=headers)
    assert prev_resp.status_code == 200, prev_resp.text
    preview = prev_resp.json()
    assert len(preview["rows"]) == 4

    # 3. Commit
    commit_resp = await client.post(
        f"/api/v1/migrations/jobs/{job_id}/commit",
        headers=headers,
    )
    assert commit_resp.status_code == 200, commit_resp.text
    committed = commit_resp.json()
    assert committed["status"] == "completed"
    assert committed["summary"]["imported"] == 2

    # 4. Safe retry on commit should be idempotent / fail cleanly without duplicating
    retry_resp = await client.post(
        f"/api/v1/migrations/jobs/{job_id}/commit",
        headers=headers,
    )
    assert retry_resp.status_code in (200, 400)

    # 5. Rollback
    rb_resp = await client.post(f"/api/v1/migrations/jobs/{job_id}/rollback", headers=headers)
    assert rb_resp.status_code == 200, rb_resp.text
    assert rb_resp.json()["status"] == "rolled_back"

    # 6. Stage JSON fee_payments with financial reconciliation summary
    payments_json = json.dumps(
        [
            {
                "legacy_id": "6aa3acca190c9b96db909001",
                "admission_no": "ADM-901",
                "amount": "12500.50",
                "paid_at": "2026-04-10",
                "method": "upi",
                "receipt_number": "REC-1001",
            },
            {
                "legacy_id": "6aa3acca190c9b96db909002",
                "admission_no": "ADM-902",
                "amount": "7500.00",
                "paid_at": "2026-04-11",
                "method": "cash",
                "receipt_number": "REC-1002",
            },
        ]
    )
    pay_stage = await client.post(
        "/api/v1/migrations/stage",
        headers=headers,
        json={
            "source_system": "gurukul_2_0",
            "entity_type": "fee_payments",
            "source_format": "json",
            "content": payments_json,
        },
    )
    assert pay_stage.status_code == 201, pay_stage.text
    pay_job = pay_stage.json()
    assert float(pay_job["reconciliation"]["total_amount"]) == 20000.50


@pytest.mark.asyncio
async def test_gurukul_features_and_enriched_dashboard(client: AsyncClient) -> None:
    token, slug, school_id, _admin_id = await _setup_school_admin(client)
    headers = {"Authorization": f"Bearer {token}"}

    # Seed academic structure, students (boy + girl), attendance, published marks, payment, staff
    session_factory = get_session_factory()
    today = date.today()
    async with session_factory() as session:
        await set_tenant_context(session, school_id=school_id, is_platform_admin=False)
        acad_sess = AcademicSession(
            school_id=school_id,
            name="2026-27",
            start_date=date(2026, 4, 1),
            end_date=date(2027, 3, 31),
            is_active=True,
        )
        cls = SchoolClass(school_id=school_id, name="Grade 10", numeric_order=10)
        subj = Subject(school_id=school_id, name="Mathematics", code="MATH")
        session.add_all([acad_sess, cls, subj])
        await session.flush()

        sec = Section(school_id=school_id, class_id=cls.id, name="A")
        session.add(sec)
        await session.flush()

        s1 = Student(
            school_id=school_id,
            admission_no="CIS-101",
            full_name="Kabir Singh",
            gender="male",
            admission_date=today,
            status="active",
        )
        s2 = Student(
            school_id=school_id,
            admission_no="CIS-102",
            full_name="Ananya Roy",
            gender="female",
            admission_date=today,
            status="active",
        )
        staff_row = Staff(
            school_id=school_id,
            employee_code="EMP-10",
            full_name="Rajesh Teacher",
            designation="TGT Mathematics",
            joining_date=today,
            employment_status="active",
        )
        session.add_all([s1, s2, staff_row])
        await session.flush()

        session.add_all(
            [
                StudentAttendanceRecord(
                    school_id=school_id,
                    academic_session_id=acad_sess.id,
                    student_id=s1.id,
                    section_id=sec.id,
                    attendance_date=today,
                    status="present",
                ),
                StudentAttendanceRecord(
                    school_id=school_id,
                    academic_session_id=acad_sess.id,
                    student_id=s2.id,
                    section_id=sec.id,
                    attendance_date=today,
                    status="absent",
                ),
            ]
        )

        atype = AssessmentType(school_id=school_id, name="Unit Test", code="UT")
        session.add(atype)
        await session.flush()
        assess = Assessment(
            school_id=school_id,
            academic_session_id=acad_sess.id,
            section_id=sec.id,
            subject_id=subj.id,
            assessment_type_id=atype.id,
            name="Unit Test 1",
            assessment_date=today,
            max_marks=Decimal("100.00"),
            passing_marks=Decimal("33.00"),
            status="published",
        )
        session.add(assess)
        await session.flush()

        session.add_all(
            [
                Mark(
                    school_id=school_id,
                    assessment_id=assess.id,
                    student_id=s1.id,
                    status="present",
                    marks_obtained=Decimal("94.00"),
                ),
                Mark(
                    school_id=school_id,
                    assessment_id=assess.id,
                    student_id=s2.id,
                    status="present",
                    marks_obtained=Decimal("88.00"),
                ),
            ]
        )

        inv = Invoice(
            school_id=school_id,
            student_id=s1.id,
            academic_session_id=acad_sess.id,
            invoice_number="INV-2026-01",
            issue_date=today,
            due_date=today,
            subtotal=Decimal("5000.00"),
            concession_amount=Decimal("0.00"),
            net_amount=Decimal("5000.00"),
            paid_amount=Decimal("3000.00"),
            status="partial",
        )
        session.add(inv)
        await session.flush()
        session.add(
            Payment(
                school_id=school_id,
                invoice_id=inv.id,
                student_id=s1.id,
                receipt_number="RCP-001",
                idempotency_key="idem-2026-001",
                amount=Decimal("3000.00"),
                payment_method="upi",
                paid_at=datetime.now(UTC),
            )
        )

        # Lookup teacher user id
        from sqlalchemy import select

        t_user = (
            await session.execute(select(User).where(User.email == "teacher1@cosmonaut.edu"))
        ).scalar_one()
        teacher_user_id = t_user.id
        student1_id = s1.id
        section_id = sec.id
        subject_id = subj.id
        acad_session_id = acad_sess.id
        atype_id = atype.id
        published_assess_id = assess.id
        await session.commit()

    # 1. Admin Reset Password
    reset_resp = await client.post(
        f"/api/v1/users/{teacher_user_id}/reset-password",
        headers=headers,
        json={"new_password": "NewTeacherPass#2026"},
    )
    assert reset_resp.status_code == 200, reset_resp.text
    t_login = await client.post(
        "/api/v1/auth/login",
        json={
            "email": "teacher1@cosmonaut.edu",
            "password": "NewTeacherPass#2026",
            "school_slug": slug,
        },
    )
    assert t_login.status_code == 200, t_login.text

    # 2. Gatepasses
    gp_resp = await client.post(
        "/api/v1/operations/gatepasses",
        headers=headers,
        json={
            "student_id": str(student1_id),
            "issued_to_name": "Vikram Singh",
            "relation": "Father",
            "reason": "Medical appointment",
        },
    )
    assert gp_resp.status_code == 201, gp_resp.text
    assert len((await client.get("/api/v1/operations/gatepasses", headers=headers)).json()) == 1

    # 3. Certificates
    cert_resp = await client.post(
        "/api/v1/operations/certificates",
        headers=headers,
        json={
            "student_id": str(student1_id),
            "certificate_type": "bonafide",
            "certificate_no": "CERT-2026-01",
            "issue_date": today.isoformat(),
            "remarks": "Issued for scholarship",
        },
    )
    assert cert_resp.status_code == 201, cert_resp.text
    assert len((await client.get("/api/v1/operations/certificates", headers=headers)).json()) == 1

    # 4. Events, Thoughts, Achievements, Old Papers
    ev_resp = await client.post(
        "/api/v1/operations/events",
        headers=headers,
        json={
            "title": "Annual Science Fair",
            "event_date": today.isoformat(),
            "category": "academic",
        },
    )
    assert ev_resp.status_code == 201, ev_resp.text

    th_resp = await client.post(
        "/api/v1/operations/thoughts",
        headers=headers,
        json={
            "thought_date": today.isoformat(),
            "quote_text": "Discipline is the bridge between goals and accomplishment.",
            "author_name": "Jim Rohn",
        },
    )
    assert th_resp.status_code == 201, th_resp.text

    ach_resp = await client.post(
        "/api/v1/operations/achievements",
        headers=headers,
        json={
            "title": "National Olympiad Gold",
            "scope": "student",
            "student_id": str(student1_id),
            "achieved_date": today.isoformat(),
        },
    )
    assert ach_resp.status_code == 201, ach_resp.text

    op_resp = await client.post(
        "/api/v1/operations/old-papers",
        headers=headers,
        json={
            "title": "Class 10 Math Final 2025",
            "exam_year": 2025,
            "subject_id": str(subject_id),
            "resource_url": "https://library.cosmonaut.edu/papers/math-2025.pdf",
        },
    )
    assert op_resp.status_code == 201, op_resp.text

    # 5. Class Toppers
    top_resp = await client.get(
        f"/api/v1/examinations/toppers?section_id={section_id}",
        headers=headers,
    )
    assert top_resp.status_code == 200, top_resp.text
    toppers = top_resp.json()
    assert len(toppers) == 2
    assert toppers[0]["full_name"] == "Kabir Singh"
    assert toppers[0]["rank"] == 1
    assert toppers[0]["percentage"] == 94.0

    # 6. Enriched Dashboard
    dash_resp = await client.get(
        f"/api/v1/school/dashboard?from_date={today.isoformat()}&to_date={today.isoformat()}",
        headers=headers,
    )
    assert dash_resp.status_code == 200, dash_resp.text
    dash = dash_resp.json()
    assert dash["counts"]["students"] == 2
    assert dash["counts"]["students_boys"] == 1
    assert dash["counts"]["students_girls"] == 1
    assert dash["counts"]["total_events"] == 1
    assert dash["finance"]["fee_collected_today"] == "3000.00"
    assert dash["todays_thought"]["author"] == "Jim Rohn"
    assert len(dash["payment_method_distribution"]) == 1
    assert len(dash["staff_by_designation"]) == 1
    assert len(dash["grade_distribution"]) >= 1
    assert len(dash["monthly_admission_trends"]) >= 1
    assert len(dash["class_attendance_comparison"]) == 1

    # 7. Student-wise multi-subject exam draft, marks prefill, and draft deletion
    subjs_resp = await client.get(
        f"/api/v1/examinations/students/{student1_id}/subjects",
        headers=headers,
    )
    assert subjs_resp.status_code == 200, subjs_resp.text
    subjs_data = subjs_resp.json()
    assert len(subjs_data["subjects"]) >= 1

    draft_resp = await client.post(
        "/api/v1/examinations/assessments/student-draft",
        headers=headers,
        json={
            "academic_session_id": str(acad_session_id),
            "assessment_type_id": str(atype_id),
            "section_id": str(section_id),
            "student_id": str(student1_id),
            "name": "Weekly Test 2",
            "max_marks": "50.00",
            "passing_marks": "20.00",
            "assessment_date": today.isoformat(),
            "subjects": [
                {
                    "subject_id": str(subject_id),
                    "status": "present",
                    "marks_obtained": "44.50",
                }
            ],
        },
    )
    assert draft_resp.status_code == 201, draft_resp.text
    draft_body = draft_resp.json()
    assert draft_body["saved_marks_count"] == 1
    draft_assess_id = draft_body["assessments"][0]["id"]

    marks_list_resp = await client.get(
        f"/api/v1/examinations/assessments/{draft_assess_id}/marks",
        headers=headers,
    )
    assert marks_list_resp.status_code == 200, marks_list_resp.text
    assert marks_list_resp.json()[0]["marks_obtained"] == "44.50"

    # Deleting a published assessment must fail with 409
    del_pub = await client.delete(
        f"/api/v1/examinations/assessments/{published_assess_id}",
        headers=headers,
    )
    assert del_pub.status_code == 409

    # Deleting a draft assessment succeeds with 204
    del_draft = await client.delete(
        f"/api/v1/examinations/assessments/{draft_assess_id}",
        headers=headers,
    )
    assert del_draft.status_code == 204
