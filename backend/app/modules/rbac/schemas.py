from __future__ import annotations

import uuid
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class PermissionItem(BaseModel):
    id: uuid.UUID
    code: str
    domain: str
    description: str
    supports_scope: bool


class RoleItem(BaseModel):
    id: uuid.UUID
    school_id: uuid.UUID | None
    slug: str
    name: str
    description: str
    workspace_type: str
    is_system: bool
    is_active: bool
    permissions: list[str]


class CustomRoleCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    slug: str = Field(min_length=2, max_length=64, pattern=r"^[a-z0-9_]+$")
    name: str = Field(min_length=2, max_length=120)
    description: str = Field(default="", max_length=255)
    workspace_type: str = Field(default="teacher", min_length=2, max_length=64)
    permission_codes: list[str] = Field(default_factory=list)


class RolePermissionsUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    permission_codes: list[str]


class ScopeInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    scope_type: Literal["school", "class", "section", "subject", "student"]
    scope_id: uuid.UUID | None = None


class AssignRoleRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    role_id: uuid.UUID
    scopes: list[ScopeInput] = Field(default_factory=list)


class OverrideCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    permission_code: str
    effect: Literal["allow", "deny"]
    scope_type: Literal["school", "class", "section", "subject", "student"] | None = None
    scope_id: uuid.UUID | None = None
    reason: str | None = Field(default=None, max_length=255)
    expires_at: datetime | None = None


class OverrideItem(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID
    permission_code: str
    effect: str
    scope_type: str | None
    scope_id: uuid.UUID | None
    reason: str | None
    expires_at: datetime | None
    created_at: datetime


class DelegationCreateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    grantee_user_id: uuid.UUID
    permission_code: str
    scope_type: Literal["school", "class", "section", "subject", "student"] | None = None
    scope_id: uuid.UUID | None = None
    starts_at: datetime
    expires_at: datetime
    reason: str | None = Field(default=None, max_length=255)


class DelegationItem(BaseModel):
    id: uuid.UUID
    grantor_user_id: uuid.UUID
    grantee_user_id: uuid.UUID
    permission_code: str
    scope_type: str | None
    scope_id: uuid.UUID | None
    starts_at: datetime
    expires_at: datetime
    revoked_at: datetime | None
    reason: str | None
