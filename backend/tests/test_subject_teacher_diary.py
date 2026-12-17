"""Unit tests for Register #2: Subject Teacher Diary models and helpers."""

from __future__ import annotations

from app.modules.register.models import SUBJECT_DIARY_PAGE_TYPES
from app.modules.register.subject_diary_service import (
    SHARED_TEACHER_PAGES,
    TOTAL_SUBJECT_DIARY_PAGES,
    _clean_person_name,
)


def test_subject_diary_eight_index_pages() -> None:
    assert len(SUBJECT_DIARY_PAGE_TYPES) == TOTAL_SUBJECT_DIARY_PAGES == 8
    assert SUBJECT_DIARY_PAGE_TYPES == (
        "timetable",
        "class_wise_syllabus",
        "notebook_book_term1",
        "notebook_book_term2",
        "class_test_term1",
        "class_test_term2",
        "result",
        "minutes_of_meeting",
    )
    assert SHARED_TEACHER_PAGES.issubset(set(SUBJECT_DIARY_PAGE_TYPES))


def test_clean_person_name_strips_undefined_and_dots() -> None:
    assert _clean_person_name("AARYAN undefined") == "AARYAN"
    assert _clean_person_name("Monika .") == "Monika"
    assert _clean_person_name("Gurpreet   Kaur") == "Gurpreet Kaur"
