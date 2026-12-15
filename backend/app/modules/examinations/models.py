from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class GradingSystem(Base):
    """Per-school configurable grading scale."""

    __tablename__ = "grading_systems"
    __table_args__ = (
        UniqueConstraint("school_id", "id", name="uq_grading_systems_school_id_id"),
        UniqueConstraint("school_id", "name", name="uq_grading_systems_school_name"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    is_default: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="false"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class GradingBand(Base):
    """Percentage band mapping to grade label and grade point."""

    __tablename__ = "grading_bands"
    __table_args__ = (
        CheckConstraint("max_pct >= min_pct", name="band_pct_range_valid"),
        ForeignKeyConstraint(
            ["school_id", "grading_system_id"],
            ["grading_systems.school_id", "grading_systems.id"],
            name="fk_gb_school_gs",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    grading_system_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    min_pct: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False)
    max_pct: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False)
    grade_label: Mapped[str] = mapped_column(String(16), nullable=False)
    grade_point: Mapped[Decimal | None] = mapped_column(Numeric(4, 2), nullable=True)
    is_passing: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="true"
    )


class AssessmentType(Base):
    """Configurable assessment categories (daily, weekly, unit, midterm, annual, etc.)."""

    __tablename__ = "assessment_types"
    __table_args__ = (
        UniqueConstraint("school_id", "id", name="uq_assessment_types_school_id_id"),
        UniqueConstraint("school_id", "code", name="uq_assessment_types_school_code"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    code: Mapped[str] = mapped_column(String(48), nullable=False)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    default_weight: Mapped[Decimal] = mapped_column(
        Numeric(5, 2), nullable=False, default=Decimal("1.00"), server_default="1.00"
    )


class Examination(Base):
    """Formal examination period grouping multiple subject assessments."""

    __tablename__ = "examinations"
    __table_args__ = (
        UniqueConstraint("school_id", "id", name="uq_examinations_school_id_id"),
        ForeignKeyConstraint(
            ["school_id", "academic_session_id"],
            ["academic_sessions.school_id", "academic_sessions.id"],
            name="fk_exam_school_session",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "grading_system_id"],
            ["grading_systems.school_id", "grading_systems.id"],
            name="fk_exam_school_gs",
            ondelete="RESTRICT",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    academic_session_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    grading_system_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[date] = mapped_column(Date, nullable=False)
    status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="scheduled", server_default="scheduled"
    )


class Assessment(Base):
    """Individual subject assessment with difficulty, syllabus coverage, and approval workflow."""

    __tablename__ = "assessments"
    __table_args__ = (
        UniqueConstraint("school_id", "id", name="uq_assessments_school_id_id"),
        CheckConstraint("max_marks > 0", name="assessment_max_marks_pos"),
        CheckConstraint(
            "passing_marks >= 0 AND passing_marks <= max_marks",
            name="assessment_passing_marks_valid",
        ),
        CheckConstraint(
            "difficulty_level IN ('easy', 'moderate', 'challenging', 'rigorous')",
            name="assessment_difficulty_valid",
        ),
        CheckConstraint(
            "status IN ('draft', 'submitted', 'reviewed', 'approved', 'published')",
            name="assessment_status_valid",
        ),
        ForeignKeyConstraint(
            ["school_id", "examination_id"],
            ["examinations.school_id", "examinations.id"],
            name="fk_assess_school_exam",
            ondelete="SET NULL",
        ),
        ForeignKeyConstraint(
            ["school_id", "academic_session_id"],
            ["academic_sessions.school_id", "academic_sessions.id"],
            name="fk_assess_school_session",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "assessment_type_id"],
            ["assessment_types.school_id", "assessment_types.id"],
            name="fk_assess_school_type",
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["school_id", "section_id"],
            ["sections.school_id", "sections.id"],
            name="fk_assess_school_section",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "subject_id"],
            ["subjects.school_id", "subjects.id"],
            name="fk_assess_school_subject",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "assigned_teacher_id"],
            ["teachers.school_id", "teachers.id"],
            name="fk_assess_school_teacher",
            ondelete="SET NULL",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    examination_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    academic_session_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    assessment_type_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    section_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    subject_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    assigned_teacher_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), nullable=True
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    max_marks: Mapped[Decimal] = mapped_column(Numeric(7, 2), nullable=False)
    passing_marks: Mapped[Decimal] = mapped_column(Numeric(7, 2), nullable=False)
    assessment_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    difficulty_level: Mapped[str] = mapped_column(
        String(24), nullable=False, default="moderate", server_default="moderate"
    )
    difficulty_weight: Mapped[Decimal] = mapped_column(
        Numeric(4, 2), nullable=False, default=Decimal("1.00"), server_default="1.00"
    )
    syllabus_coverage_pct: Mapped[Decimal] = mapped_column(
        Numeric(5, 2), nullable=False, default=Decimal("100.00"), server_default="100.00"
    )
    status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="draft", server_default="draft", index=True
    )
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    published_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class AssessmentTopicCoverage(Base):
    """Maps an assessment to covered syllabus topics for topic-wise weakness analytics."""

    __tablename__ = "assessment_topic_coverage"
    __table_args__ = (
        UniqueConstraint(
            "school_id", "assessment_id", "syllabus_topic_id", name="uq_atc_assessment_topic"
        ),
        ForeignKeyConstraint(
            ["school_id", "assessment_id"],
            ["assessments.school_id", "assessments.id"],
            name="fk_atc_school_assess",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "syllabus_topic_id"],
            ["syllabus_topics.school_id", "syllabus_topics.id"],
            name="fk_atc_school_topic",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    assessment_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    syllabus_topic_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    max_marks_share: Mapped[Decimal] = mapped_column(Numeric(7, 2), nullable=False)


class Mark(Base):
    """Student mark record enforcing Missing/Absent != Zero and published immutability."""

    __tablename__ = "marks"
    __table_args__ = (
        UniqueConstraint("school_id", "id", name="uq_marks_school_id_id"),
        UniqueConstraint(
            "school_id", "assessment_id", "student_id", name="uq_marks_assess_student"
        ),
        CheckConstraint(
            "status IN ('present', 'absent', 'exempted', 'missing')",
            name="mark_status_valid",
        ),
        CheckConstraint(
            "(status = 'present' AND marks_obtained IS NOT NULL AND marks_obtained >= 0) "
            "OR (status IN ('absent', 'exempted', 'missing') AND marks_obtained IS NULL)",
            name="missing_vs_zero_guard",
        ),
        ForeignKeyConstraint(
            ["school_id", "assessment_id"],
            ["assessments.school_id", "assessments.id"],
            name="fk_marks_school_assess",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "student_id"],
            ["students.school_id", "students.id"],
            name="fk_marks_school_student",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    assessment_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    student_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    marks_obtained: Mapped[Decimal | None] = mapped_column(Numeric(7, 2), nullable=True)
    remarks: Mapped[str | None] = mapped_column(String(255), nullable=True)
    entered_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class AssessmentWorkflowEvent(Base):
    """Immutable workflow history for assessment submissions, reviews, approvals, publication."""

    __tablename__ = "assessment_workflow_events"
    __table_args__ = (
        ForeignKeyConstraint(
            ["school_id", "assessment_id"],
            ["assessments.school_id", "assessments.id"],
            name="fk_awe_school_assess",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    assessment_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    from_status: Mapped[str] = mapped_column(String(24), nullable=False)
    to_status: Mapped[str] = mapped_column(String(24), nullable=False)
    action: Mapped[str] = mapped_column(String(32), nullable=False)
    notes: Mapped[str | None] = mapped_column(Text, nullable=True)
    actor_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class MarkAmendment(Base):
    """Auditable amendment request and approval for published marks."""

    __tablename__ = "mark_amendments"
    __table_args__ = (
        CheckConstraint(
            "status IN ('pending', 'approved', 'rejected')",
            name="amendment_status_valid",
        ),
        ForeignKeyConstraint(
            ["school_id", "mark_id"],
            ["marks.school_id", "marks.id"],
            name="fk_ma_school_mark",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    mark_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    previous_status: Mapped[str] = mapped_column(String(16), nullable=False)
    previous_marks: Mapped[Decimal | None] = mapped_column(Numeric(7, 2), nullable=True)
    new_status: Mapped[str] = mapped_column(String(16), nullable=False)
    new_marks: Mapped[Decimal | None] = mapped_column(Numeric(7, 2), nullable=True)
    reason: Mapped[str] = mapped_column(Text, nullable=False)
    requested_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    approved_by: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="pending", server_default="pending"
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
