from __future__ import annotations

import uuid
from datetime import date, datetime, time
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field


class SessionCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=2, max_length=64)
    start_date: date
    end_date: date
    is_active: bool = False


class SessionItem(BaseModel):
    id: uuid.UUID
    name: str
    start_date: date
    end_date: date
    is_active: bool


class ClassCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=64)
    numeric_order: int = Field(default=1, ge=1, le=20)


class ClassItem(BaseModel):
    id: uuid.UUID
    name: str
    numeric_order: int


class SectionCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    class_id: uuid.UUID
    name: str = Field(min_length=1, max_length=32)
    class_teacher_id: uuid.UUID | None = None
    capacity: int = Field(default=40, ge=1, le=200)


class SectionItem(BaseModel):
    id: uuid.UUID
    class_id: uuid.UUID
    class_name: str
    name: str
    class_teacher_id: uuid.UUID | None
    capacity: int


class SubjectCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str | None = Field(default=None, max_length=32)
    name: str = Field(min_length=2, max_length=120)
    subject_type: Literal["core", "elective", "lab", "co_curricular"] = "core"


class SubjectItem(BaseModel):
    id: uuid.UUID
    code: str
    name: str
    subject_type: str


class AllocationCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    academic_session_id: uuid.UUID
    section_id: uuid.UUID
    subject_id: uuid.UUID
    teacher_id: uuid.UUID
    weekly_periods: int = Field(default=5, ge=1, le=30)


class AllocationItem(BaseModel):
    id: uuid.UUID
    academic_session_id: uuid.UUID
    section_id: uuid.UUID
    section_label: str
    subject_id: uuid.UUID
    subject_name: str
    teacher_id: uuid.UUID
    teacher_name: str
    weekly_periods: int


class DesignationCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=2, max_length=80)
    category: Literal["teacher", "non_teacher"] = "teacher"


class DesignationItem(BaseModel):
    id: uuid.UUID
    name: str
    category: str
    is_active: bool
    staff_count: int = 0


class ProfileFieldCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    entity_type: Literal["teacher", "student"]
    label: str = Field(min_length=1, max_length=120)
    field_key: str | None = Field(default=None, max_length=64)
    field_type: Literal["text", "number", "date", "select", "boolean", "textarea"] = "text"
    options: list[str] | None = None
    display_order: int = 0
    is_required: bool = False
    is_visible: bool = True


class ProfileFieldUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    label: str | None = Field(default=None, min_length=1, max_length=120)
    field_type: Literal["text", "number", "date", "select", "boolean", "textarea"] | None = None
    options: list[str] | None = None
    display_order: int | None = None
    is_required: bool | None = None
    is_visible: bool | None = None
    is_archived: bool | None = None


class ProfileFieldItem(BaseModel):
    id: uuid.UUID
    entity_type: str
    field_key: str
    label: str
    field_type: str
    options: list[str] | None = None
    display_order: int
    is_required: bool
    is_visible: bool
    is_archived: bool


class StaffCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    user_id: uuid.UUID | None = None
    email: str | None = Field(default=None, max_length=255)
    password: str | None = Field(default=None, min_length=8, max_length=128)
    employee_code: str = Field(min_length=2, max_length=32)
    full_name: str = Field(min_length=2, max_length=160)
    department: str = Field(default="Academics", max_length=80)
    designation: str = Field(default="Teacher", max_length=80)
    designation_id: uuid.UUID | None = None
    phone: str | None = Field(default=None, max_length=32)
    gender: str | None = Field(default=None, max_length=24)
    state: str | None = Field(default=None, max_length=80)
    city: str | None = Field(default=None, max_length=80)
    address: str | None = None
    category: str | None = Field(default=None, max_length=48)
    financial_status: str | None = Field(default=None, max_length=48)
    joining_date: date
    base_salary: Decimal = Field(default=Decimal("0.00"), ge=0)
    is_teacher: bool = False
    qualification: str = Field(default="", max_length=160)
    specialization: str = Field(default="", max_length=160)
    custom_fields: dict[str, str] | None = None


class StaffUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    employee_code: str | None = Field(default=None, min_length=2, max_length=48)
    full_name: str | None = Field(default=None, min_length=2, max_length=160)
    department: str | None = Field(default=None, max_length=80)
    designation: str | None = Field(default=None, max_length=80)
    designation_id: uuid.UUID | None = None
    joining_date: date | None = None
    phone: str | None = Field(default=None, max_length=32)
    gender: str | None = Field(default=None, max_length=24)
    state: str | None = Field(default=None, max_length=80)
    city: str | None = Field(default=None, max_length=80)
    address: str | None = None
    category: str | None = Field(default=None, max_length=48)
    financial_status: str | None = Field(default=None, max_length=48)
    employment_status: str | None = Field(
        default=None, pattern="^(active|inactive|on_leave|terminated)$"
    )
    base_salary: Decimal | None = Field(default=None, ge=0)
    qualification: str | None = Field(default=None, max_length=160)
    specialization: str | None = Field(default=None, max_length=160)
    custom_fields: dict[str, str] | None = None


class StaffItem(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID | None
    teacher_id: uuid.UUID | None
    employee_code: str
    full_name: str
    email: str | None = None
    department: str
    designation: str
    designation_id: uuid.UUID | None = None
    designation_category: str | None = None
    phone: str | None = None
    gender: str | None = None
    state: str | None = None
    city: str | None = None
    address: str | None = None
    category: str | None = None
    financial_status: str | None = None
    qualification: str | None = None
    specialization: str | None = None
    class_incharge: str | None = None
    joining_date: date
    employment_status: str
    base_salary: str
    primary_role: str | None = None
    is_admin: bool = False


class StudentCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    user_id: uuid.UUID | None = None
    admission_no: str = Field(min_length=1, max_length=48)
    full_name: str = Field(min_length=1, max_length=160)
    father_name: str | None = Field(default=None, max_length=160)
    mother_name: str | None = Field(default=None, max_length=160)
    phone: str | None = Field(default=None, max_length=32)
    state: str | None = Field(default=None, max_length=80)
    city: str | None = Field(default=None, max_length=80)
    address: str | None = None
    category: str | None = Field(default=None, max_length=48)
    financial_status: str | None = Field(default=None, max_length=48)
    date_of_birth: date | None = None
    gender: str | None = Field(default=None, max_length=24)
    guardian_emergency_phone: str | None = Field(default=None, max_length=32)
    admission_date: date
    section_id: uuid.UUID | None = None
    academic_session_id: uuid.UUID | None = None
    roll_number: int | None = None
    custom_fields: dict[str, str] | None = None


class StudentItem(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID | None
    admission_no: str
    full_name: str
    father_name: str | None = None
    mother_name: str | None = None
    phone: str | None = None
    state: str | None = None
    city: str | None = None
    address: str | None = None
    category: str | None = None
    financial_status: str | None = None
    date_of_birth: date | None
    gender: str | None
    guardian_emergency_phone: str | None = None
    admission_date: date
    status: str
    section_id: uuid.UUID | None = None
    section_label: str | None = None
    roll_number: int | None = None


class ParentCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    user_id: uuid.UUID
    full_name: str = Field(min_length=2, max_length=160)
    email: EmailStr
    phone: str | None = None
    occupation: str | None = None


class ParentLinkRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    student_id: uuid.UUID
    parent_id: uuid.UUID
    relationship: str = Field(default="guardian", max_length=32)
    is_primary_contact: bool = True


class TimetableSlotCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    class_subject_id: uuid.UUID
    day_of_week: int = Field(ge=1, le=7)
    start_time: time
    end_time: time
    room_label: str = Field(default="", max_length=48)


class TimetableSlotItem(BaseModel):
    id: uuid.UUID
    class_subject_id: uuid.UUID
    section_label: str
    subject_name: str
    teacher_name: str
    day_of_week: int
    start_time: time
    end_time: time
    room_label: str


class SyllabusSemesterScheduleUpsertRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    academic_session_id: uuid.UUID
    class_id: uuid.UUID | None = None
    subject_id: uuid.UUID | None = None
    sem1_start_date: date
    sem1_end_date: date
    sem2_start_date: date | None = None
    sem2_end_date: date


class SyllabusSemesterScheduleResponse(BaseModel):
    academic_session_id: uuid.UUID
    class_id: uuid.UUID | None = None
    subject_id: uuid.UUID | None = None
    scope_level: Literal["default", "school", "class", "class_subject"] = "default"
    session_name: str
    session_start_date: date
    session_end_date: date
    sem1_start_date: date
    sem1_end_date: date
    sem2_start_date: date
    sem2_end_date: date
    sem1_total_days: int
    sem2_total_days: int
    current_semester: Literal[1, 2]
    today: date
    is_customized: bool


class SyllabusClassSubjectsUpsertRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    class_id: uuid.UUID
    subject_ids: list[uuid.UUID] = Field(default_factory=list)
    also_apply_to_class_ids: list[uuid.UUID] = Field(default_factory=list)
    reset_to_default: bool = False


class SyllabusTopicCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    academic_session_id: uuid.UUID
    class_id: uuid.UUID
    subject_id: uuid.UUID
    semester: Literal[1, 2] = 1
    chapter_number: int | None = Field(default=None, ge=1, le=200)
    unit_code: str = Field(default="", max_length=32)
    title: str = Field(min_length=2, max_length=200)
    description: str = Field(default="", max_length=1000)
    planned_hours: int = Field(default=4, ge=1, le=365)
    custom_start_date: date | None = None
    custom_end_date: date | None = None
    reading_completed: bool = False
    notebook_completed: bool = False
    test_completed: bool = False
    unit_test_completed: bool = False


class SyllabusBulkChapterEntry(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=2, max_length=200)
    unit_code: str = Field(default="", max_length=32)
    description: str = Field(default="", max_length=1000)
    planned_hours: int = Field(default=4, ge=1, le=365)


class SyllabusBulkCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    academic_session_id: uuid.UUID
    class_id: uuid.UUID
    subject_id: uuid.UUID
    semester: Literal[1, 2] = 1
    chapters: list[SyllabusBulkChapterEntry] = Field(min_length=1, max_length=100)


class SyllabusStatusUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    section_id: uuid.UUID | None = None
    completion_status: Literal["not_started", "in_progress", "completed"] | None = None
    semester: Literal[1, 2] | None = None
    chapter_number: int | None = Field(default=None, ge=1, le=200)
    unit_code: str | None = Field(default=None, max_length=32)
    title: str | None = Field(default=None, min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=1000)
    planned_hours: int | None = Field(default=None, ge=1, le=365)
    custom_start_date: date | None = None
    custom_end_date: date | None = None
    clear_custom_dates: bool = False
    reading_completed: bool | None = None
    notebook_completed: bool | None = None
    test_completed: bool | None = None
    unit_test_completed: bool | None = None
    teacher_note: str = Field(default="", max_length=300)


class SyllabusTopicItem(BaseModel):
    id: uuid.UUID
    academic_session_id: uuid.UUID
    class_id: uuid.UUID
    subject_id: uuid.UUID
    section_id: uuid.UUID | None = None
    semester: int = 1
    chapter_number: int = 1
    unit_code: str
    title: str
    description: str = ""
    planned_hours: int
    custom_start_date: date | None = None
    custom_end_date: date | None = None
    reading_completed: bool = False
    notebook_completed: bool = False
    test_completed: bool = False
    unit_test_completed: bool = False
    status_label: Literal["completed", "pending"] = "pending"
    is_completed: bool = False
    missing_milestones: list[str] = Field(default_factory=list)
    completed_milestones_count: int = 0
    total_milestones_count: int = 4
    chapter_completion_pct: float = 0.0
    completion_status: str
    completed_at: datetime | None
    updated_by_name: str | None = None
    updated_at: datetime | None = None
    pending_approval_milestones: list[str] = Field(default_factory=list)
    approval_message: str | None = None


class SyllabusMarkSettings(BaseModel):
    requires_approval: bool = False


class SyllabusMarkReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    remark: str = Field(default="", max_length=300)


class SyllabusMarkRequestItem(BaseModel):
    id: uuid.UUID
    topic_id: uuid.UUID
    chapter_title: str
    chapter_number: int
    class_name: str
    section_id: uuid.UUID
    section_name: str
    subject_name: str
    milestone: str
    milestone_label: str
    teacher_note: str
    status: str
    requested_by_name: str | None = None
    reviewed_by_name: str | None = None
    review_remark: str = ""
    created_at: datetime
    reviewed_at: datetime | None = None


class SyllabusAssignedTeacherItem(BaseModel):
    teacher_id: uuid.UUID
    teacher_name: str
    designation: str = ""
    section_id: uuid.UUID | None = None
    section_name: str = ""
    source: str = "allocated"


class SyllabusTeacherOption(BaseModel):
    id: uuid.UUID
    full_name: str
    designation: str
    specialization: str = ""


class SyllabusSectionOption(BaseModel):
    id: uuid.UUID
    name: str


class SyllabusAssignTeacherRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    academic_session_id: uuid.UUID
    class_id: uuid.UUID
    subject_id: uuid.UUID
    teacher_id: uuid.UUID
    section_id: uuid.UUID | None = None


class SyllabusSectionMilestoneState(BaseModel):
    section_id: uuid.UUID
    section_name: str
    teacher_display: str = "Not Assigned"
    reading_completed: bool = False
    notebook_completed: bool = False
    test_completed: bool = False
    unit_test_completed: bool = False
    status_label: Literal["completed", "pending"] = "pending"
    is_completed: bool = False
    missing_milestones: list[str] = Field(default_factory=list)
    completed_milestones_count: int = 0
    total_milestones_count: int = 4
    chapter_completion_pct: float = 0.0
    completion_status: str = "not_started"
    completed_at: datetime | None = None
    updated_by_name: str | None = None
    updated_at: datetime | None = None
    is_overdue: bool = False


class SyllabusChapterDetailItem(SyllabusTopicItem):
    class_name: str
    subject_name: str
    subject_code: str
    teacher_display: str = "Not Assigned"
    allocated_start_date: date
    allocated_end_date: date
    allocated_days: int
    is_custom_timing: bool = False
    is_overdue: bool = False
    section_progress: dict[str, SyllabusSectionMilestoneState] = Field(default_factory=dict)


class SyllabusSectionSubjectProgressItem(BaseModel):
    class_id: uuid.UUID
    class_name: str
    class_order: int
    section_id: uuid.UUID
    section_name: str
    subject_id: uuid.UUID
    subject_name: str
    subject_code: str
    teacher_display: str = "Not Assigned"
    teachers: list[SyllabusAssignedTeacherItem] = Field(default_factory=list)
    schedule_scope: Literal["default", "school", "class", "class_subject"] = "default"
    sem1_start_date: date | None = None
    sem1_end_date: date | None = None
    sem2_start_date: date | None = None
    sem2_end_date: date | None = None
    sem1_total_days: int = 0
    sem2_total_days: int = 0
    total_chapters: int
    completed_chapters: int
    pending_chapters: int
    overdue_chapters: int
    overall_completion_pct: float
    milestone_progress_pct: float = 0.0
    sem1_total: int
    sem1_completed: int
    sem1_pending: int
    sem1_completion_pct: float
    sem1_milestone_pct: float = 0.0
    sem1_days_per_chapter: float | None
    sem2_total: int
    sem2_completed: int
    sem2_pending: int
    sem2_completion_pct: float
    sem2_milestone_pct: float = 0.0
    sem2_days_per_chapter: float | None


class SyllabusClassSubjectProgressItem(BaseModel):
    class_id: uuid.UUID
    class_name: str
    class_order: int
    subject_id: uuid.UUID
    subject_name: str
    subject_code: str
    teacher_display: str = "Not Assigned"
    teachers: list[SyllabusAssignedTeacherItem] = Field(default_factory=list)
    schedule_scope: Literal["default", "school", "class", "class_subject"] = "default"
    sem1_start_date: date | None = None
    sem1_end_date: date | None = None
    sem2_start_date: date | None = None
    sem2_end_date: date | None = None
    sem1_total_days: int = 0
    sem2_total_days: int = 0
    total_chapters: int
    completed_chapters: int
    pending_chapters: int
    overdue_chapters: int
    overall_completion_pct: float
    milestone_progress_pct: float = 0.0
    sem1_total: int
    sem1_completed: int
    sem1_pending: int
    sem1_completion_pct: float
    sem1_milestone_pct: float = 0.0
    sem1_days_per_chapter: float | None
    sem2_total: int
    sem2_completed: int
    sem2_pending: int
    sem2_completion_pct: float
    sem2_milestone_pct: float = 0.0
    sem2_days_per_chapter: float | None


class SyllabusSummaryMetrics(BaseModel):
    total_chapters: int
    completed_chapters: int
    pending_chapters: int
    overdue_pending_chapters: int
    overall_completion_pct: float
    milestone_progress_pct: float = 0.0
    sem1_total: int
    sem1_completed: int
    sem1_pending: int
    sem1_completion_pct: float
    sem1_milestone_pct: float = 0.0
    sem2_total: int
    sem2_completed: int
    sem2_pending: int
    sem2_completion_pct: float
    sem2_milestone_pct: float = 0.0


class SyllabusAllowedPair(BaseModel):
    class_id: uuid.UUID
    subject_id: uuid.UUID


class SyllabusAllowedSectionTriple(BaseModel):
    class_id: uuid.UUID
    section_id: uuid.UUID
    subject_id: uuid.UUID


class SyllabusOverviewResponse(BaseModel):
    schedule: SyllabusSemesterScheduleResponse
    scoped_schedules: list[SyllabusSemesterScheduleResponse] = Field(default_factory=list)
    can_manage_schedule: bool
    can_edit_chapters: bool
    is_teacher_scoped: bool
    allowed_pairs: list[SyllabusAllowedPair]
    allowed_section_triples: list[SyllabusAllowedSectionTriple] = Field(default_factory=list)
    class_subjects_map: dict[str, list[uuid.UUID]] = Field(default_factory=dict)
    class_custom_curriculum_map: dict[str, bool] = Field(default_factory=dict)
    class_sections_map: dict[str, list[SyllabusSectionOption]] = Field(default_factory=dict)
    all_teachers: list[SyllabusTeacherOption] = Field(default_factory=list)
    available_classes: list[ClassItem]
    available_subjects: list[SubjectItem]
    summary: SyllabusSummaryMetrics
    subject_progress: list[SyllabusClassSubjectProgressItem]
    section_subject_progress: list[SyllabusSectionSubjectProgressItem] = Field(
        default_factory=list
    )
    chapters: list[SyllabusChapterDetailItem]


class HomeworkCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    class_subject_id: uuid.UUID
    title: str = Field(min_length=2, max_length=200)
    instructions: str = ""
    due_date: date


class HomeworkItem(BaseModel):
    id: uuid.UUID
    class_subject_id: uuid.UUID
    subject_name: str
    section_label: str
    title: str
    instructions: str
    due_date: date


class LearningMaterialCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    class_subject_id: uuid.UUID
    title: str = Field(min_length=2, max_length=200)
    material_type: str = Field(default="document", max_length=32)
    resource_url: str = Field(default="", max_length=500)


class LearningMaterialItem(BaseModel):
    id: uuid.UUID
    class_subject_id: uuid.UUID
    title: str
    material_type: str
    resource_url: str
    created_at: datetime
