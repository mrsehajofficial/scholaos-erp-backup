from __future__ import annotations

import io
from typing import Any

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Image, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle


def _render_history_chart_png(history: list[dict[str, Any]]) -> bytes | None:
    """Render an actual historical performance line chart PNG for embedding in the PDF."""
    points = [h for h in history if h.get("normalized_pct") is not None]
    if not points:
        return None

    labels = [f"{p['subject'][:6]}\n{p['date'][5:]}" for p in points]
    values = [float(p["normalized_pct"]) for p in points]

    fig, ax = plt.subplots(figsize=(6.4, 2.3), dpi=150)
    ax.plot(range(len(values)), values, marker="o", linewidth=2.2, color="#4F46E5")
    ax.fill_between(range(len(values)), values, alpha=0.12, color="#4F46E5")
    ax.set_ylim(0, 105)
    ax.set_ylabel("Normalized %", fontsize=8)
    ax.set_title("Historical Academic Performance Trajectory", fontsize=9.5, fontweight="bold")
    ax.set_xticks(range(len(labels)))
    ax.set_xticklabels(labels, fontsize=7)
    ax.grid(axis="y", linestyle="--", alpha=0.4)
    fig.tight_layout()

    buf = io.BytesIO()
    fig.savefig(buf, format="png")
    plt.close(fig)
    buf.seek(0)
    return buf.getvalue()


def generate_report_card_pdf(
    *,
    school_name: str,
    student_name: str,
    admission_no: str,
    section_label: str,
    intel: dict[str, Any],
    teacher_remarks: str = "",
) -> bytes:
    """Generate a printable PDF report card with embedded historical performance chart."""
    buffer = io.BytesIO()
    doc = SimpleDocTemplate(buffer, pagesize=A4, topMargin=16 * mm, bottomMargin=16 * mm)
    styles = getSampleStyleSheet()
    elements: list[Any] = []

    elements.append(Paragraph(f"<b>{school_name}</b>", styles["Title"]))
    elements.append(Paragraph("Official Student Academic Report Card", styles["Heading3"]))
    elements.append(Spacer(1, 6))

    meta_table = Table(
        [
            ["Student Name", student_name, "Admission No", admission_no],
            [
                "Class & Section",
                section_label,
                "Attendance",
                f"{intel.get('attendance_percentage') or 'N/A'}%",
            ],
            [
                "Overall %",
                f"{intel.get('overall_percentage') or 'N/A'}%",
                "Difficulty-Adjusted %",
                f"{intel.get('difficulty_adjusted_percentage') or 'N/A'}%",
            ],
        ],
        colWidths=[35 * mm, 55 * mm, 38 * mm, 45 * mm],
    )
    meta_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (0, -1), colors.HexColor("#F1F5F9")),
                ("BACKGROUND", (2, 0), (2, -1), colors.HexColor("#F1F5F9")),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
                ("FONTSIZE", (0, 0), (-1, -1), 9),
                ("PADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    elements.append(meta_table)
    elements.append(Spacer(1, 10))

    # Assessment marks table
    rows = [["Assessment", "Subject", "Date", "Obtained / Max", "Normalized %"]]
    for item in intel.get("history", []):
        obtained = (
            f"{item['marks_obtained']} / {item['max_marks']}"
            if item["marks_obtained"] is not None
            else f"{item['status'].upper()} / {item['max_marks']}"
        )
        norm = f"{item['normalized_pct']}%" if item["normalized_pct"] is not None else "Excluded"
        rows.append([item["name"], item["subject"], item["date"], obtained, norm])

    marks_table = Table(rows, colWidths=[48 * mm, 35 * mm, 26 * mm, 34 * mm, 30 * mm])
    marks_table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1E293B")),
                ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#CBD5E1")),
                ("FONTSIZE", (0, 0), (-1, -1), 8.5),
                ("PADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    elements.append(marks_table)
    elements.append(Spacer(1, 12))

    # Embedded historical performance graph
    chart_png = _render_history_chart_png(intel.get("history", []))
    if chart_png is not None:
        img = Image(io.BytesIO(chart_png), width=170 * mm, height=62 * mm)
        elements.append(img)
        elements.append(Spacer(1, 10))

    elements.append(
        Paragraph(f"<b>Summary:</b> {intel.get('calculation_explanation', '')}", styles["Normal"])
    )
    if teacher_remarks:
        elements.append(Spacer(1, 6))
        elements.append(Paragraph(f"<b>Teacher Remarks:</b> {teacher_remarks}", styles["Normal"]))
    elements.append(Spacer(1, 18))
    elements.append(
        Paragraph(
            "Class Teacher Signature: ______________    Principal Signature: ______________",
            styles["Normal"],
        )
    )

    doc.build(elements)
    return buffer.getvalue()
