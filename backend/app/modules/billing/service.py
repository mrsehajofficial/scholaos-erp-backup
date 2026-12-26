"""Subscription state, feature entitlements and plan limits (enforced centrally)."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

from fastapi import Request, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.exceptions import AppError
from app.core.redis import get_redis
from app.modules.billing.models import Plan, Subscription

# Features that can be switched on/off per plan or add-on. Everything else is "core".
FEATURES: dict[str, str] = {
    "registers": "Registers (Record, Subject Diary, LDP, Complaints)",
    "syllabus": "Syllabus tracking",
    "homework": "Daily homework & WhatsApp",
    "excel_sync": "Excel fee-record sync",
    "transport": "Transport management",
    "ai_assistant": "AI assistant",
}

# Monthly add-on prices in INR (sold on top of a plan).
ADDON_PRICES: dict[str, int] = {"ai_assistant": 999, "transport": 499}

# URL prefix -> feature required. Checked centrally for every authenticated request.
FEATURE_RULES: tuple[tuple[str, str], ...] = (
    ("/register", "registers"),
    ("/ai", "ai_assistant"),
    ("/academics/syllabus", "syllabus"),
    ("/academics/homework", "homework"),
    ("/finance/excel-sync", "excel_sync"),
    ("/operations/transport", "transport"),
)

SAFE_METHODS = {"GET", "HEAD", "OPTIONS"}
ALWAYS_ALLOWED = ("/auth", "/billing", "/school/export")
CACHE_TTL_SECONDS = 60
OVER_LIMIT_FACTOR = 1.10  # new admissions blocked only above 110% of the plan's student limit


def compute_state(
    status_: str,
    trial_ends_at: datetime | None,
    period_end: date | None,
    grace_days: int,
    now: datetime,
) -> str:
    """trial | active | grace | read_only | suspended — derived from dates, no cron needed."""
    if status_ in ("suspended", "cancelled"):
        return "suspended"
    today = now.date()
    grace = timedelta(days=max(grace_days, 0))
    if status_ == "trial":
        if trial_ends_at is None or now <= trial_ends_at:
            return "trial"
        return "grace" if now <= trial_ends_at + grace else "read_only"
    end = period_end or today
    if status_ == "past_due":
        return "grace" if today <= end + grace else "read_only"
    if today <= end:
        return "active"
    return "grace" if today <= end + grace else "read_only"


def entitlement_features(state: str, plan_features: list[str], addons: list[str]) -> list[str]:
    if state == "suspended":
        return []
    if state == "trial":
        return sorted(FEATURES)  # a trial shows the whole product
    return sorted(set(plan_features) | set(addons))


def _cache_key(school_id: uuid.UUID) -> str:
    return f"billing:ent:{school_id}"


async def invalidate_entitlements(school_id: uuid.UUID) -> None:
    await get_redis().delete(_cache_key(school_id))


async def load_entitlements(session: AsyncSession, school_id: uuid.UUID) -> dict[str, Any] | None:
    """Cached summary for one school; None means no subscription (legacy school: full access)."""
    redis = get_redis()
    cached = await redis.get(_cache_key(school_id))
    if cached is not None:
        raw = cached.decode() if isinstance(cached, bytes) else str(cached)
        return None if raw == "none" else json.loads(raw)

    row = (
        await session.execute(
            select(Subscription, Plan)
            .join(Plan, Plan.id == Subscription.plan_id)
            .where(Subscription.school_id == school_id)
        )
    ).first()
    if row is None:
        await redis.set(_cache_key(school_id), "none", ex=CACHE_TTL_SECONDS)
        return None
    sub, plan = row
    state = compute_state(
        sub.status, sub.trial_ends_at, sub.period_end, sub.grace_days, datetime.now(UTC)
    )
    data = {
        "state": state,
        "status": sub.status,
        "plan_code": plan.code,
        "plan_name": plan.name,
        "max_students": plan.max_students,
        "features": entitlement_features(state, list(plan.features or []), list(sub.addons or [])),
    }
    await redis.set(_cache_key(school_id), json.dumps(data), ex=CACHE_TTL_SECONDS)
    return data


def _payment_required(title: str, detail: str, code: str) -> AppError:
    return AppError(
        status_code=status.HTTP_402_PAYMENT_REQUIRED,
        title=title,
        detail=detail,
        error_type=f"https://scholaos.dev/errors/{code}",
    )


async def enforce_subscription(
    session: AsyncSession, request: Request, school_id: uuid.UUID
) -> None:
    """Block suspended schools, make expired ones read-only and gate paid features."""
    ent = await load_entitlements(session, school_id)
    if ent is None:
        return
    prefix = get_settings().api_v1_prefix
    path = request.url.path
    rel = path[len(prefix) :] if path.startswith(prefix) else path
    if rel.startswith(ALWAYS_ALLOWED):
        return

    state = ent["state"]
    if state == "suspended":
        raise _payment_required(
            "Subscription Suspended",
            "This school's subscription is suspended. Please contact School OS billing to resume.",
            "subscription-suspended",
        )
    if state == "read_only" and request.method not in SAFE_METHODS:
        raise _payment_required(
            "Subscription Expired — Read Only",
            "Your subscription has expired, so changes are disabled. You can still view and "
            "export your data. Renew to continue editing.",
            "subscription-expired",
        )
    for rule_prefix, feature in FEATURE_RULES:
        if rel.startswith(rule_prefix) and feature not in ent["features"]:
            raise _payment_required(
                "Not Included In Your Plan",
                f"{FEATURES[feature]} is not included in your {ent['plan_name']} plan. "
                "Ask your administrator to upgrade or add it.",
                "feature-not-in-plan",
            )


async def assert_student_capacity(
    session: AsyncSession, school_id: uuid.UUID, adding: int = 1
) -> None:
    """Refuse new admissions only when the school is clearly over its plan limit."""
    from app.modules.academics.models import Student

    ent = await load_entitlements(session, school_id)
    if ent is None or ent["state"] in ("trial", "suspended"):
        return
    limit = int(ent["max_students"] * OVER_LIMIT_FACTOR)
    count = (
        await session.execute(
            select(func.count())
            .select_from(Student)
            .where(Student.school_id == school_id, Student.status == "active")
        )
    ).scalar_one()
    if count + adding > limit:
        raise _payment_required(
            "Student Limit Reached",
            f"Your {ent['plan_name']} plan allows {ent['max_students']} students "
            f"(currently {count}). Please upgrade your plan to admit more students.",
            "student-limit",
        )


def monthly_amount(plan_price: Decimal | float | int, addons: list[str]) -> Decimal:
    return Decimal(str(plan_price)) + Decimal(sum(ADDON_PRICES.get(a, 0) for a in addons))


def add_months(d: date, months: int) -> date:
    month_index = d.month - 1 + months
    year = d.year + month_index // 12
    month = month_index % 12 + 1
    # last valid day of target month
    for day in (d.day, 30, 29, 28):
        try:
            return date(year, month, day)
        except ValueError:
            continue
    return date(year, month, 28)
