from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Literal

from fastapi import APIRouter, Depends, Request, status
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.exceptions import AppError
from app.modules.academics.models import Student
from app.modules.audit.service import record_audit_event
from app.modules.auth.dependencies import AuthPrincipal, get_current_principal
from app.modules.billing.models import BillingInvoice, Plan, Subscription
from app.modules.billing.service import (
    ADDON_PRICES,
    FEATURES,
    add_months,
    compute_state,
    entitlement_features,
    invalidate_entitlements,
    monthly_amount,
)
from app.modules.rbac.evaluator import require_platform_admin
from app.modules.tenancy.models import School

router = APIRouter(prefix="/billing", tags=["Billing"])
platform_router = APIRouter(prefix="/platform/billing", tags=["Platform Billing"])

TRIAL_DEFAULT_DAYS = 14
ADMIN_ROLES = {"super_admin", "school_admin"}


def _money(v: Decimal | float | int) -> str:
    return str(Decimal(str(v)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP))


def _plan_dict(p: Plan) -> dict[str, Any]:
    return {
        "id": str(p.id),
        "code": p.code,
        "name": p.name,
        "monthly_price_inr": _money(p.monthly_price_inr),
        "max_students": p.max_students,
        "features": list(p.features or []),
        "is_active": p.is_active,
    }


def _invoice_dict(i: BillingInvoice) -> dict[str, Any]:
    return {
        "id": str(i.id),
        "invoice_no": i.invoice_no,
        "description": i.description,
        "period_start": i.period_start.isoformat() if i.period_start else None,
        "period_end": i.period_end.isoformat() if i.period_end else None,
        "amount": _money(i.amount),
        "gst_rate": _money(i.gst_rate),
        "gst_amount": _money(i.gst_amount),
        "total": _money(i.total),
        "status": i.status,
        "due_date": i.due_date.isoformat() if i.due_date else None,
        "paid_at": i.paid_at.isoformat() if i.paid_at else None,
        "payment_method": i.payment_method,
        "payment_reference": i.payment_reference,
    }


async def ensure_trial_subscription(
    session: AsyncSession,
    school_id: uuid.UUID,
    *,
    plan_code: str = "growth",
    trial_days: int = TRIAL_DEFAULT_DAYS,
) -> Subscription:
    plan = (await session.execute(select(Plan).where(Plan.code == plan_code))).scalar_one_or_none()
    if plan is None:
        plan = (
            (await session.execute(select(Plan).order_by(Plan.sort_order).limit(1)))
            .scalars()
            .first()
        )
    if plan is None:
        raise AppError(
            status_code=500, title="No Plans Configured", detail="The plan catalogue is empty."
        )
    sub = Subscription(
        school_id=school_id,
        plan_id=plan.id,
        status="trial",
        trial_ends_at=datetime.now(UTC) + timedelta(days=trial_days),
    )
    session.add(sub)
    await session.flush()
    await invalidate_entitlements(school_id)
    return sub


# ---------------------------------------------------------------------------------------------
# School-facing
# ---------------------------------------------------------------------------------------------


def _banner(state: str, sub: Subscription, now: datetime) -> dict[str, str] | None:
    if state == "trial" and sub.trial_ends_at is not None:
        days = max((sub.trial_ends_at - now).days, 0)
        level = "info" if days > 7 else "warning"
        return {"level": level, "message": f"Free trial: {days} day(s) left."}
    if state == "grace":
        end = sub.period_end or (sub.trial_ends_at.date() if sub.trial_ends_at else None)
        until = (end + timedelta(days=sub.grace_days)).isoformat() if end else ""
        return {
            "level": "warning",
            "message": f"Payment overdue. Please pay by {until} to avoid read-only mode.",
        }
    if state == "read_only":
        return {
            "level": "danger",
            "message": "Subscription expired — the school is read-only. Renew to edit again.",
        }
    if state == "suspended":
        return {"level": "danger", "message": "Subscription suspended. Contact School OS billing."}
    if state == "active" and sub.period_end is not None:
        left = (sub.period_end - now.date()).days
        if left <= 7:
            return {"level": "info", "message": f"Plan renews on {sub.period_end.isoformat()}."}
    return None


async def _active_student_count(session: AsyncSession, school_id: uuid.UUID) -> int:
    return int(
        (
            await session.execute(
                select(func.count())
                .select_from(Student)
                .where(Student.school_id == school_id, Student.status == "active")
            )
        ).scalar_one()
    )


@router.get("/subscription")
async def my_subscription(
    principal: AuthPrincipal = Depends(get_current_principal),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Plan, usage, entitlements and (for admins) invoices of the signed-in school."""
    if principal.school_id is None:
        raise AppError(
            status_code=status.HTTP_400_BAD_REQUEST,
            title="No Tenant Bound",
            detail="Billing is per school.",
        )
    school_id = principal.school_id
    students = await _active_student_count(session, school_id)
    row = (
        await session.execute(
            select(Subscription, Plan)
            .join(Plan, Plan.id == Subscription.plan_id)
            .where(Subscription.school_id == school_id)
        )
    ).first()
    all_features = {code: label for code, label in FEATURES.items()}
    if row is None:
        return {
            "has_subscription": False,
            "state": "active",
            "plan": None,
            "features": sorted(all_features),
            "feature_labels": all_features,
            "usage": {"students": students, "max_students": None},
            "banner": None,
            "invoices": [],
        }
    sub, plan = row
    now = datetime.now(UTC)
    state = compute_state(sub.status, sub.trial_ends_at, sub.period_end, sub.grace_days, now)
    is_admin = principal.user.is_platform_admin or principal.user.primary_role in ADMIN_ROLES
    invoices: list[dict[str, Any]] = []
    if is_admin:
        invoices = [
            _invoice_dict(i)
            for i in (
                await session.execute(
                    select(BillingInvoice)
                    .where(BillingInvoice.school_id == school_id)
                    .order_by(BillingInvoice.created_at.desc())
                    .limit(24)
                )
            )
            .scalars()
            .all()
        ]
    return {
        "has_subscription": True,
        "state": state,
        "status": sub.status,
        "plan": _plan_dict(plan),
        "addons": list(sub.addons or []),
        "monthly_amount": _money(monthly_amount(plan.monthly_price_inr, list(sub.addons or []))),
        "trial_ends_at": sub.trial_ends_at.isoformat() if sub.trial_ends_at else None,
        "period_start": sub.period_start.isoformat() if sub.period_start else None,
        "period_end": sub.period_end.isoformat() if sub.period_end else None,
        "grace_days": sub.grace_days,
        "features": entitlement_features(state, list(plan.features or []), list(sub.addons or [])),
        "feature_labels": all_features,
        "usage": {"students": students, "max_students": plan.max_students},
        "banner": _banner(state, sub, now),
        "invoices": invoices,
    }


# ---------------------------------------------------------------------------------------------
# Platform (Super Admin)
# ---------------------------------------------------------------------------------------------


class PlanPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str | None = Field(default=None, min_length=2, max_length=32, pattern=r"^[a-z0-9_]+$")
    name: str | None = Field(default=None, min_length=2, max_length=80)
    monthly_price_inr: Decimal | None = Field(default=None, ge=0)
    max_students: int | None = Field(default=None, ge=1)
    features: list[str] | None = None
    is_active: bool | None = None


class SubscriptionPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    plan_code: str | None = None
    status: Literal["trial", "active", "past_due", "suspended", "cancelled"] | None = None
    trial_days: int | None = Field(default=None, ge=0, le=365)
    extend_months: int | None = Field(default=None, ge=1, le=36)
    period_end: date | None = None
    grace_days: int | None = Field(default=None, ge=0, le=60)
    addons: list[str] | None = None
    billing_email: str | None = Field(default=None, max_length=160)
    gstin: str | None = Field(default=None, max_length=20)
    notes: str | None = Field(default=None, max_length=1000)


class InvoicePayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    description: str = Field(default="Subscription", max_length=300)
    amount: Decimal | None = Field(default=None, gt=0)  # defaults to plan + add-ons x months
    months: int = Field(default=1, ge=1, le=36)
    gst_rate: Decimal = Field(default=Decimal("18"), ge=0, le=40)
    due_in_days: int = Field(default=7, ge=0, le=90)


class MarkPaidPayload(BaseModel):
    model_config = ConfigDict(extra="forbid")

    method: Literal["bank_transfer", "upi", "cash", "cheque", "online", "other"] = "bank_transfer"
    reference: str = Field(default="", max_length=120)


def _validate_features(features: list[str]) -> list[str]:
    bad = [f for f in features if f not in FEATURES]
    if bad:
        raise AppError(
            status_code=422,
            title="Unknown Feature",
            detail=f"Unknown feature code(s): {', '.join(bad)}. Valid: {', '.join(FEATURES)}.",
        )
    return sorted(set(features))


@platform_router.get("/plans")
async def list_plans(
    _p: AuthPrincipal = Depends(require_platform_admin),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    plans = (await session.execute(select(Plan).order_by(Plan.sort_order, Plan.code))).scalars()
    return {
        "plans": [_plan_dict(p) for p in plans],
        "features": FEATURES,
        "addon_prices": ADDON_PRICES,
    }


@platform_router.post("/plans", status_code=status.HTTP_201_CREATED)
async def create_plan(
    payload: PlanPayload,
    _p: AuthPrincipal = Depends(require_platform_admin),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    if (
        not payload.code
        or not payload.name
        or payload.monthly_price_inr is None
        or payload.max_students is None
    ):
        raise AppError(
            status_code=422,
            title="Incomplete Plan",
            detail="code, name, monthly_price_inr and max_students are required.",
        )
    dup = (
        await session.execute(select(Plan).where(Plan.code == payload.code))
    ).scalar_one_or_none()
    if dup is not None:
        raise AppError(status_code=409, title="Plan Exists", detail="This plan code is taken.")
    plan = Plan(
        code=payload.code,
        name=payload.name,
        monthly_price_inr=payload.monthly_price_inr,
        max_students=payload.max_students,
        features=_validate_features(payload.features or []),
        is_active=True if payload.is_active is None else payload.is_active,
        sort_order=99,
    )
    session.add(plan)
    await session.flush()
    return _plan_dict(plan)


@platform_router.patch("/plans/{plan_id}")
async def update_plan(
    plan_id: uuid.UUID,
    payload: PlanPayload,
    _p: AuthPrincipal = Depends(require_platform_admin),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    plan = await session.get(Plan, plan_id)
    if plan is None:
        raise AppError(status_code=404, title="Plan Not Found", detail="No such plan.")
    if payload.name is not None:
        plan.name = payload.name
    if payload.monthly_price_inr is not None:
        plan.monthly_price_inr = payload.monthly_price_inr
    if payload.max_students is not None:
        plan.max_students = payload.max_students
    if payload.features is not None:
        plan.features = _validate_features(payload.features)
    if payload.is_active is not None:
        plan.is_active = payload.is_active
    await session.flush()
    # entitlement caches of every school on this plan expire within a minute on their own
    return _plan_dict(plan)


async def _school_rows(session: AsyncSession) -> list[dict[str, Any]]:
    schools = (await session.execute(select(School).order_by(School.created_at))).scalars().all()
    subs = {
        s.school_id: (s, p)
        for s, p in (
            await session.execute(
                select(Subscription, Plan).join(Plan, Plan.id == Subscription.plan_id)
            )
        ).all()
    }
    counts = dict(
        (
            await session.execute(
                select(Student.school_id, func.count())
                .where(Student.status == "active")
                .group_by(Student.school_id)
            )
        ).all()
    )
    now = datetime.now(UTC)
    rows: list[dict[str, Any]] = []
    for sch in schools:
        pair = subs.get(sch.id)
        row: dict[str, Any] = {
            "school_id": str(sch.id),
            "name": sch.name,
            "slug": sch.slug,
            "school_status": sch.status,
            "students": int(counts.get(sch.id, 0)),
            "has_subscription": pair is not None,
            "plan": None,
            "state": "legacy",
            "status": None,
            "period_end": None,
            "trial_ends_at": None,
            "addons": [],
            "mrr": "0.00",
            "billing_email": "",
        }
        if pair is not None:
            sub, plan = pair
            state = compute_state(
                sub.status, sub.trial_ends_at, sub.period_end, sub.grace_days, now
            )
            billable = state in ("active", "grace")
            row.update(
                plan=_plan_dict(plan),
                state=state,
                status=sub.status,
                period_end=sub.period_end.isoformat() if sub.period_end else None,
                trial_ends_at=sub.trial_ends_at.isoformat() if sub.trial_ends_at else None,
                addons=list(sub.addons or []),
                mrr=_money(monthly_amount(plan.monthly_price_inr, list(sub.addons or [])))
                if billable
                else "0.00",
                billing_email=sub.billing_email,
            )
        rows.append(row)
    return rows


@platform_router.get("/schools")
async def billing_schools(
    _p: AuthPrincipal = Depends(require_platform_admin),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    return {"schools": await _school_rows(session)}


@platform_router.get("/overview")
async def billing_overview(
    _p: AuthPrincipal = Depends(require_platform_admin),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    rows = await _school_rows(session)
    by_state: dict[str, int] = {}
    for r in rows:
        by_state[r["state"]] = by_state.get(r["state"], 0) + 1
    mrr = sum(Decimal(r["mrr"]) for r in rows)
    today = date.today()
    soon = today + timedelta(days=14)
    renewals = [
        {"school": r["name"], "period_end": r["period_end"]}
        for r in rows
        if r["period_end"] and today <= date.fromisoformat(r["period_end"]) <= soon
    ]
    attention = [
        {"school": r["name"], "state": r["state"], "period_end": r["period_end"]}
        for r in rows
        if r["state"] in ("grace", "read_only", "suspended")
    ]
    pending_total = (
        await session.execute(
            select(func.coalesce(func.sum(BillingInvoice.total), 0)).where(
                BillingInvoice.status == "pending"
            )
        )
    ).scalar_one()
    return {
        "total_schools": len(rows),
        "by_state": by_state,
        "mrr": _money(mrr),
        "arr": _money(mrr * 12),
        "pending_invoices_total": _money(pending_total),
        "renewals_next_14_days": renewals,
        "needs_attention": attention,
    }


@platform_router.put("/schools/{school_id}/subscription")
async def set_subscription(
    school_id: uuid.UUID,
    payload: SubscriptionPayload,
    request: Request,
    principal: AuthPrincipal = Depends(require_platform_admin),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    school = await session.get(School, school_id)
    if school is None:
        raise AppError(status_code=404, title="School Not Found", detail="No such school.")
    plan: Plan | None = None
    if payload.plan_code is not None:
        plan = (
            await session.execute(select(Plan).where(Plan.code == payload.plan_code))
        ).scalar_one_or_none()
        if plan is None:
            raise AppError(status_code=422, title="Unknown Plan", detail="No such plan code.")
    sub = (
        await session.execute(select(Subscription).where(Subscription.school_id == school_id))
    ).scalar_one_or_none()
    if sub is None:
        if plan is None:
            raise AppError(
                status_code=422,
                title="Plan Required",
                detail="Choose a plan to create the school's first subscription.",
            )
        sub = Subscription(school_id=school_id, plan_id=plan.id, status="trial")
        session.add(sub)
    before = {"plan_id": str(sub.plan_id), "status": sub.status}
    now = datetime.now(UTC)
    if plan is not None:
        sub.plan_id = plan.id
    if payload.addons is not None:
        bad = [a for a in payload.addons if a not in ADDON_PRICES]
        if bad:
            raise AppError(
                status_code=422,
                title="Unknown Add-on",
                detail=f"Valid add-ons: {', '.join(ADDON_PRICES)}.",
            )
        sub.addons = sorted(set(payload.addons))
    if payload.trial_days is not None:
        sub.trial_ends_at = now + timedelta(days=payload.trial_days)
        if payload.status is None:
            sub.status = "trial"
    if payload.extend_months is not None:
        base = max(sub.period_end or date.today(), date.today())
        sub.period_start = sub.period_start or date.today()
        sub.period_end = add_months(base, payload.extend_months)
        if payload.status is None:
            sub.status = "active"
    if payload.period_end is not None:
        sub.period_end = payload.period_end
    if payload.status is not None:
        sub.status = payload.status
    if payload.grace_days is not None:
        sub.grace_days = payload.grace_days
    if payload.billing_email is not None:
        sub.billing_email = payload.billing_email.strip()
    if payload.gstin is not None:
        sub.gstin = payload.gstin.strip().upper()
    if payload.notes is not None:
        sub.notes = payload.notes
    await session.flush()
    await invalidate_entitlements(school_id)
    await record_audit_event(
        session,
        actor=principal.user,
        action="platform.subscription.update",
        resource_type="subscription",
        resource_id=sub.id,
        school_id=school_id,
        before_state=before,
        after_state={"plan_id": str(sub.plan_id), "status": sub.status},
        request=request,
    )
    return {"ok": True, "status": sub.status, "period_end": sub.period_end}


async def _next_invoice_no(session: AsyncSession) -> str:
    year = date.today().year
    n = (
        await session.execute(
            select(func.count())
            .select_from(BillingInvoice)
            .where(BillingInvoice.invoice_no.like(f"INV-{year}-%"))
        )
    ).scalar_one()
    return f"INV-{year}-{int(n) + 1:05d}"


@platform_router.get("/schools/{school_id}/invoices")
async def school_invoices(
    school_id: uuid.UUID,
    _p: AuthPrincipal = Depends(require_platform_admin),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    rows = (
        (
            await session.execute(
                select(BillingInvoice)
                .where(BillingInvoice.school_id == school_id)
                .order_by(BillingInvoice.created_at.desc())
            )
        )
        .scalars()
        .all()
    )
    return {"invoices": [_invoice_dict(i) for i in rows]}


@platform_router.post("/schools/{school_id}/invoices", status_code=status.HTTP_201_CREATED)
async def create_invoice(
    school_id: uuid.UUID,
    payload: InvoicePayload,
    principal: AuthPrincipal = Depends(require_platform_admin),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    sub_row = (
        await session.execute(
            select(Subscription, Plan)
            .join(Plan, Plan.id == Subscription.plan_id)
            .where(Subscription.school_id == school_id)
        )
    ).first()
    if sub_row is None:
        raise AppError(
            status_code=409,
            title="No Subscription",
            detail="Assign a plan to this school before invoicing.",
        )
    sub, plan = sub_row
    amount = payload.amount
    if amount is None:
        amount = monthly_amount(plan.monthly_price_inr, list(sub.addons or [])) * payload.months
    start = max(sub.period_end or date.today(), date.today())
    end = add_months(start, payload.months)
    gst = (amount * payload.gst_rate / Decimal(100)).quantize(Decimal("0.01"), ROUND_HALF_UP)
    inv = BillingInvoice(
        school_id=school_id,
        invoice_no=await _next_invoice_no(session),
        description=payload.description,
        period_start=start,
        period_end=end,
        amount=amount,
        gst_rate=payload.gst_rate,
        gst_amount=gst,
        total=amount + gst,
        status="pending",
        due_date=date.today() + timedelta(days=payload.due_in_days),
    )
    session.add(inv)
    await session.flush()
    return _invoice_dict(inv)


@platform_router.post("/invoices/{invoice_id}/mark-paid")
async def mark_invoice_paid(
    invoice_id: uuid.UUID,
    payload: MarkPaidPayload,
    request: Request,
    principal: AuthPrincipal = Depends(require_platform_admin),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    inv = await session.get(BillingInvoice, invoice_id)
    if inv is None:
        raise AppError(status_code=404, title="Invoice Not Found", detail="No such invoice.")
    if inv.status != "pending":
        raise AppError(status_code=409, title="Not Payable", detail=f"Invoice is {inv.status}.")
    inv.status = "paid"
    inv.paid_at = datetime.now(UTC)
    inv.payment_method = payload.method
    inv.payment_reference = payload.reference
    sub = (
        await session.execute(select(Subscription).where(Subscription.school_id == inv.school_id))
    ).scalar_one_or_none()
    if sub is not None and inv.period_end is not None:
        sub.period_start = sub.period_start or inv.period_start
        sub.period_end = max(sub.period_end or inv.period_end, inv.period_end)
        sub.status = "active"
    await session.flush()
    await invalidate_entitlements(inv.school_id)
    await record_audit_event(
        session,
        actor=principal.user,
        action="platform.billing.invoice_paid",
        resource_type="billing_invoice",
        resource_id=inv.id,
        school_id=inv.school_id,
        after_state={"invoice_no": inv.invoice_no, "total": str(inv.total)},
        request=request,
    )
    return _invoice_dict(inv)


@platform_router.post("/invoices/{invoice_id}/void")
async def void_invoice(
    invoice_id: uuid.UUID,
    _p: AuthPrincipal = Depends(require_platform_admin),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    inv = await session.get(BillingInvoice, invoice_id)
    if inv is None:
        raise AppError(status_code=404, title="Invoice Not Found", detail="No such invoice.")
    if inv.status != "pending":
        raise AppError(status_code=409, title="Not Voidable", detail=f"Invoice is {inv.status}.")
    inv.status = "void"
    await session.flush()
    return _invoice_dict(inv)
