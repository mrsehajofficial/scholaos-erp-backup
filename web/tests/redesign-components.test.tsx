import { fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { describe, expect, it, vi } from "vitest";
import { AttendanceCalendar } from "@/components/attendance/AttendanceCalendar";
import { ExamDateCalendar } from "@/components/performance/ExamDateCalendar";

describe("Redesigned AttendanceCalendar & ExamDateCalendar", () => {
  it("applies Present=Green, Absent=Red, Leave=Yellow, Today=Blue ring without overriding status", () => {
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm = String(now.getMonth() + 1).padStart(2, "0");
    const todayIso = `${yyyy}-${mm}-${String(now.getDate()).padStart(2, "0")}`;
    const absentDay = now.getDate() === 1 ? 2 : 1;
    const absentIso = `${yyyy}-${mm}-${String(absentDay).padStart(2, "0")}`;

    render(
      <AttendanceCalendar
        records={[
          { date: todayIso, status: "present", remarks: "On time" },
          { date: absentIso, status: "absent", remarks: "Sick" },
        ]}
      />
    );

    const todayBtn = screen.getByRole("button", { name: String(now.getDate()) });
    expect(todayBtn.className).toContain("bg-emerald-600");
    expect(todayBtn.className).toContain("ring-blue-600");

    const absentBtn = screen.getByRole("button", { name: String(absentDay) });
    expect(absentBtn.className).toContain("bg-rose-600");
  });

  it("highlights only dates belonging to the selected exam category", () => {
    const onSelect = vi.fn();
    render(
      <ExamDateCalendar
        categoryLabel="Unit Test Performance"
        markedDates={["2026-12-05"]}
        selectedDate=""
        onSelectDate={onSelect}
      />
    );

    const enabledBtn = screen.getByRole("button", { name: "5" });
    expect(enabledBtn).not.toBeDisabled();
    fireEvent.click(enabledBtn);
    expect(onSelect).toHaveBeenCalledWith("2026-12-05");

    const disabledBtn = screen.getByRole("button", { name: "6" });
    expect(disabledBtn).toBeDisabled();
  });
});
