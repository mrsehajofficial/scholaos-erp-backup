"""Unit tests for Pure-AI ERP Agent SQL guardrails, RBAC scopes, and protocol parsers."""

from __future__ import annotations

import uuid

import pytest

from app.modules.ai.agent import (
    _extract_tool_calls,
    _strip_and_extract_follow_ups,
    validate_and_clean_readonly_sql,
)


def test_readonly_sql_allows_select_and_cte() -> None:
    sql = validate_and_clean_readonly_sql(
        "-- count active students\nSELECT COUNT(*) FROM students WHERE status = 'active';"
    )
    assert sql == "SELECT COUNT(*) FROM students WHERE status = 'active'"

    cte = validate_and_clean_readonly_sql(
        "WITH s AS (SELECT id FROM students) SELECT COUNT(*) FROM s;"
    )
    assert cte.startswith("WITH s AS")


@pytest.mark.parametrize(
    "bad_sql",
    [
        "DELETE FROM students",
        "UPDATE invoices SET paid_amount = 0",
        "SELECT 1; DROP TABLE students",
        "SELECT email, password_hash FROM users",
        "SELECT * FROM user_sessions",
        "SELECT token_hash FROM refresh_tokens",
        "SELECT pg_sleep(5)",
    ],
)
def test_readonly_sql_blocks_mutations_and_secrets(bad_sql: str) -> None:
    with pytest.raises(ValueError):
        validate_and_clean_readonly_sql(bad_sql)


def test_teacher_role_blocks_payroll_and_enforces_incharge_section_on_fees() -> None:
    incharge_sec = uuid.uuid4()

    with pytest.raises(ValueError, match="teachers cannot query"):
        validate_and_clean_readonly_sql(
            "SELECT * FROM salary_structures",
            is_teacher_only=True,
            teacher_incharge_section_ids={incharge_sec},
        )

    with pytest.raises(ValueError, match="not Class Incharge"):
        validate_and_clean_readonly_sql(
            "SELECT SUM(net_amount) FROM invoices",
            is_teacher_only=True,
            teacher_incharge_section_ids=set(),
        )

    with pytest.raises(ValueError, match="Teacher fee scope rule"):
        validate_and_clean_readonly_sql(
            "SELECT SUM(net_amount) FROM invoices",
            is_teacher_only=True,
            teacher_incharge_section_ids={incharge_sec},
        )

    scoped_ok = validate_and_clean_readonly_sql(
        f"SELECT SUM(i.net_amount) FROM invoices i "
        f"JOIN enrollments e ON e.student_id = i.student_id "
        f"WHERE e.status = 'active' AND e.section_id = '{incharge_sec}'",
        is_teacher_only=True,
        teacher_incharge_section_ids={incharge_sec},
    )
    assert str(incharge_sec) in scoped_ok


def test_tool_call_and_elicitation_parsers() -> None:
    raw = (
        '<tool_call>{"tool": "execute_readonly_sql", "sql": "SELECT 1"}</tool_call>\n'
        '<tool_call>{"tool": "semantic_search_erp", "query": "Darba", "limit": 5}</tool_call>'
    )
    calls = _extract_tool_calls(raw)
    assert len(calls) == 2
    assert calls[0]["tool"] == "execute_readonly_sql"
    assert calls[1]["query"] == "Darba"

    reply_with_xml = (
        "Total active students: **737**.\n\n"
        "*(Tip: Signing in to a Google Account lets you save your chat history "
        "and easily pick up conversations later.)*\n"
        '<ElicitationsGroup message="Explore more">'
        '<Elicitation label="Class Breakdown" query="Show class-wise student count"/>'
        "</ElicitationsGroup>\n"
        '<FollowUp label="Pending Fees" query="Show pending fees by class"/>'
    )
    cleaned, chips = _strip_and_extract_follow_ups(reply_with_xml)
    assert cleaned == "Total active students: **737**."
    assert "Google Account" not in cleaned
    assert chips == [
        {"label": "Class Breakdown", "query": "Show class-wise student count"},
        {"label": "Pending Fees", "query": "Show pending fees by class"},
    ]
