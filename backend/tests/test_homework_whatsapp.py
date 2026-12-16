"""Unit tests for Daily Homework WhatsApp formatting, phone normalization, and cutoff alerts."""

from __future__ import annotations

from datetime import date

import pytest

from app.core.exceptions import AppError
from app.modules.academics.homework_whatsapp import (
    format_admin_missing_homework_whatsapp_message,
    format_combined_section_homework_whatsapp_message,
    format_hhmm_12h,
    format_student_homework_whatsapp_message,
    format_teacher_missing_homework_whatsapp_message,
    normalize_whatsapp_phone,
    validate_cutoff_hhmm,
)


def test_normalize_whatsapp_phone_variants() -> None:
    assert normalize_whatsapp_phone("9996613930") == "919996613930"
    assert normalize_whatsapp_phone("099966 13930") == "919996613930"
    assert normalize_whatsapp_phone("+91-98123-51611") == "919812351611"
    assert normalize_whatsapp_phone("9812351611 / 9416124144") == "919812351611"
    assert normalize_whatsapp_phone("") == ""


def test_validate_cutoff_hhmm() -> None:
    assert validate_cutoff_hhmm("14:30") == "14:30"
    assert format_hhmm_12h("14:30") == "02:30 PM"
    assert format_hhmm_12h("09:05") == "09:05 AM"
    with pytest.raises(AppError):
        validate_cutoff_hhmm("25:99")


def test_student_admin_and_teacher_whatsapp_messages() -> None:
    stu_msg = format_student_homework_whatsapp_message(
        school_name="Cosmonaut International School",
        homework_date=date(2026, 12, 16),
        class_section_label="1st - Uranus",
        subject_name="English",
        teacher_name="Gurpreet Kaur",
        title="Chapter 4 Reading & Dictation Words",
        instructions="Learn 15 new words on page 28 and write in fair notebook.",
        due_date=date(2026, 12, 17),
    )
    assert "Cosmonaut International School — Daily Homework" in stu_msg
    assert "1st - Uranus" in stu_msg
    assert "English" in stu_msg
    assert "Gurpreet Kaur" in stu_msg

    missing_sample = [
        {"subject_name": "Math", "section_label": "1st - Uranus", "teacher_name": "Gurpreet Kaur"}
    ]
    adm_msg = format_admin_missing_homework_whatsapp_message(
        school_name="Cosmonaut International School",
        target_day=date(2026, 12, 16),
        cutoff_label="02:30 PM",
        missing_items=missing_sample,
    )
    assert "Missing Homework Alert" in adm_msg
    assert "Math" in adm_msg
    assert "Gurpreet Kaur" in adm_msg
    assert "NOT sent to the students" in adm_msg

    tch_msg = format_teacher_missing_homework_whatsapp_message(
        school_name="Cosmonaut International School",
        target_day=date(2026, 12, 16),
        cutoff_label="02:30 PM",
        teacher_name="Gurpreet Kaur",
        missing_subjects=missing_sample,
    )
    assert "Dear Gurpreet Kaur" in tch_msg
    assert "you didn't send today's homework of *Math* (1st - Uranus)" in tch_msg
    assert "through the ERP" in tch_msg

    combined_msg = format_combined_section_homework_whatsapp_message(
        school_name="Cosmonaut International School",
        homework_date=date(2026, 12, 16),
        class_section_label="1st - Uranus",
        teacher_names=["Gurpreet Kaur", "Gurpreet Kaur", "Gurpreet Kaur"],
        subject_entries=[
            {
                "subject_name": "English",
                "title": "Poem 3 Reading",
                "instructions": "Read page 18 aloud.",
                "due_date": date(2026, 12, 17),
            },
            {
                "subject_name": "LDP",
                "title": "Greeting Practice",
                "instructions": "Practice 5 sentences.",
                "due_date": date(2026, 12, 17),
            },
            {
                "subject_name": "Math",
                "title": "Addition 2-Digit",
                "instructions": "Solve Ex 4.2 Q1-Q10.",
                "due_date": date(2026, 12, 17),
            },
        ],
    )
    assert "*Subjects Included:* 3" in combined_msg
    assert "*1. English* — Poem 3 Reading" in combined_msg
    assert "*2. LDP* — Greeting Practice" in combined_msg
    assert "*3. Math* — Addition 2-Digit" in combined_msg
