from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: EmailStr
    password: str = Field(min_length=1, max_length=256)
    school_slug: str | None = Field(default=None, min_length=2, max_length=80)
    device_info: str | None = Field(default=None, max_length=255)
    client_type: Literal["web", "mobile", "api"] = "api"


class RefreshRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    refresh_token: str | None = Field(default=None, min_length=20, max_length=512)


class LogoutRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    refresh_token: str | None = Field(default=None, max_length=512)


class PasswordChangeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    current_password: str = Field(min_length=1, max_length=256)
    new_password: str = Field(min_length=10, max_length=256)


class SchoolSummary(BaseModel):
    id: uuid.UUID
    name: str
    slug: str
    code: str
    status: str
    currency_code: str
    timezone: str
    branding_json: dict[str, Any]


class RoleWorkspaceSchema(BaseModel):
    role: str
    display_name: str
    workspace_route: str
    accent_token: str
    headline: str
    navigation_modules: list[str]


class AuthenticatedUserSchema(BaseModel):
    id: uuid.UUID
    school_id: uuid.UUID | None
    email: EmailStr
    full_name: str
    primary_role: str
    is_platform_admin: bool
    is_active: bool
    last_login_at: datetime | None
    school: SchoolSummary | None
    workspace: RoleWorkspaceSchema
    permissions: list[str] = Field(default_factory=list)


class TokenPairResponse(BaseModel):
    access_token: str = ""
    refresh_token: str = ""
    token_type: str = "bearer"
    expires_in: int = 0
    session_id: uuid.UUID | None = None
    mfa_required: bool = False
    challenge_token: str | None = None
    user: AuthenticatedUserSchema | None = None


class MfaSetupResponse(BaseModel):
    secret: str
    otpauth_uri: str
    backup_codes: list[str]


class MfaVerifyCodeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    code: str = Field(min_length=6, max_length=16)


class MfaLoginVerifyRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    challenge_token: str = Field(min_length=20, max_length=2048)
    code: str = Field(min_length=4, max_length=16)
    client_type: Literal["web", "mobile", "api"] = "api"


class MfaDisableRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    password: str = Field(min_length=1, max_length=256)
    code: str = Field(min_length=4, max_length=16)


class UserSessionItem(BaseModel):
    id: uuid.UUID
    user_id: uuid.UUID
    client_type: str
    device_info: str | None
    origin_ip: str | None
    last_ip: str | None
    ip_change_count: int
    risk_level: str
    mfa_verified: bool
    next_daily_refresh_at: datetime | None
    last_seen_at: datetime
    expires_at: datetime
    revoked_at: datetime | None
    revoked_reason: str | None
    created_at: datetime


class LoginEventItem(BaseModel):
    id: uuid.UUID
    email: str
    outcome: str
    ip_address: str | None
    user_agent: str | None
    session_id: uuid.UUID | None
    risk_flags: list[str]
    created_at: datetime


class MessageResponse(BaseModel):
    message: str
