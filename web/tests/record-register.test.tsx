import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { SchoolRegistersHub } from "@/components/register/SchoolRegistersHub";
import { StudentProfileRegistersCard } from "@/components/register/StudentProfileRegistersCard";
import * as registerApi from "@/lib/register-api";

const pushMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn() }),
  useParams: () => ({ role: "class-teacher" }),
  usePathname: () => "/workspace/class-teacher",
}));

vi.mock("@/lib/register-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/register-api")>();
  return {
    ...actual,
    listRegisterSections: vi.fn(),
    getSectionRegisterWorkspace: vi.fn(),
    getStudentRegisterRecords: vi.fn(),
    saveRegisterSheet: vi.fn(),
    listStudentProgressNotes: vi.fn(),
    createStudentProgressNote: vi.fn(),
  };
});

describe("ClassRecordRegisterSection teacher-friendly workflow", () => {
  it("renders 14-item Register Index, auto-fills ERP student profile, and auto-fills PTM parent name on tap", async () => {
    vi.mocked(registerApi.listRegisterSections).mockResolvedValue({
      active_session: {
        id: "sess-1",
        name: "2026-2027",
        start_date: "2026-04-01",
        end_date: "2027-03-31",
      },
      is_inspector: false,
      sections: [
        {
          section_id: "sec-neptune",
          class_id: "cls-2",
          class_name: "Class 2",
          section_name: "Neptune",
          label: "Class 2 - Neptune",
          incharge_teacher_id: "t-1",
          incharge_name: "Chanchal",
          student_count: 1,
          can_edit: true,
          updated_pages_count: 1,
          total_pages_count: 14,
          last_updated_at: null,
        },
      ],
    });

    vi.mocked(registerApi.getSectionRegisterWorkspace).mockResolvedValue({
      section: {
        section_id: "sec-neptune",
        class_id: "cls-2",
        class_name: "Class 2",
        section_name: "Neptune",
        label: "Class 2 - Neptune",
        incharge_name: "Chanchal",
        can_edit: true,
        session_id: "sess-1",
        session_name: "2026-2027",
      },
      class_subjects: ["English", "Hindi", "Math", "E.V.S"],
      roster: [
        {
          sr_no: 1,
          student_id: "st-divyansh",
          roll_number: 1,
          admission_no: "ADM-201",
          full_name: "Divyansh",
          erp_profile: {
            dob: "2018-07-09",
            father_name: "Surjeet",
            father_phone: "98132-23754",
            mother_name: "Priyanka",
            mother_phone: "99926-43387",
            address: "Dhukra",
            house: "",
            category: "Gen",
            sibling_record: "Prince (Class 3-A)",
          },
          profile: {
            dob: "2018-07-09",
            father_name: "Surjeet",
            father_phone: "98132-23754",
            mother_name: "Priyanka",
            mother_phone: "99926-43387",
            address: "Dhukra",
            house: "",
            category: "Gen",
            sibling_record: "Prince (Class 3-A)",
          },
        },
      ],
      erp_monthly_attendance: {
        months: [
          "April",
          "May",
          "June",
          "July",
          "August",
          "September",
          "October",
          "November",
          "December",
          "January",
          "February",
          "March",
        ],
        working_days: { April: 24 },
        student_present_days: { "st-divyansh": { April: 22 } },
      },
      erp_exam_snapshots: [],
      sheets_by_page: {
        student_profile: [],
        bookset: [],
        notebook_checking: [],
        bag_checking: [],
        reading_assessment: [],
        exam_results: [],
        exam_results_term2: [],
        ldp_performance: [],
        lesson_summary: [],
        happy_calling: [],
        foundation_assessment: [],
        work_discipline: [],
        monthly_attendance: [],
        ptm_record: [],
      },
      progress_notes_summary: {},
      page_status: {
        student_profile: {
          has_saved_sheets: false,
          is_auto_populated: true,
          sheets_count: 0,
          last_updated_at: null,
        },
        bookset: {
          has_saved_sheets: false,
          is_auto_populated: false,
          sheets_count: 0,
          last_updated_at: null,
        },
        notebook_checking: {
          has_saved_sheets: false,
          is_auto_populated: false,
          sheets_count: 0,
          last_updated_at: null,
        },
        bag_checking: {
          has_saved_sheets: false,
          is_auto_populated: false,
          sheets_count: 0,
          last_updated_at: null,
        },
        reading_assessment: {
          has_saved_sheets: false,
          is_auto_populated: false,
          sheets_count: 0,
          last_updated_at: null,
        },
        exam_results: {
          has_saved_sheets: false,
          is_auto_populated: false,
          sheets_count: 0,
          last_updated_at: null,
        },
        exam_results_term2: {
          has_saved_sheets: false,
          is_auto_populated: false,
          sheets_count: 0,
          last_updated_at: null,
        },
        ldp_performance: {
          has_saved_sheets: false,
          is_auto_populated: false,
          sheets_count: 0,
          last_updated_at: null,
        },
        lesson_summary: {
          has_saved_sheets: false,
          is_auto_populated: false,
          sheets_count: 0,
          last_updated_at: null,
        },
        happy_calling: {
          has_saved_sheets: false,
          is_auto_populated: false,
          sheets_count: 0,
          last_updated_at: null,
        },
        foundation_assessment: {
          has_saved_sheets: false,
          is_auto_populated: false,
          sheets_count: 0,
          last_updated_at: null,
        },
        work_discipline: {
          has_saved_sheets: false,
          is_auto_populated: false,
          sheets_count: 0,
          last_updated_at: null,
        },
        individual_progress: {
          has_saved_sheets: false,
          is_auto_populated: false,
          sheets_count: 0,
          last_updated_at: null,
        },
        monthly_attendance: {
          has_saved_sheets: false,
          is_auto_populated: true,
          sheets_count: 0,
          last_updated_at: null,
        },
        ptm_record: {
          has_saved_sheets: false,
          is_auto_populated: false,
          sheets_count: 0,
          last_updated_at: null,
        },
      },
    });

    render(<SchoolRegistersHub />);

    await waitFor(() => {
      expect(screen.getAllByText("Record Register").length).toBeGreaterThan(0);
      expect(screen.getAllByText("Subject Teacher Diary").length).toBeGreaterThan(0);
      expect(screen.getAllByText("LDP Observation").length).toBeGreaterThan(0);
      expect(screen.getAllByText("Register Index").length).toBeGreaterThan(0);
      expect(screen.getByText(/Tap to Change Register Index/i)).toBeTruthy();
    });

    // Read-only ERP student profile details are visible as plain text (no Save Page button on Student Profile)
    await waitFor(() => {
      expect(screen.getAllByText("Surjeet").length).toBeGreaterThan(0);
    });
    expect(screen.getAllByText("Prince (Class 3-A)").length).toBeGreaterThan(0);
    expect(screen.getByText(/Read-Only \(Synced from ERP\)/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Save Page/i })).toBeNull();

    // Both Result - Term 1 and Result - Term 2 exist in the Register Index
    expect(screen.getAllByText(/Result - Term 1/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Result - Term 2/i).length).toBeGreaterThan(0);

    // Switch to Page 15: PTM Record and tap "Father" — parent name auto-fills!
    fireEvent.click(screen.getAllByRole("button", { name: /15\.?\s*PTM Record/i })[0]);
    await waitFor(() => {
      expect(screen.getAllByRole("button", { name: "Father" }).length).toBeGreaterThan(0);
    });

    fireEvent.click(screen.getAllByRole("button", { name: "Father" })[0]);
    expect(screen.getAllByDisplayValue("Surjeet").length).toBeGreaterThan(0);
  });

  it("renders standalone single register without 14-page index and navigates from Student Profile register buttons to full-page student register view", async () => {
    vi.mocked(registerApi.getStudentRegisterRecords).mockResolvedValue({
      enrolled: true,
      student: {
        student_id: "st-divyansh",
        admission_no: "ADM-201",
        full_name: "Divyansh",
        roll_number: 1,
        sr_no: 1,
        erp_profile: {
          dob: "2018-07-09",
          father_name: "Surjeet",
          father_phone: "98132-23754",
          mother_name: "Priyanka",
          mother_phone: "99926-43387",
          address: "Dhukra",
          house: "Neptune",
          category: "Gen",
          sibling_record: "",
        },
        profile: {
          dob: "2018-07-09",
          father_name: "Surjeet",
          father_phone: "98132-23754",
          mother_name: "Priyanka",
          mother_phone: "99926-43387",
          address: "Dhukra",
          house: "Neptune",
          category: "Gen",
          sibling_record: "",
        },
      },
      section: {
        section_id: "sec-neptune",
        class_id: "cls-2",
        class_name: "Class 2",
        section_name: "Neptune",
        label: "Class 2 - Neptune",
        incharge_name: "Chanchal",
        can_edit: true,
        session_id: "sess-1",
        session_name: "2026-2027",
      },
      class_subjects: ["English", "Math"],
      erp_monthly_attendance: { months: ["April"], working_days: { April: 24 }, student_days: { April: 22 } },
      erp_exam_snapshots: [],
      sheets_by_page: {
        student_profile: [],
        bookset: [],
        notebook_checking: [],
        bag_checking: [],
        reading_assessment: [],
        exam_results: [],
        exam_results_term2: [],
        ldp_performance: [],
        lesson_summary: [],
        happy_calling: [],
        foundation_assessment: [],
        work_discipline: [],
        monthly_attendance: [],
        ptm_record: [],
      },
      progress_notes: [],
      register_summaries: {
        student_profile: { has_data: true, badge: "Saved", summary: "Father: Surjeet", entries_count: 1 },
        bookset: { has_data: false, badge: "No Entry", summary: "No record", entries_count: 0 },
        notebook_checking: { has_data: false, badge: "No Entry", summary: "No record", entries_count: 0 },
        bag_checking: { has_data: true, badge: "1 sheet(s)", summary: "2026-04-29: 12 ✓ OK", entries_count: 1 },
        reading_assessment: { has_data: false, badge: "No Entry", summary: "No record", entries_count: 0 },
        exam_results: { has_data: false, badge: "No Entry", summary: "No record", entries_count: 0 },
        exam_results_term2: { has_data: true, badge: "1 exam(s)", summary: "Term-2 (SA-2): 93/100 (93.0%)", entries_count: 1 },
        ldp_performance: { has_data: false, badge: "No Entry", summary: "No record", entries_count: 0 },
        lesson_summary: { has_data: false, badge: "No Entry", summary: "No record", entries_count: 0 },
        happy_calling: { has_data: false, badge: "No Entry", summary: "No record", entries_count: 0 },
        foundation_assessment: { has_data: false, badge: "No Entry", summary: "No record", entries_count: 0 },
        work_discipline: { has_data: false, badge: "No Entry", summary: "No record", entries_count: 0 },
        individual_progress: { has_data: false, badge: "0 notes", summary: "No record", entries_count: 0 },
        monthly_attendance: { has_data: true, badge: "Active", summary: "22 / 24 working days", entries_count: 1 },
        ptm_record: { has_data: true, badge: "1 PTM(s)", summary: "Father (Surjeet) — सब बहुत अच्छा", entries_count: 1 },
      },
    });

    render(<StudentProfileRegistersCard studentId="st-divyansh" routeSlug="class-teacher" />);

    await waitFor(() => {
      expect(screen.getByText(/2026-04-29: 12 ✓ OK/)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /Open Bag Checking/i }));
    expect(pushMock).toHaveBeenCalledWith(
      "/workspace/class-teacher/students/st-divyansh/registers/bag_checking",
    );
  });
});
