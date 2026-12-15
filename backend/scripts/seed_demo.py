"""Development-only demo data seeder (clearly labelled sample data)."""

from __future__ import annotations

import asyncio
from datetime import date, timedelta

from sqlalchemy import select

from app.core.config import get_settings
from app.core.database import dispose_engine, get_session_factory, set_tenant_context
from app.core.security import hash_password
from app.modules.academics.models import (
    AcademicSession,
    ClassSubject,
    Enrollment,
    Homework,
    Parent,
    SchoolClass,
    Section,
    Staff,
    Student,
    StudentParentLink,
    Subject,
    Teacher,
)
from app.modules.attendance.models import StaffAttendanceRecord, StudentAttendanceRecord
from app.modules.auth.models import User
from app.modules.rbac.catalog import ensure_rbac_catalog
from app.modules.rbac.models import Role, UserRole
from app.modules.tenancy.models import School, SchoolSettings

DEMO_ACCOUNTS = [
    ("admin@greenfield.demo", "School Admin (Demo)", "school_admin"),
    ("principal@greenfield.demo", "Dr. Meera Nair (Demo)", "principal"),
    ("viceprincipal@greenfield.demo", "Rohan Kulkarni (Demo)", "vice_principal"),
    ("teacher@greenfield.demo", "Ananya Sharma (Demo)", "teacher"),
    ("classteacher@greenfield.demo", "Vikram Patel (Demo)", "class_teacher"),
    ("exams@greenfield.demo", "Suresh Iyer (Demo)", "exam_controller"),
    ("accounts@greenfield.demo", "Priya Menon (Demo)", "accountant"),
    ("student@greenfield.demo", "Aarav Verma (Demo)", "student"),
    ("parent@greenfield.demo", "Kavita Verma (Demo)", "parent"),
]


async def seed() -> None:
    settings = get_settings()
    if settings.environment == "production":
        raise RuntimeError("Refusing to seed demo accounts in production environment.")

    try:
        session_factory = get_session_factory()
        async with session_factory() as session:
            await set_tenant_context(session, school_id=None, is_platform_admin=True)
            await ensure_rbac_catalog(session)

            sys_roles = {
                r.slug: r
                for r in (await session.execute(select(Role).where(Role.school_id.is_(None))))
                .scalars()
                .all()
            }

            # 1. Platform Super Admin (Demo)
            super_admin = (
                await session.execute(
                    select(User).where(
                        User.school_id.is_(None), User.email == "superadmin@scholaos.demo"
                    )
                )
            ).scalar_one_or_none()
            if super_admin is None:
                super_admin = User(
                    school_id=None,
                    email="superadmin@scholaos.demo",
                    password_hash=hash_password("DemoPass#2026!"),
                    full_name="Platform Super Admin (Demo)",
                    primary_role="super_admin",
                    is_platform_admin=True,
                    is_active=True,
                )
                session.add(super_admin)
                await session.flush()

            sa_ur = (
                await session.execute(
                    select(UserRole).where(
                        UserRole.user_id == super_admin.id,
                        UserRole.role_id == sys_roles["super_admin"].id,
                    )
                )
            ).scalar_one_or_none()
            if sa_ur is None:
                session.add(
                    UserRole(
                        school_id=None,
                        user_id=super_admin.id,
                        role_id=sys_roles["super_admin"].id,
                    )
                )

            # 2. Primary Demo School
            school = (
                await session.execute(select(School).where(School.slug == "greenfield-demo"))
            ).scalar_one_or_none()
            if school is None:
                school = School(
                    name="Greenfield International Academy [DEMO]",
                    slug="greenfield-demo",
                    code="GFIA-DEMO",
                    status="active",
                    currency_code="INR",
                    timezone="Asia/Kolkata",
                    branding_json={
                        "primary_color": "#4F46E5",
                        "tagline": "Sample Demo Institution",
                    },
                )
                session.add(school)
                await session.flush()

            if (
                await session.execute(
                    select(SchoolSettings).where(SchoolSettings.school_id == school.id)
                )
            ).scalar_one_or_none() is None:
                session.add(SchoolSettings(school_id=school.id, attendance_mode="both"))

            # 3. Demo Role Users
            created_users: dict[str, User] = {}
            for email, full_name, role_slug in DEMO_ACCOUNTS:
                user = (
                    await session.execute(
                        select(User).where(User.school_id == school.id, User.email == email)
                    )
                ).scalar_one_or_none()
                if user is None:
                    user = User(
                        school_id=school.id,
                        email=email,
                        password_hash=hash_password("DemoPass#2026!"),
                        full_name=full_name,
                        primary_role=role_slug,
                        is_platform_admin=False,
                        is_active=True,
                    )
                    session.add(user)
                    await session.flush()
                created_users[role_slug] = user

                existing_ur = (
                    await session.execute(
                        select(UserRole).where(
                            UserRole.user_id == user.id,
                            UserRole.role_id == sys_roles[role_slug].id,
                        )
                    )
                ).scalar_one_or_none()
                if existing_ur is None:
                    session.add(
                        UserRole(
                            school_id=school.id,
                            user_id=user.id,
                            role_id=sys_roles[role_slug].id,
                        )
                    )

            # 3B. Phase 3 Sample Academics & Comprehensive Attendance for greenfield-demo
            existing_sess = (
                await session.execute(
                    select(AcademicSession).where(
                        AcademicSession.school_id == school.id,
                        AcademicSession.name == "2026-27 [DEMO]",
                    )
                )
            ).scalar_one_or_none()
            if existing_sess is None:
                acad_sess = AcademicSession(
                    school_id=school.id,
                    name="2026-27 [DEMO]",
                    start_date=date(2026, 4, 1),
                    end_date=date(2027, 3, 31),
                    is_active=True,
                )
                session.add(acad_sess)
                await session.flush()

                g9 = SchoolClass(school_id=school.id, name="Grade 9", numeric_order=9)
                g10 = SchoolClass(school_id=school.id, name="Grade 10", numeric_order=10)
                session.add_all([g9, g10])
                await session.flush()

                t_staff = Staff(
                    school_id=school.id,
                    user_id=created_users["teacher"].id,
                    employee_code="GF-T01",
                    full_name=created_users["teacher"].full_name,
                    department="Mathematics",
                    designation="Senior Teacher",
                    joining_date=date(2023, 6, 1),
                )
                ct_staff = Staff(
                    school_id=school.id,
                    user_id=created_users["class_teacher"].id,
                    employee_code="GF-T02",
                    full_name=created_users["class_teacher"].full_name,
                    department="Science",
                    designation="Class Teacher",
                    joining_date=date(2022, 6, 1),
                )
                session.add_all([t_staff, ct_staff])
                await session.flush()

                t_prof = Teacher(
                    school_id=school.id,
                    staff_id=t_staff.id,
                    user_id=created_users["teacher"].id,
                    qualification="M.Sc. Mathematics",
                    specialization="Algebra & Calculus",
                )
                ct_prof = Teacher(
                    school_id=school.id,
                    staff_id=ct_staff.id,
                    user_id=created_users["class_teacher"].id,
                    qualification="M.Sc. Physics",
                    specialization="Physics",
                )
                session.add_all([t_prof, ct_prof])
                await session.flush()

                sec_9a = Section(
                    school_id=school.id, class_id=g9.id, name="A", class_teacher_id=t_prof.id
                )
                sec_10a = Section(
                    school_id=school.id, class_id=g10.id, name="A", class_teacher_id=ct_prof.id
                )
                session.add_all([sec_9a, sec_10a])
                await session.flush()

                math_subj = Subject(
                    school_id=school.id, code="MATH10", name="Mathematics", subject_type="core"
                )
                sci_subj = Subject(
                    school_id=school.id, code="SCI10", name="Science", subject_type="core"
                )
                session.add_all([math_subj, sci_subj])
                await session.flush()

                alloc_math = ClassSubject(
                    school_id=school.id,
                    academic_session_id=acad_sess.id,
                    section_id=sec_10a.id,
                    subject_id=math_subj.id,
                    teacher_id=t_prof.id,
                )
                alloc_sci = ClassSubject(
                    school_id=school.id,
                    academic_session_id=acad_sess.id,
                    section_id=sec_10a.id,
                    subject_id=sci_subj.id,
                    teacher_id=ct_prof.id,
                )
                session.add_all([alloc_math, alloc_sci])
                await session.flush()

                st_aarav = Student(
                    school_id=school.id,
                    user_id=created_users["student"].id,
                    admission_no="GF-2026-001",
                    full_name="Aarav Verma (Demo)",
                    admission_date=date(2024, 4, 1),
                    gender="male",
                )
                st_diya = Student(
                    school_id=school.id,
                    user_id=None,
                    admission_no="GF-2026-002",
                    full_name="Diya Verma (Demo)",
                    admission_date=date(2025, 4, 1),
                    gender="female",
                )
                session.add_all([st_aarav, st_diya])
                await session.flush()

                session.add_all(
                    [
                        Enrollment(
                            school_id=school.id,
                            academic_session_id=acad_sess.id,
                            student_id=st_aarav.id,
                            section_id=sec_10a.id,
                            roll_number=1,
                        ),
                        Enrollment(
                            school_id=school.id,
                            academic_session_id=acad_sess.id,
                            student_id=st_diya.id,
                            section_id=sec_9a.id,
                            roll_number=1,
                        ),
                    ]
                )

                parent_row = Parent(
                    school_id=school.id,
                    user_id=created_users["parent"].id,
                    full_name=created_users["parent"].full_name,
                    email=created_users["parent"].email,
                )
                session.add(parent_row)
                await session.flush()
                session.add_all(
                    [
                        StudentParentLink(
                            school_id=school.id,
                            student_id=st_aarav.id,
                            parent_id=parent_row.id,
                            relationship="mother",
                        ),
                        StudentParentLink(
                            school_id=school.id,
                            student_id=st_diya.id,
                            parent_id=parent_row.id,
                            relationship="mother",
                        ),
                    ]
                )

                today = date.today()
                session.add_all(
                    [
                        Homework(
                            school_id=school.id,
                            class_subject_id=alloc_math.id,
                            title="Quadratic Equations Practice Set [DEMO]",
                            instructions="Complete exercises 4.1 Q1-Q10.",
                            due_date=today + timedelta(days=3),
                            created_by_user_id=created_users["teacher"].id,
                        ),
                        StudentAttendanceRecord(
                            school_id=school.id,
                            academic_session_id=acad_sess.id,
                            section_id=sec_10a.id,
                            student_id=st_aarav.id,
                            attendance_date=today,
                            status="present",
                            marked_by_user_id=created_users["teacher"].id,
                        ),
                        StudentAttendanceRecord(
                            school_id=school.id,
                            academic_session_id=acad_sess.id,
                            section_id=sec_9a.id,
                            student_id=st_diya.id,
                            attendance_date=today,
                            status="late",
                            remarks="School bus delay",
                            marked_by_user_id=created_users["teacher"].id,
                        ),
                        StaffAttendanceRecord(
                            school_id=school.id,
                            staff_id=t_staff.id,
                            attendance_date=today,
                            status="present",
                            recorded_by_user_id=created_users["school_admin"].id,
                        ),
                    ]
                )

            # 4. Second Demo School for multi-tenancy verification
            school_b = (
                await session.execute(select(School).where(School.slug == "riverside-demo"))
            ).scalar_one_or_none()
            if school_b is None:
                school_b = School(
                    name="Riverside STEM Academy [DEMO]",
                    slug="riverside-demo",
                    code="RSA-DEMO",
                    status="active",
                    currency_code="INR",
                    timezone="Asia/Kolkata",
                    branding_json={"primary_color": "#059669"},
                )
                session.add(school_b)
                await session.flush()
                session.add(SchoolSettings(school_id=school_b.id, attendance_mode="daily"))
                admin_b = User(
                    school_id=school_b.id,
                    email="admin@riverside.demo",
                    password_hash=hash_password("DemoPass#2026!"),
                    full_name="Riverside Admin (Demo)",
                    primary_role="school_admin",
                    is_platform_admin=False,
                    is_active=True,
                )
                session.add(admin_b)
                await session.flush()
                session.add(
                    UserRole(
                        school_id=school_b.id,
                        user_id=admin_b.id,
                        role_id=sys_roles["school_admin"].id,
                    )
                )

            await session.commit()
            print("Seeded RBAC catalog and demo schools ('greenfield-demo', 'riverside-demo').")
    finally:
        await dispose_engine()


if __name__ == "__main__":
    asyncio.run(seed())
