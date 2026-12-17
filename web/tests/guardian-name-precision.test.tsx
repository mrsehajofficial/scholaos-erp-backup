import { fireEvent, render, screen } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FeeCollectionCounter } from "@/components/admin/FeeCollectionCounter";
import { TeacherPortal } from "@/components/teacher/TeacherPortal";

const apiRequestMock = vi.fn();

vi.mock("@/lib/api-client", () => ({
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

vi.mock("@/lib/auth-context", () => ({
  useAuth: () => ({
    user: { id: "u-gk", full_name: "Gurpreet Kaur", primary_role: "teacher" },
  }),
}));

describe("Guardian Name precision across Teacher Fee Report and Admin Fee Collection", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
  });

  it("displays and searches Guardian Name in Teacher Incharge Fee Report to distinguish same-name students", async () => {
    apiRequestMock.mockImplementation((path: string) => {
      if (path === "/finance/incharge-fee-report") {
        return Promise.resolve({
          sections: [{ section_id: "sec-1u", label: "1st - Uranus" }],
          rows: [
            {
              student_id: "stu-lak1",
              admission_no: "5201",
              student_name: "Lakshya",
              guardian_name: "Bhal Singh",
              father_name: "Bhal Singh",
              section_id: "sec-1u",
              section_label: "1st - Uranus",
              total_amount: "27400.00",
              paid_amount: "0.00",
              balance: "27400.00",
            },
            {
              student_id: "stu-lak2",
              admission_no: "A26-24",
              student_name: "Lakshya",
              guardian_name: "Gajanand",
              father_name: "Gajanand",
              section_id: "sec-1u",
              section_label: "1st - Uranus",
              total_amount: "29700.00",
              paid_amount: "25000.00",
              balance: "4700.00",
            },
          ],
        });
      }
      return Promise.resolve([]);
    });

    render(<TeacherPortal activeTab="fees" onNavigate={() => {}} />);

    expect(await screen.findByText("Guardian Name")).toBeInTheDocument();
    expect(screen.getByText("Bhal Singh")).toBeInTheDocument();
    expect(screen.getByText("Gajanand")).toBeInTheDocument();

    // Filter by guardian name 'Gajanand'
    fireEvent.change(
      screen.getByPlaceholderText("Search student, guardian name, or admission no..."),
      { target: { value: "Gajanand" } },
    );
    expect(screen.queryByText("Bhal Singh")).not.toBeInTheDocument();
    expect(screen.getByText("Gajanand")).toBeInTheDocument();
    expect(screen.getByText("A26-24")).toBeInTheDocument();
  });

  it("shows Guardian Name in Admin FeeCollectionCounter Select Student dropdown", async () => {
    apiRequestMock.mockImplementation((path: string) => {
      if (path === "/academics/sessions") {
        return Promise.resolve([
          { id: "sess-1", name: "2026-2027", start_date: "2026-04-01", end_date: "2027-03-31", is_active: true },
        ]);
      }
      if (path === "/academics/sections") {
        return Promise.resolve([
          { id: "sec-1u", class_id: "cls-1", class_name: "1st", name: "Uranus", capacity: 40 },
        ]);
      }
      if (path.startsWith("/academics/students?section_id=sec-1u")) {
        return Promise.resolve([
          {
            id: "stu-lak1",
            user_id: null,
            admission_no: "5201",
            full_name: "Lakshya",
            father_name: "Bhal Singh",
            status: "active",
            section_id: "sec-1u",
            section_label: "1st - Uranus",
            roll_number: 15,
          },
          {
            id: "stu-lak2",
            user_id: null,
            admission_no: "A26-24",
            full_name: "Lakshya",
            father_name: "Gajanand",
            status: "active",
            section_id: "sec-1u",
            section_label: "1st - Uranus",
            roll_number: 16,
          },
        ]);
      }
      return Promise.resolve([]);
    });

    render(
      <FeeCollectionCounter
        classes={[{ id: "cls-1", name: "1st", numeric_order: 4 }]}
        feeStructures={[]}
      />,
    );

    fireEvent.change(await screen.findByLabelText("Select Class"), {
      target: { value: "cls-1" },
    });
    fireEvent.change(screen.getByLabelText("Select Section"), {
      target: { value: "sec-1u" },
    });

    expect(await screen.findByText("Lakshya (Bhal Singh • 5201)")).toBeInTheDocument();
    expect(screen.getByText("Lakshya (Gajanand • A26-24)")).toBeInTheDocument();
  });
});
