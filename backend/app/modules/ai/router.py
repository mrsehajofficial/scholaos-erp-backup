from __future__ import annotations

import os
import uuid
from decimal import Decimal
from typing import Any

import httpx
from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import flag_modified

from app.core.database import get_db
from app.core.exceptions import AppError
from app.core.redis import get_redis
from app.modules.academics.scopes import assert_can_access_section, assert_can_access_student
from app.modules.ai.agent import ADMIN_ROLES, run_erp_ai_agent
from app.modules.ai.models import AIConversation, AIMessage
from app.modules.ai.provider import (
    DEFAULT_OPENAI_API_KEY,
    DEFAULT_OPENAI_BASE_URL,
    DEFAULT_OPENAI_MODEL,
    get_ai_provider,
)
from app.modules.analytics.service import compute_class_analytics, compute_student_intelligence
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.finance.excel_sync import _assert_safe_public_https_url
from app.modules.finance.models import Invoice
from app.modules.rbac.evaluator import EffectiveAccess, require_permission
from app.modules.tenancy.models import School, SchoolSettings

router = APIRouter(prefix="/ai", tags=["AI School Assistant"])


async def _resolve_school_id(session: AsyncSession, principal: AuthPrincipal) -> uuid.UUID:
    if principal.school_id is not None:
        return principal.school_id
    if principal.user.is_platform_admin:
        sch = (
            await session.execute(
                select(School).where(School.status == "active").order_by(School.created_at).limit(1)
            )
        ).scalar_one_or_none()
        if sch is not None:
            return sch.id
    raise AppError(
        status_code=status.HTTP_400_BAD_REQUEST,
        title="School Context Required",
        detail="AI Assistant requires a school-scoped user.",
    )


class AskAssistantRequest(BaseModel):
    prompt: str = Field(min_length=2, max_length=2000)
    student_id: uuid.UUID | None = None
    section_id: uuid.UUID | None = None
    include_finance: bool = False


class AIConfigUpdateRequest(BaseModel):
    base_url: str = Field(default=DEFAULT_OPENAI_BASE_URL, max_length=500)
    api_key: str = Field(default=DEFAULT_OPENAI_API_KEY, max_length=500)
    model: str = Field(default=DEFAULT_OPENAI_MODEL, max_length=120)


async def _load_school_ai_cfg(session: AsyncSession, school_id: uuid.UUID) -> dict[str, Any]:
    s_row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    raw = ((s_row.notification_defaults if s_row else None) or {}).get("ai_config")
    return dict(raw) if isinstance(raw, dict) else {}


@router.get("/config")
async def get_ai_config(
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("ai.assistant.query")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = await _resolve_school_id(session, principal)
    cfg = await _load_school_ai_cfg(session, school_id)
    base_url = str(cfg.get("base_url") or DEFAULT_OPENAI_BASE_URL)
    model = str(cfg.get("model") or DEFAULT_OPENAI_MODEL)
    has_custom_key = bool(cfg.get("api_key") and cfg.get("api_key") != "none")
    is_admin = principal.user.is_platform_admin or principal.user.primary_role in ADMIN_ROLES

    available_models = [
        "gemini-flash-lite",
        "gemini-3.5-flash",
        "gemini-3.7-flash",
        "gemini-3.8-flash",
        "gemini-3.6-flash",
        "gemini-3.5-flash-thinking",
        "gemini-3.1-pro",
    ]
    if is_admin and base_url.strip():
        models_url = (
            f"{base_url.rstrip('/')}/models"
            if base_url.rstrip("/").endswith("/v1")
            else f"{base_url.rstrip('/')}/v1/models"
        )
        try:
            async with httpx.AsyncClient(timeout=6.0, follow_redirects=True) as client:
                r = await client.get(
                    models_url,
                    headers={"Authorization": f"Bearer {cfg.get('api_key') or 'none'}"},
                )
                if r.status_code == 200:
                    m_list = [
                        str(item["id"])
                        for item in (r.json().get("data") or [])
                        if isinstance(item, dict) and item.get("id")
                    ]
                    if m_list:
                        available_models = m_list
        except Exception:
            pass

    return {
        "base_url": base_url if is_admin else "",
        "model": model,
        "has_custom_key": has_custom_key,
        "can_manage": is_admin,
        "available_models": available_models,
    }


@router.put("/config")
async def update_ai_config(
    payload: AIConfigUpdateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("ai.assistant.query")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    if not (principal.user.is_platform_admin or principal.user.primary_role in ADMIN_ROLES):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Admin Required",
            detail="Only School Administrators can update AI provider configuration.",
        )
    school_id = await _resolve_school_id(session, principal)
    clean_url = payload.base_url.strip() or DEFAULT_OPENAI_BASE_URL
    if not clean_url.startswith("http://") and not clean_url.startswith("https://"):
        clean_url = f"https://{clean_url}"
    _assert_safe_public_https_url(clean_url)

    s_row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    if s_row is None:
        s_row = SchoolSettings(school_id=school_id, attendance_mode="both")
        session.add(s_row)
        await session.flush()

    nd = dict(s_row.notification_defaults or {})
    prev_cfg = dict(nd.get("ai_config") or {})
    new_key = payload.api_key.strip()
    if new_key == "********":
        new_key = str(prev_cfg.get("api_key") or DEFAULT_OPENAI_API_KEY)
    nd["ai_config"] = {
        "base_url": clean_url,
        "api_key": new_key or DEFAULT_OPENAI_API_KEY,
        "model": payload.model.strip() or DEFAULT_OPENAI_MODEL,
    }
    s_row.notification_defaults = nd
    flag_modified(s_row, "notification_defaults")
    await session.commit()
    return {
        "base_url": clean_url,
        "model": nd["ai_config"]["model"],
        "has_custom_key": bool(new_key and new_key != "none"),
        "can_manage": True,
    }


@router.get("/conversations")
async def list_conversations(
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("ai.assistant.query")),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    principal, _ = auth
    school_id = await _resolve_school_id(session, principal)
    rows = (
        (
            await session.execute(
                select(AIConversation)
                .where(
                    AIConversation.school_id == school_id,
                    AIConversation.user_id == principal.user.id,
                )
                .order_by(AIConversation.created_at.desc())
                .limit(25)
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": str(c.id),
            "role_slug": c.role_slug,
            "title": c.title,
            "created_at": c.created_at.isoformat(),
        }
        for c in rows
    ]


@router.post("/conversations", status_code=status.HTTP_201_CREATED)
async def create_conversation(
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("ai.assistant.query")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = await _resolve_school_id(session, principal)
    conv = AIConversation(
        school_id=school_id,
        user_id=principal.user.id,
        role_slug=principal.user.primary_role,
        title="School Assistant Thread",
    )
    session.add(conv)
    await session.commit()
    return {"id": str(conv.id), "role_slug": conv.role_slug, "title": conv.title}


@router.get("/conversations/{conversation_id}/messages")
async def list_conversation_messages(
    conversation_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("ai.assistant.query")),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    principal, _ = auth
    school_id = await _resolve_school_id(session, principal)
    conv = (
        await session.execute(
            select(AIConversation).where(
                AIConversation.school_id == school_id,
                AIConversation.id == conversation_id,
                AIConversation.user_id == principal.user.id,
            )
        )
    ).scalar_one_or_none()
    if conv is None:
        raise AppError(status_code=404, title="Not Found", detail="Conversation not found.")

    msgs = (
        (
            await session.execute(
                select(AIMessage)
                .where(
                    AIMessage.school_id == school_id,
                    AIMessage.conversation_id == conv.id,
                )
                .order_by(AIMessage.created_at.asc())
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": str(m.id),
            "sender": m.sender,
            "content": m.content,
            "provider": m.provider,
            "verified_sources": (m.verified_sources or {}).get("sources", []),
            "created_at": m.created_at.isoformat(),
        }
        for m in msgs
    ]


@router.delete("/conversations/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_conversation(
    conversation_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("ai.assistant.query")),
    session: AsyncSession = Depends(get_db),
) -> None:
    principal, _ = auth
    school_id = await _resolve_school_id(session, principal)
    conv = (
        await session.execute(
            select(AIConversation).where(
                AIConversation.school_id == school_id,
                AIConversation.id == conversation_id,
                AIConversation.user_id == principal.user.id,
            )
        )
    ).scalar_one_or_none()
    if conv is None:
        raise AppError(status_code=404, title="Not Found", detail="Conversation not found.")
    await session.delete(conv)
    await session.commit()


@router.post("/conversations/{conversation_id}/ask")
async def ask_assistant(
    conversation_id: uuid.UUID,
    payload: AskAssistantRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("ai.assistant.query")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Answer using pure-AI agentic read-only RLS SQL + semantic RAG search across ERP data."""
    principal, access = auth
    school_id = await _resolve_school_id(session, principal)

    conv = (
        await session.execute(
            select(AIConversation).where(
                AIConversation.school_id == school_id,
                AIConversation.id == conversation_id,
                AIConversation.user_id == principal.user.id,
            )
        )
    ).scalar_one_or_none()
    if conv is None:
        raise AppError(status_code=404, title="Not Found", detail="Conversation not found.")

    # Per-user Redis rate limit (30 requests/minute)
    redis = get_redis()
    rl_key = f"ai_rl:{principal.user.id}"
    count = await redis.incr(rl_key)
    if count == 1:
        await redis.expire(rl_key, 60)
    if count > 30:
        raise AppError(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            title="Rate Limit Exceeded",
            detail="AI Assistant rate limit reached. Please retry in a minute.",
        )

    legacy_context: dict[str, Any] = {}
    sources: list[str] = []

    if payload.student_id is not None:
        if "analytics.student.view" not in access.permissions:
            raise AppError(
                status_code=status.HTTP_403_FORBIDDEN,
                title="Permission Denied",
                detail="Missing analytics.student.view permission.",
            )
        await assert_can_access_student(session, principal, access, payload.student_id)
        st_data = await compute_student_intelligence(
            session, school_id=school_id, student_id=payload.student_id
        )
        if "error" in st_data:
            raise AppError(status_code=404, title="Not Found", detail="Student not found.")
        legacy_context["student_analytics"] = {
            "student_name": st_data["student_name"],
            "overall_percentage": st_data["overall_percentage"],
            "trend": st_data["trend"],
            "attendance_percentage": st_data["attendance_percentage"],
            "insufficient_data": st_data["insufficient_data"],
        }
        sources.append(f"analytics.student:{payload.student_id}")

    if payload.section_id is not None:
        if "analytics.class.view" not in access.permissions:
            raise AppError(
                status_code=status.HTTP_403_FORBIDDEN,
                title="Permission Denied",
                detail="Missing analytics.class.view permission.",
            )
        await assert_can_access_section(session, principal, access, payload.section_id)
        cls_data = await compute_class_analytics(
            session, school_id=school_id, section_id=payload.section_id
        )
        legacy_context["class_analytics"] = cls_data
        sources.append(f"analytics.class:{payload.section_id}")

    if payload.include_finance:
        if "fees.view" not in access.permissions or principal.user.primary_role in {
            "student",
            "parent",
        }:
            raise AppError(
                status_code=status.HTTP_403_FORBIDDEN,
                title="Permission Denied",
                detail="School-wide finance summary is not authorized for this role.",
            )
        invs = (
            (await session.execute(select(Invoice).where(Invoice.school_id == school_id)))
            .scalars()
            .all()
        )
        billed = sum((i.net_amount for i in invs), Decimal("0.00"))
        collected = sum((i.paid_amount for i in invs), Decimal("0.00"))
        legacy_context["finance_summary"] = {
            "total_billed": str(billed),
            "total_collected": str(collected),
            "total_outstanding": str(billed - collected),
        }
        sources.append("finance.reconciliation")

    prev_msgs = (
        (
            await session.execute(
                select(AIMessage)
                .where(
                    AIMessage.school_id == school_id,
                    AIMessage.conversation_id == conv.id,
                )
                .order_by(AIMessage.created_at.asc())
            )
        )
        .scalars()
        .all()
    )
    history = [
        {"role": "user" if m.sender == "user" else "assistant", "content": m.content}
        for m in prev_msgs[-8:]
    ]

    ai_cfg = await _load_school_ai_cfg(session, school_id)
    effective_base_url = str(ai_cfg.get("base_url") or "").strip() or os.environ.get(
        "AI_BASE_URL", ""
    ).strip()
    if not effective_base_url:
        from app.modules.ai.provider import AIResponse

        ai_res = AIResponse(
            text=(
                "This feature requires an AI API to be connected. "
                "Please configure the AI API Base URL and API Key in Model Settings."
            ),
            provider="unconfigured",
            model="none",
        )
        agent_sources: list[str] = []
        follow_ups: list[str] = []
    else:
        provider = get_ai_provider(ai_cfg)
        try:
            ai_res, agent_sources, follow_ups = await run_erp_ai_agent(
                session,
                principal=principal,
                school_id=school_id,
                user_prompt=payload.prompt,
                history=history,
                provider=provider,
                legacy_context=legacy_context if legacy_context else None,
            )
        except httpx.HTTPError as exc:
            raise AppError(
                status_code=status.HTTP_502_BAD_GATEWAY,
                title="AI Provider Unavailable",
                detail=f"Failed to reach AI chat completion endpoint: {exc}",
            ) from exc

    all_sources = sources + agent_sources
    if conv.title == "School Assistant Thread":
        conv.title = payload.prompt.strip()[:80]

    session.add_all(
        [
            AIMessage(
                school_id=school_id,
                conversation_id=conv.id,
                sender="user",
                content=payload.prompt,
                provider=ai_res.provider,
                prompt_tokens=ai_res.prompt_tokens,
                completion_tokens=0,
                verified_sources={"sources": all_sources},
            ),
            AIMessage(
                school_id=school_id,
                conversation_id=conv.id,
                sender="assistant",
                content=ai_res.text,
                provider=ai_res.provider,
                prompt_tokens=ai_res.prompt_tokens,
                completion_tokens=ai_res.completion_tokens,
                verified_sources={"sources": all_sources},
            ),
        ]
    )
    await session.commit()

    return {
        "conversation_id": str(conv.id),
        "answer": ai_res.text,
        "provider": ai_res.provider,
        "model": ai_res.model,
        "prompt_tokens": ai_res.prompt_tokens,
        "completion_tokens": ai_res.completion_tokens,
        "verified_sources": all_sources,
        "follow_ups": follow_ups,
    }
