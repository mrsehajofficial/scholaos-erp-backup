"""Allow exam_results_term2 in class_register_sheets page_type check constraint.

Revision ID: 0023_register_result_term2
Revises: 0022_class_record_register
Create Date: 2026-12-16
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0023_register_result_term2"
down_revision: str | None = "0022_class_record_register"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.drop_constraint("ck_crs_page_type_valid", "class_register_sheets", type_="check")
    op.create_check_constraint(
        "ck_crs_page_type_valid",
        "class_register_sheets",
        "page_type IN ("
        "'student_profile', 'bookset', 'notebook_checking', 'bag_checking', "
        "'reading_assessment', 'exam_results', 'exam_results_term2', 'ldp_performance', "
        "'lesson_summary', 'happy_calling', 'foundation_assessment', 'work_discipline', "
        "'monthly_attendance', 'ptm_record'"
        ")",
    )


def downgrade() -> None:
    op.execute(
        "DELETE FROM class_register_sheets WHERE page_type = 'exam_results_term2';"
    )
    op.drop_constraint("ck_crs_page_type_valid", "class_register_sheets", type_="check")
    op.create_check_constraint(
        "ck_crs_page_type_valid",
        "class_register_sheets",
        "page_type IN ("
        "'student_profile', 'bookset', 'notebook_checking', 'bag_checking', "
        "'reading_assessment', 'exam_results', 'ldp_performance', 'lesson_summary', "
        "'happy_calling', 'foundation_assessment', 'work_discipline', "
        "'monthly_attendance', 'ptm_record'"
        ")",
    )
