import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LdpObservationRegisterSection } from "@/components/register/LdpObservationRegisterSection";

const apiRequestMock = vi.fn();

vi.mock("@/lib/api-client", () => ({
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
}));

describe("LdpObservationRegisterSection (Register #3 — Monthly Duty Roster & 15-Mark Sheet)", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
  });

  it("renders 19-duty Monthly Roster, transfers dated column to 15-mark LDP Observation sheet, auto-sums rubric scores, and picks Star Performer", async () => {
    const captured: { path: string; body: Record<string, unknown> | null } = {
      path: "",
      body: null,
    };

    apiRequestMock.mockImplementation((path: string, init?: RequestInit) => {
      if (path === "/register/ldp/sections") {
        return Promise.resolve({
          active_session: {
            id: "sess-26",
            name: "2026-2027",
            start_date: "2026-04-01",
            end_date: "2027-03-31",
          },
          is_inspector: false,
          sections: [
            {
              section_id: "sec-1u",
              class_id: "cls-1",
              class_name: "1st",
              section_name: "Uranus",
              label: "1st - Uranus",
              incharge_name: "Gurpreet Kaur",
              ldp_teacher_name: "Gurpreet Kaur",
              student_count: 3,
              duty_sheets_count: 0,
              observation_sheets_count: 0,
              can_edit: true,
            },
          ],
        });
      }
      if (path === "/register/ldp/sections/sec-1u/workspace") {
        return Promise.resolve({
          active_session: {
            id: "sess-26",
            name: "2026-2027",
            start_date: "2026-04-01",
            end_date: "2027-03-31",
          },
          section: {
            section_id: "sec-1u",
            class_id: "cls-1",
            class_name: "1st",
            section_name: "Uranus",
            label: "1st - Uranus",
            incharge_name: "Gurpreet Kaur",
            ldp_teacher_name: "Gurpreet Kaur",
            can_edit: true,
            is_inspector: false,
          },
          students: [
            {
              sr_no: 1,
              student_id: "stu-bhav",
              admission_no: "A26-01",
              roll_number: 2,
              full_name: "Bhavishya",
              display_name: "Bhavishya",
              father_name: "Rajesh",
              phone: "9999999991",
            },
            {
              sr_no: 2,
              student_id: "stu-divya",
              admission_no: "A26-02",
              roll_number: 7,
              full_name: "Divya",
              display_name: "Divya",
              father_name: "Ravi",
              phone: "9999999992",
            },
            {
              sr_no: 3,
              student_id: "stu-evva",
              admission_no: "A26-03",
              roll_number: 8,
              full_name: "Evva Hooda",
              display_name: "Evva Hooda",
              father_name: "Vinod",
              phone: "9999999993",
            },
          ],
          duty_sheets: [],
          observation_sheets: [],
        });
      }
      if (init?.method === "PUT" && init.body) {
        captured.path = path;
        captured.body = JSON.parse(String(init.body)) as Record<string, unknown>;
        return Promise.resolve({
          id: "ldp-saved-1",
          section_id: "sec-1u",
          page_type: "observation",
          sheet_key: "obs-april-may-24-4-eng",
          sheet_date: null,
          month_label: "",
          updated_at: "2026-12-17T11:25:00Z",
          ...captured.body,
        });
      }
      return Promise.resolve({});
    });

    render(<LdpObservationRegisterSection />);

    // Verify all 19 printed duties render on Monthly Roster, with Prayer/Mantras/Pledge defaulted to 'All'
    expect(await screen.findByText("Anchoring")).toBeInTheDocument();
    expect(screen.getByText("Mantras With Meaning")).toBeInTheDocument();
    expect(screen.getByText("Conversation")).toBeInTheDocument();
    expect(screen.getByText("Mastering The Concept")).toBeInTheDocument();
    expect((screen.getByLabelText("Prayer column 1") as HTMLInputElement).value).toBe("All");

    // Assign date '24/4' and students on Column 1 (Eng.)
    fireEvent.change(screen.getByLabelText("Date column 1"), { target: { value: "24/4" } });
    fireEvent.change(screen.getByLabelText("School Pledge column 1"), {
      target: { value: "Bhavishya" },
    });
    fireEvent.change(screen.getByLabelText("Conversation column 1"), {
      target: { value: "Divya, Evva Hooda" },
    });

    // Click 'Observe ->' on column 1 to transfer performers to 15-mark LDP Observation sheet
    const observeButtons = screen.getAllByRole("button", { name: /Observe/i });
    fireEvent.click(observeButtons[0]);

    expect(await screen.findByText("LDP Observation")).toBeInTheDocument();
    // Row 2 is School Pledge (since Row 1 is Anchoring) -> Bhavishya (Roll 2)
    expect((screen.getByLabelText("Row 2 Student Name") as HTMLInputElement).value).toBe(
      "Bhavishya",
    );
    expect((screen.getByLabelText("Row 2 Roll No") as HTMLInputElement).value).toBe("2");
    // Row 7 is Conversation -> Divya, Evva Hooda (paired rolls 7, 8)
    expect((screen.getByLabelText("Row 7 Student Name") as HTMLInputElement).value).toBe(
      "Divya, Evva Hooda",
    );
    expect((screen.getByLabelText("Row 7 Roll No") as HTMLInputElement).value).toBe("7, 8");

    // Enter 15-mark rubric scores on Row 7 (1.5 + 2 + 1.5 + 1.5 + 1.5 + 1 + 1 = 10)
    fireEvent.change(screen.getByLabelText("Row 7 Entry On Stage"), { target: { value: "1.5" } });
    fireEvent.change(screen.getByLabelText("Row 7 Intro"), { target: { value: "2" } });
    fireEvent.change(screen.getByLabelText("Row 7 Topical Statement"), {
      target: { value: "1.5" },
    });
    fireEvent.change(screen.getByLabelText("Row 7 Body Of Talk/Speech"), {
      target: { value: "1.5" },
    });
    fireEvent.change(screen.getByLabelText("Row 7 Stage Presence"), { target: { value: "1.5" } });
    fireEvent.change(screen.getByLabelText("Row 7 Eloquence"), { target: { value: "1" } });
    fireEvent.change(screen.getByLabelText("Row 7 Performance/Delivery"), {
      target: { value: "1" },
    });

    expect(await screen.findByText("10")).toBeInTheDocument();

    // Auto-Pick Top Star Performer
    fireEvent.click(screen.getByRole("button", { name: /Auto-Pick Top/i }));
    expect((screen.getByLabelText("Star Performer") as HTMLInputElement).value).toBe(
      "Divya, Evva Hooda",
    );

    // Save sheet
    fireEvent.click(screen.getByRole("button", { name: /Save Sheet/i }));
    await waitFor(() => {
      expect(captured.path).toContain("/register/ldp/sections/sec-1u/sheets/observation/");
    });
    expect(captured.body).not.toBeNull();
    const meta = (captured.body?.meta_json ?? {}) as Record<string, unknown>;
    expect(meta.star_performer).toBe("Divya, Evva Hooda");
    expect(meta.class_incharge).toBe("Gurpreet Kaur");
  });
});
