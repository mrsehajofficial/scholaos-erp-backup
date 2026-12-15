from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.exceptions import AppError
from app.core.redis import get_redis
from app.modules.academics.scopes import assert_can_access_section, assert_can_access_student
from app.modules.ai.models import AIConversation, AIMessage
from app.modules.ai.provider import get_ai_provider
from app.modules.analytics.service import compute_class_analytics, compute_student_intelligence
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.finance.models import Invoice
from app.modules.rbac.evaluator import EffectiveAccess, require_permission

router = APIRouter(prefix="/ai", tags=["AI School Assistant"])


def _require_school(principal: AuthPrincipal) -> uuid.UUID:
    if principal.school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="School Context Required",
            detail="AI Assistant requires a school-scoped user.",
        )
    return principal.school_id


class AskAssistantRequest(BaseModel):
    prompt: str = Field(min_length=2, max_length=1500)
    student_id: uuid.UUID | None = None
    section_id: uuid.UUID | None = None
    include_finance: bool = False


@router.post("/conversations", status_code=status.HTTP_201_CREATED)
async def create_conversation(
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("ai.assistant.query")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    conv = AIConversation(
        school_id=school_id,
        user_id=principal.user.id,
        role_slug=principal.user.primary_role,
        title="School Assistant Thread",
    )
    session.add(conv)
    await session.commit()
    return {"id": str(conv.id), "role_slug": conv.role_slug, "title": conv.title}


@router.post("/conversations/{conversation_id}/ask")
async def ask_assistant(
    conversation_id: uuid.UUID,
    payload: AskAssistantRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("ai.assistant.query")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Answer using strictly RBAC-verified backend calculations; never invent or leak data."""
    principal, access = auth
    school_id = _require_school(principal)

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

    context: dict[str, Any] = {
        "role": principal.user.primary_role,
        "school_id": str(school_id),
    }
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
        context["student_analytics"] = {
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
        context["class_analytics"] = cls_data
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
        from decimal import Decimal

        invs = (
            (await session.execute(select(Invoice).where(Invoice.school_id == school_id)))
            .scalars()
            .all()
        )
        billed = sum((i.net_amount for i in invs), Decimal("0.00"))
        collected = sum((i.paid_amount for i in invs), Decimal("0.00"))
        context["finance_summary"] = {
            "total_billed": str(billed),
            "total_collected": str(collected),
            "total_outstanding": str(billed - collected),
        }
        sources.append("finance.reconciliation")

    provider = get_ai_provider()
    ai_res = await provider.generate(
        system_prompt=(
            "You are ScholaOS AI Assistant. Answer strictly from the provided Authorized ERP "
            "Context. Never fabricate marks, attendance, or financial figures."
        ),
        user_prompt=payload.prompt,
        context=context,
    )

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
                verified_sources={"sources": sources},
            ),
            AIMessage(
                school_id=school_id,
                conversation_id=conv.id,
                sender="assistant",
                content=ai_res.text,
                provider=ai_res.provider,
                prompt_tokens=ai_res.prompt_tokens,
                completion_tokens=ai_res.completion_tokens,
                verified_sources={"sources": sources},
            ),
        ]
    )
    await session.commit()

    return {
        "conversation_id": str(conv.id),
        "answer": ai_res.text,
        "provider": ai_res.provider,
        "prompt_tokens": ai_res.prompt_tokens,
        "completion_tokens": ai_res.completion_tokens,
        "verified_sources": sources,
    }
