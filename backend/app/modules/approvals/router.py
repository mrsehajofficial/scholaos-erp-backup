from __future__ import annotations

import uuid
from typing import Any, Literal

from fastapi import APIRouter, Depends, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.exceptions import AppError
from app.modules.academics.models import (
    SchoolClass,
    Section,
    Subject,
    SyllabusMarkRequest,
    SyllabusTopic,
)
from app.modules.academics.router import _review_syllabus_mark_request
from app.modules.approvals.models import ApprovalRequest
from app.modules.approvals.service import (
    REQUEST_TYPE_LABELS,
    decide_central_approval,
    is_admin_approver,
)
from app.modules.auth.dependencies import AuthPrincipal, get_current_principal
from app.modules.auth.models import User

router = APIRouter(prefix="/approvals", tags=["Admin Approvals"])

_MILESTONE_LABEL = {
    "reading": "Reading",
    "notebook": "Book/Notes",
    "test": "Chapter Test",
    "unit_test": "Unit Test",
}


class ApprovalReviewPayload(BaseModel):
    remark: str = Field(default="", max_length=300)


def _require_school(principal: AuthPrincipal) -> uuid.UUID:
    if principal.school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="School Context Required",
            detail="Approvals require a school context.",
        )
    return principal.school_id


@router.get("/summary")
async def get_approvals_summary(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return pending approval counts (admin-only; non-admins get 0)."""
    if principal.school_id is None or not is_admin_approver(principal.user):
        return {"pending_count": 0, "by_type": {}}
    school_id = principal.school_id

    ar_rows = (
        await session.execute(
            select(ApprovalRequest.request_type, func.count())
            .where(ApprovalRequest.school_id == school_id, ApprovalRequest.status == "pending")
            .group_by(ApprovalRequest.request_type)
        )
    ).all()
    by_type: dict[str, int] = {rtype: int(cnt) for rtype, cnt in ar_rows}

    syl_cnt = int(
        (
            await session.execute(
                select(func.count())
                .select_from(SyllabusMarkRequest)
                .where(
                    SyllabusMarkRequest.school_id == school_id,
                    SyllabusMarkRequest.status == "pending",
                )
            )
        ).scalar_one()
    )
    if syl_cnt > 0:
        by_type["syllabus_mark"] = syl_cnt
    return {"pending_count": sum(by_type.values()), "by_type": by_type}


@router.get("")
async def list_all_approvals(
    status_filter: Literal["pending", "approved", "rejected", "all"] = Query(
        default="pending", alias="status"
    ),
    request_type: str = Query(default="all"),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """Unified central approval queue (Central ApprovalRequests + SyllabusMarkRequests)."""
    school_id = _require_school(principal)
    if not is_admin_approver(principal.user):
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            title="Admin Required",
            detail="Only Administrators can view the approvals queue.",
        )

    items: list[dict[str, Any]] = []
    user_ids: set[uuid.UUID] = set()

    # 1. Central ApprovalRequests
    if request_type in {"all"} or request_type != "syllabus_mark":
        ar_stmt = select(ApprovalRequest).where(ApprovalRequest.school_id == school_id)
        if status_filter != "all":
            ar_stmt = ar_stmt.where(ApprovalRequest.status == status_filter)
        if request_type != "all":
            ar_stmt = ar_stmt.where(ApprovalRequest.request_type == request_type)
        ar_rows = list(
            (await session.execute(ar_stmt.order_by(ApprovalRequest.created_at.desc()).limit(250)))
            .scalars()
            .all()
        )
        for r in ar_rows:
            if r.requested_by_user_id:
                user_ids.add(r.requested_by_user_id)
            if r.reviewed_by_user_id:
                user_ids.add(r.reviewed_by_user_id)
            items.append(
                {
                    "id": str(r.id),
                    "source": "central",
                    "request_type": r.request_type,
                    "type_label": REQUEST_TYPE_LABELS.get(r.request_type, r.request_type),
                    "title": r.title,
                    "summary": r.summary,
                    "status": r.status,
                    "requested_by_user_id": (
                        str(r.requested_by_user_id) if r.requested_by_user_id else None
                    ),
                    "reviewed_by_user_id": (
                        str(r.reviewed_by_user_id) if r.reviewed_by_user_id else None
                    ),
                    "review_remark": r.review_remark,
                    "created_at": r.created_at.isoformat(),
                    "reviewed_at": r.reviewed_at.isoformat() if r.reviewed_at else None,
                }
            )

    # 2. SyllabusMarkRequests
    if request_type in {"all", "syllabus_mark"}:
        syl_stmt = (
            select(SyllabusMarkRequest, SyllabusTopic, Section, SchoolClass, Subject)
            .join(SyllabusTopic, SyllabusTopic.id == SyllabusMarkRequest.topic_id)
            .join(Section, Section.id == SyllabusMarkRequest.section_id)
            .join(SchoolClass, SchoolClass.id == SyllabusTopic.class_id)
            .join(Subject, Subject.id == SyllabusTopic.subject_id)
            .where(SyllabusMarkRequest.school_id == school_id)
        )
        if status_filter != "all":
            syl_stmt = syl_stmt.where(SyllabusMarkRequest.status == status_filter)
        syl_rows = (
            await session.execute(
                syl_stmt.order_by(SyllabusMarkRequest.created_at.desc()).limit(200)
            )
        ).all()
        for r, t, s, c, sub in syl_rows:
            if r.requested_by_user_id:
                user_ids.add(r.requested_by_user_id)
            if r.reviewed_by_user_id:
                user_ids.add(r.reviewed_by_user_id)
            m_label = _MILESTONE_LABEL.get(r.milestone, r.milestone)
            note_part = f" — Note: {r.teacher_note}" if r.teacher_note else ""
            items.append(
                {
                    "id": str(r.id),
                    "source": "syllabus",
                    "request_type": "syllabus_mark",
                    "type_label": REQUEST_TYPE_LABELS["syllabus_mark"],
                    "title": f"{c.name} {s.name} • {sub.name}: {m_label}",
                    "summary": f"Ch {t.chapter_number}: {t.title}{note_part}",
                    "status": r.status,
                    "requested_by_user_id": (
                        str(r.requested_by_user_id) if r.requested_by_user_id else None
                    ),
                    "reviewed_by_user_id": (
                        str(r.reviewed_by_user_id) if r.reviewed_by_user_id else None
                    ),
                    "review_remark": r.review_remark,
                    "created_at": r.created_at.isoformat(),
                    "reviewed_at": r.reviewed_at.isoformat() if r.reviewed_at else None,
                }
            )

    names: dict[str, str] = {}
    if user_ids:
        for uid, nm in (
            await session.execute(select(User.id, User.full_name).where(User.id.in_(user_ids)))
        ).all():
            names[str(uid)] = nm

    for item in items:
        req_uid = item.pop("requested_by_user_id", None)
        rev_uid = item.pop("reviewed_by_user_id", None)
        item["requested_by_name"] = names.get(req_uid) if req_uid else None
        item["reviewed_by_name"] = names.get(rev_uid) if rev_uid else None

    items.sort(key=lambda x: x["created_at"], reverse=True)
    return items


@router.post("/{source}/{item_id}/approve")
async def approve_item(
    source: Literal["central", "syllabus"],
    item_id: uuid.UUID,
    payload: ApprovalReviewPayload,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school_id = _require_school(principal)
    if source == "syllabus":
        res = await _review_syllabus_mark_request(
            session, principal, item_id, True, payload.remark, request
        )
        await session.commit()
        return res
    res = await decide_central_approval(
        session,
        principal=principal,
        school_id=school_id,
        approval_id=item_id,
        approve=True,
        remark=payload.remark,
        request=request,
    )
    await session.commit()
    return res


@router.post("/{source}/{item_id}/reject")
async def reject_item(
    source: Literal["central", "syllabus"],
    item_id: uuid.UUID,
    payload: ApprovalReviewPayload,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school_id = _require_school(principal)
    if source == "syllabus":
        if not payload.remark.strip():
            raise AppError(
                status_code=422,
                title="Remark Required",
                detail="Provide a short reason when rejecting a request.",
            )
        res = await _review_syllabus_mark_request(
            session, principal, item_id, False, payload.remark, request
        )
        await session.commit()
        return res
    res = await decide_central_approval(
        session,
        principal=principal,
        school_id=school_id,
        approval_id=item_id,
        approve=False,
        remark=payload.remark,
        request=request,
    )
    await session.commit()
    return res
