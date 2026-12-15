from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column

from app.core.database import Base


class StudentAttendanceRecord(Base):
    """Daily homeroom or period/subject-wise student attendance with offline sync version."""

    __tablename__ = "attendance_records"
    __table_args__ = (
        CheckConstraint(
            "status IN ('present', 'absent', 'late', 'excused', 'half_day')",
            name="student_attendance_status_valid",
        ),
        Index(
            "uq_attendance_daily",
            "school_id",
            "student_id",
            "attendance_date",
            unique=True,
            postgresql_where=text("class_subject_id IS NULL"),
        ),
        Index(
            "uq_attendance_period",
            "school_id",
            "student_id",
            "attendance_date",
            "class_subject_id",
            unique=True,
            postgresql_where=text("class_subject_id IS NOT NULL"),
        ),
        ForeignKeyConstraint(
            ["school_id", "academic_session_id"],
            ["academic_sessions.school_id", "academic_sessions.id"],
            name="fk_att_school_session",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "section_id"],
            ["sections.school_id", "sections.id"],
            name="fk_att_school_section",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "student_id"],
            ["students.school_id", "students.id"],
            name="fk_att_school_student",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["school_id", "class_subject_id"],
            ["class_subjects.school_id", "class_subjects.id"],
            name="fk_att_school_class_subject",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    academic_session_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False)
    section_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    student_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    class_subject_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    attendance_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    remarks: Mapped[str | None] = mapped_column(String(255), nullable=True)
    homework_completed: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    book_completed: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    uniform_proper: Mapped[bool | None] = mapped_column(Boolean, nullable=True)
    uniform_remark: Mapped[str | None] = mapped_column(String(255), nullable=True)
    marked_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    sync_version: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    client_updated_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    source_device_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )


class StaffAttendanceRecord(Base):
    """Daily teacher and staff attendance (check-in/check-out/punctuality/leave)."""

    __tablename__ = "staff_attendance_records"
    __table_args__ = (
        CheckConstraint(
            "status IN ('present', 'late', 'half_day', 'on_leave', 'absent')",
            name="staff_attendance_status_valid",
        ),
        UniqueConstraint(
            "school_id", "staff_id", "attendance_date", name="uq_staff_attendance_daily"
        ),
        ForeignKeyConstraint(
            ["school_id", "staff_id"],
            ["staff.school_id", "staff.id"],
            name="fk_staff_att_school_staff",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    school_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("schools.id", ondelete="CASCADE"), nullable=False, index=True
    )
    staff_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), nullable=False, index=True)
    attendance_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    check_in_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    check_out_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    leave_type: Mapped[str | None] = mapped_column(String(48), nullable=True)
    remarks: Mapped[str | None] = mapped_column(String(255), nullable=True)
    recorded_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now()
    )
