from __future__ import annotations

import uuid
from datetime import date, datetime, time
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    Time,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class Designation(Base):
    """School-defined teacher and non-teacher designations."""

    __tablename__ = "designations"
    __table_args__ = (
        UniqueConstraint("school_id", "id", name="uq_designations_school_id_id"),
        UniqueConstraint("school_id", "name", "category", name="uq_designations_school_name_cat"),
        CheckConstraint("category IN ('teacher', 'non_teacher')", name="ck_designation_category"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(80), nullable=False)
    category: Mapped[str] = mapped_column(String(24), nullable=False, default="teacher")
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class Staff(Base):
    """School teaching and non-teaching staff directory."""

    __tablename__ = "staff"
    __table_args__ = (
        UniqueConstraint("school_id", "id", name="uq_staff_school_id_id"),
        UniqueConstraint("school_id", "employee_code", name="uq_staff_school_emp_code"),
        ForeignKeyConstraint(
            ["school_id", "designation_id"],
            ["designations.school_id", "designations.id"],
            name="fk_staff_school_designation",
            ondelete="SET NULL",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    designation_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), nullable=True, index=True
    )
    employee_code: Mapped[str] = mapped_column(String(32), nullable=False)
    full_name: Mapped[str] = mapped_column(String(160), nullable=False)
    department: Mapped[str] = mapped_column(String(80), nullable=False, default="Academics")
    designation: Mapped[str] = mapped_column(String(80), nullable=False, default="Teacher")
    phone: Mapped[str | None] = mapped_column(String(32), nullable=True)
    gender: Mapped[str | None] = mapped_column(String(24), nullable=True)
    state: Mapped[str | None] = mapped_column(String(80), nullable=True)
    city: Mapped[str | None] = mapped_column(String(80), nullable=True)
    address: Mapped[str | None] = mapped_column(Text, nullable=True)
    category: Mapped[str | None] = mapped_column(String(48), nullable=True)
    financial_status: Mapped[str | None] = mapped_column(String(48), nullable=True)
    joining_date: Mapped[date] = mapped_column(Date, nullable=False)
    employment_status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="active", server_default="active"
    )
    base_salary: Mapped[Decimal] = mapped_column(
        Numeric(14, 2), nullable=False, default=Decimal("0.00"), server_default="0.00"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class Teacher(Base):
    """Teacher profile linked to staff and user accounts."""

    __tablename__ = "teachers"
    __table_args__ = (
        UniqueConstraint("school_id", "id", name="uq_teachers_school_id_id"),
        UniqueConstraint("school_id", "user_id", name="uq_teachers_school_user"),
        ForeignKeyConstraint(
            ["school_id", "staff_id"],
            ["staff.school_id", "staff.id"],
            name="fk_teachers_school_staff",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    staff_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    qualification: Mapped[str] = mapped_column(String(160), nullable=False, default="")
    specialization: Mapped[str] = mapped_column(String(160), nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class Student(Base):
    """Student admission and academic profile."""

    __tablename__ = "students"
    __table_args__ = (
        UniqueConstraint("school_id", "id", name="uq_students_school_id_id"),
        UniqueConstraint("school_id", "admission_no", name="uq_students_school_admission_no"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    admission_no: Mapped[str] = mapped_column(String(48), nullable=False)
    full_name: Mapped[str] = mapped_column(String(160), nullable=False)
    father_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    mother_name: Mapped[str | None] = mapped_column(String(160), nullable=True)
    phone: Mapped[str | None] = mapped_column(String(32), nullable=True)
    state: Mapped[str | None] = mapped_column(String(80), nullable=True)
    city: Mapped[str | None] = mapped_column(String(80), nullable=True)
    address: Mapped[str | None] = mapped_column(Text, nullable=True)
    category: Mapped[str | None] = mapped_column(String(48), nullable=True)
    financial_status: Mapped[str | None] = mapped_column(String(48), nullable=True)
    sibling_group_key: Mapped[str | None] = mapped_column(String(120), nullable=True, index=True)
    date_of_birth: Mapped[date | None] = mapped_column(Date, nullable=True)
    gender: Mapped[str | None] = mapped_column(String(24), nullable=True)
    guardian_emergency_phone: Mapped[str | None] = mapped_column(String(32), nullable=True)
    admission_date: Mapped[date] = mapped_column(Date, nullable=False)
    status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="active", server_default="active"
    )
    anonymized_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class Parent(Base):
    """Parent / Guardian profile."""

    __tablename__ = "parents"
    __table_args__ = (
        UniqueConstraint("school_id", "id", name="uq_parents_school_id_id"),
        UniqueConstraint("school_id", "user_id", name="uq_parents_school_user"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    full_name: Mapped[str] = mapped_column(String(160), nullable=False)
    phone: Mapped[str | None] = mapped_column(String(32), nullable=True)
    email: Mapped[str] = mapped_column(String(254), nullable=False)
    occupation: Mapped[str | None] = mapped_column(String(120), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class StudentParentLink(Base):
    """Many-to-many link enabling multi-child parent profile switching."""

    __tablename__ = "student_parent_links"
    __table_args__ = (
        UniqueConstraint(
            "school_id", "student_id", "parent_id", name="uq_spl_school_student_parent"
        ),
        ForeignKeyConstraint(
            ["school_id", "student_id"],
            ["students.school_id", "students.id"],
            name="fk_spl_school_student",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "parent_id"],
            ["parents.school_id", "parents.id"],
            name="fk_spl_school_parent",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    student_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    parent_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    relationship: Mapped[str] = mapped_column(String(32), nullable=False, default="guardian")
    is_primary_contact: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    can_view_finance: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )


class AcademicSession(Base):
    """Academic year/session per school (only one active at a time)."""

    __tablename__ = "academic_sessions"
    __table_args__ = (
        UniqueConstraint("school_id", "id", name="uq_academic_sessions_school_id_id"),
        UniqueConstraint("school_id", "name", name="uq_academic_sessions_school_name"),
        CheckConstraint("end_date > start_date", name="session_dates_valid"),
        Index(
            "uq_academic_sessions_active",
            "school_id",
            unique=True,
            postgresql_where=text("is_active = true"),
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(64), nullable=False)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[date] = mapped_column(Date, nullable=False)
    is_active: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class SchoolClass(Base):
    """Grade/Class level (e.g. Grade 10)."""

    __tablename__ = "classes"
    __table_args__ = (
        UniqueConstraint("school_id", "id", name="uq_classes_school_id_id"),
        UniqueConstraint("school_id", "name", name="uq_classes_school_name"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(64), nullable=False)
    numeric_order: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    has_custom_curriculum: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )


class ClassCurriculumSubject(Base):
    """Admin-configured exact list and count of subjects taught in a specific Class."""

    __tablename__ = "class_curriculum_subjects"
    __table_args__ = (
        UniqueConstraint("school_id", "class_id", "subject_id", name="uq_class_curr_subj"),
        ForeignKeyConstraint(
            ["school_id", "class_id"],
            ["classes.school_id", "classes.id"],
            name="fk_ccs_school_class",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "subject_id"],
            ["subjects.school_id", "subjects.id"],
            name="fk_ccs_school_subject",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    class_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    subject_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class Section(Base):
    """Section within a Class (e.g. Grade 10 - Section A)."""

    __tablename__ = "sections"
    __table_args__ = (
        UniqueConstraint("school_id", "id", name="uq_sections_school_id_id"),
        UniqueConstraint("school_id", "class_id", "name", name="uq_sections_school_class_name"),
        ForeignKeyConstraint(
            ["school_id", "class_id"],
            ["classes.school_id", "classes.id"],
            name="fk_sections_school_class",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "class_teacher_id"],
            ["teachers.school_id", "teachers.id"],
            name="fk_sections_school_class_teacher",
            ondelete="SET NULL",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    class_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    name: Mapped[str] = mapped_column(String(32), nullable=False)
    class_teacher_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    capacity: Mapped[int] = mapped_column(Integer, nullable=False, default=40)


class Subject(Base):
    """School subject catalog."""

    __tablename__ = "subjects"
    __table_args__ = (
        UniqueConstraint("school_id", "id", name="uq_subjects_school_id_id"),
        UniqueConstraint("school_id", "code", name="uq_subjects_school_code"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    code: Mapped[str] = mapped_column(String(32), nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    subject_type: Mapped[str] = mapped_column(
        String(24), nullable=False, default="core", server_default="core"
    )


class ClassSubject(Base):
    """Subject allocation binding section + subject + teacher for an academic session."""

    __tablename__ = "class_subjects"
    __table_args__ = (
        UniqueConstraint("school_id", "id", name="uq_class_subjects_school_id_id"),
        UniqueConstraint(
            "school_id",
            "academic_session_id",
            "section_id",
            "subject_id",
            name="uq_class_subjects_allocation",
        ),
        ForeignKeyConstraint(
            ["school_id", "academic_session_id"],
            ["academic_sessions.school_id", "academic_sessions.id"],
            name="fk_cs_school_session",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "section_id"],
            ["sections.school_id", "sections.id"],
            name="fk_cs_school_section",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "subject_id"],
            ["subjects.school_id", "subjects.id"],
            name="fk_cs_school_subject",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "teacher_id"],
            ["teachers.school_id", "teachers.id"],
            name="fk_cs_school_teacher",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    academic_session_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    section_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    subject_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    teacher_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    weekly_periods: Mapped[int] = mapped_column(Integer, nullable=False, default=5)


class Enrollment(Base):
    """Student enrollment in a section for an academic session."""

    __tablename__ = "enrollments"
    __table_args__ = (
        UniqueConstraint(
            "school_id", "academic_session_id", "student_id", name="uq_enrollments_session_student"
        ),
        ForeignKeyConstraint(
            ["school_id", "academic_session_id"],
            ["academic_sessions.school_id", "academic_sessions.id"],
            name="fk_enroll_school_session",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "student_id"],
            ["students.school_id", "students.id"],
            name="fk_enroll_school_student",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "section_id"],
            ["sections.school_id", "sections.id"],
            name="fk_enroll_school_section",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    academic_session_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    student_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    section_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    roll_number: Mapped[int | None] = mapped_column(Integer, nullable=True)
    status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="active", server_default="active"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class TimetableSlot(Base):
    """Weekly timetable slot for a class subject allocation."""

    __tablename__ = "timetable_slots"
    __table_args__ = (
        CheckConstraint("day_of_week BETWEEN 1 AND 7", name="day_of_week_valid"),
        CheckConstraint("end_time > start_time", name="slot_time_valid"),
        ForeignKeyConstraint(
            ["school_id", "class_subject_id"],
            ["class_subjects.school_id", "class_subjects.id"],
            name="fk_tt_school_class_subject",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    class_subject_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    day_of_week: Mapped[int] = mapped_column(Integer, nullable=False)
    start_time: Mapped[time] = mapped_column(Time, nullable=False)
    end_time: Mapped[time] = mapped_column(Time, nullable=False)
    room_label: Mapped[str] = mapped_column(String(48), nullable=False, default="")


class SyllabusSemesterSchedule(Base):
    """Two-semester syllabus timing schedule (school default, per-class, or per-class-subject)."""

    __tablename__ = "syllabus_semester_schedules"
    __table_args__ = (
        CheckConstraint(
            "sem1_end_date >= sem1_start_date AND sem2_end_date >= sem2_start_date "
            "AND sem2_start_date >= sem1_end_date",
            name="ck_syllabus_sem_dates_valid",
        ),
        CheckConstraint(
            "subject_id IS NULL OR class_id IS NOT NULL",
            name="ck_syllabus_sem_scope_valid",
        ),
        ForeignKeyConstraint(
            ["school_id", "academic_session_id"],
            ["academic_sessions.school_id", "academic_sessions.id"],
            name="fk_syl_sem_school_session",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    academic_session_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    class_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("classes.id", ondelete="CASCADE"), nullable=True, index=True
    )
    subject_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("subjects.id", ondelete="CASCADE"), nullable=True, index=True
    )
    sem1_start_date: Mapped[date] = mapped_column(Date, nullable=False)
    sem1_end_date: Mapped[date] = mapped_column(Date, nullable=False)
    sem2_start_date: Mapped[date] = mapped_column(Date, nullable=False)
    sem2_end_date: Mapped[date] = mapped_column(Date, nullable=False)
    updated_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class SyllabusTopic(Base):
    """Syllabus chapter mapped to class, subject, session, semester, and milestone checklist."""

    __tablename__ = "syllabus_topics"
    __table_args__ = (
        UniqueConstraint("school_id", "id", name="uq_syllabus_topics_school_id_id"),
        CheckConstraint(
            "completion_status IN ('not_started', 'in_progress', 'completed')",
            name="syllabus_status_valid",
        ),
        CheckConstraint("semester IN (1, 2)", name="ck_syllabus_semester_valid"),
        ForeignKeyConstraint(
            ["school_id", "subject_id"],
            ["subjects.school_id", "subjects.id"],
            name="fk_syllabus_school_subject",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "class_id"],
            ["classes.school_id", "classes.id"],
            name="fk_syllabus_school_class",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "academic_session_id"],
            ["academic_sessions.school_id", "academic_sessions.id"],
            name="fk_syllabus_school_session",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    academic_session_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    class_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    subject_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    semester: Mapped[int] = mapped_column(Integer, nullable=False, default=1, server_default="1")
    chapter_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    unit_code: Mapped[str] = mapped_column(String(32), nullable=False, default="")
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="", server_default="")
    planned_hours: Mapped[int] = mapped_column(Integer, nullable=False, default=4)
    custom_start_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    custom_end_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    reading_completed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    notebook_completed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    test_completed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    unit_test_completed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    completion_status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="not_started", server_default="not_started"
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class SyllabusTopicSectionProgress(Base):
    """Per-section milestone completion state for a class-subject syllabus chapter."""

    __tablename__ = "syllabus_topic_section_progress"
    __table_args__ = (
        UniqueConstraint("school_id", "topic_id", "section_id", name="uq_stsp_topic_section"),
        CheckConstraint(
            "completion_status IN ('not_started', 'in_progress', 'completed')",
            name="ck_stsp_status_valid",
        ),
        ForeignKeyConstraint(
            ["school_id", "topic_id"],
            ["syllabus_topics.school_id", "syllabus_topics.id"],
            name="fk_stsp_school_topic",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "section_id"],
            ["sections.school_id", "sections.id"],
            name="fk_stsp_school_section",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    topic_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    section_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    reading_completed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    notebook_completed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    test_completed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    unit_test_completed: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    completion_status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="not_started", server_default="not_started"
    )
    completed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    updated_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class Homework(Base):
    """Homework posted for an allocated class subject."""

    __tablename__ = "homework"
    __table_args__ = (
        ForeignKeyConstraint(
            ["school_id", "class_subject_id"],
            ["class_subjects.school_id", "class_subjects.id"],
            name="fk_hw_school_class_subject",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    class_subject_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    instructions: Mapped[str] = mapped_column(Text, nullable=False, default="")
    due_date: Mapped[date] = mapped_column(Date, nullable=False)
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class Assignment(Base):
    """Graded assignment for an allocated class subject."""

    __tablename__ = "assignments"
    __table_args__ = (
        UniqueConstraint("school_id", "id", name="uq_assignments_school_id_id"),
        ForeignKeyConstraint(
            ["school_id", "class_subject_id"],
            ["class_subjects.school_id", "class_subjects.id"],
            name="fk_assign_school_class_subject",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    class_subject_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    max_score: Mapped[Decimal] = mapped_column(Numeric(7, 2), nullable=False, default=Decimal("10"))
    due_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    created_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class LearningMaterial(Base):
    """Study materials uploaded for a class subject."""

    __tablename__ = "learning_materials"
    __table_args__ = (
        ForeignKeyConstraint(
            ["school_id", "class_subject_id"],
            ["class_subjects.school_id", "class_subjects.id"],
            name="fk_lm_school_class_subject",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    class_subject_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    material_type: Mapped[str] = mapped_column(String(32), nullable=False, default="document")
    resource_url: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    uploaded_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class ProfileFieldDefinition(Base):
    """Admin-configurable profile fields for teachers and students."""

    __tablename__ = "profile_field_definitions"
    __table_args__ = (
        UniqueConstraint("school_id", "id", name="uq_pfd_school_id_id"),
        UniqueConstraint("school_id", "entity_type", "field_key", name="uq_pfd_school_entity_key"),
        CheckConstraint("entity_type IN ('teacher', 'student')", name="ck_pfd_entity_type"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    entity_type: Mapped[str] = mapped_column(String(24), nullable=False)
    field_key: Mapped[str] = mapped_column(String(64), nullable=False)
    label: Mapped[str] = mapped_column(String(120), nullable=False)
    field_type: Mapped[str] = mapped_column(String(24), nullable=False, default="text")
    options_json: Mapped[list | None] = mapped_column(JSONB, nullable=True)
    display_order: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    is_required: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    is_visible: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )
    is_archived: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class ProfileFieldValue(Base):
    """Stored values for dynamic profile fields (preserved across label renames/archival)."""

    __tablename__ = "profile_field_values"
    __table_args__ = (
        UniqueConstraint("school_id", "field_id", "entity_id", name="uq_pfv_school_field_entity"),
        ForeignKeyConstraint(
            ["school_id", "field_id"],
            ["profile_field_definitions.school_id", "profile_field_definitions.id"],
            name="fk_pfv_school_field",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    field_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    entity_type: Mapped[str] = mapped_column(String(24), nullable=False)
    entity_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    value_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class StudentBehaviourRecord(Base):
    """Structured student behaviour, conduct, and improvement observation record."""

    __tablename__ = "student_behaviour_records"
    __table_args__ = (
        CheckConstraint(
            "evaluation_type IN ('exemplary', 'improving', 'satisfactory', "
            "'needs_improvement', 'concern')",
            name="ck_sbr_evaluation_type_valid",
        ),
        CheckConstraint("rating BETWEEN 1 AND 5", name="ck_sbr_rating_valid"),
        CheckConstraint("score_delta BETWEEN -15 AND 15", name="ck_sbr_score_delta_valid"),
        ForeignKeyConstraint(
            ["school_id", "academic_session_id"],
            ["academic_sessions.school_id", "academic_sessions.id"],
            name="fk_sbr_school_session",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "student_id"],
            ["students.school_id", "students.id"],
            name="fk_sbr_school_student",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "section_id"],
            ["sections.school_id", "sections.id"],
            name="fk_sbr_school_section",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    academic_session_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    student_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    section_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), nullable=True, index=True
    )
    observed_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    category: Mapped[str] = mapped_column(
        String(48), nullable=False, default="classroom_conduct", server_default="classroom_conduct"
    )
    evaluation_type: Mapped[str] = mapped_column(
        String(24), nullable=False, default="improving", server_default="improving"
    )
    rating: Mapped[int] = mapped_column(Integer, nullable=False, default=4, server_default="4")
    score_delta: Mapped[int] = mapped_column(Integer, nullable=False, default=3, server_default="3")
    title: Mapped[str] = mapped_column(String(160), nullable=False, default="")
    remarks: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    recorded_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    approval_status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="approved", server_default="approved"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class SyllabusMarkRequest(Base):
    """Teacher request to mark a chapter milestone, awaiting admin approval."""

    __tablename__ = "syllabus_mark_requests"
    __table_args__ = (
        CheckConstraint(
            "milestone IN ('reading', 'notebook', 'test', 'unit_test')",
            name="ck_smr_milestone_valid",
        ),
        CheckConstraint(
            "status IN ('pending', 'approved', 'rejected')", name="ck_smr_status_valid"
        ),
        ForeignKeyConstraint(
            ["school_id", "topic_id"],
            ["syllabus_topics.school_id", "syllabus_topics.id"],
            name="fk_smr_school_topic",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "section_id"],
            ["sections.school_id", "sections.id"],
            name="fk_smr_school_section",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    topic_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    section_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    milestone: Mapped[str] = mapped_column(String(24), nullable=False)
    teacher_note: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    requested_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    reviewed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    review_remark: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
