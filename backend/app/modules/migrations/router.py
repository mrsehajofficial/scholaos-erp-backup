from __future__ import annotations

import uuid
from typing import Any, Literal

from fastapi import APIRouter, Depends, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.exceptions import AppError
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.migrations.models import MigrationJob, MigrationStagingRow
from app.modules.migrations.service import (
    commit_migration_job,
    rollback_migration_job,
    stage_migration_job,
)
from app.modules.rbac.evaluator import EffectiveAccess, require_permission

router = APIRouter(prefix="/migrations", tags=["Legacy Data Migration"])


def _require_school(principal: AuthPrincipal) -> uuid.UUID:
    if principal.school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="School Context Required",
            detail="Migration operations require a school-scoped administrator.",
        )
    return principal.school_id


class StageMigrationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source_system: str = Field(default="cis.gurukulerp.in", max_length=80)
    source_format: Literal["csv", "xlsx", "json", "sql"] = "csv"
    entity_type: Literal["students", "staff", "classes", "fee_payments"] = "students"
    content: str = Field(min_length=2)


@router.post("/stage", status_code=status.HTTP_201_CREATED)
async def stage_import(
    payload: StageMigrationRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("settings.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    try:
        job = await stage_migration_job(
            session,
            school_id=school_id,
            actor=principal.user,
            source_system=payload.source_system,
            source_format=payload.source_format,
            entity_type=payload.entity_type,
            content=payload.content,
        )
    except ValueError as exc:
        raise AppError(status_code=422, title="Invalid Export Data", detail=str(exc)) from exc
    return {
        "id": str(job.id),
        "entity_type": job.entity_type,
        "source_format": job.source_format,
        "status": job.status,
        "summary": job.summary_json,
        "reconciliation": job.reconciliation_json,
    }


@router.get("/jobs")
async def list_jobs(
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("settings.manage")),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    principal, _ = auth
    school_id = _require_school(principal)
    rows = (
        (
            await session.execute(
                select(MigrationJob)
                .where(MigrationJob.school_id == school_id)
                .order_by(MigrationJob.created_at.desc())
                .limit(50)
            )
        )
        .scalars()
        .all()
    )
    return [
        {
            "id": str(j.id),
            "source_system": j.source_system,
            "source_format": j.source_format,
            "entity_type": j.entity_type,
            "status": j.status,
            "summary": j.summary_json,
            "reconciliation": j.reconciliation_json,
            "created_at": j.created_at.isoformat(),
        }
        for j in rows
    ]


@router.get("/jobs/{job_id}/preview")
async def get_job_preview(
    job_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("settings.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    job = (
        await session.execute(
            select(MigrationJob).where(
                MigrationJob.school_id == school_id, MigrationJob.id == job_id
            )
        )
    ).scalar_one_or_none()
    if job is None:
        raise AppError(status_code=404, title="Not Found", detail="Migration job not found.")
    rows = (
        (
            await session.execute(
                select(MigrationStagingRow)
                .where(MigrationStagingRow.job_id == job.id)
                .order_by(MigrationStagingRow.row_index)
                .limit(200)
            )
        )
        .scalars()
        .all()
    )
    return {
        "job": {
            "id": str(job.id),
            "entity_type": job.entity_type,
            "status": job.status,
            "summary": job.summary_json,
            "reconciliation": job.reconciliation_json,
        },
        "rows": [
            {
                "id": str(r.id),
                "row_index": r.row_index,
                "legacy_id": r.legacy_id,
                "validation_status": r.validation_status,
                "errors": r.errors_json,
                "mapped_payload": r.mapped_payload,
            }
            for r in rows
        ],
    }


@router.post("/jobs/{job_id}/commit")
async def commit_job(
    job_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("settings.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    job = await commit_migration_job(
        session, school_id=school_id, actor=principal.user, job_id=job_id
    )
    return {"id": str(job.id), "status": job.status, "summary": job.summary_json}


@router.post("/jobs/{job_id}/rollback")
async def rollback_job(
    job_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("settings.manage")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    job = await rollback_migration_job(
        session, school_id=school_id, actor=principal.user, job_id=job_id
    )
    return {"id": str(job.id), "status": job.status, "summary": job.summary_json}
