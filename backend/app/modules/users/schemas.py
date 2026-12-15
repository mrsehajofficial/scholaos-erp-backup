from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field


class UserScopeInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scope_type: Literal["school", "class", "section", "subject", "student"]
    scope_id: uuid.UUID | None = None


class UserCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    full_name: str = Field(min_length=2, max_length=160)
    email: EmailStr
    password: str = Field(min_length=10, max_length=256)
    phone: str | None = Field(default=None, max_length=32)
    role_slug: str = Field(min_length=2, max_length=64)
    scopes: list[UserScopeInput] = Field(default_factory=list)


class UserUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    full_name: str | None = Field(default=None, min_length=2, max_length=160)
    phone: str | None = Field(default=None, max_length=32)
    is_active: bool | None = None


class UserListItem(BaseModel):
    id: uuid.UUID
    school_id: uuid.UUID | None
    email: EmailStr
    full_name: str
    phone: str | None
    primary_role: str
    roles: list[str]
    is_active: bool
    last_login_at: datetime | None
    created_at: datetime


class UserListResponse(BaseModel):
    items: list[UserListItem]
    total: int
    page: int
    page_size: int
