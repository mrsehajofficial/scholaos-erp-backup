from __future__ import annotations

import pytest
from httpx import AsyncClient


async def _login(
    client: AsyncClient, email: str, password: str, school_slug: str | None = None
) -> str:
    resp = await client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password, "school_slug": school_slug},
    )
    assert resp.status_code == 200, resp.text
    return str(resp.json()["access_token"])


def _h(tok: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {tok}"}


@pytest.mark.asyncio
async def test_quick_collect_monthly_random_cash_cheque(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    sa = await _login(client, "superadmin@scholaos.edu", "SuperPass#2026!")
    r = await client.post(
        "/api/v1/platform/schools",
        headers=_h(sa),
        json={
            "name": "QC School",
            "slug": "qc-school",
            "code": "QC01",
            "initial_admin": {
                "full_name": "QC Admin",
                "email": "admin@qc.edu",
                "password": "Pass!12345",
            },
        },
    )
    assert r.status_code == 201, r.text
    adm = await _login(client, "admin@qc.edu", "Pass!12345", "qc-school")

    sess = (
        await client.post(
            "/api/v1/academics/sessions",
            headers=_h(adm),
            json={
                "name": "2026-27",
                "start_date": "2026-04-01",
                "end_date": "2027-03-31",
                "is_active": True,
            },
        )
    ).json()
    st = (
        await client.post(
            "/api/v1/academics/students",
            headers=_h(adm),
            json={"admission_no": "QC-1", "full_name": "Kid One", "admission_date": "2026-04-01"},
        )
    ).json()

    base = {"student_id": st["id"], "academic_session_id": sess["id"]}

    # Monthly: 3 months x 1500 = 4500, cash
    m = await client.post(
        "/api/v1/finance/quick-collect",
        headers=_h(adm),
        json={
            **base,
            "fee_type": "monthly",
            "months": ["April", "May", "June"],
            "monthly_rate": "1500",
            "payment_method": "cash",
        },
    )
    assert m.status_code == 201, m.text
    assert m.json()["amount"] == "4500.00"
    assert "April, May, June" in m.json()["description"]

    # Cheque without number rejected
    bad = await client.post(
        "/api/v1/finance/quick-collect",
        headers=_h(adm),
        json={**base, "fee_type": "random", "amount": "700", "payment_method": "cheque"},
    )
    assert bad.status_code == 422

    # Monthly with no months rejected
    bad2 = await client.post(
        "/api/v1/finance/quick-collect",
        headers=_h(adm),
        json={**base, "fee_type": "monthly", "months": [], "monthly_rate": "1500"},
    )
    assert bad2.status_code == 422

    # Random amount by cheque, idempotent replay
    body = {
        **base,
        "fee_type": "random",
        "amount": "700.50",
        "description": "Exam Fee",
        "payment_method": "cheque",
        "cheque_no": "CHQ-001",
        "idempotency_key": "qc-test-key-1",
    }
    rnd = await client.post("/api/v1/finance/quick-collect", headers=_h(adm), json=body)
    assert rnd.status_code == 201, rnd.text
    assert rnd.json()["amount"] == "700.50"
    replay = await client.post("/api/v1/finance/quick-collect", headers=_h(adm), json=body)
    assert replay.json()["idempotent_replay"] is True

    invs = (await client.get("/api/v1/finance/invoices", headers=_h(adm))).json()
    assert len(invs) == 2
    assert all(i["status"] == "paid" and float(i["balance"]) == 0 for i in invs)
    pays = (await client.get("/api/v1/finance/payments", headers=_h(adm))).json()
    assert sorted(p["method"] for p in pays) == ["cash", "cheque"]
