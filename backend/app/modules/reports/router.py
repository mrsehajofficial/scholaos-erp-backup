from __future__ import annotations

import uuid

from fastapi import APIRouter, Depends, Query, Response, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.exceptions import AppError
from app.modules.academics.models import Enrollment, SchoolClass, Section, Student
from app.modules.academics.scopes import assert_can_access_student
from app.modules.analytics.service import compute_student_intelligence
from app.modules.auth.dependencies import AuthPrincipal
from app.modules.rbac.evaluator import EffectiveAccess, require_permission
from app.modules.reports.pdf_service import generate_report_card_pdf

router = APIRouter(prefix="/report-cards", tags=["PDF Report Cards"])


@router.get("/students/{student_id}/download")
async def download_student_report_card(
    student_id: uuid.UUID,
    remarks: str = Query(default="Consistent effort across assessments.", max_length=300),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("report_cards.view")),
    session: AsyncSession = Depends(get_db),
) -> Response:
    """Generate and stream a printable PDF report card with embedded historical chart."""
    principal, access = auth
    school_id = principal.school_id
    if school_id is None or principal.school is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="School Context Required",
            detail="Report cards require a school-scoped user.",
        )
    await assert_can_access_student(session, principal, access, student_id)

    student = (
        await session.execute(
            select(Student).where(Student.school_id == school_id, Student.id == student_id)
        )
    ).scalar_one_or_none()
    if student is None:
        raise AppError(status_code=404, title="Not Found", detail="Student not found.")

    sec_row = (
        await session.execute(
            select(SchoolClass.name, Section.name)
            .join(Section, Section.class_id == SchoolClass.id)
            .join(Enrollment, Enrollment.section_id == Section.id)
            .where(Enrollment.student_id == student.id, Enrollment.status == "active")
        )
    ).first()
    section_label = f"{sec_row[0]} - {sec_row[1]}" if sec_row else "Unassigned"

    intel = await compute_student_intelligence(session, school_id=school_id, student_id=student.id)
    pdf_bytes = generate_report_card_pdf(
        school_name=principal.school.name,
        student_name=student.full_name,
        admission_no=student.admission_no,
        section_label=section_label,
        intel=intel,
        teacher_remarks=remarks,
    )
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="report_card_{student.admission_no}.pdf"'
        },
    )
