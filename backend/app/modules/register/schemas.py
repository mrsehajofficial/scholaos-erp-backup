from __future__ import annotations

import uuid
from datetime import date
from typing import Any, Literal

from pydantic import BaseModel, Field

RegisterSheetPageType = Literal[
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
]

SubjectDiaryPageType = Literal[
    "timetable",
    "class_wise_syllabus",
    "notebook_book_term1",
    "notebook_book_term2",
    "class_test_term1",
    "class_test_term2",
    "result",
    "minutes_of_meeting",
]

LdpRegisterPageType = Literal["duty_roster", "observation"]

ProgressTone = Literal["good", "improving", "attention"]


class LdpSheetUpsertPayload(BaseModel):
    title: str = Field(default="", max_length=160)
    sheet_date: date | None = None
    month_label: str = Field(default="", max_length=64)
    columns_json: list[Any] = Field(default_factory=list)
    entries_json: dict[str, Any] = Field(default_factory=dict)
    meta_json: dict[str, Any] = Field(default_factory=dict)


class SubjectDiarySheetUpsertPayload(BaseModel):
    title: str = Field(default="", max_length=160)
    columns_json: list[Any] = Field(default_factory=list)
    entries_json: dict[str, Any] = Field(default_factory=dict)
    meta_json: dict[str, Any] = Field(default_factory=dict)


class RegisterSheetUpsertPayload(BaseModel):
    title: str = Field(default="", max_length=160)
    sheet_date: date | None = None
    month_label: str = Field(default="", max_length=48)
    columns_json: list[Any] = Field(default_factory=list)
    entries_json: dict[str, Any] = Field(default_factory=dict)
    meta_json: dict[str, Any] = Field(default_factory=dict)


class ProgressNoteCreatePayload(BaseModel):
    student_id: uuid.UUID
    entry_date: date
    tone: ProgressTone = "improving"
    highlights: list[str] = Field(default_factory=list)
    remarks: str = Field(default="", max_length=2000)


class ProgressNoteUpdatePayload(BaseModel):
    entry_date: date
    tone: ProgressTone = "improving"
    highlights: list[str] = Field(default_factory=list)
    remarks: str = Field(default="", max_length=2000)


ComplaintConsentMode = Literal["in_person", "phone", "written", "whatsapp"]


class ComplaintCreatePayload(BaseModel):
    complaint_date: date | None = None
    student_id: uuid.UUID | None = None
    student_name: str = Field(default="", max_length=160)
    class_label: str = Field(default="", max_length=80)
    complaint_details: str = Field(min_length=3, max_length=4000)
    assigned_to_user_id: uuid.UUID | None = None
    # Who actually received the complaint (defaults to the logged-in person registering it)
    received_by_user_id: uuid.UUID | None = None
    received_by_name: str = Field(default="", max_length=160)
    deadline_date: date | None = None


class ComplaintUpdatePayload(BaseModel):
    """Admin-only edits while a complaint is pending."""

    complaint_details: str | None = Field(default=None, min_length=3, max_length=4000)
    assigned_to_user_id: uuid.UUID | None = None
    clear_assignment: bool = False
    deadline_date: date | None = None
    clear_deadline: bool = False
    remarks: str | None = Field(default=None, max_length=2000)
    resolution: str | None = Field(default=None, max_length=4000)


class ComplaintNotePayload(BaseModel):
    note: str = Field(min_length=2, max_length=2000)


class ComplaintClosePayload(BaseModel):
    resolution: str = Field(min_length=3, max_length=4000)
    resolution_date: date | None = None
    remarks: str = Field(default="", max_length=2000)
    parent_consent_given: bool
    parent_consent_by: str = Field(default="", max_length=160)
    parent_consent_mode: ComplaintConsentMode | None = None
    parent_consent_note: str = Field(default="", max_length=2000)


class ComplaintReopenPayload(BaseModel):
    reason: str = Field(min_length=3, max_length=2000)
