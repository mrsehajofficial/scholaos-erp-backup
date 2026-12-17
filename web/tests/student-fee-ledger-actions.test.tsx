import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminReportsSection } from "@/components/admin/AdminReportsSection";
import { FeeCollectionCounter } from "@/components/admin/FeeCollectionCounter";

const apiRequestMock = vi.fn();
const openReceiptMock = vi.fn();

vi.mock("@/lib/api-client", () => ({
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
}));

vi.mock("@/lib/receipt-print", () => ({
  openLandscapeReceiptWindow: (...args: unknown[]) => openReceiptMock(...args),
}));

vi.mock("@/components/workspaces/principal-workspace", () => ({
  PrincipalWorkspace: () => <div>PrincipalWorkspaceMock</div>,
}));

describe("Student Fee Ledger per-entry Receipt, Edit, and Delete actions", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
    openReceiptMock.mockReset();
  });

  it("edits and deletes individual fee ledger entries and refreshes live totals", async () => {
    let paymentAmount = "15000.00";
    let paidAmount = "15000.00";
    let balanceAmount = "9000.00";
    let paymentDeleted = false;

    const calls: Array<{ path: string; method: string; body?: Record<string, unknown> }> = [];

    apiRequestMock.mockImplementation((path: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method !== "GET") {
        const parsed = init?.body
          ? (JSON.parse(String(init.body)) as Record<string, unknown>)
          : undefined;
        calls.push({ path, method, body: parsed });
      }

      if (path === "/finance/invoices" && method === "GET") {
        return Promise.resolve([
          {
            id: "inv-krishant",
            invoice_number: "LED-2627-0586",
            student_id: "stu-krishant",
            student_name: "Krishant",
            admission_no: "A26-85",
            issue_date: "2026-04-01",
            due_date: "2027-03-31",
            gross_amount: "24000.00",
            discount_amount: "0.00",
            misc_amount: "0.00",
            particulars: "2026-27 Annual Fee Ledger (A26-85)",
            base_particulars: "2026-27 Annual Fee Ledger (A26-85)",
            net_amount: "24000.00",
            paid_amount: paidAmount,
            balance: balanceAmount,
            status: Number(paidAmount) > 0 ? "partial" : "pending",
          },
        ]);
      }
      if (path === "/finance/payments" && method === "GET") {
        return Promise.resolve(
          paymentDeleted
            ? []
            : [
                {
                  id: "pmt-23",
                  invoice_id: "inv-krishant",
                  student_id: "stu-krishant",
                  receipt_number: "23",
                  invoice_number: "LED-2627-0586",
                  student_name: "Krishant",
                  amount: paymentAmount,
                  particulars: "2026-27 Annual Fee Ledger (A26-85)",
                  custom_particulars: "",
                  method: "cash",
                  status: "completed",
                  paid_at: "2026-11-25T03:34:22Z",
                },
              ],
        );
      }
      if (path.startsWith("/academics/students")) {
        return Promise.resolve([
          {
            id: "stu-krishant",
            admission_no: "A26-85",
            full_name: "Krishant",
            section_id: "sec-nep",
          },
        ]);
      }
      if (path.startsWith("/academics/classes")) {
        return Promise.resolve([{ id: "cls-nur", name: "Nursery", numeric_order: 1 }]);
      }
      if (path.startsWith("/academics/sections")) {
        return Promise.resolve([
          { id: "sec-nep", class_id: "cls-nur", class_name: "Nursery", name: "Neptune" },
        ]);
      }
      if (path === "/finance/payments/pmt-23" && method === "PATCH") {
        paymentAmount = "18000.00";
        paidAmount = "18000.00";
        balanceAmount = "6000.00";
        return Promise.resolve({ id: "pmt-23", amount: "18000.00" });
      }
      if (path === "/finance/payments/pmt-23" && method === "DELETE") {
        paymentDeleted = true;
        paidAmount = "0.00";
        balanceAmount = "24000.00";
        return Promise.resolve({ deleted: true });
      }
      return Promise.resolve([]);
    });

    render(<AdminReportsSection />);

    // Open Student Fee Ledger report card
    fireEvent.click(await screen.findByText("Student Fee Ledger"));
    expect(await screen.findByText("LED-2627-0586")).toBeInTheDocument();
    const profileBtn = screen.getByLabelText("View Profile Krishant");
    expect(profileBtn).toHaveAttribute("href", "/workspace/admin/students/stu-krishant");
    const studentNameLink = screen.getByRole("link", { name: "Krishant" });
    expect(studentNameLink).toHaveAttribute("href", "/workspace/admin/students/stu-krishant");
    expect(screen.getByLabelText("Receipt LED-2627-0586")).toBeInTheDocument();
    expect(screen.getByLabelText("Edit LED-2627-0586")).toBeInTheDocument();
    expect(screen.getByLabelText("Delete LED-2627-0586")).toBeInTheDocument();
    expect(screen.getByLabelText("Receipt 23")).toBeInTheDocument();
    expect(screen.getByLabelText("Edit 23")).toBeInTheDocument();
    expect(screen.getByLabelText("Delete 23")).toBeInTheDocument();

    // Print receipt for both fee entry and payment entry
    fireEvent.click(screen.getByLabelText("Receipt LED-2627-0586"));
    fireEvent.click(screen.getByLabelText("Receipt 23"));
    expect(openReceiptMock).toHaveBeenCalledTimes(2);
    expect(openReceiptMock.mock.calls[0]?.[0]?.receiptNumber).toBe("LED-2627-0586");
    expect(openReceiptMock.mock.calls[1]?.[0]?.receiptNumber).toBe("23");

    // Edit payment receipt 23 from ₹15,000 -> ₹18,000
    fireEvent.click(screen.getByLabelText("Edit 23"));
    fireEvent.change(screen.getByLabelText("Edit Entry Amount"), { target: { value: "18000" } });
    fireEvent.change(screen.getByLabelText("Edit Payment Mode"), { target: { value: "upi" } });
    fireEvent.click(screen.getByRole("button", { name: /Save Entry/i }));

    await waitFor(() => {
      expect(calls.some((c) => c.path === "/finance/payments/pmt-23" && c.method === "PATCH")).toBe(
        true,
      );
    });
    expect((await screen.findAllByText("₹6,000")).length).toBeGreaterThanOrEqual(1);

    // Delete payment receipt 23
    fireEvent.click(screen.getByLabelText("Delete 23"));
    fireEvent.click(await screen.findByRole("button", { name: /Confirm Delete/i }));

    await waitFor(() => {
      expect(
        calls.some((c) => c.path === "/finance/payments/pmt-23" && c.method === "DELETE"),
      ).toBe(true);
    });
    expect(screen.queryByLabelText("Edit 23")).not.toBeInTheDocument();
  });

  it("displays, filters, adds, and edits Miscellaneous Fee data in Student Fee Ledger", async () => {
    let invGross = "27000.00";
    let invNet = "27000.00";
    let invMisc = "200.00";
    let invMiscPart = "Miscellaneous / Round-off Fee";
    let pmtMisc = "200.00";

    const calls: Array<{ path: string; method: string; body?: Record<string, unknown> }> = [];

    apiRequestMock.mockImplementation((path: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method !== "GET") {
        const parsed = init?.body
          ? (JSON.parse(String(init.body)) as Record<string, unknown>)
          : undefined;
        calls.push({ path, method, body: parsed });
      }

      if (path === "/finance/invoices" && method === "GET") {
        return Promise.resolve([
          {
            id: "inv-bhavishya",
            invoice_number: "LED-2627-0014",
            student_id: "stu-bhavishya",
            student_name: "Bhavishya",
            guardian_name: "Rajesh",
            admission_no: "B205",
            issue_date: "2026-04-01",
            due_date: "2027-03-31",
            gross_amount: invGross,
            base_amount: "26800.00",
            discount_amount: "0.00",
            misc_amount: invMisc,
            particulars: `2026-27 Annual Fee Ledger (B205) + ${invMiscPart}`,
            base_particulars: "2026-27 Annual Fee Ledger (B205)",
            misc_particulars: invMiscPart,
            net_amount: invNet,
            paid_amount: "27000.00",
            balance: "0.00",
            status: "paid",
          },
          {
            id: "inv-nomisc",
            invoice_number: "LED-2627-0999",
            student_id: "stu-nomisc",
            student_name: "Aarav",
            admission_no: "A999",
            issue_date: "2026-04-01",
            due_date: "2027-03-31",
            gross_amount: "20000.00",
            discount_amount: "0.00",
            misc_amount: "0.00",
            particulars: "2026-27 Annual Fee Ledger (A999)",
            base_particulars: "2026-27 Annual Fee Ledger (A999)",
            net_amount: "20000.00",
            paid_amount: "20000.00",
            balance: "0.00",
            status: "paid",
          },
        ]);
      }
      if (path === "/finance/payments" && method === "GET") {
        return Promise.resolve([
          {
            id: "pmt-276",
            invoice_id: "inv-bhavishya",
            student_id: "stu-bhavishya",
            receipt_number: "276",
            invoice_number: "LED-2627-0014",
            student_name: "Bhavishya",
            amount: "26800.00",
            misc_amount: "0.00",
            particulars: "2026-27 Annual Fee Ledger (B205)",
            custom_particulars: "",
            method: "cash",
            status: "completed",
            paid_at: "2026-08-10T10:00:00Z",
          },
          {
            id: "pmt-misc",
            invoice_id: "inv-bhavishya",
            student_id: "stu-bhavishya",
            receipt_number: "XLSX-MISC-276",
            invoice_number: "LED-2627-0014",
            student_name: "Bhavishya",
            amount: "200.00",
            misc_amount: pmtMisc,
            particulars: "Miscellaneous / Round-off Fee (with Receipt #276)",
            custom_particulars: "Miscellaneous / Round-off Fee (with Receipt #276)",
            method: "cash",
            status: "completed",
            paid_at: "2026-08-10T10:05:00Z",
          },
        ]);
      }
      if (path.startsWith("/academics/students")) {
        return Promise.resolve([
          {
            id: "stu-bhavishya",
            admission_no: "B205",
            full_name: "Bhavishya",
            father_name: "Rajesh",
            section_id: "sec-nep",
          },
          {
            id: "stu-nomisc",
            admission_no: "A999",
            full_name: "Aarav",
            section_id: "sec-nep",
          },
        ]);
      }
      if (path.startsWith("/academics/classes")) {
        return Promise.resolve([{ id: "cls-1", name: "1st", numeric_order: 4 }]);
      }
      if (path.startsWith("/academics/sections")) {
        return Promise.resolve([
          { id: "sec-nep", class_id: "cls-1", class_name: "1st", name: "Neptune" },
        ]);
      }
      if (path === "/finance/invoices/inv-bhavishya" && method === "PATCH") {
        invMisc = "500.00";
        invGross = "27300.00";
        invNet = "27300.00";
        invMiscPart = "Annual Kit & Round-off Fee";
        return Promise.resolve({ id: "inv-bhavishya", misc_amount: "500.00" });
      }
      if (path === "/finance/payments/pmt-misc" && method === "PATCH") {
        pmtMisc = "150.00";
        return Promise.resolve({ id: "pmt-misc", misc_amount: "150.00" });
      }
      return Promise.resolve([]);
    });

    render(<AdminReportsSection />);
    fireEvent.click(await screen.findByText("Student Fee Ledger"));

    // Verify MISC CHARGE badge, Misc column header, and summary bar render
    expect(await screen.findByText("MISC CHARGE")).toBeInTheDocument();
    expect(screen.getByText("Miscellaneous Data")).toBeInTheDocument();
    expect(screen.getByText("LED-2627-0014 (MISC)")).toBeInTheDocument();

    // Receipt print includes miscFee
    fireEvent.click(screen.getByLabelText("Receipt XLSX-MISC-276"));
    expect(openReceiptMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        receiptNumber: "XLSX-MISC-276",
        miscFee: "₹200",
      }),
    );

    // Filter to Has Miscellaneous (1)
    fireEvent.change(screen.getByLabelText("Filter Miscellaneous"), {
      target: { value: "with_misc" },
    });
    const studentSelect = screen.getByLabelText("Select Ledger Student") as HTMLSelectElement;
    expect(studentSelect.options.length).toBe(2); // "Select Student..." + Bhavishya

    // Quick Edit Miscellaneous Fee button updates invoice misc_amount & particulars
    fireEvent.click(screen.getByRole("button", { name: /Edit Miscellaneous Fee/i }));
    fireEvent.change(screen.getByLabelText("Edit Entry Particulars"), {
      target: { value: "Annual Kit & Round-off Fee" },
    });
    fireEvent.change(screen.getByLabelText("Edit Entry Amount"), {
      target: { value: "500" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Entry/i }));

    await waitFor(() => {
      expect(
        calls.some(
          (c) =>
            c.path === "/finance/invoices/inv-bhavishya" &&
            c.method === "PATCH" &&
            c.body?.misc_amount === "500.00",
        ),
      ).toBe(true);
    });
    expect((await screen.findAllByText("Annual Kit & Round-off Fee")).length).toBeGreaterThanOrEqual(
      1,
    );

    // Edit payment receipt's Misc Included (₹)
    fireEvent.click(screen.getByLabelText("Edit XLSX-MISC-276"));
    fireEvent.change(screen.getByLabelText("Edit Entry Misc Amount"), {
      target: { value: "150" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save Entry/i }));

    await waitFor(() => {
      expect(
        calls.some(
          (c) =>
            c.path === "/finance/payments/pmt-misc" &&
            c.method === "PATCH" &&
            c.body?.misc_amount === "150.00",
        ),
      ).toBe(true);
    });
  });

  it("shows Open Student Ledger option after adding a payment and opens that student's ledger", async () => {
    const openedStudentIds: string[] = [];

    apiRequestMock.mockImplementation((path: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (path.startsWith("/academics/sessions")) {
        return Promise.resolve([
          {
            id: "sess-2627",
            name: "2026-27",
            start_date: "2026-04-01",
            end_date: "2027-03-31",
            is_active: true,
          },
        ]);
      }
      if (path.startsWith("/academics/sections")) {
        return Promise.resolve([
          { id: "sec-nep", class_id: "cls-1", class_name: "1st", name: "Neptune" },
        ]);
      }
      if (path.startsWith("/academics/students")) {
        return Promise.resolve([
          {
            id: "stu-other",
            admission_no: "A100",
            full_name: "Aarav",
            section_id: "sec-nep",
          },
          {
            id: "stu-target",
            admission_no: "B205",
            full_name: "Bhavishya",
            father_name: "Rajesh",
            section_id: "sec-nep",
          },
        ]);
      }
      if (path.startsWith("/academics/classes")) {
        return Promise.resolve([{ id: "cls-1", name: "1st", numeric_order: 4 }]);
      }
      if (path === "/finance/quick-collect" && method === "POST") {
        return Promise.resolve({
          receipt_number: "RCP-9001",
          invoice_number: "INV-9001",
          student_id: "stu-target",
          student_name: "Bhavishya",
          admission_no: "B205",
          session_name: "2026-27",
          description: "Tuition Installment",
          amount: "5000.00",
          misc_amount: "0.00",
          payment_method: "cash",
          cheque_no: "",
          paid_at: "2026-12-17T06:00:00Z",
          student_total_fee: "27000.00",
          student_total_paid: "27000.00",
          student_pending_balance: "0.00",
        });
      }
      if (path === "/finance/invoices" && method === "GET") {
        return Promise.resolve([
          {
            id: "inv-other",
            invoice_number: "LED-2627-0001",
            student_id: "stu-other",
            student_name: "Aarav",
            admission_no: "A100",
            due_date: "2027-03-31",
            gross_amount: "20000.00",
            discount_amount: "0.00",
            misc_amount: "0.00",
            net_amount: "20000.00",
            paid_amount: "20000.00",
            balance: "0.00",
            status: "paid",
          },
          {
            id: "inv-target",
            invoice_number: "LED-2627-0205",
            student_id: "stu-target",
            student_name: "Bhavishya",
            guardian_name: "Rajesh",
            admission_no: "B205",
            due_date: "2027-03-31",
            gross_amount: "27000.00",
            discount_amount: "0.00",
            misc_amount: "0.00",
            net_amount: "27000.00",
            paid_amount: "27000.00",
            balance: "0.00",
            status: "paid",
          },
        ]);
      }
      if (path === "/finance/payments" && method === "GET") {
        return Promise.resolve([]);
      }
      return Promise.resolve([]);
    });

    const { unmount } = render(
      <FeeCollectionCounter
        classes={[{ id: "cls-1", name: "1st", numeric_order: 4 }]}
        feeStructures={[]}
        onOpenStudentLedger={(id) => openedStudentIds.push(id)}
      />,
    );

    fireEvent.change(await screen.findByLabelText("Select Class"), {
      target: { value: "cls-1" },
    });
    fireEvent.change(await screen.findByLabelText("Select Section"), {
      target: { value: "sec-nep" },
    });
    await waitFor(() => {
      expect(
        (screen.getByLabelText("Select Student") as HTMLSelectElement).options.length,
      ).toBeGreaterThan(1);
    });
    fireEvent.change(screen.getByLabelText("Select Student"), {
      target: { value: "stu-target" },
    });

    fireEvent.click(screen.getByLabelText("Random Amount"));
    fireEvent.change(screen.getByLabelText("Amount (₹)"), { target: { value: "5000" } });
    fireEvent.click(screen.getByRole("button", { name: /Submit Payment/i }));

    // Verify both post-payment ledger buttons appear
    const openLedgerBtn = await screen.findByLabelText("Open Ledger for Bhavishya");
    expect(openLedgerBtn).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Go to Bhavishya's Ledger/i })).toBeInTheDocument();

    fireEvent.click(openLedgerBtn);
    expect(openedStudentIds).toEqual(["stu-target"]);
    unmount();

    // Render AdminReportsSection and verify it opens directly into Bhavishya's Student Fee Ledger
    render(<AdminReportsSection />);
    expect(await screen.findByText("LED-2627-0205")).toBeInTheDocument();
    expect(screen.getByLabelText("View Profile Bhavishya")).toHaveAttribute(
      "href",
      "/workspace/admin/students/stu-target",
    );
  });
});
