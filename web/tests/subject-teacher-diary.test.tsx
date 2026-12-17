import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SubjectTeacherDiarySection } from "@/components/register/SubjectTeacherDiarySection";

const apiRequestMock = vi.fn();

vi.mock("@/lib/api-client", () => ({
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
}));

describe("SubjectTeacherDiarySection (Register #2 — 8 Index Sections)", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
  });

  it("renders 8-item Subject Teacher Diary Index, toggles B/NB checking ticks, and computes split 58+20 Result marks", async () => {
    let savedPath = "";
    let savedBody: Record<string, unknown> | null = null;

    apiRequestMock.mockImplementation((path: string, init?: RequestInit) => {
      if (path === "/register/subject-diary/allocations") {
        return Promise.resolve({
          active_session: {
            id: "sess-26",
            name: "2026-2027",
            start_date: "2026-04-01",
            end_date: "2027-03-31",
          },
          is_inspector: false,
          allocations: [
            {
              class_subject_id: "cs-eng-1u",
              class_id: "cls-1",
              class_name: "1st",
              section_id: "sec-u",
              section_name: "Uranus",
              section_label: "1st - Uranus",
              subject_id: "sub-eng",
              subject_name: "English",
              subject_code: "ENG",
              teacher_id: "t-gk",
              teacher_name: "Gurpreet Kaur",
              is_own_subject: true,
              can_edit: true,
              student_count: 2,
              completed_pages_count: 0,
              total_pages_count: 8,
            },
          ],
        });
      }
      if (path === "/register/subject-diary/allocations/cs-eng-1u/workspace") {
        return Promise.resolve({
          active_session: {
            id: "sess-26",
            name: "2026-2027",
            start_date: "2026-04-01",
            end_date: "2027-03-31",
          },
          allocation: {
            class_subject_id: "cs-eng-1u",
            class_id: "cls-1",
            class_name: "1st",
            section_id: "sec-u",
            section_name: "Uranus",
            section_label: "1st - Uranus",
            subject_id: "sub-eng",
            subject_name: "English",
            subject_code: "ENG",
            teacher_id: "t-gk",
            teacher_name: "Gurpreet Kaur",
            can_edit: true,
            is_inspector: false,
          },
          students: [
            {
              sr_no: 1,
              student_id: "stu-aarvi",
              admission_no: "A26-01",
              roll_number: 1,
              full_name: "Aarvi",
              display_name: "Aarvi",
              father_name: "Rajesh",
              phone: "9999999991",
            },
            {
              sr_no: 2,
              student_id: "stu-laksh1",
              admission_no: "5201",
              roll_number: 2,
              full_name: "Lakshya",
              display_name: "Lakshya (Bhal Singh)",
              father_name: "Bhal Singh",
              phone: "8570874501",
            },
          ],
          sheets_by_page: {},
          erp_autofill: {
            syllabus_chapters: [],
            section_timetable_by_day: {},
            teacher_timetable_by_day: {},
            assessments: [],
          },
        });
      }
      if (init?.method === "PUT" && init.body) {
        savedPath = path;
        savedBody = JSON.parse(String(init.body)) as Record<string, unknown>;
        return Promise.resolve({
          id: "sheet-saved-1",
          page_type: "result",
          sheet_key: "default",
          ...savedBody,
        });
      }
      return Promise.resolve({});
    });

    render(<SubjectTeacherDiarySection />);

    // Verify authentic 8-section Index table renders
    expect(await screen.findByText("Notebook & Book Checking Record ( Term-I )")).toBeInTheDocument();
    expect(screen.getByText("Notebook & Book Checking Record ( Term-II )")).toBeInTheDocument();
    expect(screen.getByText("Class Test ( Term-I )")).toBeInTheDocument();
    expect(screen.getByText("Class Test ( Term-II )")).toBeInTheDocument();
    expect(screen.getByText("Minutes of Meeting")).toBeInTheDocument();
    expect(screen.getByText("191–248")).toBeInTheDocument();

    // Open Section 3: Notebook & Book Checking Record ( Term-I ) and tap first B cell -> ✓
    fireEvent.click(screen.getByText("Notebook & Book Checking Record ( Term-I )"));
    expect(await screen.findByText("Lakshya (Bhal Singh)")).toBeInTheDocument();
    const emptyDots = screen.getAllByText("·");
    fireEvent.click(emptyDots[0]);
    expect(screen.getAllByText("✓").length).toBeGreaterThanOrEqual(1);

    // Switch to Section 7: Result and enter split Theory+Oral score '58+20' (max '60+20' = 80)
    fireEvent.click(screen.getByRole("button", { name: /7\. Result/i }));
    expect(await screen.findByText("TERM-I")).toBeInTheDocument();
    const scoreInputs = screen.getAllByPlaceholderText("—");
    // Column index 2 on row 1 (Aarvi) is TERM-I (ut1=0, ut2=1, term1=2)
    fireEvent.change(scoreInputs[2], { target: { value: "58+20" } });
    expect((await screen.findAllByText("=78")).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("78/80 (98%)")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Save Changes \*/i }));
    await waitFor(() => {
      expect(savedPath).toBe(
        "/register/subject-diary/allocations/cs-eng-1u/sheets/result/default",
      );
    });
    expect(savedBody).not.toBeNull();
  });
});
