from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from fastapi import APIRouter, Depends, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.exceptions import AppError
from app.modules.audit.service import record_audit_event
from app.modules.auth.dependencies import AuthPrincipal, get_current_principal
from app.modules.auth.models import User
from app.modules.rbac.evaluator import require_platform_admin
from app.modules.tenancy.models import School, SchoolSupportAccessGrant

platform_support_router = APIRouter(
    prefix="/platform/support-access",
    tags=["Platform Support Access"],
)
school_support_router = APIRouter(
    prefix="/school/support-access",
    tags=["School Support Access"],
)

SUPPORT_ACCESS_SCOPES: list[dict[str, str]] = [
    {
        "key": "students_read",
        "category": "Students",
        "label": "View Students",
        "description": "View student directory, profiles, and enrollment details.",
    },
    {
        "key": "students_write",
        "category": "Students",
        "label": "Add & Edit Students",
        "description": "Create new students, update profiles, and manage admissions.",
    },
    {
        "key": "staff_read",
        "category": "Staff & Users",
        "label": "View Staff & Users",
        "description": "View staff directory, teacher assignments, and user accounts.",
    },
    {
        "key": "staff_write",
        "category": "Staff & Users",
        "label": "Add & Edit Staff & Users",
        "description": "Add new staff/teachers, manage user accounts, and roles.",
    },
    {
        "key": "academics_read",
        "category": "Academics & Registers",
        "label": "View Academics, Exams & Registers",
        "description": (
            "View classes, subjects, syllabus, homework, exams, attendance, and registers."
        ),
    },
    {
        "key": "academics_write",
        "category": "Academics & Registers",
        "label": "Manage Academics, Exams & Registers",
        "description": "Edit academic setup, examinations, attendance, syllabus, and registers.",
    },
    {
        "key": "fees_read",
        "category": "Fees & Finance",
        "label": "View Fees & Salary Reports",
        "description": "View student fee ledgers, receipts, pending balances, and salary data.",
    },
    {
        "key": "fees_write",
        "category": "Fees & Finance",
        "label": "Manage Fees & Payments",
        "description": "Collect fees, edit ledger entries, and update finance records.",
    },
    {
        "key": "operations_read",
        "category": "Operations",
        "label": "View Transport & Operations",
        "description": "View transportation routes, gallery, and hiring data.",
    },
    {
        "key": "operations_write",
        "category": "Operations",
        "label": "Manage Transport & Operations",
        "description": "Edit transportation routes, gallery, and hiring records.",
    },
    {
        "key": "notifications_read",
        "category": "Notifications",
        "label": "View School Notifications",
        "description": "Read school announcements, inbox messages, and events.",
    },
    {
        "key": "notifications_write",
        "category": "Notifications",
        "label": "Send School Notifications",
        "description": "Post announcements and events inside the school.",
    },
    {
        "key": "settings_read",
        "category": "Settings",
        "label": "View School Settings",
        "description": "View school configuration, branding, and onboarding status.",
    },
    {
        "key": "settings_write",
        "category": "Settings",
        "label": "Edit School Settings & Imports",
        "description": "Modify school configuration, branding, and run data migrations.",
    },
]

SCOPE_KEYS = {s["key"] for s in SUPPORT_ACCESS_SCOPES}
SCOPE_LABELS = {s["key"]: s["label"] for s in SUPPORT_ACCESS_SCOPES}

WRITE_IMPLIES_READ: dict[str, str] = {
    "students_write": "students_read",
    "staff_write": "staff_read",
    "academics_write": "academics_read",
    "fees_write": "fees_read",
    "operations_write": "operations_read",
    "notifications_write": "notifications_read",
    "settings_write": "settings_read",
}

ALWAYS_ALLOWED_PREFIXES = (
    "/api/v1/auth",
    "/api/v1/health",
    "/api/v1/platform",
    "/api/v1/audit",
    "/api/v1/rbac",
    "/api/v1/billing/subscription",
    "/api/v1/school/support-access",
)


def expand_scopes(scopes: list[str] | set[str]) -> set[str]:
    expanded = {s for s in scopes if s in SCOPE_KEYS}
    for write_scope, read_scope in WRITE_IMPLIES_READ.items():
        if write_scope in expanded:
            expanded.add(read_scope)
    return expanded


def validate_scopes(scopes: list[str]) -> list[str]:
    cleaned: list[str] = []
    seen: set[str] = set()
    for s in scopes:
        key = s.strip()
        if key not in SCOPE_KEYS:
            raise AppError(
                status_code=422,
                error_type="invalid-support-scope",
                title="Invalid Access Scope",
                detail=f"Unknown support access scope: '{key}'.",
            )
        if key not in seen:
            seen.add(key)
            cleaned.append(key)
    if not cleaned:
        raise AppError(
            status_code=422,
            error_type="empty-support-scopes",
            title="Select At Least One Permission",
            detail="Please choose at least one permission scope.",
        )
    return cleaned


def required_scope_for_request(method: str, path: str) -> str | None:
    """Map an HTTP method + path to the School Admin support scope required for Super Admin."""
    if any(path == p or path.startswith(p + "/") for p in ALWAYS_ALLOWED_PREFIXES):
        return None

    is_write = method.upper() not in {"GET", "HEAD", "OPTIONS"}

    if path.startswith("/api/v1/academics/students"):
        return "students_write" if is_write else "students_read"
    if path.startswith("/api/v1/academics/teachers"):
        return "staff_write" if is_write else "staff_read"
    if path.startswith("/api/v1/users"):
        return "staff_write" if is_write else "staff_read"
    if path.startswith("/api/v1/finance"):
        return "fees_write" if is_write else "fees_read"
    if path.startswith("/api/v1/operations"):
        return "operations_write" if is_write else "operations_read"
    if path.startswith("/api/v1/notifications"):
        return "notifications_write" if is_write else "notifications_read"
    if path.startswith("/api/v1/migrations"):
        return "settings_write"
    if path.startswith("/api/v1/school/export"):
        return "fees_read"
    if path.startswith("/api/v1/school"):
        return "settings_write" if is_write else "settings_read"
    if path.startswith("/api/v1/ai"):
        return "academics_read"
    if any(
        path.startswith(p)
        for p in (
            "/api/v1/academics",
            "/api/v1/attendance",
            "/api/v1/examinations",
            "/api/v1/report-cards",
            "/api/v1/register",
            "/api/v1/analytics",
            "/api/v1/student-performance",
            "/api/v1/teacher-performance",
            "/api/v1/approvals",
        )
    ):
        return "academics_write" if is_write else "academics_read"

    return None


async def get_active_support_scopes(session: AsyncSession, school_id: uuid.UUID) -> set[str]:
    """Return expanded set of currently active, non-expired scopes granted by this school."""
    now = datetime.now(UTC)
    rows = (
        (
            await session.execute(
                select(SchoolSupportAccessGrant).where(
                    SchoolSupportAccessGrant.school_id == school_id,
                    SchoolSupportAccessGrant.status == "active",
                )
            )
        )
        .scalars()
        .all()
    )
    active: set[str] = set()
    dirty = False
    for row in rows:
        if row.expires_at is not None and row.expires_at <= now:
            row.status = "expired"
            dirty = True
            continue
        active.update(row.scopes_json or [])
    if dirty:
        await session.flush()
    return expand_scopes(active)


async def enforce_super_admin_support_access(
    session: AsyncSession, request: Request, school_id: uuid.UUID
) -> None:
    """Block Platform Super Admin from private school endpoints without active consent."""
    req_scope = required_scope_for_request(request.method, request.url.path)
    if req_scope is None:
        return
    active_scopes = await get_active_support_scopes(session, school_id)
    if req_scope in active_scopes:
        return

    label = SCOPE_LABELS.get(req_scope, req_scope)
    raise AppError(
        status_code=status.HTTP_403_FORBIDDEN,
        error_type="school-consent-required",
        title="School Admin Permission Required",
        detail=(
            f"This school's private data is protected. Ask the School Admin to grant "
            f"'{label}' support access before viewing or modifying these records."
        ),
    )


class SupportAccessRequestPayload(BaseModel):
    scopes: list[str]
    duration_hours: int = Field(default=24, ge=1, le=168)
    reason: str = Field(default="", max_length=500)


class SupportAccessApprovePayload(BaseModel):
    scopes: list[str] | None = None
    duration_hours: int | None = Field(default=None, ge=1, le=168)
    admin_note: str = Field(default="", max_length=500)


class SupportAccessNotePayload(BaseModel):
    note: str = Field(default="", max_length=500)


async def _serialize_grants(
    session: AsyncSession, grants: list[SchoolSupportAccessGrant]
) -> list[dict[str, Any]]:
    now = datetime.now(UTC)
    school_ids = {g.school_id for g in grants}
    user_ids = {
        uid
        for g in grants
        for uid in (g.requested_by_user_id, g.granted_by_user_id, g.revoked_by_user_id)
        if uid is not None
    }
    schools_map: dict[uuid.UUID, School] = {}
    if school_ids:
        for s in (
            (await session.execute(select(School).where(School.id.in_(school_ids)))).scalars().all()
        ):
            schools_map[s.id] = s

    users_map: dict[uuid.UUID, User] = {}
    if user_ids:
        for u in (await session.execute(select(User).where(User.id.in_(user_ids)))).scalars().all():
            users_map[u.id] = u

    out: list[dict[str, Any]] = []
    dirty = False
    for g in grants:
        if g.status == "active" and g.expires_at is not None and g.expires_at <= now:
            g.status = "expired"
            dirty = True
        school = schools_map.get(g.school_id)
        req_u = users_map.get(g.requested_by_user_id) if g.requested_by_user_id else None
        gr_u = users_map.get(g.granted_by_user_id) if g.granted_by_user_id else None
        rv_u = users_map.get(g.revoked_by_user_id) if g.revoked_by_user_id else None
        out.append(
            {
                "id": str(g.id),
                "school_id": str(g.school_id),
                "school_name": school.name if school else "Unknown School",
                "school_slug": school.slug if school else "",
                "scopes": g.scopes_json or [],
                "effective_scopes": sorted(expand_scopes(g.scopes_json or [])),
                "status": g.status,
                "reason": g.reason,
                "admin_note": g.admin_note,
                "duration_hours": g.duration_hours,
                "requested_by_email": req_u.email if req_u else None,
                "granted_by_email": gr_u.email if gr_u else None,
                "revoked_by_email": rv_u.email if rv_u else None,
                "approved_at": g.approved_at.isoformat() if g.approved_at else None,
                "expires_at": g.expires_at.isoformat() if g.expires_at else None,
                "revoked_at": g.revoked_at.isoformat() if g.revoked_at else None,
                "created_at": g.created_at.isoformat(),
            }
        )
    if dirty:
        await session.flush()
    return out


def _require_school_admin(principal: AuthPrincipal) -> uuid.UUID:
    if principal.user.is_platform_admin:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            error_type="school-admin-only",
            title="School Admin Only",
            detail="Only the School Admin of this school can approve, grant, or revoke access.",
        )
    if principal.user.school_id is None:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            error_type="no-school-context",
            title="No School Context",
            detail="User is not attached to a school.",
        )
    if principal.user.primary_role not in {"school_admin", "principal"}:
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            error_type="insufficient-role",
            title="Forbidden",
            detail="Only the School Admin or Principal can manage platform support access.",
        )
    return principal.user.school_id


@platform_support_router.get("/catalog")
async def get_platform_scope_catalog(
    _: AuthPrincipal = Depends(require_platform_admin),
) -> dict[str, Any]:
    return {"scopes": SUPPORT_ACCESS_SCOPES}


@platform_support_router.get("")
async def list_all_platform_grants(
    status_filter: str | None = Query(default=None, alias="status"),
    _: AuthPrincipal = Depends(require_platform_admin),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    stmt = select(SchoolSupportAccessGrant).order_by(SchoolSupportAccessGrant.created_at.desc())
    if status_filter:
        stmt = stmt.where(SchoolSupportAccessGrant.status == status_filter)
    grants = (await session.execute(stmt.limit(100))).scalars().all()
    items = await _serialize_grants(session, list(grants))
    await session.commit()
    return {"scopes_catalog": SUPPORT_ACCESS_SCOPES, "items": items}


@platform_support_router.get("/schools/{school_id}")
async def get_school_grants_for_platform(
    school_id: uuid.UUID,
    _: AuthPrincipal = Depends(require_platform_admin),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school = (
        await session.execute(select(School).where(School.id == school_id))
    ).scalar_one_or_none()
    if school is None:
        raise AppError(
            status_code=404,
            error_type="school-not-found",
            title="Not Found",
            detail="School not found.",
        )
    active_scopes = await get_active_support_scopes(session, school_id)
    grants = (
        (
            await session.execute(
                select(SchoolSupportAccessGrant)
                .where(SchoolSupportAccessGrant.school_id == school_id)
                .order_by(SchoolSupportAccessGrant.created_at.desc())
                .limit(50)
            )
        )
        .scalars()
        .all()
    )
    items = await _serialize_grants(session, list(grants))
    await session.commit()
    return {
        "school_id": str(school.id),
        "school_name": school.name,
        "school_slug": school.slug,
        "active_scopes": sorted(active_scopes),
        "scopes_catalog": SUPPORT_ACCESS_SCOPES,
        "items": items,
    }


@platform_support_router.post("/schools/{school_id}/request", status_code=status.HTTP_201_CREATED)
async def request_school_support_access(
    school_id: uuid.UUID,
    payload: SupportAccessRequestPayload,
    principal: AuthPrincipal = Depends(require_platform_admin),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school = (
        await session.execute(select(School).where(School.id == school_id))
    ).scalar_one_or_none()
    if school is None:
        raise AppError(
            status_code=404,
            error_type="school-not-found",
            title="Not Found",
            detail="School not found.",
        )
    scopes = validate_scopes(payload.scopes)
    grant = SchoolSupportAccessGrant(
        school_id=school_id,
        requested_by_user_id=principal.user.id,
        scopes_json=scopes,
        status="pending",
        reason=payload.reason.strip(),
        duration_hours=payload.duration_hours,
    )
    session.add(grant)
    await session.flush()

    await record_audit_event(
        session,
        school_id=school_id,
        actor=principal.user,
        action="support_access.requested",
        resource_type="school_support_access_grant",
        resource_id=str(grant.id),
        after_state={
            "scopes": scopes,
            "duration_hours": payload.duration_hours,
            "reason": grant.reason,
        },
    )
    serialized = (await _serialize_grants(session, [grant]))[0]
    await session.commit()
    return serialized


@platform_support_router.post("/{grant_id}/revoke")
async def platform_revoke_support_grant(
    grant_id: uuid.UUID,
    payload: SupportAccessNotePayload | None = None,
    principal: AuthPrincipal = Depends(require_platform_admin),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    grant = (
        await session.execute(
            select(SchoolSupportAccessGrant).where(SchoolSupportAccessGrant.id == grant_id)
        )
    ).scalar_one_or_none()
    if grant is None:
        raise AppError(
            status_code=404,
            error_type="grant-not-found",
            title="Not Found",
            detail="Access grant not found.",
        )
    if grant.status not in {"active", "pending"}:
        raise AppError(
            status_code=409,
            error_type="grant-not-active",
            title="Cannot Revoke",
            detail=f"Grant is already {grant.status}.",
        )
    grant.status = "revoked"
    grant.revoked_at = datetime.now(UTC)
    grant.revoked_by_user_id = principal.user.id
    if payload and payload.note.strip():
        grant.admin_note = payload.note.strip()
    await session.flush()

    await record_audit_event(
        session,
        school_id=grant.school_id,
        actor=principal.user,
        action="support_access.ended_by_platform",
        resource_type="school_support_access_grant",
        resource_id=str(grant.id),
        after_state={"status": "revoked"},
    )
    serialized = (await _serialize_grants(session, [grant]))[0]
    await session.commit()
    return serialized


@school_support_router.get("")
async def get_my_school_support_access(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school_id = _require_school_admin(principal)
    active_scopes = await get_active_support_scopes(session, school_id)
    grants = (
        (
            await session.execute(
                select(SchoolSupportAccessGrant)
                .where(SchoolSupportAccessGrant.school_id == school_id)
                .order_by(SchoolSupportAccessGrant.created_at.desc())
                .limit(50)
            )
        )
        .scalars()
        .all()
    )
    items = await _serialize_grants(session, list(grants))
    await session.commit()
    return {
        "active_scopes": sorted(active_scopes),
        "scopes_catalog": SUPPORT_ACCESS_SCOPES,
        "items": items,
    }


@school_support_router.post("/grant", status_code=status.HTTP_201_CREATED)
async def school_admin_grant_support_access(
    payload: SupportAccessRequestPayload,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school_id = _require_school_admin(principal)
    scopes = validate_scopes(payload.scopes)
    now = datetime.now(UTC)
    grant = SchoolSupportAccessGrant(
        school_id=school_id,
        granted_by_user_id=principal.user.id,
        scopes_json=scopes,
        status="active",
        reason=payload.reason.strip() or "Proactively granted by School Admin",
        duration_hours=payload.duration_hours,
        approved_at=now,
        expires_at=now + timedelta(hours=payload.duration_hours),
    )
    session.add(grant)
    await session.flush()

    await record_audit_event(
        session,
        school_id=school_id,
        actor=principal.user,
        action="support_access.granted",
        resource_type="school_support_access_grant",
        resource_id=str(grant.id),
        after_state={
            "scopes": scopes,
            "duration_hours": payload.duration_hours,
            "expires_at": grant.expires_at.isoformat() if grant.expires_at else None,
        },
    )
    serialized = (await _serialize_grants(session, [grant]))[0]
    await session.commit()
    return serialized


@school_support_router.post("/{grant_id}/approve")
async def school_admin_approve_support_request(
    grant_id: uuid.UUID,
    payload: SupportAccessApprovePayload,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school_id = _require_school_admin(principal)
    grant = (
        await session.execute(
            select(SchoolSupportAccessGrant).where(
                SchoolSupportAccessGrant.id == grant_id,
                SchoolSupportAccessGrant.school_id == school_id,
            )
        )
    ).scalar_one_or_none()
    if grant is None:
        raise AppError(
            status_code=404,
            error_type="grant-not-found",
            title="Not Found",
            detail="Access request not found.",
        )
    if grant.status != "pending":
        raise AppError(
            status_code=409,
            error_type="grant-not-pending",
            title="Not Pending",
            detail=f"Request is already {grant.status}.",
        )
    now = datetime.now(UTC)
    if payload.scopes is not None:
        grant.scopes_json = validate_scopes(payload.scopes)
    if payload.duration_hours is not None:
        grant.duration_hours = payload.duration_hours
    if payload.admin_note.strip():
        grant.admin_note = payload.admin_note.strip()
    grant.status = "active"
    grant.granted_by_user_id = principal.user.id
    grant.approved_at = now
    grant.expires_at = now + timedelta(hours=grant.duration_hours)
    await session.flush()

    await record_audit_event(
        session,
        school_id=school_id,
        actor=principal.user,
        action="support_access.approved",
        resource_type="school_support_access_grant",
        resource_id=str(grant.id),
        after_state={
            "scopes": grant.scopes_json,
            "duration_hours": grant.duration_hours,
            "expires_at": grant.expires_at.isoformat(),
        },
    )
    serialized = (await _serialize_grants(session, [grant]))[0]
    await session.commit()
    return serialized


@school_support_router.post("/{grant_id}/reject")
async def school_admin_reject_support_request(
    grant_id: uuid.UUID,
    payload: SupportAccessNotePayload | None = None,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school_id = _require_school_admin(principal)
    grant = (
        await session.execute(
            select(SchoolSupportAccessGrant).where(
                SchoolSupportAccessGrant.id == grant_id,
                SchoolSupportAccessGrant.school_id == school_id,
            )
        )
    ).scalar_one_or_none()
    if grant is None:
        raise AppError(
            status_code=404,
            error_type="grant-not-found",
            title="Not Found",
            detail="Access request not found.",
        )
    if grant.status != "pending":
        raise AppError(
            status_code=409,
            error_type="grant-not-pending",
            title="Not Pending",
            detail=f"Request is already {grant.status}.",
        )
    grant.status = "rejected"
    grant.revoked_by_user_id = principal.user.id
    grant.revoked_at = datetime.now(UTC)
    if payload and payload.note.strip():
        grant.admin_note = payload.note.strip()
    await session.flush()

    await record_audit_event(
        session,
        school_id=school_id,
        actor=principal.user,
        action="support_access.rejected",
        resource_type="school_support_access_grant",
        resource_id=str(grant.id),
        after_state={"status": "rejected"},
    )
    serialized = (await _serialize_grants(session, [grant]))[0]
    await session.commit()
    return serialized


@school_support_router.post("/{grant_id}/revoke")
async def school_admin_revoke_support_grant(
    grant_id: uuid.UUID,
    payload: SupportAccessNotePayload | None = None,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school_id = _require_school_admin(principal)
    grant = (
        await session.execute(
            select(SchoolSupportAccessGrant).where(
                SchoolSupportAccessGrant.id == grant_id,
                SchoolSupportAccessGrant.school_id == school_id,
            )
        )
    ).scalar_one_or_none()
    if grant is None:
        raise AppError(
            status_code=404,
            error_type="grant-not-found",
            title="Not Found",
            detail="Access grant not found.",
        )
    if grant.status != "active":
        raise AppError(
            status_code=409,
            error_type="grant-not-active",
            title="Not Active",
            detail=f"Grant is already {grant.status}.",
        )
    grant.status = "revoked"
    grant.revoked_by_user_id = principal.user.id
    grant.revoked_at = datetime.now(UTC)
    if payload and payload.note.strip():
        grant.admin_note = payload.note.strip()
    await session.flush()

    await record_audit_event(
        session,
        school_id=school_id,
        actor=principal.user,
        action="support_access.revoked",
        resource_type="school_support_access_grant",
        resource_id=str(grant.id),
        after_state={"status": "revoked"},
    )
    serialized = (await _serialize_grants(session, [grant]))[0]
    await session.commit()
    return serialized
