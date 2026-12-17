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
async def test_student_fee_ledger_misc_tracking_and_editing(
    client: AsyncClient, seeded_tenants: dict[str, str]
) -> None:
    sa = await _login(client, "superadmin@scholaos.edu", "SuperPass#2026!")
    r = await client.post(
        "/api/v1/platform/schools",
        headers=_h(sa),
        json={
            "name": "Misc Ledger School",
            "slug": "misc-ledger-school",
            "code": "MLS01",
            "initial_admin": {
                "full_name": "Misc Admin",
                "email": "admin@mls.edu",
                "password": "Pass!12345",
            },
        },
    )
    assert r.status_code == 201, r.text
    adm = await _login(client, "admin@mls.edu", "Pass!12345", "misc-ledger-school")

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
            json={
                "admission_no": "B205",
                "full_name": "Bhavishya",
                "admission_date": "2026-04-01",
            },
        )
    ).json()

    # 1. Quick-collect with miscellaneous round-off amount
    qc = await client.post(
        "/api/v1/finance/quick-collect",
        headers=_h(adm),
        json={
            "student_id": st["id"],
            "academic_session_id": sess["id"],
            "fee_type": "random",
            "amount": "26800.00",
            "misc_amount": "200.00",
            "description": "Annual Fee Installment",
            "payment_method": "cash",
        },
    )
    assert qc.status_code == 201, qc.text
    qc_body = qc.json()
    assert qc_body["amount"] == "27000.00"
    assert qc_body["misc_amount"] == "200.00"

    # 2. Verify /finance/invoices, /finance/payments, /finance/students/{id}/invoices, & 360 profile
    invs = (await client.get("/api/v1/finance/invoices", headers=_h(adm))).json()
    assert len(invs) == 1
    inv_id = invs[0]["id"]
    assert invs[0]["gross_amount"] == "27000.00"
    assert invs[0]["base_amount"] == "26800.00"
    assert invs[0]["misc_amount"] == "200.00"

    pays = (await client.get("/api/v1/finance/payments", headers=_h(adm))).json()
    assert len(pays) == 1
    pmt_id = pays[0]["id"]
    assert pays[0]["amount"] == "27000.00"
    assert pays[0]["misc_amount"] == "200.00"

    st_invs = (
        await client.get(f"/api/v1/finance/students/{st['id']}/invoices", headers=_h(adm))
    ).json()
    assert st_invs[0]["misc_amount"] == "200.00"
    assert st_invs[0]["base_amount"] == "26800.00"

    prof = (
        await client.get(f"/api/v1/academics/students/{st['id']}/profile", headers=_h(adm))
    ).json()
    assert prof["finance_summary"]["total_misc"] == "200.00"
    assert prof["invoices"][0]["misc_amount"] == "200.00"

    # 3. Edit invoice miscellaneous fee and payment miscellaneous amount
    upd_inv = await client.patch(
        f"/api/v1/finance/invoices/{inv_id}",
        headers=_h(adm),
        json={"misc_amount": "500.00", "misc_particulars": "Annual Kit & Round-off"},
    )
    assert upd_inv.status_code == 200, upd_inv.text
    assert upd_inv.json()["misc_amount"] == "500.00"
    assert upd_inv.json()["subtotal"] == "27300.00"

    upd_pmt = await client.patch(
        f"/api/v1/finance/payments/{pmt_id}",
        headers=_h(adm),
        json={"misc_amount": "500.00"},
    )
    assert upd_pmt.status_code == 200, upd_pmt.text
    assert upd_pmt.json()["misc_amount"] == "500.00"

    # Reject misc_amount > payment amount
    bad_pmt = await client.patch(
        f"/api/v1/finance/payments/{pmt_id}",
        headers=_h(adm),
        json={"misc_amount": "50000.00"},
    )
    assert bad_pmt.status_code == 422

    # 4. Double-entry financial reconciliation remains 100% balanced
    rec = (await client.get("/api/v1/finance/reconciliation", headers=_h(adm))).json()
    assert rec["ledger_balanced"] is True
