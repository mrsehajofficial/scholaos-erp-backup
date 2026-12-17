"""Unit tests for Register #3: LDP Observation Register service helpers & constants."""

from __future__ import annotations

from app.modules.register.ldp_register_service import (
    LDP_DUTIES_DEFAULT,
    LDP_RUBRIC_CRITERIA,
    _name_matches_student,
    _sum_observation_row_marks,
)


def test_ldp_rubric_totals_15_marks() -> None:
    assert len(LDP_RUBRIC_CRITERIA) == 7
    total_max = sum(max_m for _key, _lbl, max_m in LDP_RUBRIC_CRITERIA)
    assert total_max == 15.0


def test_ldp_default_duties_match_physical_register() -> None:
    assert len(LDP_DUTIES_DEFAULT) == 19
    assert LDP_DUTIES_DEFAULT[0] == "Anchoring"
    assert LDP_DUTIES_DEFAULT[1] == "Prayer"
    assert LDP_DUTIES_DEFAULT[9] == "Conversation"
    assert LDP_DUTIES_DEFAULT[-1] == "Mastering The Concept"


def test_sum_observation_row_marks_supports_decimals_and_caps_max() -> None:
    row = {
        "entry_on_stage": "1.5",
        "intro": "2",
        "topical_statement": "1.5",
        "body_of_talk": "1.5",
        "stage_presence": "1.5",
        "eloquence": "1",
        "delivery": "1",
    }
    assert _sum_observation_row_marks(row) == 10.0

    # Values exceeding individual column max should cap cleanly
    over_row = {
        "entry_on_stage": "5",
        "intro": "2",
        "delivery": "4",
    }
    assert _sum_observation_row_marks(over_row) == 7.0


def test_name_matches_student_handles_paired_and_disambiguated_cells() -> None:
    assert _name_matches_student("Divya, Evva", "Evva", "stu-2", "") is True
    assert _name_matches_student("Divya, Evva", "Divya", "stu-1", "") is True
    assert _name_matches_student("All", "All", "stu-1", "") is False
    assert _name_matches_student("Lakshya (Bhal Singh)", "Lakshya", "stu-3", "") is True
    assert _name_matches_student("Manvik", "Aarvi", "stu-4", "stu-4") is True
    assert _name_matches_student("Manvik", "Aarvi", "stu-4", "") is False
