"""Plans, trial/grace/read-only/suspended states, feature gating, student cap and invoices."""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta

import pytest
from httpx import AsyncClient

from app.modules.billing.service import add_months, compute_state, entitlement_features

NOW = datetime(2026, 12, 19, 12, 0, tzinfo=UTC)


def test_compute_state_matrix() -> None:
    today = NOW.date()
    ok = timedelta(days=3)
    assert compute_state("trial", NOW + ok, None, 7, NOW) == "trial"
    assert compute_state("trial", NOW - ok, None, 7, NOW) == "grace"
    assert compute_state("trial", NOW - timedelta(days=9), None, 7, NOW) == "read_only"
    assert compute_state("active", None, today + ok, 7, NOW) == "active"
    assert compute_state("active", None, today - ok, 7, NOW) == "grace"
    assert compute_state("active", None, today - timedelta(days=8), 7, NOW) == "read_only"
    assert compute_state("past_due", None, today + ok, 7, NOW) == "grace"
    assert compute_state("suspended", None, today + ok, 7, NOW) == "suspended"
    assert compute_state("cancelled", None, today + ok, 7, NOW) == "suspended"


def test_entitlements_and_month_math() -> None:
    assert "transport" in entitlement_features("trial", [], [])  # trial shows everything
    assert entitlement_features("active", ["registers"], ["transport"]) == [
        "registers",
        "transport",
    ]
    assert entitlement_features("suspended", ["registers"], []) == []
    assert add_months(date(2026, 1, 31), 1) == date(2026, 2, 28)
    assert add_months(date(2026, 11, 15), 3) == date(2027, 2, 15)


async def _login(client: AsyncClient, email: str, pw: str, slug: str | None = None):
    r = await client.post(
        "/api/v1/auth/login", json={"email": email, "password": pw, "school_slug": slug}
    )
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.mark.asyncio
async def test_subscription_states_feature_gates_cap_and_invoices(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    sa = await _login(client, "superadmin@scholaos.edu", "SuperPass#2026!")
    made = await client.post(
        "/api/v1/platform/schools",
        headers=sa,
        json={
            "name": "Billing Test School",
            "slug": "billtest",
            "code": "BILL01",
            "initial_admin": {
                "full_name": "Bill Admin",
                "email": "admin@billtest.edu",
                "password": "BillPass!2026x",
            },
        },
    )
    assert made.status_code == 201, made.text
    school_id = made.json()["id"]
    adm = await _login(client, "admin@billtest.edu", "BillPass!2026x", "billtest")
    sub_url = f"/api/v1/platform/billing/schools/{school_id}/subscription"

    # 1. New schools start on a free trial that shows the whole product
    s0 = (await client.get("/api/v1/billing/subscription", headers=adm)).json()
    assert s0["state"] == "trial" and s0["plan"]["code"] == "growth"
    assert s0["banner"]["level"] in ("info", "warning")
    assert (await client.get("/api/v1/register/complaints", headers=adm)).status_code == 200

    # 2. Starter plan: core works, paid features are refused with a clear message
    r = await client.put(sub_url, headers=sa, json={"plan_code": "starter", "extend_months": 1})
    assert r.status_code == 200, r.text
    assert (await client.get("/api/v1/academics/students", headers=adm)).status_code == 200
    gated = await client.get("/api/v1/register/complaints", headers=adm)
    assert gated.status_code == 402
    assert "not included in your Starter plan".lower() in gated.text.lower()
    assert (await client.get("/api/v1/academics/syllabus/overview", headers=adm)).status_code == 402

    # 3. An add-on unlocks just that feature
    await client.put(sub_url, headers=sa, json={"addons": ["ai_assistant"]})
    assert (await client.get("/api/v1/ai/conversations", headers=adm)).status_code == 200
    assert (await client.get("/api/v1/operations/transport/routes", headers=adm)).status_code == 402

    # 4. Growth plan includes registers
    await client.put(sub_url, headers=sa, json={"plan_code": "growth"})
    assert (await client.get("/api/v1/register/complaints", headers=adm)).status_code == 200

    # 5. Overdue: grace keeps working, then read-only, then suspended
    yesterday = (date.today() - timedelta(days=1)).isoformat()
    await client.put(sub_url, headers=sa, json={"period_end": yesterday, "grace_days": 7})
    mid = (await client.get("/api/v1/billing/subscription", headers=adm)).json()
    assert mid["state"] == "grace" and mid["banner"]["level"] == "warning"
    new_student = {
        "admission_no": "B-1",
        "full_name": "Grace Student",
        "admission_date": "2026-04-01",
    }
    assert (
        await client.post("/api/v1/academics/students", headers=adm, json=new_student)
    ).status_code == 201

    await client.put(sub_url, headers=sa, json={"grace_days": 0})
    ro = (await client.get("/api/v1/billing/subscription", headers=adm)).json()
    assert ro["state"] == "read_only" and ro["banner"]["level"] == "danger"
    assert (await client.get("/api/v1/academics/students", headers=adm)).status_code == 200
    blocked = await client.post(
        "/api/v1/academics/students",
        headers=adm,
        json={**new_student, "admission_no": "B-2", "full_name": "Blocked Student"},
    )
    assert blocked.status_code == 402 and "read only" in blocked.text.lower()

    await client.put(sub_url, headers=sa, json={"status": "suspended"})
    assert (await client.get("/api/v1/academics/students", headers=adm)).status_code == 402
    assert (
        await client.get("/api/v1/auth/me", headers=adm)
    ).status_code == 200  # can still see why
    assert (await client.get("/api/v1/billing/subscription", headers=adm)).status_code == 200

    # 6. Invoice (plan + GST), mark paid -> school is active again and period extended
    await client.put(sub_url, headers=sa, json={"status": "active", "extend_months": 1})
    inv = await client.post(
        f"/api/v1/platform/billing/schools/{school_id}/invoices", headers=sa, json={"months": 1}
    )
    assert inv.status_code == 201, inv.text
    body = inv.json()
    assert body["amount"] == "6998.00"  # Growth 5999 + AI add-on 999
    assert body["gst_amount"] == "1259.64" and body["total"] == "8257.64"
    assert body["status"] == "pending" and body["invoice_no"].startswith("INV-")

    await client.put(sub_url, headers=sa, json={"period_end": yesterday, "grace_days": 0})
    assert (await client.get("/api/v1/billing/subscription", headers=adm)).json()[
        "state"
    ] == "read_only"
    paid = await client.post(
        f"/api/v1/platform/billing/invoices/{body['id']}/mark-paid",
        headers=sa,
        json={"method": "upi", "reference": "UTR123"},
    )
    assert paid.status_code == 200 and paid.json()["status"] == "paid"
    after = (await client.get("/api/v1/billing/subscription", headers=adm)).json()
    assert after["state"] == "active"
    assert after["invoices"][0]["payment_reference"] == "UTR123"
    again = await client.post(
        f"/api/v1/platform/billing/invoices/{body['id']}/mark-paid", headers=sa, json={}
    )
    assert again.status_code == 409

    # 7. Overview shows revenue; school admins cannot touch platform billing
    ov = (await client.get("/api/v1/platform/billing/overview", headers=sa)).json()
    assert ov["by_state"].get("active", 0) >= 1 and float(ov["mrr"]) >= 6998
    assert (await client.get("/api/v1/platform/billing/overview", headers=adm)).status_code == 403
    assert (await client.put(sub_url, headers=adm, json={"status": "active"})).status_code == 403

    # 8. Student cap: a tiny plan blocks admissions beyond its limit (+10% tolerance)
    tiny_code = f"tiny_{uuid.uuid4().hex[:8]}"
    tiny = await client.post(
        "/api/v1/platform/billing/plans",
        headers=sa,
        json={"code": tiny_code, "name": "Tiny", "monthly_price_inr": "100", "max_students": 1},
    )
    assert tiny.status_code == 201, tiny.text
    await client.put(sub_url, headers=sa, json={"plan_code": tiny_code, "extend_months": 1})
    over = await client.post(
        "/api/v1/academics/students",
        headers=adm,
        json={**new_student, "admission_no": "B-3", "full_name": "Over Limit"},
    )
    assert over.status_code == 402 and "limit" in over.text.lower()


@pytest.mark.asyncio
async def test_school_without_subscription_keeps_full_access(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    """Existing (legacy) schools have no subscription row and must never be restricted."""
    principal = await _login(client, "principal@oakridge.edu", "PrincipalPass#2026!", "oakridge")
    s = (await client.get("/api/v1/billing/subscription", headers=principal)).json()
    assert s["has_subscription"] is False and s["state"] == "active"
    assert (await client.get("/api/v1/register/complaints", headers=principal)).status_code == 200
