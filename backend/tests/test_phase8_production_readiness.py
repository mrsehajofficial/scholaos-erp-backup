from __future__ import annotations

import pytest
from httpx import AsyncClient


@pytest.mark.asyncio
async def test_phase8_security_headers_and_openapi_contract(client: AsyncClient) -> None:
    live = await client.get("/api/v1/health/live")
    assert live.status_code == 200
    assert live.headers.get("x-content-type-options") == "nosniff"
    assert live.headers.get("x-frame-options") == "DENY"
    assert live.headers.get("referrer-policy") == "strict-origin-when-cross-origin"

    openapi = await client.get("/api/openapi.json")
    assert openapi.status_code == 200
    paths = openapi.json()["paths"]
    for prefix in [
        "/api/v1/auth/login",
        "/api/v1/platform/schools",
        "/api/v1/academics/students",
        "/api/v1/attendance/students/mark",
        "/api/v1/examinations/assessments",
        "/api/v1/analytics/students/{student_id}/overview",
        "/api/v1/report-cards/students/{student_id}/download",
        "/api/v1/finance/reconciliation",
        "/api/v1/operations/library/books",
        "/api/v1/notifications",
        "/api/v1/ai/conversations",
    ]:
        assert prefix in paths, f"Missing OpenAPI path: {prefix}"
