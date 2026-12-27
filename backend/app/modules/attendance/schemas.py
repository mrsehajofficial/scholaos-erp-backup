from __future__ import annotations

import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

StudentAttendanceStatus = Literal["present", "absent", "late", "excused", "half_day"]
StaffAttendanceStatus = Literal["present", "late", "half_day", "on_leave", "absent"]


class StudentAttendanceEntry(BaseModel):
    model_config = ConfigDict(extra="forbid")
    student_id: uuid.UUID
    status: StudentAttendanceStatus
    remarks: str | None = Field(default=None, max_length=255)
    homework_completed: bool | None = None
    book_completed: bool | None = None
    uniform_proper: bool | None = None
    uniform_remark: str | None = Field(default=None, max_length=255)


class AttendanceTodayResponse(BaseModel):
    today: date
    timezone: str


class MarkStudentAttendanceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    academic_session_id: uuid.UUID
    section_id: uuid.UUID
    attendance_date: date | None = None
    class_subject_id: uuid.UUID | None = None
    entries: list[StudentAttendanceEntry] = Field(min_length=1)


class AttendanceDraftResponse(BaseModel):
    section_id: uuid.UUID
    attendance_date: date
    saved_at: str | None = None
    saved_by_name: str | None = None
    entries: list[StudentAttendanceEntry] = Field(default_factory=list)


class OfflineAttendanceSyncItem(BaseModel):
    model_config = ConfigDict(extra="forbid")
    academic_session_id: uuid.UUID
    section_id: uuid.UUID
    student_id: uuid.UUID
    attendance_date: date
    class_subject_id: uuid.UUID | None = None
    status: StudentAttendanceStatus
    remarks: str | None = Field(default=None, max_length=255)
    expected_sync_version: int = Field(default=0, ge=0)
    client_updated_at: datetime
    source_device_id: str = Field(min_length=2, max_length=64)


class OfflineAttendanceSyncRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    items: list[OfflineAttendanceSyncItem] = Field(min_length=1, max_length=500)


class AttendanceRecordItem(BaseModel):
    id: uuid.UUID
    student_id: uuid.UUID
    student_name: str
    admission_no: str
    section_id: uuid.UUID
    class_subject_id: uuid.UUID | None
    attendance_date: date
    status: str
    remarks: str | None
    homework_completed: bool | None = None
    book_completed: bool | None = None
    uniform_proper: bool | None = None
    uniform_remark: str | None = None
    sync_version: int
    updated_at: datetime


class AttendanceConflictItem(BaseModel):
    student_id: uuid.UUID
    attendance_date: date
    server_status: str
    server_sync_version: int
    reason: str


class OfflineAttendanceSyncResponse(BaseModel):
    synced: list[AttendanceRecordItem]
    conflicts: list[AttendanceConflictItem]


class StudentAttendanceSummaryResponse(BaseModel):
    student_id: uuid.UUID
    total_records: int
    present: int
    absent: int
    late: int
    excused: int
    half_day: int
    attendance_percentage: float | None
    records: list[AttendanceRecordItem]


class StaffAttendanceMarkEntry(BaseModel):
    model_config = ConfigDict(extra="forbid")
    staff_id: uuid.UUID
    status: StaffAttendanceStatus
    check_in_at: datetime | None = None
    check_out_at: datetime | None = None
    leave_type: str | None = Field(default=None, max_length=48)
    remarks: str | None = Field(default=None, max_length=255)


class MarkStaffAttendanceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    attendance_date: date | None = None
    entries: list[StaffAttendanceMarkEntry] = Field(min_length=1)


class StaffAttendanceItem(BaseModel):
    id: uuid.UUID
    staff_id: uuid.UUID
    employee_code: str
    full_name: str
    designation: str
    attendance_date: date
    status: str
    check_in_at: datetime | None
    check_out_at: datetime | None
    leave_type: str | None
    remarks: str | None
