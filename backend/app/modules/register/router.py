from __future__ import annotations

import uuid
from datetime import date
from typing import Any

from fastapi import APIRouter, Depends, File, Form, Query, Request, Response, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.modules.audit.service import record_audit_event
from app.modules.auth.dependencies import AuthPrincipal, get_current_principal
from app.modules.register.complaint_service import (
    add_complaint_note,
    close_complaint,
    complaint_lookups,
    create_complaint,
    get_complaint_detail,
    list_complaints,
    reopen_complaint,
    update_complaint,
)
from app.modules.register.ldp_register_service import (
    delete_ldp_sheet,
    get_ldp_section_workspace,
    get_student_ldp_records,
    list_accessible_ldp_sections,
    upsert_ldp_sheet,
)
from app.modules.register.schemas import (
    ComplaintClosePayload,
    ComplaintCreatePayload,
    ComplaintNotePayload,
    ComplaintReopenPayload,
    ComplaintUpdatePayload,
    LdpRegisterPageType,
    LdpSheetUpsertPayload,
    ProgressNoteCreatePayload,
    ProgressNoteUpdatePayload,
    RegisterSheetPageType,
    RegisterSheetUpsertPayload,
    SubjectDiaryPageType,
    SubjectDiarySheetUpsertPayload,
)
from app.modules.register.service import (
    create_progress_note,
    delete_progress_note,
    delete_register_sheet,
    get_school_register_averages,
    get_section_register_workspace,
    get_student_register_records,
    list_accessible_register_sections,
    list_progress_notes,
    list_register_sheet_backups,
    reset_register_sheet_with_backup,
    restore_register_sheet_backup,
    update_progress_note,
    upsert_register_sheet,
)
from app.modules.register.subject_diary_service import (
    delete_subject_diary_sheet,
    get_general_minutes_of_meeting,
    get_student_subject_diary_records,
    get_subject_diary_workspace,
    list_accessible_subject_diaries,
    upsert_general_minutes_of_meeting,
    upsert_subject_diary_sheet,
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


@router.post("/sections/{section_id}/sheets/{page_type}/{sheet_key}/reset")
async def reset_section_register_sheet(
    section_id: uuid.UUID,
    page_type: RegisterSheetPageType,
    sheet_key: str,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Reset a Record Register sheet to blank while keeping a 24-hour restorable backup."""
    result = await reset_register_sheet_with_backup(
        session, principal, section_id, page_type, sheet_key
    )
    await session.commit()
    return result


@router.get("/analytics/school-averages")
async def get_school_averages_endpoint(
    happy_calling_sheet_key: str | None = Query(default=None),
    ptm_sheet_key: str | None = Query(default=None),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return per-class and whole-school averages for LDP Skills, Reading, Exams, etc."""
    return await get_school_register_averages(
        session,
        principal,
        happy_calling_sheet_key=happy_calling_sheet_key,
        ptm_sheet_key=ptm_sheet_key,
    )


@router.get("/sections/{section_id}/backups")
async def get_section_register_backups(
    section_id: uuid.UUID,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    """List active 24-hour reset backups for a section's Record Register."""
    return await list_register_sheet_backups(session, principal, section_id)


@router.post("/sections/{section_id}/backups/{backup_id}/restore")
async def restore_section_register_backup(
    section_id: uuid.UUID,
    backup_id: str,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Restore a reset Record Register sheet from its 24-hour backup."""
    result = await restore_register_sheet_backup(session, principal, section_id, backup_id)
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


# ==============================================================================
# Register #2: Subject Teacher Diary (8 Index Sections)
# ==============================================================================


@router.get("/subject-diary/allocations")
async def get_subject_diary_allocations(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """List ClassSubject allocations whose Subject Teacher Diary is accessible to user."""
    return await list_accessible_subject_diaries(session, principal)


@router.get("/subject-diary/minutes-of-meeting")
async def get_school_general_minutes_of_meeting(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Fetch school-wide General Staff Minutes of Meeting (all teachers view; Admin edits)."""
    return await get_general_minutes_of_meeting(session, principal)


@router.put("/subject-diary/minutes-of-meeting")
async def save_school_general_minutes_of_meeting(
    payload: SubjectDiarySheetUpsertPayload,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Create or update school-wide General Staff Minutes of Meeting (Admin-only)."""
    result = await upsert_general_minutes_of_meeting(session, principal, payload)
    await session.commit()
    return result


@router.get("/subject-diary/allocations/{class_subject_id}/workspace")
async def get_single_subject_diary_workspace(
    class_subject_id: uuid.UUID,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Fetch complete Subject Teacher Diary (all 8 sections + ERP auto-fills) for a ClassSubject."""
    return await get_subject_diary_workspace(session, principal, class_subject_id)


@router.put("/subject-diary/allocations/{class_subject_id}/sheets/{page_type}/{sheet_key}")
async def save_subject_diary_page_sheet(
    class_subject_id: uuid.UUID,
    page_type: SubjectDiaryPageType,
    sheet_key: str,
    payload: SubjectDiarySheetUpsertPayload,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Create or update one of the 8 pages in the Subject Teacher Diary."""
    result = await upsert_subject_diary_sheet(
        session, principal, class_subject_id, page_type, sheet_key, payload
    )
    await session.commit()
    return result


@router.delete("/subject-diary/allocations/{class_subject_id}/sheets/{page_type}/{sheet_key}")
async def remove_subject_diary_page_sheet(
    class_subject_id: uuid.UUID,
    page_type: SubjectDiaryPageType,
    sheet_key: str,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Clear/delete a saved page sheet in the Subject Teacher Diary."""
    result = await delete_subject_diary_sheet(
        session, principal, class_subject_id, page_type, sheet_key
    )
    await session.commit()
    return result


@router.get("/subject-diary/students/{student_id}")
async def get_single_student_subject_diary_records(
    student_id: uuid.UUID,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return subject-by-subject Subject Teacher Diary checks, tests, and results for 1 student."""
    return await get_student_subject_diary_records(session, principal, student_id)


# ==============================================================================
# Register #3: LDP Observation Register (Monthly Duty Roster & 15-Mark Sheet)
# ==============================================================================


@router.get("/ldp/sections")
async def get_ldp_register_sections(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """List Class Sections whose LDP Observation Register is accessible to user."""
    return await list_accessible_ldp_sections(session, principal)


@router.get("/ldp/sections/{section_id}/workspace")
async def get_single_ldp_section_workspace(
    section_id: uuid.UUID,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Fetch complete LDP Duty Roster & Observation sheets for a Class Section."""
    return await get_ldp_section_workspace(session, principal, section_id)


@router.put("/ldp/sections/{section_id}/sheets/{page_type}/{sheet_key}")
async def save_ldp_register_sheet(
    section_id: uuid.UUID,
    page_type: LdpRegisterPageType,
    sheet_key: str,
    payload: LdpSheetUpsertPayload,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Create or update a Monthly Duty Roster or Dated 15-Mark LDP Observation sheet."""
    result = await upsert_ldp_sheet(session, principal, section_id, page_type, sheet_key, payload)
    await session.commit()
    return result


@router.delete("/ldp/sections/{section_id}/sheets/{page_type}/{sheet_key}")
async def remove_ldp_register_sheet(
    section_id: uuid.UUID,
    page_type: LdpRegisterPageType,
    sheet_key: str,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Delete a saved Monthly Duty Roster or Dated Observation sheet from the LDP Register."""
    result = await delete_ldp_sheet(session, principal, section_id, page_type, sheet_key)
    await session.commit()
    return result


@router.get("/ldp/students/{student_id}")
async def get_single_student_ldp_records(
    student_id: uuid.UUID,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return an individual student's LDP stage observations (/15) and duty allotments."""
    return await get_student_ldp_records(session, principal, student_id)


# ==============================================================================
# Register #4: Complaint Register (any staff registers, only Admin closes)
# ==============================================================================


@router.get("/complaints")
async def get_complaint_register(
    status_filter: str | None = Query(default=None, alias="status"),
    q: str | None = Query(default=None, max_length=120),
    student_id: uuid.UUID | None = Query(default=None),
    include_events: bool = Query(default=False),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """List complaints (Admin/Principal: all; teachers: own or by student_id)."""
    return await list_complaints(
        session,
        principal,
        status_filter=status_filter,
        q=q,
        student_id=student_id,
        include_events=include_events,
    )


@router.get("/complaints/lookups")
async def get_complaint_lookups(
    q: str | None = Query(default=None, max_length=80),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Student search and staff list used by the complaint form."""
    return await complaint_lookups(session, principal, q)


@router.post("/complaints", status_code=status.HTTP_201_CREATED)
async def register_complaint(
    payload: ComplaintCreatePayload,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Register a new complaint (any staff member). It stays Pending until the Admin closes it."""
    result = await create_complaint(session, principal, payload)
    await session.commit()
    return result


@router.get("/complaints/{complaint_id}")
async def get_single_complaint(
    complaint_id: uuid.UUID,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Complaint with its full, permanent history timeline."""
    return await get_complaint_detail(session, principal, complaint_id)


@router.post("/complaints/{complaint_id}/notes")
async def add_note_to_complaint(
    complaint_id: uuid.UUID,
    payload: ComplaintNotePayload,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    result = await add_complaint_note(session, principal, complaint_id, payload)
    await session.commit()
    return result


@router.patch("/complaints/{complaint_id}")
async def edit_complaint(
    complaint_id: uuid.UUID,
    payload: ComplaintUpdatePayload,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Admin-only: assign, edit details/remarks while the complaint is pending."""
    result = await update_complaint(session, principal, complaint_id, payload)
    await session.commit()
    return result


@router.post("/complaints/{complaint_id}/close")
async def close_single_complaint(
    complaint_id: uuid.UUID,
    payload: ComplaintClosePayload,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Admin-only: close a complaint after the parent's permission is recorded."""
    result = await close_complaint(session, principal, complaint_id, payload)
    await session.commit()
    return result


@router.post("/complaints/{complaint_id}/reopen")
async def reopen_single_complaint(
    complaint_id: uuid.UUID,
    payload: ComplaintReopenPayload,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Admin-only: reopen a closed complaint (the previous closure stays in its history)."""
    result = await reopen_complaint(session, principal, complaint_id, payload)
    await session.commit()
    return result


# ==============================================================================
# Register #5: Printing / Photocopy Request Register (permanent records)
# ==============================================================================


@router.get("/printing")
async def get_printing_register(
    status_filter: str | None = Query(default=None, alias="status"),
    q: str | None = Query(default=None, max_length=120),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """List permanent printing/photocopy requests with staff & class lookups."""
    from app.modules.register.printing_service import list_printing_requests

    return await list_printing_requests(session, principal, status_filter=status_filter, q=q)


@router.post("/printing", status_code=status.HTTP_201_CREATED)
async def add_printing_request(
    payload: dict[str, Any],
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Log a new teacher printing/photocopy request (PDF info, phone, class, copies)."""
    from app.modules.register.printing_service import (
        PrintingRequestCreatePayload,
        create_printing_request,
    )

    parsed = PrintingRequestCreatePayload.model_validate(payload)
    result = await create_printing_request(session, principal, parsed)
    await session.commit()
    return result


@router.patch("/printing/{entry_id}/status")
async def change_printing_request_status(
    entry_id: str,
    payload: dict[str, Any],
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Update printing request status: pending -> printed -> handed_over."""
    from app.modules.register.printing_service import (
        PrintingRequestStatusPayload,
        update_printing_request_status,
    )

    parsed = PrintingRequestStatusPayload.model_validate(payload)
    result = await update_printing_request_status(session, principal, entry_id, parsed)
    await session.commit()
    return result


@router.post("/printing/{entry_id}/file")
async def upload_printing_request_pdf(
    entry_id: str,
    file: UploadFile = File(...),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Upload a PDF directly for a printing request (auto-deleted on handover)."""
    from app.modules.register.printing_service import upload_printing_pdf

    raw = await file.read()
    result = await upload_printing_pdf(
        session,
        principal,
        entry_id,
        filename=file.filename or "document.pdf",
        content=raw,
    )
    await session.commit()
    return result


@router.get("/printing/{entry_id}/file")
async def download_printing_request_pdf(
    entry_id: str,
    file_id: str | None = Query(default=None),
    inline: bool = Query(default=False),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
):
    """Download or inline-view an attached file for a printing request."""
    from fastapi.responses import FileResponse

    from app.modules.register.printing_service import get_printing_pdf_file

    path, filename, mime_type = await get_printing_pdf_file(
        session, principal, entry_id, file_id=file_id
    )
    return FileResponse(
        path,
        media_type=mime_type,
        filename=filename,
        content_disposition_type="inline" if inline else "attachment",
    )


@router.get("/question-papers")
async def list_question_papers_route(
    status_filter: str | None = Query(default="all", alias="status"),
    q: str | None = Query(default=None),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """List question paper assignments, submissions, reviews & late penalties."""
    from app.modules.register.question_paper_service import list_question_papers

    return await list_question_papers(session, principal, status_filter=status_filter, q=q)


@router.post("/question-papers/self-submit")
async def self_submit_question_paper_route(
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Allow a teacher to upload/submit a question paper directly to Admin."""
    from app.modules.register.question_paper_service import self_submit_question_paper

    body = await request.json()
    result = await self_submit_question_paper(session, principal, body)
    await session.commit()
    return result


@router.post("/question-papers")
async def create_question_paper_route(
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Admin assigns a new question paper with deadline, penalty & notification."""
    from app.modules.register.question_paper_service import create_question_paper

    body = await request.json()
    result = await create_question_paper(session, principal, body)
    await session.commit()
    return result


@router.post("/question-papers/apply-late-penalties")
async def apply_late_question_paper_penalties_route(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Apply late penalties once for every overdue unsubmitted question paper."""
    from app.modules.register.question_paper_service import apply_late_question_paper_penalties

    result = await apply_late_question_paper_penalties(session, principal)
    await session.commit()
    return result


@router.post("/question-papers/{qp_id}/upload")
async def upload_question_paper_route(
    qp_id: str,
    file: UploadFile = File(...),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Teacher uploads a question paper file (PDF, DOCX, or Photo)."""
    from app.modules.register.question_paper_service import upload_question_paper_file

    raw = await file.read()
    result = await upload_question_paper_file(
        session,
        principal,
        qp_id,
        filename=file.filename or "question_paper.pdf",
        content=raw,
    )
    await session.commit()
    return result


@router.get("/question-papers/{qp_id}/file")
async def download_question_paper_file_route(
    qp_id: str,
    file_id: str | None = Query(default=None),
    inline: bool = Query(default=False),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
):
    """Download or inline-view an uploaded question paper file."""
    from fastapi.responses import FileResponse

    from app.modules.register.question_paper_service import get_question_paper_file

    path, filename, mime_type = await get_question_paper_file(
        session, principal, qp_id, file_id=file_id
    )
    return FileResponse(
        path,
        media_type=mime_type,
        filename=filename,
        content_disposition_type="inline" if inline else "attachment",
    )


@router.post("/question-papers/{qp_id}/review")
async def review_question_paper_route(
    qp_id: str,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Admin approves (sends straight to Printing Register) or rejects a question paper."""
    from app.modules.register.question_paper_service import review_question_paper

    body = await request.json()
    result = await review_question_paper(session, principal, qp_id, body)
    await session.commit()
    return result


@router.delete("/question-papers/{qp_id}")
async def delete_question_paper_route(
    qp_id: str,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Admin deletes a question paper request and its uploaded files."""
    from app.modules.register.question_paper_service import delete_question_paper

    result = await delete_question_paper(session, principal, qp_id)
    await session.commit()
    return result


# ── Create Question Paper: Locked DOCX Template Manager & Builder ─────────────


@router.get("/qp-templates")
async def list_qp_templates_route(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.modules.register.qp_template_service import list_templates

    return await list_templates(session, principal)


@router.get("/qp-templates/match")
async def match_qp_template_route(
    paper_type: str = Query(...),
    level_type: str = Query(...),
    class_label: str = Query(default=""),
    subject: str = Query(default=""),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.modules.register.qp_template_service import match_template

    return await match_template(
        session,
        principal,
        paper_type=paper_type,
        level_type=level_type,
        class_label=class_label,
        subject=subject,
    )


@router.get("/qp-templates/drafts")
async def list_qp_drafts_route(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.modules.register.qp_template_service import list_drafts

    return await list_drafts(session, principal)


@router.delete("/qp-templates/drafts/{draft_id}")
async def delete_qp_draft_route(
    draft_id: str,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.modules.register.qp_template_service import delete_draft

    result = await delete_draft(session, principal, draft_id)
    await session.commit()
    return result


@router.post("/qp-templates")
async def upload_qp_template_route(
    file: UploadFile = File(...),
    name: str = Form(default=""),
    paper_type: str = Form(...),
    level_type: str = Form(...),
    class_label: str = Form(default=""),
    subject: str = Form(default=""),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.modules.register.qp_template_service import upload_template

    content = await file.read()
    result = await upload_template(
        session,
        principal,
        name=name,
        paper_type=paper_type,
        level_type=level_type,
        class_label=class_label,
        subject=subject,
        filename=file.filename or "format.docx",
        content=content,
    )
    await session.commit()
    return result


@router.put("/qp-templates/{template_id}")
async def update_qp_template_route(
    template_id: str,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.modules.register.qp_template_service import update_template_meta

    body = await request.json()
    result = await update_template_meta(session, principal, template_id, body)
    await session.commit()
    return result


@router.get("/qp-templates/{template_id}/file")
async def download_qp_template_file_route(
    template_id: str,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> FileResponse:
    from app.modules.register.qp_template_service import get_template_file

    path, filename = await get_template_file(session, principal, template_id)
    return FileResponse(
        path,
        filename=filename,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    )


@router.delete("/qp-templates/{template_id}")
async def delete_qp_template_route(
    template_id: str,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.modules.register.qp_template_service import delete_template

    result = await delete_template(session, principal, template_id)
    await session.commit()
    return result


@router.post("/qp-templates/{template_id}/generate")
async def generate_qp_from_template_route(
    template_id: str,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> Response:
    from fastapi.responses import Response as FastApiResponse

    from app.modules.register.qp_template_service import generate_filled_docx

    body = await request.json()
    values = body.get("values") if isinstance(body, dict) and isinstance(body.get("values"), dict) else {}
    filled_bytes, out_name, _ = await generate_filled_docx(
        session, principal, template_id, values
    )
    return FastApiResponse(
        content=filled_bytes,
        media_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        headers={"Content-Disposition": f'attachment; filename="{out_name}"'},
    )


@router.post("/qp-templates/{template_id}/draft")
async def save_qp_draft_route(
    template_id: str,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.modules.register.qp_template_service import save_draft

    body = await request.json()
    result = await save_draft(session, principal, template_id, body)
    await session.commit()
    return result


@router.post("/qp-templates/{template_id}/generate-pdf")
async def generate_qp_pdf_from_template_route(
    template_id: str,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> Response:
    from fastapi.responses import Response as FastApiResponse

    from app.modules.register.qp_template_service import generate_filled_pdf

    body = await request.json()
    values = body.get("values") if isinstance(body, dict) and isinstance(body.get("values"), dict) else {}
    pdf_bytes, out_name, _ = await generate_filled_pdf(
        session, principal, template_id, values
    )
    return FastApiResponse(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{out_name}"'},
    )


@router.post("/qp-templates/{template_id}/submit")
async def submit_qp_from_template_route(
    template_id: str,
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    from app.modules.register.qp_template_service import generate_and_submit_to_admin_v2

    body = await request.json()
    result = await generate_and_submit_to_admin_v2(session, principal, template_id, body)
    await session.commit()
    return result


@router.get("/role-nav-visibility")
async def get_role_nav_visibility_route(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return per-role hidden sidebar tab IDs for the active school."""
    from sqlalchemy import select

    from app.modules.register.service import require_school_id
    from app.modules.tenancy.models import SchoolSettings

    school_id = require_school_id(principal)
    row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    nd = (row.notification_defaults if row else None) or {}
    vis = nd.get("role_nav_visibility")
    return {"visibility": dict(vis) if isinstance(vis, dict) else {}}


@router.put("/role-nav-visibility")
async def put_role_nav_visibility_route(
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Admin updates which sidebar tabs are hidden per role."""
    import copy

    from fastapi import status as http_status
    from sqlalchemy import select
    from sqlalchemy.orm.attributes import flag_modified

    from app.core.exceptions import AppError
    from app.modules.register.service import require_school_id
    from app.modules.tenancy.models import SchoolSettings

    if not (
        principal.user.is_platform_admin
        or principal.user.primary_role in {"super_admin", "school_admin", "principal"}
    ):
        raise AppError(
            status_code=http_status.HTTP_403_FORBIDDEN,
            title="Admin Only",
            detail="Only Admin or Principal can update role menu visibility.",
        )

    school_id = require_school_id(principal)
    body = await request.json()
    raw_vis = body.get("visibility") or {}
    clean_vis: dict[str, dict[str, list[str]]] = {}
    if isinstance(raw_vis, dict):
        for role_key, cfg in raw_vis.items():
            if not isinstance(cfg, dict):
                continue
            hidden = cfg.get("hidden_tabs") or []
            if isinstance(hidden, list):
                safe_hidden = [str(t).strip() for t in hidden if str(t).strip()]
                # Never allow locking school_admin out of Settings or Profile
                if role_key == "school_admin":
                    safe_hidden = [t for t in safe_hidden if t not in {"settings", "profile"}]
                clean_vis[str(role_key)] = {"hidden_tabs": safe_hidden}

    row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    if row is None:
        row = SchoolSettings(school_id=school_id, notification_defaults={})
        session.add(row)
        await session.flush()

    nd = copy.deepcopy(dict(row.notification_defaults or {}))
    nd["role_nav_visibility"] = clean_vis
    row.notification_defaults = nd
    flag_modified(row, "notification_defaults")
    await session.flush()
    await session.commit()
    return {"visibility": clean_vis}


_ALLOWED_DEVICE_THEMES = {
    "classic",
    "ocean",
    "sunset",
    "emerald",
    "royal",
    "cyber",
    "sakura",
    "gold",
}

_ALLOWED_UI_MODES = {"original", "simple"}


def _extract_client_ip(request: Request) -> str:
    xff = (request.headers.get("x-forwarded-for") or "").strip()
    if xff:
        first = xff.split(",")[0].strip()
        if first:
            return first[:64]
    xri = (request.headers.get("x-real-ip") or "").strip()
    if xri:
        return xri[:64]
    if request.client and request.client.host:
        return str(request.client.host)[:64]
    return "unknown"


def _parse_device_pref(raw: Any) -> tuple[str, str]:
    if isinstance(raw, dict):
        theme = str(raw.get("theme") or "classic").strip().lower()
        ui_mode = str(raw.get("ui_mode") or "original").strip().lower()
    else:
        theme = str(raw or "classic").strip().lower()
        ui_mode = "original"
    if theme not in _ALLOWED_DEVICE_THEMES:
        theme = "classic"
    if ui_mode not in _ALLOWED_UI_MODES:
        ui_mode = "original"
    return theme, ui_mode


@router.get("/device-theme")
async def get_device_theme_route(
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    """Return the saved UI theme & mode specific to the caller's device IP."""
    from sqlalchemy import select

    from app.modules.register.service import require_school_id
    from app.modules.tenancy.models import SchoolSettings

    school_id = require_school_id(principal)
    client_ip = _extract_client_ip(request)
    row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    nd = (row.notification_defaults if row else None) or {}
    themes = nd.get("device_themes") if isinstance(nd.get("device_themes"), dict) else {}
    theme, ui_mode = _parse_device_pref(themes.get(client_ip))
    return {"ip": client_ip, "theme": theme, "ui_mode": ui_mode}


@router.put("/device-theme")
async def put_device_theme_route(
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    """Persist a fancy UI theme & UI mode for this specific device IP."""
    import copy

    from fastapi import status as http_status
    from sqlalchemy.orm.attributes import flag_modified

    from app.core.exceptions import AppError
    from app.modules.academics.homework_whatsapp import _ensure_school_settings
    from app.modules.register.service import require_school_id

    school_id = require_school_id(principal)
    client_ip = _extract_client_ip(request)
    body = await request.json()

    settings_row = await _ensure_school_settings(session, school_id)
    nd = copy.deepcopy(dict(settings_row.notification_defaults or {}))
    raw_themes = nd.get("device_themes")
    themes = dict(raw_themes) if isinstance(raw_themes, dict) else {}
    cur_theme, cur_mode = _parse_device_pref(themes.get(client_ip))

    theme = (
        str(body.get("theme")).strip().lower()
        if "theme" in body and body.get("theme") is not None
        else cur_theme
    )
    ui_mode = (
        str(body.get("ui_mode")).strip().lower()
        if "ui_mode" in body and body.get("ui_mode") is not None
        else cur_mode
    )
    if theme not in _ALLOWED_DEVICE_THEMES:
        raise AppError(
            status_code=http_status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Invalid Theme",
            detail=f"Theme must be one of: {', '.join(sorted(_ALLOWED_DEVICE_THEMES))}.",
        )
    if ui_mode not in _ALLOWED_UI_MODES:
        raise AppError(
            status_code=http_status.HTTP_422_UNPROCESSABLE_ENTITY,
            title="Invalid UI Mode",
            detail="UI mode must be 'original' or 'simple'.",
        )

    themes[client_ip] = {"theme": theme, "ui_mode": ui_mode}
    nd["device_themes"] = themes
    settings_row.notification_defaults = nd
    flag_modified(settings_row, "notification_defaults")
    await session.flush()
    await session.commit()
    return {"ip": client_ip, "theme": theme, "ui_mode": ui_mode}


@router.get("/class-test-performance")
async def get_class_test_performance_route(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return live Class Test Performance across Whole School, Class, Subject & Teacher."""
    from app.modules.register.class_test_analytics import get_class_test_performance

    return await get_class_test_performance(session, principal)


@router.get("/class-test-performance/me")
async def get_my_class_test_performance_route(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return the logged-in teacher's live Class Test Performance across all classes/subjects."""
    from app.modules.register.class_test_analytics import get_class_test_performance

    return await get_class_test_performance(session, principal, only_me=True)


@router.get("/teacher-ldp-skills")
async def get_teacher_ldp_skills_route(
    month: str | None = Query(default=None),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return monthly Teacher LDP Skills (19-mark) matrix & averages."""
    from app.modules.register.teacher_ldp_service import get_teacher_ldp_skills

    return await get_teacher_ldp_skills(session, principal, month=month)


@router.put("/teacher-ldp-skills")
async def put_teacher_ldp_skills_route(
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Save monthly Teacher LDP Skills (19-mark) evaluations (Admin/Principal only)."""
    from app.modules.register.teacher_ldp_service import save_teacher_ldp_skills

    body = await request.json()
    result = await save_teacher_ldp_skills(session, principal, body)
    await session.commit()
    return result


@router.get("/teacher-ldp-skills/me")
async def get_my_teacher_ldp_report_route(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return the logged-in teacher's own LDP Skills history & average."""
    from app.modules.register.teacher_ldp_service import get_my_teacher_ldp_report

    return await get_my_teacher_ldp_report(session, principal)


@router.get("/ldp/dispatch-status")
async def get_ldp_duty_dispatch_status(
    target_date: date | None = Query(default=None),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Class-level LDP Duty Roster WhatsApp dispatch status report."""
    from app.modules.register.ldp_dispatch_service import get_ldp_dispatch_status

    return await get_ldp_dispatch_status(session, principal, target_date=target_date)


@router.post("/ldp/dispatch-send")
async def post_ldp_duty_dispatch_send(
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Send LDP Duty Roster WhatsApp message for a class-section & mark it Sent."""
    from app.modules.register.ldp_dispatch_service import send_ldp_duty_whatsapp

    body = await request.json()
    sec_id = uuid.UUID(str(body.get("section_id")))
    raw_date = body.get("target_date")
    t_date = date.fromisoformat(str(raw_date)) if raw_date else None
    override_phone = str(body.get("override_phone") or "").strip() or None
    return await send_ldp_duty_whatsapp(
        session,
        principal,
        section_id=sec_id,
        target_date=t_date,
        override_phone=override_phone,
    )


# ==============================================================================
# Teacher Self-Registration & Admin Approval (Auto ID + Password + WhatsApp)
# ==============================================================================


@router.post("/teacher-registration/public", status_code=status.HTTP_201_CREATED)
async def public_teacher_register(
    payload: dict[str, Any],
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Public form endpoint: teachers submit details for Admin approval."""
    from app.modules.register.teacher_registration_service import (
        TeacherPublicRegistrationPayload,
        submit_public_teacher_registration,
    )

    parsed = TeacherPublicRegistrationPayload.model_validate(payload)
    result = await submit_public_teacher_registration(session, parsed)
    await session.commit()
    return result


@router.get("/teacher-registrations")
async def get_teacher_registrations(
    status_filter: str | None = Query(default=None, alias="status"),
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Admin/Principal: list teacher self-registration requests."""
    from app.modules.register.teacher_registration_service import list_teacher_registrations

    return await list_teacher_registrations(session, principal, status_filter=status_filter)


@router.post("/teacher-registrations/{reg_id}/approve")
async def approve_teacher_reg(
    reg_id: str,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Admin/Principal: approve registration, generate ID & temp password, send via WhatsApp."""
    from app.modules.register.teacher_registration_service import approve_teacher_registration

    result = await approve_teacher_registration(session, principal, reg_id)
    await session.commit()
    return result


@router.post("/teacher-registrations/{reg_id}/reject")
async def reject_teacher_reg(
    reg_id: str,
    payload: dict[str, Any],
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Admin/Principal: reject registration with required reason."""
    from app.modules.register.teacher_registration_service import (
        TeacherRegistrationRejectPayload,
        reject_teacher_registration,
    )

    parsed = TeacherRegistrationRejectPayload.model_validate(payload)
    result = await reject_teacher_registration(session, principal, reg_id, parsed)
    await session.commit()
    return result


# =============================================================================
# Appointment Letter Workflow (Staff draft -> Principal enters salary & locks)
# =============================================================================


@router.get("/appointment-letters")
async def get_appointment_letters(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """List appointment letter drafts, pending Principal approvals, and issued letters."""
    from app.modules.register.appointment_letter_service import list_appointment_letters

    return await list_appointment_letters(session, principal)


@router.post("/appointment-letters", status_code=status.HTTP_201_CREATED)
async def create_appointment_letter(
    payload: dict[str, Any],
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Submit a new Appointment Letter draft to the Principal (salary locked to Principal)."""
    from app.modules.register.appointment_letter_service import (
        AppointmentLetterCreatePayload,
        create_appointment_letter_draft,
    )

    parsed = AppointmentLetterCreatePayload.model_validate(payload)
    record = await create_appointment_letter_draft(session, principal, parsed)
    await record_audit_event(
        session,
        actor=principal.user,
        action="register.appointment_letter.create",
        resource_type="appointment_letter",
        resource_id=record["id"],
        school_id=principal.effective_school_id,
        after_state={
            "candidate_name": record["candidate_name"],
            "designation": record["designation"],
            "status": record["status"],
        },
        request=request,
    )
    await session.commit()
    return record


@router.post("/appointment-letters/{letter_id}/approve")
async def approve_appointment_letter_endpoint(
    letter_id: str,
    payload: dict[str, Any],
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Principal/Admin: enter confidential salary & joining date, lock & issue official letter."""
    from app.modules.register.appointment_letter_service import (
        AppointmentLetterApprovePayload,
        approve_appointment_letter,
    )

    parsed = AppointmentLetterApprovePayload.model_validate(payload)
    record = await approve_appointment_letter(session, principal, letter_id, parsed)
    await record_audit_event(
        session,
        actor=principal.user,
        action="register.appointment_letter.approve",
        resource_type="appointment_letter",
        resource_id=letter_id,
        school_id=principal.effective_school_id,
        after_state={
            "ref_no": record["ref_no"],
            "candidate_name": record["candidate_name"],
            "designation": record["designation"],
            "status": "issued",
        },
        request=request,
    )
    await session.commit()
    return record


@router.post("/appointment-letters/{letter_id}/reject")
async def reject_appointment_letter_endpoint(
    letter_id: str,
    payload: dict[str, Any],
    request: Request,
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Principal/Admin: reject an Appointment Letter draft with required reason."""
    from app.modules.register.appointment_letter_service import (
        AppointmentLetterRejectPayload,
        reject_appointment_letter,
    )

    parsed = AppointmentLetterRejectPayload.model_validate(payload)
    record = await reject_appointment_letter(session, principal, letter_id, parsed)
    await record_audit_event(
        session,
        actor=principal.user,
        action="register.appointment_letter.reject",
        resource_type="appointment_letter",
        resource_id=letter_id,
        school_id=principal.effective_school_id,
        after_state={
            "candidate_name": record["candidate_name"],
            "status": "rejected",
            "reason": record["rejection_reason"],
        },
        request=request,
    )
    await session.commit()
    return record
