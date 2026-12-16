from __future__ import annotations

import contextlib
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any, Literal

from fastapi import APIRouter, Depends, Query, Request, status
from sqlalchemy import func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.exceptions import AppError
from app.modules.audit.models import AuditLog
from app.modules.audit.schemas import AuditLogItem, AuditLogListResponse
from app.modules.audit.service import record_audit_event
from app.modules.auth.dependencies import AuthPrincipal, get_current_principal
from app.modules.auth.models import LoginEvent, RefreshToken, User, UserSession
from app.modules.rbac.evaluator import EffectiveAccess, require_permission

router = APIRouter(prefix="/audit", tags=["Audit Logs & Forensics"])


def _require_super_admin(principal: AuthPrincipal) -> None:
    if not principal.user.is_platform_admin and principal.user.primary_role != "super_admin":
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Access Denied",
            detail="You are not authorized to access this resource.",
            error_type="https://scholaos.dev/errors/forbidden",
        )


def _extract_payload_ip(row: AuditLog, session_ips: dict[str, str] | None = None) -> str | None:
    if row.ip_address and row.ip_address.strip():
        return row.ip_address.strip()
    for state in (row.after_state, row.before_state, row.metadata_json):
        if isinstance(state, dict):
            for key in ("origin_ip", "new_ip", "last_ip", "ip_address"):
                val = state.get(key)
                if isinstance(val, str) and val.strip():
                    return val.strip()
    if (
        session_ips
        and row.resource_type == "user_session"
        and row.resource_id
        and row.resource_id in session_ips
    ):
        return session_ips[row.resource_id]
    return None


def _classify_audit_severity(action: str, resource_type: str) -> str:
    act = action.lower()
    res = resource_type.lower()
    if any(
        k in act
        for k in (
            "revoke",
            "kill",
            "purge",
            "password_reset",
            "delete",
            "amend",
            "refund",
            "concession",
            "publish",
            "rollback",
            "critical",
            "unmatched",
        )
    ):
        return "critical"
    if any(
        k in act or k in res
        for k in (
            "mark",
            "exam",
            "assessment",
            "fee",
            "invoice",
            "payment",
            "payroll",
            "expense",
            "role",
            "override",
            "delegation",
            "bulk_import",
            "migration",
        )
    ):
        return "high"
    return "normal"


@router.get("", response_model=AuditLogListResponse)
async def list_audit_logs(
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    action: str | None = Query(default=None),
    resource_type: str | None = Query(default=None),
    school_id: uuid.UUID | None = Query(default=None),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("audit.view")),
    session: AsyncSession = Depends(get_db),
) -> AuditLogListResponse:
    """List immutable audit logs filtered by RLS (school) or optional school_id for Super Admin."""
    principal, _ = auth
    stmt = select(AuditLog)
    count_stmt = select(func.count()).select_from(AuditLog)

    is_super = bool(
        principal.user.is_platform_admin or principal.user.primary_role == "super_admin"
    )
    if not is_super:
        hidden_user_ids = select(User.id).where(
            or_(User.is_platform_admin.is_(True), User.primary_role == "super_admin")
        )
        stealth_pred = (
            (or_(AuditLog.actor_role.is_(None), AuditLog.actor_role != "super_admin"))
            & (~AuditLog.action.ilike("superadmin.%"))
            & (
                or_(
                    AuditLog.actor_user_id.is_(None),
                    ~AuditLog.actor_user_id.in_(hidden_user_ids),
                )
            )
        )
        stmt = stmt.where(stealth_pred)
        count_stmt = count_stmt.where(stealth_pred)

    if action:
        stmt = stmt.where(AuditLog.action.ilike(f"%{action.strip()}%"))
        count_stmt = count_stmt.where(AuditLog.action.ilike(f"%{action.strip()}%"))
    if resource_type:
        stmt = stmt.where(AuditLog.resource_type == resource_type.strip())
        count_stmt = count_stmt.where(AuditLog.resource_type == resource_type.strip())
    if school_id and principal.user.is_platform_admin:
        stmt = stmt.where(AuditLog.school_id == school_id)
        count_stmt = count_stmt.where(AuditLog.school_id == school_id)

    total = int((await session.execute(count_stmt)).scalar_one())
    rows = (
        (
            await session.execute(
                stmt.order_by(AuditLog.created_at.desc())
                .offset((page - 1) * page_size)
                .limit(page_size)
            )
        )
        .scalars()
        .all()
    )

    return AuditLogListResponse(
        items=[
            AuditLogItem(
                id=r.id,
                school_id=r.school_id,
                actor_user_id=r.actor_user_id,
                actor_email=r.actor_email,
                actor_role=r.actor_role,
                action=r.action,
                resource_type=r.resource_type,
                resource_id=r.resource_id,
                before_state=r.before_state,
                after_state=r.after_state,
                metadata_json=r.metadata_json or {},
                ip_address=_extract_payload_ip(r),
                request_id=r.request_id,
                created_at=r.created_at,
            )
            for r in rows
        ],
        total=total,
        page=page,
        page_size=page_size,
    )


@router.get("/forensics/overview")
async def get_superadmin_forensics_overview(
    category: Literal["all", "marks", "fees", "people", "auth", "admin"] = Query(default="all"),
    search: str | None = Query(default=None),
    limit: int = Query(default=100, ge=10, le=300),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Super Admin–only security radar, login IP forensics, active sessions & audit diffs."""
    _require_super_admin(principal)
    now = datetime.now(UTC)
    since_24h = now - timedelta(hours=24)

    total_audit = int(
        (await session.execute(select(func.count()).select_from(AuditLog))).scalar_one()
    )
    login_24h = int(
        (
            await session.execute(
                select(func.count())
                .select_from(LoginEvent)
                .where(LoginEvent.created_at >= since_24h)
            )
        ).scalar_one()
    )
    failed_24h = int(
        (
            await session.execute(
                select(func.count())
                .select_from(LoginEvent)
                .where(
                    LoginEvent.created_at >= since_24h,
                    LoginEvent.outcome != "success",
                )
            )
        ).scalar_one()
    )
    mark_mutations = int(
        (
            await session.execute(
                select(func.count())
                .select_from(AuditLog)
                .where(
                    or_(
                        AuditLog.action.ilike("%mark%"),
                        AuditLog.action.ilike("%exam%"),
                        AuditLog.action.ilike("%assessment%"),
                        AuditLog.resource_type.in_(["mark", "assessment", "mark_amendment"]),
                    )
                )
            )
        ).scalar_one()
    )
    fee_mutations = int(
        (
            await session.execute(
                select(func.count())
                .select_from(AuditLog)
                .where(
                    or_(
                        AuditLog.action.ilike("finance.%"),
                        AuditLog.action.ilike("%fee%"),
                        AuditLog.action.ilike("%payment%"),
                        AuditLog.resource_type.in_(
                            ["invoice", "payment", "concession", "refund", "expense", "payroll"]
                        ),
                    )
                )
            )
        ).scalar_one()
    )
    flagged_users = int(
        (
            await session.execute(
                select(func.count())
                .select_from(User)
                .where(
                    or_(
                        User.failed_login_attempts >= 3,
                        User.locked_until > now,
                        User.is_active.is_(False),
                    )
                )
            )
        ).scalar_one()
    )

    active_sess_rows = (
        await session.execute(
            select(UserSession, User.email, User.full_name, User.primary_role)
            .join(User, User.id == UserSession.user_id)
            .where(
                UserSession.revoked_at.is_(None),
                UserSession.expires_at > now,
            )
            .order_by(UserSession.last_seen_at.desc())
            .limit(100)
        )
    ).all()

    active_sessions = [
        {
            "id": str(us.id),
            "user_id": str(us.user_id),
            "email": u_email,
            "full_name": u_name,
            "role": u_role,
            "client_type": us.client_type,
            "device_info": us.device_info or "Unknown device",
            "origin_ip": us.origin_ip or "—",
            "last_ip": us.last_ip or "—",
            "ip_change_count": us.ip_change_count,
            "risk_level": us.risk_level,
            "mfa_verified": us.mfa_verified,
            "is_current_session": principal.session_id == us.id,
            "last_seen_at": us.last_seen_at.isoformat(),
            "created_at": us.created_at.isoformat(),
        }
        for us, u_email, u_name, u_role in active_sess_rows
    ]

    login_stmt = select(LoginEvent).order_by(LoginEvent.created_at.desc()).limit(100)
    if search and search.strip():
        q = f"%{search.strip()}%"
        login_stmt = (
            select(LoginEvent)
            .where(
                or_(
                    LoginEvent.email.ilike(q),
                    LoginEvent.ip_address.ilike(q),
                    LoginEvent.outcome.ilike(q),
                )
            )
            .order_by(LoginEvent.created_at.desc())
            .limit(100)
        )
    login_rows = (await session.execute(login_stmt)).scalars().all()
    login_forensics = [
        {
            "id": str(le.id),
            "email": le.email,
            "outcome": le.outcome,
            "ip_address": le.ip_address or "—",
            "user_agent": le.user_agent or "—",
            "risk_flags": le.risk_flags or [],
            "created_at": le.created_at.isoformat(),
        }
        for le in login_rows
    ]

    audit_stmt = select(AuditLog)
    if category == "marks":
        audit_stmt = audit_stmt.where(
            or_(
                AuditLog.action.ilike("%mark%"),
                AuditLog.action.ilike("%exam%"),
                AuditLog.action.ilike("%assessment%"),
                AuditLog.resource_type.in_(["mark", "assessment", "mark_amendment"]),
            )
        )
    elif category == "fees":
        audit_stmt = audit_stmt.where(
            or_(
                AuditLog.action.ilike("finance.%"),
                AuditLog.action.ilike("%fee%"),
                AuditLog.action.ilike("%payment%"),
                AuditLog.resource_type.in_(
                    ["invoice", "payment", "concession", "refund", "expense", "payroll"]
                ),
            )
        )
    elif category == "people":
        audit_stmt = audit_stmt.where(
            or_(
                AuditLog.resource_type.in_(["student", "staff", "teacher", "user"]),
                AuditLog.action.ilike("%student%"),
                AuditLog.action.ilike("%staff%"),
            )
        )
    elif category == "auth":
        audit_stmt = audit_stmt.where(
            or_(
                AuditLog.action.ilike("auth.%"),
                AuditLog.action.ilike("admin.session.%"),
                AuditLog.action.ilike("admin.user.password_reset"),
                AuditLog.action.ilike("superadmin.forensics.%"),
                AuditLog.resource_type.in_(["user_session", "refresh_token"]),
            )
        )
    elif category == "admin":
        audit_stmt = audit_stmt.where(
            or_(
                AuditLog.action.ilike("rbac.%"),
                AuditLog.action.ilike("migration.%"),
                AuditLog.action.ilike("platform.%"),
                AuditLog.action.ilike("school.%"),
                AuditLog.resource_type.in_(["role", "migration_job", "school", "school_settings"]),
            )
        )

    if search and search.strip():
        q = f"%{search.strip()}%"
        audit_stmt = audit_stmt.where(
            or_(
                AuditLog.action.ilike(q),
                AuditLog.actor_email.ilike(q),
                AuditLog.resource_type.ilike(q),
                AuditLog.ip_address.ilike(q),
            )
        )

    audit_rows = (
        (await session.execute(audit_stmt.order_by(AuditLog.created_at.desc()).limit(limit)))
        .scalars()
        .all()
    )
    missing_ip_sess_ids: list[uuid.UUID] = []
    for a in audit_rows:
        if not a.ip_address and a.resource_type == "user_session" and a.resource_id:
            with contextlib.suppress(ValueError):
                missing_ip_sess_ids.append(uuid.UUID(a.resource_id))
    session_ips: dict[str, str] = {}
    if missing_ip_sess_ids:
        sess_ip_rows = (
            await session.execute(
                select(UserSession.id, UserSession.origin_ip, UserSession.last_ip).where(
                    UserSession.id.in_(missing_ip_sess_ids)
                )
            )
        ).all()
        for sid, o_ip, l_ip in sess_ip_rows:
            chosen = o_ip or l_ip
            if chosen:
                session_ips[str(sid)] = chosen

    audit_stream = [
        {
            "id": str(a.id),
            "actor_email": a.actor_email or "system",
            "actor_role": a.actor_role or "system",
            "action": a.action,
            "resource_type": a.resource_type,
            "resource_id": a.resource_id,
            "ip_address": _extract_payload_ip(a, session_ips) or "—",
            "request_id": a.request_id,
            "before_state": a.before_state,
            "after_state": a.after_state,
            "metadata_json": a.metadata_json or {},
            "severity": _classify_audit_severity(a.action, a.resource_type),
            "created_at": a.created_at.isoformat(),
        }
        for a in audit_rows
    ]

    return {
        "generated_at": now.isoformat(),
        "kpis": {
            "total_audit_events": total_audit,
            "login_attempts_24h": login_24h,
            "failed_logins_24h": failed_24h,
            "active_sessions_now": len(active_sessions),
            "mark_and_exam_mutations": mark_mutations,
            "fee_and_finance_mutations": fee_mutations,
            "locked_or_flagged_users": flagged_users,
        },
        "active_sessions": active_sessions,
        "login_forensics": login_forensics,
        "audit_stream": audit_stream,
    }


@router.post("/forensics/sessions/{session_id}/kill")
async def superadmin_kill_session(
    session_id: uuid.UUID,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Super Admin force-terminates any active session and revokes its refresh tokens."""
    _require_super_admin(principal)
    target = (
        await session.execute(select(UserSession).where(UserSession.id == session_id))
    ).scalar_one_or_none()
    if target is None:
        raise AppError(status_code=404, title="Not Found", detail="Session not found.")

    now = datetime.now(UTC)
    target.revoked_at = now
    target.revoked_by = principal.user.id
    target.revoked_reason = "session_revoked"

    await session.execute(
        update(RefreshToken)
        .where(RefreshToken.session_id == session_id, RefreshToken.revoked_at.is_(None))
        .values(revoked_at=now, revoked_reason="session_revoked")
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="superadmin.forensics.session_killed",
        resource_type="user_session",
        resource_id=session_id,
        school_id=target.school_id or principal.school_id,
        after_state={
            "killed_user_id": str(target.user_id),
            "origin_ip": target.origin_ip,
            "last_ip": target.last_ip,
        },
        request=request,
    )
    await session.commit()
    return {"message": "Session terminated immediately.", "session_id": str(session_id)}


@router.post("/forensics/sessions/kill-others")
async def superadmin_kill_all_other_sessions(
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Super Admin emergency purge: revokes all active ERP sessions except current session."""
    _require_super_admin(principal)
    now = datetime.now(UTC)

    stmt = (
        update(UserSession)
        .where(UserSession.revoked_at.is_(None), UserSession.expires_at > now)
        .values(
            revoked_at=now,
            revoked_by=principal.user.id,
            revoked_reason="session_revoked",
        )
    )
    if principal.session_id is not None:
        stmt = stmt.where(UserSession.id != principal.session_id)
    res = await session.execute(stmt)
    killed_count = int(res.rowcount or 0)

    rt_stmt = (
        update(RefreshToken)
        .where(RefreshToken.revoked_at.is_(None))
        .values(revoked_at=now, revoked_reason="session_revoked")
    )
    if principal.session_id is not None:
        rt_stmt = rt_stmt.where(
            or_(
                RefreshToken.session_id.is_(None),
                RefreshToken.session_id != principal.session_id,
            )
        )
    await session.execute(rt_stmt)

    await record_audit_event(
        session,
        actor=principal.user,
        action="superadmin.forensics.emergency_session_purge",
        resource_type="user_session",
        resource_id=None,
        school_id=principal.school_id,
        after_state={"terminated_sessions": killed_count},
        request=request,
    )
    await session.commit()
    return {"message": "All other active sessions terminated.", "terminated_count": killed_count}
