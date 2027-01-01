from __future__ import annotations

import uuid
from datetime import UTC, date, datetime
from decimal import Decimal
from typing import Any, Literal

from fastapi import APIRouter, Depends, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import extract, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.exceptions import AppError
from app.modules.academics.models import (
    AcademicSession,
    Enrollment,
    SchoolClass,
    Section,
    Staff,
    Student,
)
from app.modules.academics.scopes import assert_can_access_student, get_teacher_profile
from app.modules.attendance.models import StaffAttendanceRecord
from app.modules.audit.service import record_audit_event
from app.modules.auth.dependencies import AuthPrincipal, get_current_principal
from app.modules.finance.ledger_crud import (
    InvoiceLedgerUpdate,
    PaymentLedgerUpdate,
    _get_or_create_fee_head,
    delete_invoice_ledger_entry,
    delete_payment_ledger_entry,
    is_misc_invoice_line,
    update_invoice_ledger_entry,
    update_payment_ledger_entry,
)
from app.modules.finance.models import (
    Concession,
    Expense,
    FeeHead,
    FeeStructure,
    FinancialLedgerEntry,
    Invoice,
    InvoiceLine,
    Payment,
    PayrollRun,
    Refund,
)
from app.modules.finance.schemas import (
    ConcessionCreate,
    ExpenseCreate,
    FeeHeadCreate,
    FeeStructureCreate,
    FeeStructureUpdate,
    InvoiceCreate,
    PaymentCreate,
    PayrollGenerateRequest,
    RefundRequestCreate,
)
from app.modules.rbac.evaluator import EffectiveAccess, require_permission

router = APIRouter(prefix="/finance", tags=["Finance & Payroll"])


def _require_school(principal: AuthPrincipal) -> uuid.UUID:
    if principal.school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="School Context Required",
            detail="Financial operations require a school-scoped user.",
        )
    return principal.school_id


def _q2(val: Decimal) -> Decimal:
    return val.quantize(Decimal("0.01"))


@router.post("/fee-heads", status_code=status.HTTP_201_CREATED)
async def create_fee_head(
    payload: FeeHeadCreate,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("fees.structures.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    head = FeeHead(
        school_id=school_id,
        name=payload.name,
        code=payload.code.upper(),
        description=payload.description,
        is_recurring=payload.is_recurring,
    )
    session.add(head)
    await session.flush()
    await record_audit_event(
        session,
        actor=principal.user,
        action="finance.fee_head.create",
        resource_type="fee_head",
        resource_id=head.id,
        school_id=school_id,
        after_state={"name": head.name, "code": head.code, "is_recurring": head.is_recurring},
        request=request,
    )
    await session.commit()
    return {"id": str(head.id), "name": head.name, "code": head.code}


@router.get("/fee-heads")
async def list_fee_heads(
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("fees.view")),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    principal, _ = auth
    school_id = _require_school(principal)
    rows = (
        (
            await session.execute(
                select(FeeHead).where(FeeHead.school_id == school_id).order_by(FeeHead.code)
            )
        )
        .scalars()
        .all()
    )
    return [
        {"id": str(r.id), "name": r.name, "code": r.code, "is_recurring": r.is_recurring}
        for r in rows
    ]


def _format_total_fees_display(amount: Decimal) -> str:
    q = _q2(amount)
    if q == q.to_integral_value():
        return str(int(q))
    return str(q)


def _serialize_fee_structure(
    fs: FeeStructure,
    cls_obj: SchoolClass,
    sess_obj: AcademicSession,
    head_obj: FeeHead,
) -> dict[str, Any]:
    struct_id = fs.legacy_structure_id or fs.id.hex[:24]
    return {
        "id": str(fs.id),
        "structure_id": struct_id,
        "academic_session_id": str(fs.academic_session_id),
        "session_name": sess_obj.name,
        "class_id": str(fs.class_id),
        "class_name": cls_obj.name,
        "class_order": cls_obj.numeric_order,
        "fee_head_id": str(fs.fee_head_id),
        "fee_head_name": head_obj.name,
        "fee_head_code": head_obj.code,
        "student_type": fs.student_type,
        "medium": fs.medium,
        "amount": str(_q2(fs.amount)),
        "total_fees_display": _format_total_fees_display(fs.amount),
        "due_day": fs.due_day,
        "installment_label": fs.installment_label,
    }


async def _resolve_default_session(
    session: AsyncSession, school_id: uuid.UUID, session_id: uuid.UUID | None
) -> AcademicSession:
    if session_id is not None:
        sess = (
            await session.execute(
                select(AcademicSession).where(
                    AcademicSession.school_id == school_id,
                    AcademicSession.id == session_id,
                )
            )
        ).scalar_one_or_none()
        if sess is None:
            raise AppError(status_code=404, title="Not Found", detail="Academic session not found.")
        return sess

    sess = (
        await session.execute(
            select(AcademicSession)
            .where(AcademicSession.school_id == school_id)
            .order_by(AcademicSession.is_active.desc(), AcademicSession.start_date.desc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if sess is None:
        raise AppError(
            status_code=400,
            title="No Academic Session",
            detail="Create an academic session before configuring Class Fee Structures.",
        )
    return sess


async def _resolve_default_fee_head(
    session: AsyncSession, school_id: uuid.UUID, fee_head_id: uuid.UUID | None
) -> FeeHead:
    if fee_head_id is not None:
        head = (
            await session.execute(
                select(FeeHead).where(
                    FeeHead.school_id == school_id,
                    FeeHead.id == fee_head_id,
                )
            )
        ).scalar_one_or_none()
        if head is None:
            raise AppError(status_code=404, title="Not Found", detail="Fee head not found.")
        return head

    head = (
        await session.execute(
            select(FeeHead)
            .where(FeeHead.school_id == school_id)
            .order_by(FeeHead.created_at.asc())
            .limit(1)
        )
    ).scalar_one_or_none()
    if head is not None:
        return head

    head = FeeHead(
        school_id=school_id,
        name="Tuition Fee",
        code="TUITION",
        description="Annual / Standard Class Fee",
        is_recurring=True,
    )
    session.add(head)
    await session.flush()
    return head


@router.get("/fee-structures")
async def list_fee_structures(
    academic_session_id: uuid.UUID | None = Query(default=None),
    class_id: uuid.UUID | None = Query(default=None),
    student_type: str | None = Query(default=None),
    medium: str | None = Query(default=None),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("fees.view")),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    principal, _ = auth
    school_id = _require_school(principal)
    stmt = (
        select(FeeStructure, SchoolClass, AcademicSession, FeeHead)
        .join(SchoolClass, SchoolClass.id == FeeStructure.class_id)
        .join(AcademicSession, AcademicSession.id == FeeStructure.academic_session_id)
        .join(FeeHead, FeeHead.id == FeeStructure.fee_head_id)
        .where(FeeStructure.school_id == school_id)
    )
    if academic_session_id is not None:
        stmt = stmt.where(FeeStructure.academic_session_id == academic_session_id)
    if class_id is not None:
        stmt = stmt.where(FeeStructure.class_id == class_id)
    if student_type:
        stmt = stmt.where(FeeStructure.student_type == student_type)
    if medium:
        stmt = stmt.where(FeeStructure.medium == medium)

    rows = (
        await session.execute(
            stmt.order_by(
                SchoolClass.numeric_order.asc(),
                SchoolClass.name.asc(),
                FeeStructure.student_type.asc(),
                FeeStructure.medium.asc(),
            )
        )
    ).all()
    return [
        _serialize_fee_structure(fs, cls_obj, sess_obj, head_obj)
        for fs, cls_obj, sess_obj, head_obj in rows
    ]


@router.post("/fee-structures", status_code=status.HTTP_201_CREATED)
async def create_fee_structure(
    payload: FeeStructureCreate,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("fees.structures.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    cls_obj = (
        await session.execute(
            select(SchoolClass).where(
                SchoolClass.school_id == school_id,
                SchoolClass.id == payload.class_id,
            )
        )
    ).scalar_one_or_none()
    if cls_obj is None:
        raise AppError(status_code=404, title="Not Found", detail="Class not found.")

    sess_obj = await _resolve_default_session(session, school_id, payload.academic_session_id)
    head_obj = await _resolve_default_fee_head(session, school_id, payload.fee_head_id)
    st_type = payload.student_type.strip()
    med = payload.medium.strip()

    dup = (
        await session.execute(
            select(FeeStructure.id).where(
                FeeStructure.school_id == school_id,
                FeeStructure.academic_session_id == sess_obj.id,
                FeeStructure.class_id == cls_obj.id,
                FeeStructure.fee_head_id == head_obj.id,
                FeeStructure.student_type == st_type,
                FeeStructure.medium == med,
            )
        )
    ).scalar_one_or_none()
    if dup is not None:
        raise AppError(
            status_code=409,
            title="Duplicate Fee Structure",
            detail=(
                f"A Class Fee Structure already exists for {cls_obj.name} • {st_type} • {med}. "
                "Use Edit to update its Total Fees."
            ),
        )

    struct_code = payload.legacy_structure_id.strip() or uuid.uuid4().hex[:24]
    fs = FeeStructure(
        school_id=school_id,
        academic_session_id=sess_obj.id,
        class_id=cls_obj.id,
        fee_head_id=head_obj.id,
        student_type=st_type,
        medium=med,
        legacy_structure_id=struct_code,
        amount=_q2(payload.amount),
        due_day=payload.due_day,
        installment_label=payload.installment_label,
        updated_at=datetime.now(UTC),
    )
    session.add(fs)
    await session.flush()
    await record_audit_event(
        session,
        actor=principal.user,
        action="finance.fee_structure.create",
        resource_type="fee_structure",
        resource_id=fs.id,
        school_id=school_id,
        after_state={
            "class_name": cls_obj.name,
            "student_type": fs.student_type,
            "medium": fs.medium,
            "amount": str(fs.amount),
            "installment_label": fs.installment_label,
            "class_id": str(fs.class_id),
        },
        request=request,
    )
    await session.commit()
    return _serialize_fee_structure(fs, cls_obj, sess_obj, head_obj)


@router.patch("/fee-structures/{structure_id}")
async def update_fee_structure(
    structure_id: uuid.UUID,
    payload: FeeStructureUpdate,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("fees.structures.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    fs = (
        await session.execute(
            select(FeeStructure).where(
                FeeStructure.school_id == school_id,
                FeeStructure.id == structure_id,
            )
        )
    ).scalar_one_or_none()
    if fs is None:
        raise AppError(status_code=404, title="Not Found", detail="Fee structure not found.")

    before_state = {
        "class_id": str(fs.class_id),
        "student_type": fs.student_type,
        "medium": fs.medium,
        "amount": str(fs.amount),
    }

    next_cid = payload.class_id if payload.class_id is not None else fs.class_id
    next_sid = (
        payload.academic_session_id
        if payload.academic_session_id is not None
        else fs.academic_session_id
    )
    next_hid = payload.fee_head_id if payload.fee_head_id is not None else fs.fee_head_id
    next_type = (
        payload.student_type.strip() if payload.student_type is not None else fs.student_type
    )
    next_med = payload.medium.strip() if payload.medium is not None else fs.medium

    cls_obj = (
        await session.execute(
            select(SchoolClass).where(
                SchoolClass.school_id == school_id, SchoolClass.id == next_cid
            )
        )
    ).scalar_one_or_none()
    if cls_obj is None:
        raise AppError(status_code=404, title="Not Found", detail="Class not found.")

    sess_obj = await _resolve_default_session(session, school_id, next_sid)
    head_obj = await _resolve_default_fee_head(session, school_id, next_hid)

    dup = (
        await session.execute(
            select(FeeStructure.id).where(
                FeeStructure.school_id == school_id,
                FeeStructure.academic_session_id == sess_obj.id,
                FeeStructure.class_id == cls_obj.id,
                FeeStructure.fee_head_id == head_obj.id,
                FeeStructure.student_type == next_type,
                FeeStructure.medium == next_med,
                FeeStructure.id != fs.id,
            )
        )
    ).scalar_one_or_none()
    if dup is not None:
        raise AppError(
            status_code=409,
            title="Duplicate Fee Structure",
            detail=(
                f"Another Fee Structure already exists for "
                f"{cls_obj.name} • {next_type} • {next_med}."
            ),
        )

    fs.class_id = cls_obj.id
    fs.academic_session_id = sess_obj.id
    fs.fee_head_id = head_obj.id
    fs.student_type = next_type
    fs.medium = next_med
    if payload.amount is not None:
        fs.amount = _q2(payload.amount)
    if payload.due_day is not None:
        fs.due_day = payload.due_day
    if payload.installment_label is not None:
        fs.installment_label = payload.installment_label.strip()
    if payload.legacy_structure_id is not None and payload.legacy_structure_id.strip():
        fs.legacy_structure_id = payload.legacy_structure_id.strip()
    fs.updated_at = datetime.now(UTC)

    await record_audit_event(
        session,
        actor=principal.user,
        action="finance.fee_structure.update",
        resource_type="fee_structure",
        resource_id=fs.id,
        school_id=school_id,
        before_state=before_state,
        after_state={
            "class_name": cls_obj.name,
            "student_type": fs.student_type,
            "medium": fs.medium,
            "amount": str(fs.amount),
        },
        request=request,
    )
    await session.commit()
    return _serialize_fee_structure(fs, cls_obj, sess_obj, head_obj)


@router.delete("/fee-structures/{structure_id}")
async def delete_fee_structure(
    structure_id: uuid.UUID,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("fees.structures.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, str]:
    principal, _ = auth
    school_id = _require_school(principal)
    fs = (
        await session.execute(
            select(FeeStructure).where(
                FeeStructure.school_id == school_id,
                FeeStructure.id == structure_id,
            )
        )
    ).scalar_one_or_none()
    if fs is None:
        raise AppError(status_code=404, title="Not Found", detail="Fee structure not found.")

    before = {
        "class_id": str(fs.class_id),
        "student_type": fs.student_type,
        "medium": fs.medium,
        "amount": str(fs.amount),
    }
    await session.delete(fs)
    await record_audit_event(
        session,
        actor=principal.user,
        action="finance.fee_structure.delete",
        resource_type="fee_structure",
        resource_id=structure_id,
        school_id=school_id,
        before_state=before,
        after_state={"deleted": True},
        request=request,
    )
    await session.commit()
    return {"message": "Deleted Class Fee Structure."}


@router.post("/invoices", status_code=status.HTTP_201_CREATED)
async def create_invoice(
    payload: InvoiceCreate,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("fees.structures.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    subtotal = sum((_q2(line.amount) for line in payload.lines), Decimal("0.00"))
    inv_no = f"INV-{uuid.uuid4().hex[:8].upper()}"
    inv = Invoice(
        school_id=school_id,
        student_id=payload.student_id,
        academic_session_id=payload.academic_session_id,
        invoice_number=inv_no,
        issue_date=date.today(),
        due_date=payload.due_date,
        subtotal=subtotal,
        concession_amount=Decimal("0.00"),
        net_amount=subtotal,
        paid_amount=Decimal("0.00"),
        status="pending",
    )
    session.add(inv)
    await session.flush()

    for line in payload.lines:
        session.add(
            InvoiceLine(
                school_id=school_id,
                invoice_id=inv.id,
                fee_head_id=line.fee_head_id,
                description=line.description,
                amount=_q2(line.amount),
            )
        )

    grp = uuid.uuid4()
    session.add_all(
        [
            FinancialLedgerEntry(
                school_id=school_id,
                entry_group_id=grp,
                account_code="1200-ACCOUNTS-RECEIVABLE",
                debit=subtotal,
                credit=Decimal("0.00"),
                reference_type="invoice",
                reference_id=inv.id,
                narration=f"Invoice {inv_no} issued",
                created_by=principal.user.id,
            ),
            FinancialLedgerEntry(
                school_id=school_id,
                entry_group_id=grp,
                account_code="4000-FEE-REVENUE",
                debit=Decimal("0.00"),
                credit=subtotal,
                reference_type="invoice",
                reference_id=inv.id,
                narration=f"Invoice {inv_no} fee revenue",
                created_by=principal.user.id,
            ),
        ]
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="finance.invoice.issue",
        resource_type="invoice",
        resource_id=inv.id,
        school_id=school_id,
        after_state={
            "invoice_number": inv.invoice_number,
            "student_id": str(inv.student_id),
            "subtotal": str(inv.subtotal),
            "due_date": inv.due_date.isoformat(),
        },
        request=request,
    )
    await session.commit()
    return {
        "id": str(inv.id),
        "invoice_number": inv.invoice_number,
        "subtotal": str(inv.subtotal),
        "net_amount": str(inv.net_amount),
        "balance": str(inv.net_amount - inv.paid_amount),
        "status": inv.status,
    }


@router.get("/students/{student_id}/invoices")
async def list_student_invoices(
    student_id: uuid.UUID,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("fees.view")),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    principal, access = auth
    school_id = _require_school(principal)
    await assert_can_access_student(session, principal, access, student_id)
    exists = (
        await session.execute(
            select(Student.id).where(Student.school_id == school_id, Student.id == student_id)
        )
    ).scalar_one_or_none()
    if exists is None:
        raise AppError(status_code=404, title="Not Found", detail="Student not found.")
    rows = (
        (
            await session.execute(
                select(Invoice)
                .where(Invoice.school_id == school_id, Invoice.student_id == student_id)
                .order_by(Invoice.issue_date.desc())
            )
        )
        .scalars()
        .all()
    )
    misc_head_ids = set(
        (
            await session.execute(
                select(FeeHead.id).where(FeeHead.school_id == school_id, FeeHead.code == "MISC")
            )
        )
        .scalars()
        .all()
    )
    inv_ids = [r.id for r in rows]
    line_rows = (
        (
            await session.execute(
                select(InvoiceLine).where(
                    InvoiceLine.school_id == school_id,
                    InvoiceLine.invoice_id.in_(inv_ids),
                )
            )
        )
        .scalars()
        .all()
        if inv_ids
        else []
    )
    lines_by_inv: dict[uuid.UUID, list[InvoiceLine]] = {}
    for ln in line_rows:
        lines_by_inv.setdefault(ln.invoice_id, []).append(ln)

    out_invs: list[dict[str, Any]] = []
    for r in rows:
        inv_lns = lines_by_inv.get(r.id, [])
        misc_lns = [ln for ln in inv_lns if is_misc_invoice_line(ln, misc_head_ids)]
        misc_sum = sum((ln.amount for ln in misc_lns), Decimal("0.00"))
        base_sum = max(Decimal("0.00"), r.subtotal - misc_sum)
        out_invs.append(
            {
                "id": str(r.id),
                "invoice_number": r.invoice_number,
                "issue_date": r.issue_date.isoformat(),
                "due_date": r.due_date.isoformat(),
                "subtotal": str(r.subtotal),
                "base_amount": str(base_sum),
                "misc_amount": str(misc_sum),
                "concession_amount": str(r.concession_amount),
                "net_amount": str(r.net_amount),
                "paid_amount": str(r.paid_amount),
                "balance": str(r.net_amount - r.paid_amount),
                "particulars": " + ".join(ln.description for ln in inv_lns if ln.description),
                "misc_particulars": " + ".join(ln.description for ln in misc_lns if ln.description),
                "status": r.status,
            }
        )
    return out_invs


@router.post("/invoices/{invoice_id}/concessions", status_code=status.HTTP_201_CREATED)
async def apply_concession(
    invoice_id: uuid.UUID,
    payload: ConcessionCreate,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("fees.concessions.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    inv = (
        await session.execute(
            select(Invoice).where(Invoice.school_id == school_id, Invoice.id == invoice_id)
        )
    ).scalar_one_or_none()
    if inv is None:
        raise AppError(status_code=404, title="Not Found", detail="Invoice not found.")
    amt = _q2(payload.amount)
    if inv.concession_amount + amt > inv.subtotal:
        raise AppError(status_code=400, title="Invalid Concession", detail="Exceeds subtotal.")

    from app.modules.approvals.service import (
        apply_concession_atomic,
        create_approval_request,
        is_admin_approver,
    )

    if not is_admin_approver(principal.user):
        st_name = (
            await session.execute(select(Student.full_name).where(Student.id == inv.student_id))
        ).scalar_one_or_none() or "Student"
        req = await create_approval_request(
            session,
            school_id=school_id,
            request_type="fee_concession",
            target_table="invoices",
            target_id=inv.id,
            title=f"{inv.invoice_number} — {st_name} (₹{amt})",
            summary=f"Concession ₹{amt} | Reason: {payload.reason.strip()}",
            payload_json={"amount": str(amt), "reason": payload.reason.strip()},
            actor=principal.user,
        )
        await session.commit()
        return {
            "status": "pending_approval",
            "approval_request_id": str(req.id),
            "invoice_id": str(inv.id),
            "message": "Fee concession sent to Administrator for approval.",
        }

    before_inv = {
        "invoice_number": inv.invoice_number,
        "concession_amount": str(inv.concession_amount),
        "net_amount": str(inv.net_amount),
        "status": inv.status,
    }
    res = await apply_concession_atomic(
        session,
        school_id=school_id,
        inv=inv,
        amount=amt,
        reason=payload.reason,
        actor_id=principal.user.id,
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="finance.fee.concession_applied",
        resource_type="invoice",
        resource_id=inv.id,
        school_id=school_id,
        before_state=before_inv,
        after_state={
            "concession_added": str(amt),
            "reason": payload.reason,
            "concession_amount": str(inv.concession_amount),
            "net_amount": str(inv.net_amount),
            "status": inv.status,
        },
        request=request,
    )
    await session.commit()
    return res


@router.post("/payments", status_code=status.HTTP_201_CREATED)
async def collect_payment(
    payload: PaymentCreate,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("fees.collect")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)

    existing = (
        await session.execute(
            select(Payment).where(
                Payment.school_id == school_id,
                Payment.idempotency_key == payload.idempotency_key,
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        return {
            "id": str(existing.id),
            "receipt_number": existing.receipt_number,
            "amount": str(existing.amount),
            "idempotent_replay": True,
        }

    inv = (
        await session.execute(
            select(Invoice).where(Invoice.school_id == school_id, Invoice.id == payload.invoice_id)
        )
    ).scalar_one_or_none()
    if inv is None:
        raise AppError(status_code=404, title="Not Found", detail="Invoice not found.")

    amt = _q2(payload.amount)
    outstanding = _q2(inv.net_amount - inv.paid_amount)
    if amt > outstanding:
        raise AppError(
            status_code=400,
            title="Overpayment Rejected",
            detail=f"Payment {amt} exceeds outstanding balance {outstanding}.",
        )

    before_paid = {"paid_amount": str(inv.paid_amount), "status": inv.status}
    receipt_no = f"RCP-{uuid.uuid4().hex[:8].upper()}"
    eff_method = (payload.method or payload.payment_method or "bank_transfer").strip()
    pmt = Payment(
        school_id=school_id,
        invoice_id=inv.id,
        student_id=inv.student_id,
        receipt_number=receipt_no,
        idempotency_key=payload.idempotency_key,
        amount=amt,
        payment_method=eff_method,
        reference_no=payload.reference_no,
        collected_by=principal.user.id,
        status="completed",
    )
    session.add(pmt)
    await session.flush()

    inv.paid_amount = _q2(inv.paid_amount + amt)
    inv.status = "paid" if inv.paid_amount >= inv.net_amount else "partial"

    grp = uuid.uuid4()
    session.add_all(
        [
            FinancialLedgerEntry(
                school_id=school_id,
                entry_group_id=grp,
                account_code="1000-CASH-BANK",
                debit=amt,
                credit=Decimal("0.00"),
                reference_type="payment",
                reference_id=pmt.id,
                narration=f"Receipt {receipt_no} for {inv.invoice_number}",
                created_by=principal.user.id,
            ),
            FinancialLedgerEntry(
                school_id=school_id,
                entry_group_id=grp,
                account_code="1200-ACCOUNTS-RECEIVABLE",
                debit=Decimal("0.00"),
                credit=amt,
                reference_type="payment",
                reference_id=pmt.id,
                narration=f"Receivable settled by {receipt_no}",
                created_by=principal.user.id,
            ),
        ]
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="finance.payment.collect",
        resource_type="payment",
        resource_id=pmt.id,
        school_id=school_id,
        before_state=before_paid,
        after_state={
            "receipt_number": receipt_no,
            "invoice_number": inv.invoice_number,
            "amount": str(amt),
            "payment_method": payload.payment_method,
            "new_paid_amount": str(inv.paid_amount),
            "invoice_status": inv.status,
        },
        request=request,
    )
    await session.commit()
    return {
        "id": str(pmt.id),
        "receipt_number": receipt_no,
        "amount": str(amt),
        "invoice_status": inv.status,
        "remaining_balance": str(_q2(inv.net_amount - inv.paid_amount)),
        "idempotent_replay": False,
    }


@router.get("/student-deposit-summary")
async def student_deposit_summary_route(
    student_id: uuid.UUID = Query(...),
    academic_session_id: uuid.UUID | None = Query(default=None),
    student_type: str | None = Query(default=None),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("fees.view")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Fetch uploaded Fee Structure breakdown & live waterfall balance for a student."""
    from app.modules.finance.deposit_service import get_student_deposit_summary

    principal, _ = auth
    school_id = _require_school(principal)
    return await get_student_deposit_summary(
        session,
        school_id,
        student_id,
        academic_session_id=academic_session_id,
        student_type=student_type,
    )


@router.post("/deposit", status_code=status.HTTP_201_CREATED)
async def collect_fee_deposit_route(
    payload: dict[str, Any],
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("fees.collect")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Collect a fee deposit with auto waterfall (Admission -> Tuition+Transport -> Misc)."""
    from app.modules.finance.deposit_service import FeeDepositRequest, collect_fee_deposit

    principal, _ = auth
    school_id = _require_school(principal)
    parsed = FeeDepositRequest.model_validate(payload)
    return await collect_fee_deposit(session, principal, school_id, parsed, request)


class QuickCollectRequest(BaseModel):
    """One-step counter fee collection: Session → Class → Section → Student → Pay."""

    student_id: uuid.UUID
    academic_session_id: uuid.UUID
    fee_type: Literal["monthly", "random"]
    months: list[str] = Field(default_factory=list, max_length=12)
    monthly_rate: Decimal | None = Field(default=None, ge=Decimal("0.00"))
    amount: Decimal | None = Field(default=None, ge=Decimal("0.00"))
    misc_amount: Decimal = Field(default=Decimal("0.00"), ge=Decimal("0.00"))
    description: str = Field(default="", max_length=120)
    payment_method: Literal["cash", "cheque"] = "cash"
    cheque_no: str = Field(default="", max_length=60)
    idempotency_key: str = Field(
        default_factory=lambda: f"qc-{uuid.uuid4().hex[:16]}", min_length=4, max_length=80
    )


@router.post("/quick-collect", status_code=status.HTTP_201_CREATED)
async def quick_collect_fee(
    payload: QuickCollectRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("fees.collect")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Create a paid invoice + receipt in a single atomic step (Monthly Fee or Random Amount)."""
    principal, _ = auth
    school_id = _require_school(principal)

    existing = (
        await session.execute(
            select(Payment).where(
                Payment.school_id == school_id,
                Payment.idempotency_key == payload.idempotency_key,
            )
        )
    ).scalar_one_or_none()
    if existing is not None:
        return {
            "receipt_number": existing.receipt_number,
            "student_id": str(existing.student_id),
            "amount": str(existing.amount),
            "idempotent_replay": True,
        }

    student = (
        await session.execute(
            select(Student).where(Student.school_id == school_id, Student.id == payload.student_id)
        )
    ).scalar_one_or_none()
    if student is None:
        raise AppError(status_code=404, title="Not Found", detail="Student not found.")
    sess_obj = await _resolve_default_session(session, school_id, payload.academic_session_id)

    misc_amt = _q2(payload.misc_amount)
    if payload.fee_type == "monthly":
        months = [m.strip() for m in payload.months if m.strip()]
        if not months:
            raise AppError(
                status_code=422, title="Validation Error", detail="Select at least one month."
            )
        if payload.monthly_rate is None or payload.monthly_rate <= 0:
            raise AppError(
                status_code=422, title="Validation Error", detail="Monthly fee amount is required."
            )
        base_total = _q2(payload.monthly_rate * len(months))
        cat_label = payload.description.strip() or "Monthly Fee"
        base_desc = f"{cat_label}: {', '.join(months)}"[:160]
    else:
        if payload.amount is None and misc_amt <= 0:
            raise AppError(status_code=422, title="Validation Error", detail="Enter an amount.")
        base_total = _q2(payload.amount or Decimal("0.00"))
        base_desc = (payload.description.strip() or "Miscellaneous Fee")[:160]

    total = _q2(base_total + misc_amt)
    if total <= 0:
        raise AppError(
            status_code=422, title="Validation Error", detail="Total amount must be positive."
        )
    line_desc = (
        f"{base_desc} + Misc ₹{misc_amt}"[:160] if (misc_amt > 0 and base_total > 0) else base_desc
    )

    if payload.payment_method == "cheque" and not payload.cheque_no.strip():
        raise AppError(
            status_code=422, title="Validation Error", detail="Cheque number is required."
        )

    head = await _resolve_default_fee_head(session, school_id, None)
    inv_no = f"INV-{uuid.uuid4().hex[:8].upper()}"
    today = date.today()
    inv = Invoice(
        school_id=school_id,
        student_id=student.id,
        academic_session_id=sess_obj.id,
        invoice_number=inv_no,
        issue_date=today,
        due_date=today,
        subtotal=total,
        concession_amount=Decimal("0.00"),
        net_amount=total,
        paid_amount=total,
        status="paid",
    )
    session.add(inv)
    await session.flush()
    if base_total > 0:
        session.add(
            InvoiceLine(
                school_id=school_id,
                invoice_id=inv.id,
                fee_head_id=head.id,
                description=base_desc,
                amount=base_total,
            )
        )
    if misc_amt > 0:
        misc_head = await _get_or_create_fee_head(
            session, school_id, code="MISC", name="Miscellaneous Fee"
        )
        session.add(
            InvoiceLine(
                school_id=school_id,
                invoice_id=inv.id,
                fee_head_id=misc_head.id,
                description="Miscellaneous / Round-off Amount",
                amount=misc_amt,
            )
        )

    receipt_no = f"RCP-{uuid.uuid4().hex[:8].upper()}"
    pmt = Payment(
        school_id=school_id,
        invoice_id=inv.id,
        student_id=student.id,
        receipt_number=receipt_no,
        idempotency_key=payload.idempotency_key,
        amount=total,
        misc_amount=misc_amt,
        payment_method=payload.payment_method,
        reference_no=payload.cheque_no.strip(),
        collected_by=principal.user.id,
        status="completed",
    )
    session.add(pmt)
    await session.flush()

    grp_inv, grp_pay = uuid.uuid4(), uuid.uuid4()
    zero = Decimal("0.00")
    session.add_all(
        [
            FinancialLedgerEntry(
                school_id=school_id,
                entry_group_id=grp_inv,
                account_code="1200-ACCOUNTS-RECEIVABLE",
                debit=total,
                credit=zero,
                reference_type="invoice",
                reference_id=inv.id,
                narration=f"Invoice {inv_no} issued",
                created_by=principal.user.id,
            ),
            FinancialLedgerEntry(
                school_id=school_id,
                entry_group_id=grp_inv,
                account_code="4000-FEE-REVENUE",
                debit=zero,
                credit=total,
                reference_type="invoice",
                reference_id=inv.id,
                narration=f"Invoice {inv_no} fee revenue",
                created_by=principal.user.id,
            ),
            FinancialLedgerEntry(
                school_id=school_id,
                entry_group_id=grp_pay,
                account_code="1000-CASH-BANK",
                debit=total,
                credit=zero,
                reference_type="payment",
                reference_id=pmt.id,
                narration=f"Receipt {receipt_no} for {inv_no}",
                created_by=principal.user.id,
            ),
            FinancialLedgerEntry(
                school_id=school_id,
                entry_group_id=grp_pay,
                account_code="1200-ACCOUNTS-RECEIVABLE",
                debit=zero,
                credit=total,
                reference_type="payment",
                reference_id=pmt.id,
                narration=f"Receivable settled by {receipt_no}",
                created_by=principal.user.id,
            ),
        ]
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="finance.payment.quick_collect",
        resource_type="payment",
        resource_id=pmt.id,
        school_id=school_id,
        after_state={
            "receipt_number": receipt_no,
            "invoice_number": inv_no,
            "student_id": str(student.id),
            "fee_type": payload.fee_type,
            "description": line_desc,
            "amount": str(total),
            "payment_method": payload.payment_method,
        },
        request=request,
    )
    await session.commit()
    st_tot_net, st_tot_paid = (
        await session.execute(
            select(
                func.coalesce(func.sum(Invoice.net_amount), Decimal("0.00")),
                func.coalesce(func.sum(Invoice.paid_amount), Decimal("0.00")),
            ).where(Invoice.school_id == school_id, Invoice.student_id == student.id)
        )
    ).one()
    st_pending = max(Decimal("0.00"), _q2(st_tot_net - st_tot_paid))
    return {
        "receipt_number": receipt_no,
        "invoice_number": inv_no,
        "student_id": str(student.id),
        "student_name": student.full_name,
        "admission_no": student.admission_no,
        "session_name": sess_obj.name,
        "description": line_desc,
        "amount": str(total),
        "misc_amount": str(misc_amt),
        "payment_method": payload.payment_method,
        "cheque_no": payload.cheque_no.strip(),
        "paid_at": datetime.now(UTC).isoformat(),
        "student_total_fee": str(_q2(st_tot_net)),
        "student_total_paid": str(_q2(st_tot_paid)),
        "student_pending_balance": str(st_pending),
        "idempotent_replay": False,
    }


@router.post("/refunds", status_code=status.HTTP_201_CREATED)
async def request_refund(
    payload: RefundRequestCreate,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("fees.collect")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    pmt = (
        await session.execute(
            select(Payment).where(Payment.school_id == school_id, Payment.id == payload.payment_id)
        )
    ).scalar_one_or_none()
    if pmt is None:
        raise AppError(status_code=404, title="Not Found", detail="Payment not found.")
    amt = _q2(payload.amount)
    if amt > pmt.amount:
        raise AppError(status_code=400, title="Invalid Refund", detail="Refund exceeds payment.")

    ref = Refund(
        school_id=school_id,
        payment_id=pmt.id,
        invoice_id=pmt.invoice_id,
        amount=amt,
        reason=payload.reason,
        status="requested",
        requested_by=principal.user.id,
    )
    session.add(ref)
    await session.flush()
    await record_audit_event(
        session,
        actor=principal.user,
        action="finance.refund.request",
        resource_type="refund",
        resource_id=ref.id,
        school_id=school_id,
        after_state={
            "payment_id": str(pmt.id),
            "receipt_number": pmt.receipt_number,
            "amount": str(amt),
            "reason": payload.reason,
        },
        request=request,
    )
    await session.commit()
    return {"id": str(ref.id), "status": ref.status, "amount": str(ref.amount)}


@router.post("/refunds/{refund_id}/approve")
async def approve_refund(
    refund_id: uuid.UUID,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("fees.refund.approve")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    ref = (
        await session.execute(
            select(Refund).where(Refund.school_id == school_id, Refund.id == refund_id)
        )
    ).scalar_one_or_none()
    if ref is None:
        raise AppError(status_code=404, title="Not Found", detail="Refund not found.")
    if ref.status != "requested":
        raise AppError(status_code=400, title="Already Processed", detail="Refund already handled.")

    inv = (
        await session.execute(
            select(Invoice).where(Invoice.school_id == school_id, Invoice.id == ref.invoice_id)
        )
    ).scalar_one()
    before_inv = {"paid_amount": str(inv.paid_amount), "status": inv.status}
    inv.paid_amount = _q2(max(Decimal("0.00"), inv.paid_amount - ref.amount))
    inv.status = "refunded" if inv.paid_amount == Decimal("0.00") else "partial"

    ref.status = "processed"
    ref.approved_by = principal.user.id
    ref.processed_at = datetime.now(UTC)

    grp = uuid.uuid4()
    session.add_all(
        [
            FinancialLedgerEntry(
                school_id=school_id,
                entry_group_id=grp,
                account_code="5200-REFUNDS",
                debit=ref.amount,
                credit=Decimal("0.00"),
                reference_type="refund",
                reference_id=ref.id,
                narration=f"Refund approved: {ref.reason}",
                created_by=principal.user.id,
            ),
            FinancialLedgerEntry(
                school_id=school_id,
                entry_group_id=grp,
                account_code="1000-CASH-BANK",
                debit=Decimal("0.00"),
                credit=ref.amount,
                reference_type="refund",
                reference_id=ref.id,
                narration="Refund payout",
                created_by=principal.user.id,
            ),
        ]
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="finance.refund.approve",
        resource_type="refund",
        resource_id=ref.id,
        school_id=school_id,
        before_state=before_inv,
        after_state={
            "refund_amount": str(ref.amount),
            "invoice_number": inv.invoice_number,
            "new_paid_amount": str(inv.paid_amount),
            "invoice_status": inv.status,
        },
        request=request,
    )
    await session.commit()
    return {"id": str(ref.id), "status": ref.status, "amount": str(ref.amount)}


@router.post("/expenses", status_code=status.HTTP_201_CREATED)
async def record_expense(
    payload: ExpenseCreate,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("fees.structures.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    principal, _ = auth
    school_id = _require_school(principal)
    amt = _q2(payload.amount)
    exp = Expense(
        school_id=school_id,
        category=payload.category,
        description=payload.description,
        amount=amt,
        expense_date=payload.expense_date,
        vendor_name=payload.vendor_name,
        recorded_by=principal.user.id,
    )
    session.add(exp)
    await session.flush()
    await record_audit_event(
        session,
        actor=principal.user,
        action="finance.expense.record",
        resource_type="expense",
        resource_id=exp.id,
        school_id=school_id,
        after_state={
            "category": exp.category,
            "amount": str(exp.amount),
            "vendor_name": exp.vendor_name,
            "description": exp.description,
        },
        request=request,
    )
    grp = uuid.uuid4()
    session.add_all(
        [
            FinancialLedgerEntry(
                school_id=school_id,
                entry_group_id=grp,
                account_code="5000-OPERATING-EXPENSE",
                debit=amt,
                credit=Decimal("0.00"),
                reference_type="expense",
                reference_id=exp.id,
                narration=f"{payload.category}: {payload.description}",
                created_by=principal.user.id,
            ),
            FinancialLedgerEntry(
                school_id=school_id,
                entry_group_id=grp,
                account_code="1000-CASH-BANK",
                debit=Decimal("0.00"),
                credit=amt,
                reference_type="expense",
                reference_id=exp.id,
                narration=f"Expense paid to {payload.vendor_name or 'Vendor'}",
                created_by=principal.user.id,
            ),
        ]
    )
    await session.commit()
    return {"id": str(exp.id), "amount": str(exp.amount), "category": exp.category}


@router.post("/payroll/generate", status_code=status.HTTP_201_CREATED)
async def generate_payroll(
    payload: PayrollGenerateRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("payroll.manage")),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    principal, _ = auth
    school_id = _require_school(principal)
    year, month = map(int, payload.month_year.split("-"))
    staff_rows = (
        (
            await session.execute(
                select(Staff).where(
                    Staff.school_id == school_id, Staff.employment_status == "active"
                )
            )
        )
        .scalars()
        .all()
    )
    results: list[dict[str, Any]] = []
    for st in staff_rows:
        att_rows = (
            (
                await session.execute(
                    select(StaffAttendanceRecord.status).where(
                        StaffAttendanceRecord.school_id == school_id,
                        StaffAttendanceRecord.staff_id == st.id,
                        extract("year", StaffAttendanceRecord.attendance_date) == year,
                        extract("month", StaffAttendanceRecord.attendance_date) == month,
                    )
                )
            )
            .scalars()
            .all()
        )
        absent_days = sum(1 for s in att_rows if s == "absent")
        present_days = max(0, payload.working_days - absent_days)
        daily_rate = st.base_salary / Decimal(payload.working_days)
        deductions = _q2(daily_rate * Decimal(absent_days))
        net_pay = _q2(max(Decimal("0.00"), st.base_salary - deductions))

        run = PayrollRun(
            school_id=school_id,
            month_year=payload.month_year,
            staff_id=st.id,
            base_salary=st.base_salary,
            working_days=payload.working_days,
            present_days=present_days,
            deductions=deductions,
            net_pay=net_pay,
            status="draft",
            generated_by=principal.user.id,
        )
        session.add(run)
        results.append(
            {
                "staff_id": str(st.id),
                "full_name": st.full_name,
                "base_salary": str(st.base_salary),
                "present_days": present_days,
                "deductions": str(deductions),
                "net_pay": str(net_pay),
            }
        )
    await session.commit()
    return results


@router.get("/reconciliation")
async def financial_reconciliation(
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(
        require_permission("fees.structures.manage")
    ),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Verify double-entry ledger balance (total debits == total credits) and fee summary."""
    principal, _ = auth
    school_id = _require_school(principal)
    entries = (
        (
            await session.execute(
                select(FinancialLedgerEntry).where(FinancialLedgerEntry.school_id == school_id)
            )
        )
        .scalars()
        .all()
    )
    total_debits = sum((e.debit for e in entries), Decimal("0.00"))
    total_credits = sum((e.credit for e in entries), Decimal("0.00"))
    invoices = (
        (await session.execute(select(Invoice).where(Invoice.school_id == school_id)))
        .scalars()
        .all()
    )
    total_billed = sum((i.net_amount for i in invoices), Decimal("0.00"))
    total_collected = sum((i.paid_amount for i in invoices), Decimal("0.00"))
    return {
        "ledger_balanced": total_debits == total_credits,
        "total_debits": str(_q2(total_debits)),
        "total_credits": str(_q2(total_credits)),
        "total_billed": str(_q2(total_billed)),
        "total_collected": str(_q2(total_collected)),
        "total_outstanding": str(_q2(total_billed - total_collected)),
    }


def _guardian_label(father_name: str | None, mother_name: str | None = None) -> str:
    for raw in (father_name, mother_name):
        cleaned = (raw or "").replace(" undefined", "").strip()
        if cleaned and cleaned.lower() not in {"n/a", "na", "none", "-"}:
            return cleaned
    return ""


@router.get("/invoices")
async def list_school_invoices(
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("fees.view")),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    principal, _ = auth
    school_id = _require_school(principal)
    rows = (
        await session.execute(
            select(
                Invoice,
                Student.full_name,
                Student.admission_no,
                Student.father_name,
                Student.mother_name,
            )
            .join(Student, Student.id == Invoice.student_id)
            .where(Invoice.school_id == school_id)
            .order_by(Invoice.due_date.desc())
        )
    ).all()
    misc_head_ids = set(
        (
            await session.execute(
                select(FeeHead.id).where(FeeHead.school_id == school_id, FeeHead.code == "MISC")
            )
        )
        .scalars()
        .all()
    )
    line_rows = (
        (await session.execute(select(InvoiceLine).where(InvoiceLine.school_id == school_id)))
        .scalars()
        .all()
    )
    lines_by_inv: dict[uuid.UUID, list[InvoiceLine]] = {}
    for ln in line_rows:
        lines_by_inv.setdefault(ln.invoice_id, []).append(ln)

    conc_rows = (
        (
            await session.execute(
                select(Concession)
                .where(Concession.school_id == school_id)
                .order_by(Concession.created_at.asc())
            )
        )
        .scalars()
        .all()
    )
    conc_reason_by_inv: dict[uuid.UUID, str] = {}
    for c in conc_rows:
        if c.reason:
            conc_reason_by_inv[c.invoice_id] = c.reason

    out: list[dict[str, Any]] = []
    for inv, s_name, adm_no, f_name, m_name in rows:
        inv_lines = lines_by_inv.get(inv.id, [])
        base_lns = [ln for ln in inv_lines if not is_misc_invoice_line(ln, misc_head_ids)]
        misc_lns = [ln for ln in inv_lines if is_misc_invoice_line(ln, misc_head_ids)]
        misc_sum = sum((ln.amount for ln in misc_lns), Decimal("0.00"))
        base_sum = max(Decimal("0.00"), inv.subtotal - misc_sum)
        guardian = _guardian_label(f_name, m_name)
        out.append(
            {
                "id": str(inv.id),
                "invoice_number": inv.invoice_number,
                "student_id": str(inv.student_id),
                "student_name": (s_name or "").replace(" undefined", "").strip() or s_name,
                "guardian_name": guardian,
                "father_name": (f_name or "").strip(),
                "admission_no": adm_no,
                "issue_date": inv.issue_date.isoformat(),
                "due_date": inv.due_date.isoformat(),
                "gross_amount": str(inv.subtotal),
                "base_amount": str(base_sum),
                "discount_amount": str(inv.concession_amount),
                "net_amount": str(inv.net_amount),
                "paid_amount": str(inv.paid_amount),
                "balance": str(inv.net_amount - inv.paid_amount),
                "misc_amount": str(misc_sum),
                "particulars": " + ".join(ln.description for ln in inv_lines if ln.description),
                "base_particulars": " + ".join(ln.description for ln in base_lns if ln.description),
                "misc_particulars": " + ".join(ln.description for ln in misc_lns if ln.description),
                "concession_reason": conc_reason_by_inv.get(inv.id, "Concession / Adjustment"),
                "status": inv.status,
            }
        )
    return out


@router.patch("/invoices/{invoice_id}")
async def edit_school_invoice_ledger_entry(
    invoice_id: uuid.UUID,
    payload: InvoiceLedgerUpdate,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("fees.collect")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Edit a Student Fee Ledger invoice debit, misc charge, or concession entry."""
    principal, _ = auth
    school_id = _require_school(principal)
    before_state, after_state = await update_invoice_ledger_entry(
        session,
        school_id=school_id,
        invoice_id=invoice_id,
        payload=payload,
        actor_id=principal.user.id,
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="finance.invoice.update",
        resource_type="invoice",
        resource_id=invoice_id,
        school_id=school_id,
        before_state=before_state,
        after_state=after_state,
        request=request,
    )
    await session.commit()
    return after_state


@router.delete("/invoices/{invoice_id}")
async def remove_school_invoice_ledger_entry(
    invoice_id: uuid.UUID,
    request: Request,
    cascade_payments: bool = Query(default=False),
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("fees.collect")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Delete a Student Fee Ledger invoice entry (with optional cascade of linked receipts)."""
    principal, _ = auth
    school_id = _require_school(principal)
    deleted_summary = await delete_invoice_ledger_entry(
        session,
        school_id=school_id,
        invoice_id=invoice_id,
        cascade_payments=cascade_payments,
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="finance.invoice.delete",
        resource_type="invoice",
        resource_id=invoice_id,
        school_id=school_id,
        before_state=deleted_summary,
        after_state={"deleted": True, "cascade_payments": cascade_payments},
        request=request,
    )
    await session.commit()
    return {"deleted": True, **deleted_summary}


class PaymentVoidRequest(BaseModel):
    reason: str = Field(min_length=3, max_length=300)


@router.post("/payments/{payment_id}/void")
async def void_payment_receipt(
    payment_id: uuid.UUID,
    payload: PaymentVoidRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("fees.collect")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Cancel/void a recorded payment receipt (immediate for Admins, approval for others)."""
    from app.modules.approvals.service import (
        create_approval_request,
        is_admin_approver,
        void_payment_atomic,
    )

    principal, _ = auth
    school_id = _require_school(principal)
    pmt = (
        await session.execute(
            select(Payment).where(Payment.school_id == school_id, Payment.id == payment_id)
        )
    ).scalar_one_or_none()
    if pmt is None:
        raise AppError(status_code=404, title="Not Found", detail="Payment receipt not found.")
    if pmt.status == "voided":
        raise AppError(status_code=409, title="Already Voided", detail="Receipt is already voided.")

    if not is_admin_approver(principal.user):
        st_name = (
            await session.execute(select(Student.full_name).where(Student.id == pmt.student_id))
        ).scalar_one_or_none() or "Student"
        req = await create_approval_request(
            session,
            school_id=school_id,
            request_type="payment_void",
            target_table="payments",
            target_id=pmt.id,
            title=f"Cancel {pmt.receipt_number} — {st_name} (₹{pmt.amount})",
            summary=f"Reason: {payload.reason.strip()}",
            payload_json={"reason": payload.reason.strip()},
            actor=principal.user,
        )
        await session.commit()
        return {
            "status": "pending_approval",
            "approval_request_id": str(req.id),
            "message": "Receipt cancellation sent to Administrator for approval.",
        }

    res = await void_payment_atomic(
        session,
        school_id=school_id,
        payment=pmt,
        actor_id=principal.user.id,
        reason=payload.reason.strip(),
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="finance.payment.void",
        resource_type="payment",
        resource_id=pmt.id,
        school_id=school_id,
        after_state={"reason": payload.reason.strip(), **res},
        request=request,
    )
    await session.commit()
    return {"status": "voided", **res}


@router.get("/payments")
async def list_school_payments(
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("fees.view")),
    session: AsyncSession = Depends(get_db),
) -> list[dict[str, Any]]:
    principal, _ = auth
    school_id = _require_school(principal)
    rows = (
        await session.execute(
            select(
                Payment,
                Invoice.invoice_number,
                Student.full_name,
                Student.father_name,
                Student.mother_name,
            )
            .join(Invoice, Invoice.id == Payment.invoice_id)
            .join(Student, Student.id == Invoice.student_id)
            .where(Payment.school_id == school_id)
            .order_by(Payment.paid_at.desc())
        )
    ).all()
    misc_head_ids = set(
        (
            await session.execute(
                select(FeeHead.id).where(FeeHead.school_id == school_id, FeeHead.code == "MISC")
            )
        )
        .scalars()
        .all()
    )
    line_rows = (
        (await session.execute(select(InvoiceLine).where(InvoiceLine.school_id == school_id)))
        .scalars()
        .all()
    )
    lines_by_inv: dict[uuid.UUID, list[InvoiceLine]] = {}
    for ln in line_rows:
        lines_by_inv.setdefault(ln.invoice_id, []).append(ln)
    out_pmts: list[dict[str, Any]] = []
    for p, inv_no, s_name, f_name, m_name in rows:
        inv_lns = lines_by_inv.get(p.invoice_id, [])
        inv_misc_sum = sum(
            (ln.amount for ln in inv_lns if is_misc_invoice_line(ln, misc_head_ids)),
            Decimal("0.00"),
        )
        pmt_misc = _q2(p.misc_amount)
        if pmt_misc == Decimal("0.00") and inv_no.startswith("INV-") and inv_misc_sum > 0:
            pmt_misc = min(_q2(p.amount), _q2(inv_misc_sum))
        out_pmts.append(
            {
                "id": str(p.id),
                "invoice_id": str(p.invoice_id),
                "student_id": str(p.student_id),
                "receipt_number": p.receipt_number,
                "invoice_number": inv_no,
                "student_name": (s_name or "").replace(" undefined", "").strip() or s_name,
                "guardian_name": _guardian_label(f_name, m_name),
                "father_name": (f_name or "").strip(),
                "amount": str(p.amount),
                "misc_amount": str(pmt_misc),
                "invoice_misc_amount": str(inv_misc_sum),
                "particulars": p.particulars
                or " + ".join(ln.description for ln in inv_lns if ln.description),
                "custom_particulars": p.particulars or "",
                "reference_no": p.reference_no or "",
                "method": p.payment_method,
                "status": p.status,
                "paid_at": p.paid_at.isoformat(),
            }
        )
    return out_pmts


@router.patch("/payments/{payment_id}")
async def edit_school_payment_ledger_entry(
    payment_id: uuid.UUID,
    payload: PaymentLedgerUpdate,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("fees.collect")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Edit a Student Fee Ledger payment receipt entry."""
    principal, _ = auth
    school_id = _require_school(principal)
    before_state, after_state = await update_payment_ledger_entry(
        session,
        school_id=school_id,
        payment_id=payment_id,
        payload=payload,
        actor_id=principal.user.id,
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="finance.payment.update",
        resource_type="payment",
        resource_id=payment_id,
        school_id=school_id,
        before_state=before_state,
        after_state=after_state,
        request=request,
    )
    await session.commit()
    return after_state


@router.delete("/payments/{payment_id}")
async def remove_school_payment_ledger_entry(
    payment_id: uuid.UUID,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("fees.collect")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Permanently delete a payment entry from Student Fee Ledger and restore balance."""
    principal, _ = auth
    school_id = _require_school(principal)
    deleted_summary = await delete_payment_ledger_entry(
        session,
        school_id=school_id,
        payment_id=payment_id,
    )
    await record_audit_event(
        session,
        actor=principal.user,
        action="finance.payment.delete",
        resource_type="payment",
        resource_id=payment_id,
        school_id=school_id,
        before_state=deleted_summary,
        after_state={"deleted": True},
        request=request,
    )
    await session.commit()
    return {"deleted": True, **deleted_summary}


@router.get("/incharge-fee-report")
async def get_incharge_class_fee_report(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return student fee summary strictly for sections where teacher is Class Incharge."""
    school_id = _require_school(principal)
    teacher = await get_teacher_profile(session, school_id, principal.user.id)
    if teacher is None:
        return {"sections": [], "rows": []}

    sec_rows = (
        await session.execute(
            select(Section, SchoolClass)
            .join(SchoolClass, SchoolClass.id == Section.class_id)
            .where(Section.school_id == school_id, Section.class_teacher_id == teacher.id)
            .order_by(SchoolClass.numeric_order, SchoolClass.name, Section.name)
        )
    ).all()
    if not sec_rows:
        return {"sections": [], "rows": []}

    sec_labels = {sec.id: f"{cls.name} - {sec.name}" for sec, cls in sec_rows}
    sec_ids = list(sec_labels.keys())

    enr_rows = (
        await session.execute(
            select(Enrollment.section_id, Student)
            .join(Student, Student.id == Enrollment.student_id)
            .where(
                Enrollment.school_id == school_id,
                Enrollment.section_id.in_(sec_ids),
                Enrollment.status == "active",
            )
            .order_by(Student.full_name, Student.admission_no)
        )
    ).all()

    seen_pairs: set[tuple[uuid.UUID, uuid.UUID]] = set()
    enrolled: list[tuple[uuid.UUID, Student]] = []
    student_ids: set[uuid.UUID] = set()
    for sec_id, st in enr_rows:
        if (sec_id, st.id) in seen_pairs:
            continue
        seen_pairs.add((sec_id, st.id))
        enrolled.append((sec_id, st))
        student_ids.add(st.id)

    totals_by_student: dict[uuid.UUID, tuple[Decimal, Decimal]] = {}
    if student_ids:
        inv_sums = (
            await session.execute(
                select(
                    Invoice.student_id,
                    func.coalesce(func.sum(Invoice.net_amount), Decimal("0.00")),
                    func.coalesce(func.sum(Invoice.paid_amount), Decimal("0.00")),
                )
                .where(
                    Invoice.school_id == school_id,
                    Invoice.student_id.in_(student_ids),
                )
                .group_by(Invoice.student_id)
            )
        ).all()
        for sid, tot_net, tot_paid in inv_sums:
            totals_by_student[sid] = (_q2(tot_net), _q2(tot_paid))

    rows: list[dict[str, Any]] = []
    for sec_id, st in enrolled:
        tot_net, tot_paid = totals_by_student.get(st.id, (Decimal("0.00"), Decimal("0.00")))
        bal = max(Decimal("0.00"), _q2(tot_net - tot_paid))
        clean_name = (st.full_name or "").replace(" undefined", "").strip()
        guardian = _guardian_label(st.father_name, st.mother_name)
        rows.append(
            {
                "student_id": str(st.id),
                "admission_no": st.admission_no,
                "student_name": clean_name or st.full_name,
                "guardian_name": guardian,
                "father_name": (st.father_name or "").strip(),
                "mother_name": (st.mother_name or "").strip(),
                "section_id": str(sec_id),
                "section_label": sec_labels[sec_id],
                "total_amount": str(tot_net),
                "paid_amount": str(tot_paid),
                "balance": str(bal),
            }
        )

    return {
        "sections": [{"section_id": str(sid), "label": lbl} for sid, lbl in sec_labels.items()],
        "rows": rows,
    }


class ExcelSyncConfigUpdate(BaseModel):
    enabled: bool = False
    source_url: str = Field(default="", max_length=2000)
    poll_interval_minutes: int = Field(default=5, ge=1, le=1440)


class ExcelSyncRunRequest(BaseModel):
    source_url: str | None = Field(default=None, max_length=2000)
    dry_run: bool = False
    force: bool = True


class ExcelSyncUploadRequest(BaseModel):
    filename: str = Field(default="fees.xlsx", max_length=200)
    content_base64: str = Field(min_length=8)
    dry_run: bool = False


class ExcelSyncAutofillExportRequest(BaseModel):
    filename: str = Field(default="FEE_RECORD.xlsx", max_length=200)
    content_base64: str | None = Field(default=None)
    source_url: str | None = Field(default=None, max_length=2000)


@router.get("/excel-sync/config")
async def get_excel_sync_config(
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("fees.view")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Return Google Drive / OneDrive fee Excel auto-sync configuration and last sync summary."""
    from app.modules.tenancy.models import SchoolSettings

    principal, _ = auth
    school_id = _require_school(principal)
    s_row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    cfg = dict(((s_row.notification_defaults if s_row else None) or {}).get("fee_excel_sync") or {})
    return {
        "enabled": bool(cfg.get("enabled", False)),
        "source_url": str(cfg.get("source_url", "")),
        "poll_interval_minutes": int(cfg.get("poll_interval_minutes", 5)),
        "last_sha256": cfg.get("last_sha256"),
        "last_checked_at": cfg.get("last_checked_at"),
        "last_synced_at": cfg.get("last_synced_at"),
        "last_status": cfg.get("last_status"),
        "last_error": cfg.get("last_error"),
        "last_summary": cfg.get("last_summary"),
    }


@router.put("/excel-sync/config")
async def update_excel_sync_config(
    payload: ExcelSyncConfigUpdate,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("fees.collect")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Save Google Drive / OneDrive fee Excel auto-sync URL, schedule interval, and toggle."""
    from sqlalchemy.orm.attributes import flag_modified

    from app.modules.finance.excel_sync import _assert_safe_public_https_url
    from app.modules.tenancy.models import SchoolSettings

    principal, _ = auth
    school_id = _require_school(principal)
    clean_url = payload.source_url.strip()
    if clean_url:
        _assert_safe_public_https_url(clean_url)
    if payload.enabled and not clean_url:
        raise AppError(
            status_code=422,
            title="Missing Cloud Link",
            detail="Provide a Google Drive or OneDrive shared file URL before enabling Auto-Sync.",
        )

    s_row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    if s_row is None:
        s_row = SchoolSettings(school_id=school_id, attendance_mode="both")
        session.add(s_row)
        await session.flush()

    nd = dict(s_row.notification_defaults or {})
    cfg = dict(nd.get("fee_excel_sync") or {})
    if cfg.get("source_url") != clean_url:
        cfg["last_sha256"] = None
    cfg["enabled"] = payload.enabled
    cfg["source_url"] = clean_url
    cfg["poll_interval_minutes"] = payload.poll_interval_minutes
    nd["fee_excel_sync"] = cfg
    s_row.notification_defaults = nd
    flag_modified(s_row, "notification_defaults")

    await record_audit_event(
        session,
        actor=principal.user,
        action="finance.excel_sync.config_updated",
        resource_type="school_settings",
        resource_id=s_row.id,
        school_id=school_id,
        after_state={
            "enabled": payload.enabled,
            "source_url": clean_url,
            "poll_interval_minutes": payload.poll_interval_minutes,
        },
        request=request,
    )
    await session.commit()
    return {
        "enabled": cfg["enabled"],
        "source_url": cfg["source_url"],
        "poll_interval_minutes": cfg["poll_interval_minutes"],
        "last_sha256": cfg.get("last_sha256"),
        "last_checked_at": cfg.get("last_checked_at"),
        "last_synced_at": cfg.get("last_synced_at"),
        "last_status": cfg.get("last_status"),
        "last_error": cfg.get("last_error"),
        "last_summary": cfg.get("last_summary"),
    }


@router.post("/excel-sync/run")
async def run_cloud_excel_sync_now(
    payload: ExcelSyncRunRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("fees.collect")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Download Google Drive / OneDrive fee Excel now and preview (dry_run) or apply sync."""
    import asyncio
    import hashlib

    from app.modules.finance.excel_sync import (
        download_cloud_excel_bytes,
        sync_excel_bytes_for_school,
    )
    from app.modules.tenancy.models import SchoolSettings

    principal, _ = auth
    school_id = _require_school(principal)
    s_row = (
        await session.execute(select(SchoolSettings).where(SchoolSettings.school_id == school_id))
    ).scalar_one_or_none()
    cfg = dict(((s_row.notification_defaults if s_row else None) or {}).get("fee_excel_sync") or {})
    target_url = (payload.source_url or cfg.get("source_url") or "").strip()
    if not target_url:
        raise AppError(
            status_code=422,
            title="Missing Cloud Link",
            detail="Enter a Google Drive or OneDrive shared file link first.",
        )

    raw = await asyncio.to_thread(download_cloud_excel_bytes, target_url)
    sha = hashlib.sha256(raw).hexdigest()
    if not payload.dry_run and not payload.force and sha == cfg.get("last_sha256"):
        return {
            "skipped_unchanged": True,
            "sha256": sha,
            "message": "Cloud Excel file has not changed since the last sync.",
            **(cfg.get("last_summary") or {}),
        }

    result = await sync_excel_bytes_for_school(
        session,
        school_id=school_id,
        raw_bytes=raw,
        dry_run=payload.dry_run,
        actor_user_id=principal.user.id,
        source_label="cloud_manual",
        commit=False,
    )
    if not payload.dry_run:
        await record_audit_event(
            session,
            actor=principal.user,
            action="finance.excel_sync.manual_run",
            resource_type="school",
            resource_id=school_id,
            school_id=school_id,
            after_state={
                "sha256": result["sha256"],
                "matched_students": result["matched_students"],
                "updated_count": result["updated_count"],
                "created_count": result["created_count"],
            },
            request=request,
        )
        await session.commit()
    return result


@router.post("/excel-sync/upload")
async def upload_local_excel_sync(
    payload: ExcelSyncUploadRequest,
    request: Request,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("fees.collect")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Preview or apply fee sync directly from an uploaded .xlsx or .csv file."""
    import base64

    from app.modules.finance.excel_sync import sync_excel_bytes_for_school

    principal, _ = auth
    school_id = _require_school(principal)
    try:
        raw = base64.b64decode(payload.content_base64, validate=True)
    except Exception as exc:
        raise AppError(
            status_code=422,
            title="Invalid File Payload",
            detail="Could not decode uploaded Excel file.",
        ) from exc

    result = await sync_excel_bytes_for_school(
        session,
        school_id=school_id,
        raw_bytes=raw,
        dry_run=payload.dry_run,
        actor_user_id=principal.user.id,
        source_label=f"upload:{payload.filename}",
        commit=False,
    )
    if not payload.dry_run:
        await record_audit_event(
            session,
            actor=principal.user,
            action="finance.excel_sync.file_upload",
            resource_type="school",
            resource_id=school_id,
            school_id=school_id,
            after_state={
                "filename": payload.filename,
                "sha256": result["sha256"],
                "matched_students": result["matched_students"],
                "updated_count": result["updated_count"],
            },
            request=request,
        )
        await session.commit()
    return result


@router.post("/excel-sync/autofill-xlsx")
async def export_autofilled_fee_excel(
    payload: ExcelSyncAutofillExportRequest,
    auth: tuple[AuthPrincipal, EffectiveAccess] = Depends(require_permission("fees.collect")),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Match uploaded/cloud fee sheet against ERP students and return auto-filled .xlsx workbook."""
    import asyncio
    import base64
    from pathlib import Path

    from app.modules.finance.excel_sync import (
        build_autofilled_fee_xlsx,
        download_cloud_excel_bytes,
        sync_excel_bytes_for_school,
    )
    from app.modules.tenancy.models import SchoolSettings

    principal, _ = auth
    school_id = _require_school(principal)

    if payload.content_base64:
        try:
            raw = base64.b64decode(payload.content_base64, validate=True)
        except Exception as exc:
            raise AppError(
                status_code=422,
                title="Invalid File Payload",
                detail="Could not decode uploaded Excel file.",
            ) from exc
        src_label = f"autofill:{payload.filename}"
        stem = Path(payload.filename).stem or "FEE_RECORD"
    else:
        s_row = (
            await session.execute(
                select(SchoolSettings).where(SchoolSettings.school_id == school_id)
            )
        ).scalar_one_or_none()
        cfg = dict(
            ((s_row.notification_defaults if s_row else None) or {}).get("fee_excel_sync") or {}
        )
        target_url = (payload.source_url or cfg.get("source_url") or "").strip()
        if not target_url:
            raise AppError(
                status_code=422,
                title="Missing File or Cloud Link",
                detail="Drop an Excel/CSV file or provide a Google Drive / OneDrive shared link.",
            )
        raw = await asyncio.to_thread(download_cloud_excel_bytes, target_url)
        src_label = "autofill:cloud_link"
        stem = "FEE_RECORD_Cloud"

    res = await sync_excel_bytes_for_school(
        session,
        school_id=school_id,
        raw_bytes=raw,
        dry_run=True,
        actor_user_id=principal.user.id,
        source_label=src_label,
        commit=False,
        include_autofilled_rows=True,
        alert_on_unmatched=False,
    )
    xlsx_bytes = build_autofilled_fee_xlsx(
        res.get("autofilled_rows") or [],
        res.get("all_unmatched_rows") or [],
    )
    clean_stem = "".join(ch if ch.isalnum() or ch in "-_." else "_" for ch in stem).strip("_")
    out_filename = f"{clean_stem or 'FEE_RECORD'}_AutoFilled.xlsx"
    return {
        "filename": out_filename,
        "content_base64": base64.b64encode(xlsx_bytes).decode("ascii"),
        "matched_students": res["matched_students"],
        "auto_filled_records_count": res["auto_filled_records_count"],
        "auto_filled_breakdown": res["auto_filled_breakdown"],
        "unmatched_count": res["unmatched_count"],
    }
