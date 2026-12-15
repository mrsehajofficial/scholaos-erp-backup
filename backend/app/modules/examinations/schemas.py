from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class GradingBandInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    min_pct: Decimal = Field(ge=0, le=100)
    max_pct: Decimal = Field(ge=0, le=100)
    grade_label: str = Field(min_length=1, max_length=16)
    grade_point: Decimal | None = None
    is_passing: bool = True


class GradingSystemCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=2, max_length=120)
    is_default: bool = False
    bands: list[GradingBandInput] = Field(min_length=1)


class GradingSystemItem(BaseModel):
    id: uuid.UUID
    name: str
    is_default: bool
    bands: list[GradingBandInput]


class AssessmentTypeCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str = Field(min_length=2, max_length=48)
    name: str = Field(min_length=2, max_length=120)
    default_weight: Decimal = Field(default=Decimal("1.00"), gt=0)


class AssessmentTypeItem(BaseModel):
    id: uuid.UUID
    code: str
    name: str
    default_weight: str


class ExamCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    academic_session_id: uuid.UUID
    grading_system_id: uuid.UUID
    name: str = Field(min_length=2, max_length=160)
    start_date: date
    end_date: date


class ExamItem(BaseModel):
    id: uuid.UUID
    academic_session_id: uuid.UUID
    grading_system_id: uuid.UUID
    name: str
    start_date: date
    end_date: date
    status: str


class TopicCoverageInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    syllabus_topic_id: uuid.UUID
    max_marks_share: Decimal = Field(gt=0)


class AssessmentCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    examination_id: uuid.UUID | None = None
    academic_session_id: uuid.UUID
    assessment_type_id: uuid.UUID
    section_id: uuid.UUID
    subject_id: uuid.UUID
    assigned_teacher_id: uuid.UUID | None = None
    name: str = Field(min_length=2, max_length=200)
    max_marks: Decimal = Field(gt=0)
    passing_marks: Decimal = Field(ge=0)
    assessment_date: date
    difficulty_level: Literal["easy", "moderate", "challenging", "rigorous"] = "moderate"
    difficulty_weight: Decimal = Field(default=Decimal("1.00"), gt=0)
    syllabus_coverage_pct: Decimal = Field(default=Decimal("100.00"), ge=0, le=100)
    topics: list[TopicCoverageInput] = Field(default_factory=list)


class AssessmentItem(BaseModel):
    id: uuid.UUID
    examination_id: uuid.UUID | None
    academic_session_id: uuid.UUID
    assessment_type_id: uuid.UUID
    section_id: uuid.UUID
    subject_id: uuid.UUID
    assigned_teacher_id: uuid.UUID | None
    name: str
    max_marks: str
    passing_marks: str
    assessment_date: date
    difficulty_level: str
    difficulty_weight: str
    syllabus_coverage_pct: str
    status: str
    published_at: datetime | None


class MarkEntryInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    student_id: uuid.UUID
    status: Literal["present", "absent", "exempted", "missing"]
    marks_obtained: Decimal | None = Field(default=None, ge=0)
    remarks: str | None = Field(default=None, max_length=255)


class MarksBatchRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    entries: list[MarkEntryInput] = Field(min_length=1)


class MarkItem(BaseModel):
    id: uuid.UUID
    assessment_id: uuid.UUID
    student_id: uuid.UUID
    student_name: str
    status: str
    marks_obtained: str | None
    remarks: str | None


class WorkflowActionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    notes: str | None = None


class MarkAmendmentCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    new_status: Literal["present", "absent", "exempted", "missing"]
    new_marks: Decimal | None = Field(default=None, ge=0)
    reason: str = Field(min_length=5, max_length=500)


class MarkAmendmentItem(BaseModel):
    id: uuid.UUID
    mark_id: uuid.UUID
    previous_status: str
    previous_marks: str | None
    new_status: str
    new_marks: str | None
    reason: str
    status: str
    created_at: datetime
    resolved_at: datetime | None


class StudentResultItem(BaseModel):
    assessment_id: uuid.UUID
    assessment_name: str
    assessment_date: date
    subject_name: str
    max_marks: str
    passing_marks: str
    status: str
    marks_obtained: str | None
    percentage: float | None
    grade: str | None


class StudentSubjectMarkInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    subject_id: uuid.UUID
    status: Literal["present", "absent", "exempted", "missing"] = "missing"
    marks_obtained: Decimal | None = Field(default=None, ge=0)


class StudentExamDraftRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    academic_session_id: uuid.UUID
    assessment_type_id: uuid.UUID
    section_id: uuid.UUID
    student_id: uuid.UUID
    name: str = Field(min_length=2, max_length=200)
    max_marks: Decimal = Field(gt=0)
    passing_marks: Decimal = Field(ge=0)
    assessment_date: date
    subjects: list[StudentSubjectMarkInput] = Field(min_length=1)


class MultiSubjectExamScheduleRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    academic_session_id: uuid.UUID
    assessment_type_id: uuid.UUID
    name: str = Field(min_length=2, max_length=200)
    scope: Literal["section", "class", "whole_school"] = "section"
    section_id: uuid.UUID | None = None
    class_id: uuid.UUID | None = None
    subject_ids: list[uuid.UUID] | None = None
    max_marks: Decimal = Field(gt=0)
    passing_marks: Decimal = Field(ge=0)
    assessment_date: date


class MatrixCellInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    assessment_id: uuid.UUID
    student_id: uuid.UUID
    status: Literal["present", "absent", "exempted", "missing"]
    marks_obtained: Decimal | None = Field(default=None, ge=0)


class ClassExamMatrixUpsertRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    entries: list[MatrixCellInput] = Field(default_factory=list)


class BatchAssessmentWorkflowRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    assessment_ids: list[uuid.UUID] = Field(min_length=1)
    action: Literal["submit", "review", "approve", "publish"]
    notes: str | None = None


class BatchDeleteAssessmentsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    assessment_ids: list[uuid.UUID] = Field(min_length=1)
