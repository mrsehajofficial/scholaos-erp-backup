from __future__ import annotations

import ipaddress
import uuid
from datetime import UTC, datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

PRIVILEGED_ROLES = frozenset(
    {
        "super_admin",
        "school_admin",
        "principal",
        "vice_principal",
        "accountant",
        "exam_controller",
    }
)


def compute_next_daily_refresh(
    now_utc: datetime,
    *,
    timezone_name: str = "Asia/Kolkata",
    session_id: uuid.UUID | None = None,
    jitter_max_minutes: int = 15,
) -> datetime:
    """Compute the next server-side midnight refresh timestamp with deterministic stagger."""
    try:
        tz = ZoneInfo(timezone_name)
    except Exception:
        tz = ZoneInfo("Asia/Kolkata")

    local_now = now_utc.astimezone(tz)
    next_day = local_now.date() + timedelta(days=1)
    next_midnight_local = datetime.combine(next_day, time.min, tzinfo=tz)
    jitter_seconds = 0
    if session_id is not None and jitter_max_minutes > 0:
        jitter_seconds = session_id.int % (jitter_max_minutes * 60)
    return (next_midnight_local + timedelta(seconds=jitter_seconds)).astimezone(UTC)


def is_ip_allowed_for_admin(ip_str: str | None, allowed_cidrs: list[str] | None) -> bool:
    """Check whether an IP falls within configured admin CIDR allowlists."""
    if not allowed_cidrs:
        return True
    if not ip_str or ip_str == "unknown":
        return False
    try:
        addr = ipaddress.ip_address(ip_str)
    except ValueError:
        return False

    for cidr in allowed_cidrs:
        try:
            if addr in ipaddress.ip_network(str(cidr).strip(), strict=False):
                return True
        except ValueError:
            continue
    return False


def evaluate_ip_change(
    *,
    origin_ip: str | None,
    current_ip: str | None,
    policy: dict[str, Any],
    is_privileged: bool,
) -> tuple[str, list[str], bool]:
    """Evaluate IP change risk and return (risk_level, risk_flags, should_revoke)."""
    if not origin_ip or not current_ip or origin_ip == "unknown" or current_ip == "unknown":
        return "low", [], False
    if origin_ip == current_ip:
        return "low", [], False

    flags = ["ip_changed"]
    action = str(policy.get("ip_change_action", "require_reauth"))
    if action == "require_reauth":
        return "high", flags, True
    if action == "require_reauth_privileged" and is_privileged:
        return "high", flags, True
    if is_privileged:
        return "elevated", flags, False
    return "elevated", flags, False


def should_enforce_daily_relogin(
    *,
    next_daily_refresh_at: datetime | None,
    now_utc: datetime,
    policy: dict[str, Any],
) -> bool:
    """Return True when daily security re-login is enabled and grace window has elapsed."""
    if not policy.get("force_daily_relogin", False):
        return False
    if next_daily_refresh_at is None:
        return False
    grace_minutes = int(policy.get("daily_refresh_grace_minutes", 15))
    return now_utc >= (next_daily_refresh_at + timedelta(minutes=grace_minutes))
