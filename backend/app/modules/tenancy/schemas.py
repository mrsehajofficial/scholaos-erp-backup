from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field


class InitialAdminCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    full_name: str = Field(min_length=2, max_length=160)
    email: EmailStr
    password: str = Field(min_length=10, max_length=256)


class SchoolCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=2, max_length=200)
    slug: str = Field(min_length=2, max_length=80, pattern=r"^[a-z0-9-]+$")
    code: str = Field(min_length=2, max_length=32)
    currency_code: str = Field(default="INR", min_length=3, max_length=3)
    timezone: str = Field(default="Asia/Kolkata", min_length=2, max_length=64)
    branding_json: dict[str, Any] = Field(default_factory=dict)
    initial_admin: InitialAdminCreate | None = None


class SchoolUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=2, max_length=200)
    currency_code: str | None = Field(default=None, min_length=3, max_length=3)
    timezone: str | None = Field(default=None, min_length=2, max_length=64)
    branding_json: dict[str, Any] | None = None


class SchoolStatusRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    status: Literal["active", "suspended", "deactivated"]
    reason: str | None = Field(default=None, max_length=255)


class SchoolItem(BaseModel):
    id: uuid.UUID
    name: str
    slug: str
    code: str
    status: str
    currency_code: str
    timezone: str
    branding_json: dict[str, Any]
    user_count: int = 0
    created_at: datetime
    updated_at: datetime


class SchoolListResponse(BaseModel):
    items: list[SchoolItem]
    total: int
    page: int
    page_size: int


class SchoolSettingsResponse(BaseModel):
    school_id: uuid.UUID
    school_name: str
    slug: str
    code: str
    currency_code: str
    timezone: str
    branding_json: dict[str, Any]
    attendance_mode: str
    exam_workflow_config: dict[str, Any]
    notification_defaults: dict[str, Any]
    academic_calendar_json: dict[str, Any]


class SchoolSettingsUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    attendance_mode: Literal["daily", "period", "both"] | None = None
    currency_code: str | None = Field(default=None, min_length=3, max_length=3)
    timezone: str | None = Field(default=None, min_length=2, max_length=64)
    branding_json: dict[str, Any] | None = None
    exam_workflow_config: dict[str, Any] | None = None
    notification_defaults: dict[str, Any] | None = None
