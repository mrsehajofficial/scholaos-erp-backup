"""Idempotent rich demo data enricher for greenfield-demo in erp_dev."""

from __future__ import annotations

import argparse
import asyncio
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

from sqlalchemy import select

from app.core.config import get_settings
from app.core.database import dispose_engine, get_session_factory, set_tenant_context
from app.modules.academics.models import (
    AcademicSession,
    Enrollment,
    SchoolClass,
    Section,
    Staff,
    Student,
    Subject,
)
from app.modules.attendance.models import StaffAttendanceRecord, StudentAttendanceRecord
from app.modules.auth.models import User
from app.modules.examinations.models import Assessment, AssessmentType, Mark
from app.modules.finance.models import FeeHead, Invoice, Payment
from app.modules.notifications.models import Announcement
from app.modules.operations.models import (
    DailyThought,
    OldQuestionPaper,
    SchoolAchievement,
    SchoolEvent,
    StudentCertificate,
    StudentGatepass,
)
from app.modules.tenancy.models import School


async def enrich_demo(school_slug: str = "greenfield-demo", allow_prod: bool = False) -> None:
    settings = get_settings()
    if settings.environment == "production" and not allow_prod:
        raise RuntimeError("Refusing to seed demo data in production without --allow-prod.")

    try:
        session_factory = get_session_factory()
        async with session_factory() as session:
            await set_tenant_context(session, school_id=None, is_platform_admin=True)
            school = (
                await session.execute(select(School).where(School.slug == school_slug))
            ).scalar_one_or_none()
            if school is None:
                raise RuntimeError(f"School '{school_slug}' not found.")

            await set_tenant_context(session, school_id=school.id, is_platform_admin=False)
            admin = (
                await session.execute(
                    select(User)
                    .where(User.school_id == school.id, User.primary_role == "school_admin")
                    .limit(1)
                )
            ).scalar_one()

            acad_sess = (
                await session.execute(
                    select(AcademicSession)
                    .where(
                        AcademicSession.school_id == school.id,
                        AcademicSession.is_active.is_(True),
                    )
                    .limit(1)
                )
            ).scalar_one_or_none()
            if acad_sess is None:
                acad_sess = AcademicSession(
                    school_id=school.id,
                    name="2026-27",
                    start_date=date(2026, 4, 1),
                    end_date=date(2027, 3, 31),
                    is_active=True,
                )
                session.add(acad_sess)
                await session.flush()

            # Ensure extra classes & sections
            cls10 = (
                await session.execute(
                    select(SchoolClass).where(
                        SchoolClass.school_id == school.id, SchoolClass.name == "Grade 10"
                    )
                )
            ).scalar_one_or_none()
            if cls10 is None:
                cls10 = SchoolClass(school_id=school.id, name="Grade 10", numeric_order=10)
                session.add(cls10)
                await session.flush()

            sec10a = (
                await session.execute(
                    select(Section).where(
                        Section.school_id == school.id,
                        Section.class_id == cls10.id,
                        Section.name == "A",
                    )
                )
            ).scalar_one_or_none()
            if sec10a is None:
                sec10a = Section(school_id=school.id, class_id=cls10.id, name="A")
                session.add(sec10a)
                await session.flush()

            subj_math = (
                await session.execute(
                    select(Subject).where(
                        Subject.school_id == school.id, Subject.code == "MATH"
                    )
                )
            ).scalar_one_or_none()
            if subj_math is None:
                subj_math = Subject(school_id=school.id, name="Mathematics", code="MATH")
                session.add(subj_math)
                await session.flush()

            # Extra staff members across designations
            today = date.today()
            extra_staff = [
                ("EMP-101", "Dr. Meera Nair", "Principal", "Administration"),
                ("EMP-102", "Rohan Kulkarni", "Vice Principal", "Administration"),
                ("EMP-103", "Vikram Patel", "Senior Teacher", "Science"),
                ("EMP-104", "Priya Menon", "Accountant", "Finance"),
                ("EMP-105", "Ramesh Yadav", "Lab Assistant", "Support"),
            ]
            staff_objs: list[Staff] = []
            for code, name, desig, dept in extra_staff:
                row = (
                    await session.execute(
                        select(Staff).where(
                            Staff.school_id == school.id, Staff.employee_code == code
                        )
                    )
                ).scalar_one_or_none()
                if row is None:
                    row = Staff(
                        school_id=school.id,
                        employee_code=code,
                        full_name=name,
                        designation=desig,
                        department=dept,
                        joining_date=today - timedelta(days=180),
                        employment_status="active",
                    )
                    session.add(row)
                    await session.flush()
                staff_objs.append(row)

            # Extra students (boys & girls across months for admission trend + grades)
            demo_students = [
                ("GF-201", "Rohan Sharma", "male", today - timedelta(days=90)),
                ("GF-202", "Ananya Verma", "female", today - timedelta(days=60)),
                ("GF-203", "Kabir Malhotra", "male", today - timedelta(days=45)),
                ("GF-204", "Sneha Iyer", "female", today - timedelta(days=30)),
                ("GF-205", "Aditya Joshi", "male", today - timedelta(days=15)),
                ("GF-206", "Meera Kapoor", "female", today - timedelta(days=5)),
            ]
            student_objs: list[Student] = []
            for adm, name, gender, adm_date in demo_students:
                st = (
                    await session.execute(
                        select(Student).where(
                            Student.school_id == school.id, Student.admission_no == adm
                        )
                    )
                ).scalar_one_or_none()
                if st is None:
                    st = Student(
                        school_id=school.id,
                        admission_no=adm,
                        full_name=name,
                        gender=gender,
                        admission_date=adm_date,
                        status="active",
                    )
                    session.add(st)
                    await session.flush()
                    session.add(
                        Enrollment(
                            school_id=school.id,
                            student_id=st.id,
                            section_id=sec10a.id,
                            academic_session_id=acad_sess.id,
                            roll_number=int(adm.split("-")[1]),
                            status="active",
                        )
                    )
                student_objs.append(st)

            # 7-day student & staff attendance trends
            for d_off in range(7):
                att_date = today - timedelta(days=d_off)
                for idx, st in enumerate(student_objs):
                    exists = (
                        await session.execute(
                            select(StudentAttendanceRecord.id).where(
                                StudentAttendanceRecord.school_id == school.id,
                                StudentAttendanceRecord.student_id == st.id,
                                StudentAttendanceRecord.attendance_date == att_date,
                            )
                        )
                    ).scalar_one_or_none()
                    if exists is None:
                        session.add(
                            StudentAttendanceRecord(
                                school_id=school.id,
                                academic_session_id=acad_sess.id,
                                section_id=sec10a.id,
                                student_id=st.id,
                                attendance_date=att_date,
                                status="absent" if (idx == 5 and d_off % 2 == 0) else "present",
                                homework_completed=True,
                                book_completed=True,
                                uniform_proper=True,
                                marked_by_user_id=admin.id,
                            )
                        )
                for s_row in staff_objs:
                    s_exists = (
                        await session.execute(
                            select(StaffAttendanceRecord.id).where(
                                StaffAttendanceRecord.school_id == school.id,
                                StaffAttendanceRecord.staff_id == s_row.id,
                                StaffAttendanceRecord.attendance_date == att_date,
                            )
                        )
                    ).scalar_one_or_none()
                    if s_exists is None:
                        session.add(
                            StaffAttendanceRecord(
                                school_id=school.id,
                                staff_id=s_row.id,
                                attendance_date=att_date,
                                status="present",
                                recorded_by_user_id=admin.id,
                            )
                        )

            # Assessments & Published Marks (for exam overview, grade distribution & toppers)
            atype = (
                await session.execute(
                    select(AssessmentType).where(
                        AssessmentType.school_id == school.id, AssessmentType.code == "UT"
                    )
                )
            ).scalar_one_or_none()
            if atype is None:
                atype = AssessmentType(school_id=school.id, name="Unit Test", code="UT")
                session.add(atype)
                await session.flush()

            assess = (
                await session.execute(
                    select(Assessment).where(
                        Assessment.school_id == school.id, Assessment.name == "Midterm Mathematics"
                    )
                )
            ).scalar_one_or_none()
            if assess is None:
                assess = Assessment(
                    school_id=school.id,
                    academic_session_id=acad_sess.id,
                    section_id=sec10a.id,
                    subject_id=subj_math.id,
                    assessment_type_id=atype.id,
                    name="Midterm Mathematics",
                    assessment_date=today - timedelta(days=7),
                    max_marks=Decimal("100.00"),
                    passing_marks=Decimal("33.00"),
                    status="published",
                    published_at=datetime.now(UTC),
                )
                session.add(assess)
                await session.flush()
                scores = [95, 89, 78, 92, 67, 84]
                for st, sc in zip(student_objs, scores, strict=False):
                    session.add(
                        Mark(
                            school_id=school.id,
                            assessment_id=assess.id,
                            student_id=st.id,
                            status="present",
                            marks_obtained=Decimal(str(sc)),
                        )
                    )

            # Fee Head, Invoices & Payments
            fh = (
                await session.execute(
                    select(FeeHead).where(
                        FeeHead.school_id == school.id, FeeHead.code == "TUITION"
                    )
                )
            ).scalar_one_or_none()
            if fh is None:
                fh = FeeHead(
                    school_id=school.id, name="Tuition Fee", code="TUITION", is_recurring=True
                )
                session.add(fh)
                await session.flush()

            for idx, st in enumerate(student_objs[:4], start=1):
                inv_no = f"INV-DEMO-00{idx}"
                inv = (
                    await session.execute(
                        select(Invoice).where(
                            Invoice.school_id == school.id, Invoice.invoice_number == inv_no
                        )
                    )
                ).scalar_one_or_none()
                if inv is None:
                    paid = Decimal("15000.00") if idx <= 2 else Decimal("7500.00")
                    inv = Invoice(
                        school_id=school.id,
                        student_id=st.id,
                        academic_session_id=acad_sess.id,
                        invoice_number=inv_no,
                        issue_date=today - timedelta(days=20),
                        due_date=today + timedelta(days=10),
                        subtotal=Decimal("15000.00"),
                        concession_amount=Decimal("0.00"),
                        net_amount=Decimal("15000.00"),
                        paid_amount=paid,
                        status="paid" if paid == Decimal("15000.00") else "partial",
                    )
                    session.add(inv)
                    await session.flush()
                    session.add(
                        Payment(
                            school_id=school.id,
                            invoice_id=inv.id,
                            student_id=st.id,
                            receipt_number=f"RCP-DEMO-00{idx}",
                            idempotency_key=f"demo-pay-{idx}",
                            amount=paid,
                            payment_method="upi" if idx % 2 == 1 else "bank_transfer",
                            paid_at=datetime.now(UTC) - timedelta(days=(idx - 1) * 15),
                            collected_by=admin.id,
                        )
                    )

            # Events, Today's Thought, Achievements, Gatepasses, Certificates, Old Papers, Notice
            if (
                await session.execute(
                    select(DailyThought.id).where(DailyThought.school_id == school.id)
                )
            ).scalar_one_or_none() is None:
                session.add(
                    DailyThought(
                        school_id=school.id,
                        thought_date=today,
                        quote_text=(
                            "Education is the most powerful weapon which you can use "
                            "to change the world."
                        ),
                        author_name="Nelson Mandela",
                        created_by=admin.id,
                    )
                )

            if (
                await session.execute(
                    select(SchoolEvent.id).where(SchoolEvent.school_id == school.id)
                )
            ).scalar_one_or_none() is None:
                session.add_all(
                    [
                        SchoolEvent(
                            school_id=school.id,
                            title="Annual Science & Robotics Expo",
                            category="Academic",
                            event_date=today + timedelta(days=14),
                            description="Inter-house science models and robotics showcase.",
                            created_by=admin.id,
                        ),
                        SchoolEvent(
                            school_id=school.id,
                            title="Parent-Teacher Meeting (Term 1)",
                            category="Community",
                            event_date=today + timedelta(days=5),
                            description="Review midterm progress and attendance.",
                            created_by=admin.id,
                        ),
                    ]
                )

            if (
                await session.execute(
                    select(SchoolAchievement.id).where(SchoolAchievement.school_id == school.id)
                )
            ).scalar_one_or_none() is None:
                session.add(
                    SchoolAchievement(
                        school_id=school.id,
                        scope="student",
                        student_id=student_objs[0].id,
                        title="Regional Math Olympiad Gold Medal",
                        category="Academic",
                        achieved_date=today - timedelta(days=10),
                        created_by=admin.id,
                    )
                )

            if (
                await session.execute(
                    select(StudentGatepass.id).where(StudentGatepass.school_id == school.id)
                )
            ).scalar_one_or_none() is None:
                session.add(
                    StudentGatepass(
                        school_id=school.id,
                        student_id=student_objs[1].id,
                        issued_to_name="Rajesh Verma",
                        relation="Father",
                        reason="Dental appointment",
                        out_time=datetime.now(UTC),
                        issued_by=admin.id,
                    )
                )

            if (
                await session.execute(
                    select(StudentCertificate.id).where(StudentCertificate.school_id == school.id)
                )
            ).scalar_one_or_none() is None:
                session.add(
                    StudentCertificate(
                        school_id=school.id,
                        student_id=student_objs[0].id,
                        certificate_type="bonafide",
                        certificate_no="CERT-DEMO-2026-01",
                        issue_date=today,
                        remarks="Issued for passport verification",
                        issued_by=admin.id,
                    )
                )

            if (
                await session.execute(
                    select(OldQuestionPaper.id).where(OldQuestionPaper.school_id == school.id)
                )
            ).scalar_one_or_none() is None:
                session.add(
                    OldQuestionPaper(
                        school_id=school.id,
                        class_id=cls10.id,
                        subject_id=subj_math.id,
                        exam_year=2025,
                        title="Grade 10 Mathematics Final Exam 2025",
                        resource_url="https://example.edu/papers/grade10-math-2025.pdf",
                    )
                )

            if (
                await session.execute(
                    select(Announcement.id).where(Announcement.school_id == school.id)
                )
            ).scalar_one_or_none() is None:
                session.add(
                    Announcement(
                        school_id=school.id,
                        title="Midterm Results Published",
                        body=(
                            "Grade 10 Midterm Mathematics results are now live in "
                            "the Student & Parent portals."
                        ),
                        target_role="all",
                    )
                )

            await session.commit()
            print(f"Rich demo data seeded successfully into {school_slug}.")
    finally:
        await dispose_engine()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--school-slug", default="greenfield-demo")
    parser.add_argument("--allow-prod", action="store_true")
    args = parser.parse_args()
    asyncio.run(enrich_demo(school_slug=args.school_slug, allow_prod=args.allow_prod))
