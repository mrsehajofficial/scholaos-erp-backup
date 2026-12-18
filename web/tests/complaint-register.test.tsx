import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ComplaintRegisterSection } from "@/components/register/ComplaintRegisterSection";

const apiRequestMock = vi.fn();

vi.mock("@/lib/api-client", () => ({
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
}));

function complaint(over: Record<string, unknown> = {}) {
  return {
    id: "c1",
    complaint_no: 1,
    complaint_date: "2026-12-10",
    student_id: "stu-1",
    student_name: "Lakshya",
    class_label: "1st - Uranus",
    admission_no: "A26-24",
    guardian_name: "Bhal Singh",
    complaint_details: "Using mobile phone in class.",
    raised_by_name: "Gurpreet Kaur",
    received_by_name: "Front desk — Mrs. Rekha",
    assigned_to_user_id: null,
    assigned_to_name: "",
    status: "pending",
    resolution: "",
    resolution_date: null,
    remarks: "",
    parent_consent_given: false,
    parent_consent_by: "",
    parent_consent_mode: "",
    parent_consent_note: "",
    closed_by_name: "",
    closed_at: null,
    reopen_count: 0,
    days_open: 8,
    can_close: false,
    can_reopen: false,
    can_add_note: true,
    ...over,
  };
}

function setup(opts: { isAdmin: boolean }) {
  const pending = complaint({ can_close: opts.isAdmin });
  const closed = complaint({
    id: "c2",
    complaint_no: 2,
    student_name: "Muskan",
    complaint_details: "Not talking politely.",
    status: "closed",
    resolution: "Now talking politely.",
    resolution_date: "2026-12-12",
    parent_consent_given: true,
    parent_consent_by: "Mother — Mrs. Devi",
    parent_consent_mode: "phone",
    closed_by_name: "Sehaj Varma",
    can_reopen: opts.isAdmin,
  });
  const calls: Array<{ path: string; body: Record<string, unknown> | null }> = [];

  apiRequestMock.mockImplementation((path: string, init?: RequestInit) => {
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : null;
    calls.push({ path, body });
    if (path.startsWith("/register/complaints/lookups")) {
      return Promise.resolve({
        students: [],
        staff: [{ user_id: "u-monika", name: "Monika", role: "teacher" }],
      });
    }
    if (path === "/register/complaints/c1/close") {
      return Promise.resolve({
        ...pending,
        status: "closed",
        events: [],
      });
    }
    if (path === "/register/complaints/c1/notes") {
      return Promise.resolve({ ...pending, events: [] });
    }
    if (path === "/register/complaints/c1") {
      return Promise.resolve({
        ...pending,
        events: [
          {
            id: "e1",
            event_type: "registered",
            actor_name: "Gurpreet Kaur",
            actor_role: "teacher",
            note: "Using mobile phone in class.",
            data: {},
            created_at: "2026-12-10T05:00:00Z",
          },
        ],
      });
    }
    if (path.startsWith("/register/complaints")) {
      return Promise.resolve({
        complaints: [pending, closed],
        summary: { total: 2, pending: 1, closed: 1, reopened: 0 },
        is_admin: opts.isAdmin,
        can_view_all: opts.isAdmin,
      });
    }
    return Promise.resolve({});
  });
  return calls;
}

describe("ComplaintRegisterSection", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
  });

  it("shows pending vs closed complaints with parent's confirmation", async () => {
    setup({ isAdmin: true });
    render(<ComplaintRegisterSection />);
    expect(await screen.findByText("Using mobile phone in class.")).toBeInTheDocument();
    expect(screen.getAllByText("Pending").length).toBeGreaterThan(0);
    // who received it is shown, with who typed it into the ERP underneath
    expect(screen.getAllByText("Front desk — Mrs. Rekha").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Entered by Gurpreet Kaur").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Closed").length).toBeGreaterThan(0);
    expect(screen.getByText("Now talking politely.")).toBeInTheDocument();
    expect(screen.getByText(/Mother — Mrs\. Devi/)).toBeInTheDocument();
  });

  it("lets the Admin close only after parent's permission is recorded", async () => {
    const calls = setup({ isAdmin: true });
    render(<ComplaintRegisterSection />);
    fireEvent.click(await screen.findByText("Using mobile phone in class."));

    fireEvent.click(await screen.findByRole("button", { name: /Close Complaint/i }));
    const confirmBtn = await screen.findByRole("button", { name: /Confirm & Close Complaint/i });
    expect(confirmBtn).toBeDisabled();

    fireEvent.change(screen.getByLabelText("Resolution"), {
      target: { value: "Student counselled." },
    });
    expect(confirmBtn).toBeDisabled(); // still needs the parent's permission

    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.change(screen.getByLabelText("Confirmed by (parent / guardian)"), {
      target: { value: "Father — Mr. Bhal Singh" },
    });
    fireEvent.change(screen.getByLabelText("How was it confirmed?"), {
      target: { value: "phone" },
    });
    expect(confirmBtn).toBeEnabled();
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      const call = calls.find((c) => c.path === "/register/complaints/c1/close");
      expect(call?.body?.parent_consent_given).toBe(true);
      expect(call?.body?.parent_consent_by).toBe("Father — Mr. Bhal Singh");
      expect(call?.body?.parent_consent_mode).toBe("phone");
    });
  });

  it("gives teachers no close or reopen controls, only follow-up notes", async () => {
    const calls = setup({ isAdmin: false });
    render(<ComplaintRegisterSection />);
    fireEvent.click(await screen.findByText("Using mobile phone in class."));

    expect(await screen.findByText("Permanent History")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Close Complaint/i })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Reopen Complaint/i })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("Follow-up note"), {
      target: { value: "Spoke to the parent." },
    });
    fireEvent.click(screen.getByRole("button", { name: /Add Note/i }));
    await waitFor(() => {
      expect(calls.some((c) => c.path === "/register/complaints/c1/notes")).toBe(true);
    });
  });

  it("registers a new complaint from the form", async () => {
    const calls = setup({ isAdmin: false });
    render(<ComplaintRegisterSection />);
    fireEvent.click(await screen.findByRole("button", { name: /Register Complaint/i }));

    fireEvent.change(screen.getByLabelText("Or type name (if not in ERP)"), {
      target: { value: "Ronit" },
    });
    fireEvent.change(screen.getByLabelText("Received By"), { target: { value: "__other" } });
    fireEvent.change(screen.getByLabelText("Name of person who received it"), {
      target: { value: "Front desk — Mrs. Rekha" },
    });
    fireEvent.change(screen.getByLabelText("Complaint Details"), {
      target: { value: "Parents say they will not continue in this school." },
    });
    fireEvent.click(screen.getByRole("button", { name: /Submit Complaint/i }));

    await waitFor(() => {
      const post = calls.find((c) => c.path === "/register/complaints" && c.body !== null);
      expect(post?.body?.student_name).toBe("Ronit");
      expect(post?.body?.received_by_name).toBe("Front desk — Mrs. Rekha");
      expect(post?.body?.complaint_details).toContain("will not continue");
    });
  });
});
