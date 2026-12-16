from __future__ import annotations

import uuid
from typing import Any

from fastapi import APIRouter, Depends, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.modules.auth.dependencies import AuthPrincipal, get_current_principal
from app.modules.register.schemas import (
    ProgressNoteCreatePayload,
    ProgressNoteUpdatePayload,
    RegisterSheetPageType,
    RegisterSheetUpsertPayload,
)
from app.modules.register.service import (
    create_progress_note,
    delete_progress_note,
    delete_register_sheet,
    get_section_register_workspace,
    get_student_register_records,
    list_accessible_register_sections,
    list_progress_notes,
    update_progress_note,
    upsert_register_sheet,
)

router = APIRouter(prefix="/register", tags=["Class Record Register"])


@router.get("/students/{student_id}")
async def get_single_student_register_records(
    student_id: uuid.UUID,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Fetch all saved & auto-filled Class Record Register data for an individual student."""
    return await get_student_register_records(session, principal, student_id)


@router.get("/sections")
async def get_register_sections(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """List Class Sections whose Record Register is accessible to the logged-in user."""
    return await list_accessible_register_sections(session, principal)


@router.get("/sections/{section_id}/workspace")
async def get_register_workspace(
    section_id: uuid.UUID,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Fetch complete Record Register data, ERP auto-fills, and saved sheets for a Class Section."""
    return await get_section_register_workspace(session, principal, section_id)


@router.put("/sections/{section_id}/sheets/{page_type}/{sheet_key}")
async def save_section_register_sheet(
    section_id: uuid.UUID,
    page_type: RegisterSheetPageType,
    sheet_key: str,
    payload: RegisterSheetUpsertPayload,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Create or update a tabular sheet in the Class Section Record Register (Incharge only)."""
    result = await upsert_register_sheet(
        session, principal, section_id, page_type, sheet_key, payload
    )
    await session.commit()
    return result


@router.delete("/sections/{section_id}/sheets/{page_type}/{sheet_key}")
async def remove_section_register_sheet(
    section_id: uuid.UUID,
    page_type: RegisterSheetPageType,
    sheet_key: str,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Delete a specific date/month sheet from the Class Section Record Register (Incharge only)."""
    result = await delete_register_sheet(session, principal, section_id, page_type, sheet_key)
    await session.commit()
    return result


@router.get("/sections/{section_id}/progress-notes")
async def get_section_progress_notes(
    section_id: uuid.UUID,
    student_id: uuid.UUID | None = Query(default=None),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """List Individual Progress Report dated notes for a section or single student."""
    return await list_progress_notes(session, principal, section_id, student_id=student_id)


@router.post(
    "/sections/{section_id}/progress-notes",
    status_code=status.HTTP_201_CREATED,
)
async def add_student_progress_note(
    section_id: uuid.UUID,
    payload: ProgressNoteCreatePayload,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Add an Individual Progress Report note for an enrolled student (Incharge only)."""
    result = await create_progress_note(session, principal, section_id, payload)
    await session.commit()
    return result


@router.put("/sections/{section_id}/progress-notes/{note_id}")
async def edit_student_progress_note(
    section_id: uuid.UUID,
    note_id: uuid.UUID,
    payload: ProgressNoteUpdatePayload,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Edit an Individual Progress Report note (Incharge only)."""
    result = await update_progress_note(session, principal, section_id, note_id, payload)
    await session.commit()
    return result


@router.delete("/sections/{section_id}/progress-notes/{note_id}")
async def remove_student_progress_note(
    section_id: uuid.UUID,
    note_id: uuid.UUID,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Delete an Individual Progress Report note (Incharge only)."""
    result = await delete_progress_note(session, principal, section_id, note_id)
    await session.commit()
    return result
