from __future__ import annotations

import uuid
from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, Field


class FeeHeadCreate(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    code: str = Field(min_length=2, max_length=32)
    description: str = ""
    is_recurring: bool = True


class FeeHeadRead(BaseModel):
    id: uuid.UUID
    name: str
    code: str
    description: str
    is_recurring: bool


class FeeStructureCreate(BaseModel):
    academic_session_id: uuid.UUID | None = None
    class_id: uuid.UUID
    fee_head_id: uuid.UUID | None = None
    student_type: str = Field(default="New Student", min_length=2, max_length=32)
    medium: str = Field(default="English", min_length=2, max_length=32)
    amount: Decimal = Field(ge=Decimal("0.00"))
    due_day: int = Field(default=10, ge=1, le=28)
    installment_label: str = Field(default="Annual", max_length=64)
    legacy_structure_id: str = Field(default="", max_length=48)


class FeeStructureUpdate(BaseModel):
    academic_session_id: uuid.UUID | None = None
    class_id: uuid.UUID | None = None
    fee_head_id: uuid.UUID | None = None
    student_type: str | None = Field(default=None, min_length=2, max_length=32)
    medium: str | None = Field(default=None, min_length=2, max_length=32)
    amount: Decimal | None = Field(default=None, ge=Decimal("0.00"))
    due_day: int | None = Field(default=None, ge=1, le=28)
    installment_label: str | None = Field(default=None, max_length=64)
    legacy_structure_id: str | None = Field(default=None, max_length=48)


class FeeStructureRead(BaseModel):
    id: uuid.UUID
    structure_id: str = ""
    academic_session_id: uuid.UUID
    class_id: uuid.UUID
    fee_head_id: uuid.UUID
    student_type: str = "New Student"
    medium: str = "English"
    amount: Decimal
    due_day: int
    installment_label: str


class InvoiceLineInput(BaseModel):
    fee_head_id: uuid.UUID
    description: str = Field(min_length=2, max_length=160)
    amount: Decimal = Field(ge=Decimal("0.00"))


class InvoiceCreate(BaseModel):
    student_id: uuid.UUID
    academic_session_id: uuid.UUID
    due_date: date
    lines: list[InvoiceLineInput] = Field(min_length=1)


class InvoiceRead(BaseModel):
    id: uuid.UUID
    student_id: uuid.UUID
    invoice_number: str
    issue_date: date
    due_date: date
    subtotal: Decimal
    concession_amount: Decimal
    net_amount: Decimal
    paid_amount: Decimal
    balance: Decimal
    status: str


class PaymentCreate(BaseModel):
    invoice_id: uuid.UUID
    amount: Decimal = Field(gt=Decimal("0.00"))
    payment_method: str = Field(default="bank_transfer", max_length=32)
    method: str | None = Field(default=None, max_length=32)
    reference_no: str = Field(default="", max_length=80)
    idempotency_key: str = Field(
        default_factory=lambda: f"web-{uuid.uuid4().hex[:16]}",
        min_length=4,
        max_length=80,
    )


class PaymentRead(BaseModel):
    id: uuid.UUID
    invoice_id: uuid.UUID
    student_id: uuid.UUID
    receipt_number: str
    amount: Decimal
    payment_method: str
    status: str
    paid_at: datetime


class ConcessionCreate(BaseModel):
    invoice_id: uuid.UUID
    amount: Decimal = Field(gt=Decimal("0.00"))
    reason: str = Field(min_length=3, max_length=200)


class RefundRequestCreate(BaseModel):
    payment_id: uuid.UUID
    amount: Decimal = Field(gt=Decimal("0.00"))
    reason: str = Field(min_length=3, max_length=250)


class RefundRead(BaseModel):
    id: uuid.UUID
    payment_id: uuid.UUID
    invoice_id: uuid.UUID
    amount: Decimal
    reason: str
    status: str
    created_at: datetime
    processed_at: datetime | None


class ExpenseCreate(BaseModel):
    category: str = Field(min_length=2, max_length=80)
    description: str = Field(min_length=3, max_length=250)
    amount: Decimal = Field(gt=Decimal("0.00"))
    expense_date: date
    vendor_name: str = Field(default="", max_length=120)


class ExpenseRead(BaseModel):
    id: uuid.UUID
    category: str
    description: str
    amount: Decimal
    expense_date: date
    vendor_name: str


class PayrollGenerateRequest(BaseModel):
    month_year: str = Field(pattern=r"^\d{4}-\d{2}$")
    working_days: int = Field(default=22, ge=1, le=31)


class PayrollRunRead(BaseModel):
    id: uuid.UUID
    month_year: str
    staff_id: uuid.UUID
    base_salary: Decimal
    working_days: int
    present_days: int
    deductions: Decimal
    net_pay: Decimal
    status: str
