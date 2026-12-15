from __future__ import annotations

import uuid
from typing import Any

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.logging import current_request_id_var, current_request_ip_var
from app.core.security import extract_client_ip
from app.modules.audit.models import AuditLog
from app.modules.auth.models import User


async def record_audit_event(
    session: AsyncSession,
    *,
    actor: User | None,
    action: str,
    resource_type: str,
    resource_id: str | uuid.UUID | None = None,
    school_id: uuid.UUID | None = None,
    before_state: dict[str, Any] | None = None,
    after_state: dict[str, Any] | None = None,
    metadata: dict[str, Any] | None = None,
    request: Request | None = None,
    ip_address: str | None = None,
) -> AuditLog:
    """Append an immutable audit log entry inside the current transaction with real Client IP."""
    resolved_ip = ip_address
    if not resolved_ip and request is not None:
        extracted = extract_client_ip(request)
        if extracted and extracted != "unknown":
            resolved_ip = extracted
    if not resolved_ip:
        resolved_ip = current_request_ip_var.get()
    if not resolved_ip and isinstance(after_state, dict):
        for key in ("origin_ip", "new_ip", "last_ip", "ip_address"):
            val = after_state.get(key)
            if isinstance(val, str) and val.strip():
                resolved_ip = val.strip()
                break

    request_id = (
        getattr(request.state, "request_id", None)
        if request is not None
        else current_request_id_var.get()
    )
    resolved_school_id = (
        school_id if school_id is not None else (actor.school_id if actor else None)
    )

    entry = AuditLog(
        school_id=resolved_school_id,
        actor_user_id=actor.id if actor else None,
        actor_email=actor.email if actor else None,
        actor_role=actor.primary_role if actor else None,
        action=action,
        resource_type=resource_type,
        resource_id=str(resource_id) if resource_id is not None else None,
        before_state=before_state,
        after_state=after_state,
        metadata_json=metadata or {},
        ip_address=resolved_ip,
        request_id=request_id,
    )
    session.add(entry)
    await session.flush()
    return entry
