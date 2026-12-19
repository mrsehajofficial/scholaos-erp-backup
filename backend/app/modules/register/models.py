from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Integer,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base

REGISTER_SHEET_PAGE_TYPES: tuple[str, ...] = (
    "student_profile",
    "bookset",
    "notebook_checking",
    "bag_checking",
    "reading_assessment",
    "exam_results",
    "exam_results_term2",
    "ldp_performance",
    "lesson_summary",
    "happy_calling",
    "foundation_assessment",
    "work_discipline",
    "monthly_attendance",
    "ptm_record",
)

SUBJECT_DIARY_PAGE_TYPES: tuple[str, ...] = (
    "timetable",
    "class_wise_syllabus",
    "notebook_book_term1",
    "notebook_book_term2",
    "class_test_term1",
    "class_test_term2",
    "result",
    "minutes_of_meeting",
)

LDP_REGISTER_PAGE_TYPES: tuple[str, ...] = (
    "duty_roster",
    "observation",
)


class ClassRegisterSheet(Base):
    """Tabular page/sheet inside a Class Section's online Record Register."""

    __tablename__ = "class_register_sheets"
    __table_args__ = (
        UniqueConstraint(
            "school_id",
            "academic_session_id",
            "section_id",
            "page_type",
            "sheet_key",
            name="uq_crs_section_page_sheet",
        ),
        CheckConstraint(
            "page_type IN ("
            "'student_profile', 'bookset', 'notebook_checking', 'bag_checking', "
            "'reading_assessment', 'exam_results', 'exam_results_term2', 'ldp_performance', "
            "'lesson_summary', 'happy_calling', 'foundation_assessment', 'work_discipline', "
            "'monthly_attendance', 'ptm_record'"
            ")",
            name="ck_crs_page_type_valid",
        ),
        ForeignKeyConstraint(
            ["school_id", "academic_session_id"],
            ["academic_sessions.school_id", "academic_sessions.id"],
            name="fk_crs_school_session",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "section_id"],
            ["sections.school_id", "sections.id"],
            name="fk_crs_school_section",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    academic_session_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    section_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    page_type: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    sheet_key: Mapped[str] = mapped_column(String(64), nullable=False)
    title: Mapped[str] = mapped_column(String(160), nullable=False, default="")
    sheet_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    month_label: Mapped[str] = mapped_column(String(48), nullable=False, default="")
    columns_json: Mapped[list[Any]] = mapped_column(
        JSONB, nullable=False, default=list, server_default="[]"
    )
    entries_json: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default="{}"
    )
    meta_json: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default="{}"
    )
    updated_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )


class ClassRegisterProgressNote(Base):
    """Per-student dated observation entry for Page 15 (Individual Progress Report)."""

    __tablename__ = "class_register_progress_notes"
    __table_args__ = (
        CheckConstraint(
            "tone IN ('good', 'improving', 'attention')",
            name="ck_crpn_tone_valid",
        ),
        ForeignKeyConstraint(
            ["school_id", "academic_session_id"],
            ["academic_sessions.school_id", "academic_sessions.id"],
            name="fk_crpn_school_session",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "section_id"],
            ["sections.school_id", "sections.id"],
            name="fk_crpn_school_section",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "student_id"],
            ["students.school_id", "students.id"],
            name="fk_crpn_school_student",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    academic_session_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    section_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    student_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    entry_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    tone: Mapped[str] = mapped_column(
        String(24), nullable=False, default="improving", server_default="improving"
    )
    highlights_json: Mapped[list[str]] = mapped_column(
        JSONB, nullable=False, default=list, server_default="[]"
    )
    remarks: Mapped[str] = mapped_column(Text, nullable=False, default="")
    recorded_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class SubjectTeacherDiarySheet(Base):
    """Digital sheet inside Register #2: Subject Teacher Diary (8 Index Sections)."""

    __tablename__ = "subject_teacher_diary_sheets"
    __table_args__ = (
        UniqueConstraint(
            "school_id",
            "academic_session_id",
            "class_subject_id",
            "page_type",
            "sheet_key",
            name="uq_stds_cs_page_sheet",
        ),
        CheckConstraint(
            "page_type IN ("
            "'timetable', 'class_wise_syllabus', 'notebook_book_term1', "
            "'notebook_book_term2', 'class_test_term1', 'class_test_term2', "
            "'result', 'minutes_of_meeting'"
            ")",
            name="ck_stds_page_type_valid",
        ),
        ForeignKeyConstraint(
            ["school_id", "academic_session_id"],
            ["academic_sessions.school_id", "academic_sessions.id"],
            name="fk_stds_school_session",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "class_subject_id"],
            ["class_subjects.school_id", "class_subjects.id"],
            name="fk_stds_school_class_subject",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    academic_session_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    class_subject_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), nullable=False, index=True
    )
    page_type: Mapped[str] = mapped_column(String(40), nullable=False, index=True)
    sheet_key: Mapped[str] = mapped_column(String(64), nullable=False, default="default")
    title: Mapped[str] = mapped_column(String(160), nullable=False, default="")
    columns_json: Mapped[list[Any]] = mapped_column(
        JSONB, nullable=False, default=list, server_default="[]"
    )
    entries_json: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default="{}"
    )
    meta_json: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default="{}"
    )
    updated_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )


class LdpObservationSheet(Base):
    """Digital sheet inside Register #3: LDP Observation Register (Duty Roster & 15-Mark Sheet)."""

    __tablename__ = "ldp_observation_sheets"
    __table_args__ = (
        UniqueConstraint(
            "school_id",
            "academic_session_id",
            "section_id",
            "page_type",
            "sheet_key",
            name="uq_ldp_section_page_sheet",
        ),
        CheckConstraint(
            "page_type IN ('duty_roster', 'observation')",
            name="ck_ldp_page_type_valid",
        ),
        ForeignKeyConstraint(
            ["school_id", "academic_session_id"],
            ["academic_sessions.school_id", "academic_sessions.id"],
            name="fk_ldp_school_session",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "section_id"],
            ["sections.school_id", "sections.id"],
            name="fk_ldp_school_section",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    academic_session_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    section_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    page_type: Mapped[str] = mapped_column(String(32), nullable=False, index=True)
    sheet_key: Mapped[str] = mapped_column(String(64), nullable=False)
    title: Mapped[str] = mapped_column(String(160), nullable=False, default="")
    sheet_date: Mapped[date | None] = mapped_column(Date, nullable=True, index=True)
    month_label: Mapped[str] = mapped_column(String(64), nullable=False, default="")
    columns_json: Mapped[list[Any]] = mapped_column(
        JSONB, nullable=False, default=list, server_default="[]"
    )
    entries_json: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default="{}"
    )
    meta_json: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default="{}"
    )
    updated_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )


class Complaint(Base):
    """Permanent Complaint Register entry (never deleted; closed entries keep full history)."""

    __tablename__ = "complaints"
    __table_args__ = (
        UniqueConstraint("school_id", "complaint_no", name="uq_complaints_school_no"),
        UniqueConstraint("school_id", "id", name="uq_complaints_school_id_id"),
        CheckConstraint("status IN ('pending', 'closed')", name="ck_complaints_status_valid"),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    academic_session_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    complaint_no: Mapped[int] = mapped_column(Integer, nullable=False)
    complaint_date: Mapped[date] = mapped_column(Date, nullable=False)
    student_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("students.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    student_name: Mapped[str] = mapped_column(String(160), nullable=False)
    class_label: Mapped[str] = mapped_column(String(80), nullable=False, default="")
    admission_no: Mapped[str] = mapped_column(String(48), nullable=False, default="")
    guardian_name: Mapped[str] = mapped_column(String(160), nullable=False, default="")
    complaint_details: Mapped[str] = mapped_column(Text, nullable=False)
    raised_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    raised_by_name: Mapped[str] = mapped_column(String(160), nullable=False, default="")
    received_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    received_by_name: Mapped[str] = mapped_column(String(160), nullable=False, default="")
    assigned_to_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    assigned_to_name: Mapped[str] = mapped_column(String(160), nullable=False, default="")
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="pending", server_default="pending", index=True
    )
    resolution: Mapped[str] = mapped_column(Text, nullable=False, default="")
    resolution_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    deadline_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    remarks: Mapped[str] = mapped_column(Text, nullable=False, default="")
    parent_consent_given: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    parent_consent_by: Mapped[str] = mapped_column(String(160), nullable=False, default="")
    parent_consent_mode: Mapped[str] = mapped_column(String(32), nullable=False, default="")
    parent_consent_note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    closed_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    closed_by_name: Mapped[str] = mapped_column(String(160), nullable=False, default="")
    closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    reopen_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        server_default=func.now(),
        onupdate=func.now(),
    )


class ComplaintEvent(Base):
    """Append-only history line for a complaint (registered / assigned / note / closed / ...)."""

    __tablename__ = "complaint_events"
    __table_args__ = (
        ForeignKeyConstraint(
            ["school_id", "complaint_id"],
            ["complaints.school_id", "complaints.id"],
            name="fk_complaint_events_school_complaint",
            ondelete="CASCADE",
        ),
        CheckConstraint(
            "event_type IN ('registered', 'assigned', 'updated', 'note', 'closed', 'reopened')",
            name="ck_complaint_events_type_valid",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    complaint_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    event_type: Mapped[str] = mapped_column(String(24), nullable=False)
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    actor_name: Mapped[str] = mapped_column(String(160), nullable=False, default="")
    actor_role: Mapped[str] = mapped_column(String(32), nullable=False, default="")
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    data_json: Mapped[dict[str, Any]] = mapped_column(
        JSONB, nullable=False, default=dict, server_default="{}"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
