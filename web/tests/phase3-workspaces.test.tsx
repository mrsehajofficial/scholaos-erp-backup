import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { ParentWorkspace } from "@/components/workspaces/parent-workspace";
import { TeacherWorkspace } from "@/components/workspaces/teacher-workspace";

vi.mock("@/lib/phase3-api", () => ({
  listAcademicSessions: vi.fn().mockResolvedValue([
    { id: "sess-1", name: "2026-27", start_date: "2026-04-01", end_date: "2027-03-31", is_active: true },
  ]),
  listSections: vi.fn().mockResolvedValue([
    { id: "sec-1", class_id: "cls-1", class_name: "Grade 10", name: "A", capacity: 40 },
  ]),
  listAllocations: vi.fn().mockResolvedValue([
    {
      id: "al-1",
      academic_session_id: "sess-1",
      section_id: "sec-1",
      section_label: "Grade 10 - A",
      subject_id: "sub-1",
      subject_name: "Mathematics",
      teacher_id: "t-1",
      teacher_name: "Ananya Sharma",
      weekly_periods: 5,
    },
  ]),
  listHomework: vi.fn().mockResolvedValue([]),
  listMyOrSchoolStaffAttendance: vi.fn().mockResolvedValue([]),
  getAttendanceToday: vi.fn().mockResolvedValue({
    today: "2026-12-12",
    timezone: "Asia/Kolkata",
  }),
  getSectionRoster: vi.fn().mockResolvedValue([
    { student_id: "st-1", admission_no: "GF-001", full_name: "Aarav Verma", roll_number: 1 },
  ]),
  getClassAttendance: vi.fn().mockResolvedValue([]),
  markStudentAttendance: vi.fn().mockResolvedValue([]),
  listLinkedChildren: vi.fn().mockResolvedValue([
    {
      id: "st-1",
      user_id: null,
      admission_no: "GF-001",
      full_name: "Aarav Verma",
      status: "active",
      section_id: "sec-1",
      section_label: "Grade 10 - A",
      roll_number: 1,
    },
    {
      id: "st-2",
      user_id: null,
      admission_no: "GF-002",
      full_name: "Diya Verma",
      status: "active",
      section_id: "sec-2",
      section_label: "Grade 9 - A",
      roll_number: 2,
    },
  ]),
  getStudentAttendanceSummary: vi.fn().mockImplementation(async (studentId: string) => ({
    student_id: studentId,
    total_records: 1,
    present: studentId === "st-1" ? 1 : 0,
    absent: 0,
    late: studentId === "st-2" ? 1 : 0,
    excused: 0,
    half_day: 0,
    attendance_percentage: 100.0,
    records: [],
  })),
}));

describe("Phase 3 Distinct Role Attendance Workspaces", () => {
  it("renders TeacherWorkspace with locked current date and permanently locks after submit", async () => {
    const { container } = render(<TeacherWorkspace />);
    expect(await screen.findByText("Aarav Verma")).toBeInTheDocument();

    // No editable attendance date input exists; current date is a read-only SPAN
    expect(container.querySelector('input[aria-label="Attendance date"]')).toBeNull();
    expect(screen.getByLabelText("Current attendance date").tagName).toBe("SPAN");
    expect(await screen.findByText(/Today: 2026-12-12 \(Locked\)/i)).toBeInTheDocument();

    const saveBtn = screen.getByRole("button", { name: /Save Attendance/i });
    expect(saveBtn).toBeEnabled();

    fireEvent.click(saveBtn);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Submitted & Locked/i })).toBeDisabled();
    });
    expect(screen.getByLabelText("Attendance status for Aarav Verma")).toBeDisabled();
    expect(screen.getByLabelText("Homework status for Aarav Verma")).toBeDisabled();
  });

  it("allows ParentWorkspace to switch between linked children", async () => {
    render(<ParentWorkspace />);
    expect(await screen.findByText(/Aarav Verma \(Grade 10 - A\)/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Diya Verma \(Grade 9 - A\)/i }));
    await waitFor(() => {
      expect(screen.getByText(/Grade 9 - A • GF-002/i)).toBeInTheDocument();
    });
  });
});
