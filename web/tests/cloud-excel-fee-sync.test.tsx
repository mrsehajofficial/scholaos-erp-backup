import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CloudExcelFeeSyncCard } from "@/components/admin/CloudExcelFeeSyncCard";

const apiRequestMock = vi.fn();

vi.mock("@/lib/api-client", () => ({
  apiRequest: (...args: unknown[]) => apiRequestMock(...args),
}));

describe("CloudExcelFeeSyncCard drag-and-drop & student auto-fill", () => {
  beforeEach(() => {
    apiRequestMock.mockReset();
  });

  it("previews dropped .xlsx file with auto-filled fields and syncs on confirm", async () => {
    const uploadCalls: Array<{ filename: string; dry_run: boolean }> = [];

    apiRequestMock.mockImplementation((path: string, init?: RequestInit) => {
      if (path === "/finance/excel-sync/config") {
        return Promise.resolve({
          enabled: false,
          source_url: "",
          poll_interval_minutes: 5,
          last_sha256: null,
          last_checked_at: null,
          last_synced_at: null,
          last_status: null,
          last_error: null,
          last_summary: null,
        });
      }
      if (path === "/finance/excel-sync/upload" && init?.body) {
        const parsed = JSON.parse(String(init.body)) as {
          filename: string;
          dry_run: boolean;
        };
        uploadCalls.push({ filename: parsed.filename, dry_run: parsed.dry_run });
        return Promise.resolve({
          dry_run: parsed.dry_run,
          total_excel_rows: 2,
          matched_students: 2,
          auto_filled_records_count: 2,
          auto_filled_breakdown: { "Admission No": 2, Contact: 1, Village: 1 },
          updated_count: 2,
          created_count: 0,
          unchanged_count: 0,
          unmatched_count: 0,
          totals: { net_amount: "45800.00", paid_amount: "37000.00", balance: "8800.00" },
          preview_rows: [
            {
              admission_no: "A26-48",
              student_name: "Ahan Beniwal",
              father_name: "Mukesh",
              phone: "9996613930",
              village: "Jamal",
              class_section: "Nursery - Uranus",
              net_amount: "25800.00",
              paid_amount: "22000.00",
              balance: "3800.00",
              payment_mode: "Online",
              auto_filled_fields: ["Admission No", "Village"],
              action: "update",
            },
            {
              admission_no: "5268",
              student_name: "Mayank",
              father_name: "Pramod",
              phone: "9992124119",
              village: "Sirsa",
              class_section: "UKG - Neptune",
              net_amount: "20000.00",
              paid_amount: "15000.00",
              balance: "5000.00",
              payment_mode: "Cash",
              auto_filled_fields: ["Admission No", "Contact"],
              action: "update",
            },
          ],
        });
      }
      return Promise.resolve({});
    });

    const onSynced = vi.fn();
    render(<CloudExcelFeeSyncCard onSynced={onSynced} />);

    const dropzone = await screen.findByTestId("fee-excel-dropzone");
    const fakeFile = new File(["Sr NO.,Name,Opening Balance\n1,Mayank,20000"], "FEE_RECORD.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });

    fireEvent.drop(dropzone, {
      dataTransfer: {
        files: [fakeFile],
        dropEffect: "copy",
      },
    });

    await waitFor(() => {
      expect(uploadCalls).toEqual([{ filename: "FEE_RECORD.xlsx", dry_run: true }]);
    });

    expect(await screen.findByText("Ahan Beniwal")).toBeInTheDocument();
    expect(screen.getByText("Admission No: 2")).toBeInTheDocument();
    expect(screen.getByText("+Contact")).toBeInTheDocument();
    expect(screen.getByText("+Village")).toBeInTheDocument();

    const confirmBtn = screen.getByRole("button", { name: "Confirm & Sync to ERP" });
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(uploadCalls).toEqual([
        { filename: "FEE_RECORD.xlsx", dry_run: true },
        { filename: "FEE_RECORD.xlsx", dry_run: false },
      ]);
    });
    expect(onSynced).toHaveBeenCalledTimes(1);
  });

  it("displays critical alert banner and refreshes header bell when unmatched rows exist", async () => {
    const bellEvents: Event[] = [];
    const listener = (ev: Event) => bellEvents.push(ev);
    window.addEventListener("scholaos-notifications-changed", listener);

    apiRequestMock.mockImplementation((path: string) => {
      if (path === "/finance/excel-sync/config") {
        return Promise.resolve({
          enabled: false,
          source_url: "",
          poll_interval_minutes: 5,
          last_sha256: null,
          last_checked_at: null,
          last_synced_at: null,
          last_status: null,
          last_error: null,
          last_summary: null,
        });
      }
      if (path === "/finance/excel-sync/upload") {
        return Promise.resolve({
          dry_run: true,
          total_excel_rows: 2,
          matched_students: 1,
          auto_filled_records_count: 1,
          auto_filled_breakdown: { "Admission No": 1 },
          updated_count: 1,
          created_count: 0,
          unchanged_count: 0,
          unmatched_count: 1,
          critical_alert_triggered: true,
          critical_alert_recipients: 2,
          unmatched_rows: [
            {
              sheet: "FEE RECORD",
              admission_no: "",
              student_name: "Unknown Newcomer",
              father_name: "Rajesh",
              class_name: "7th (Neptune)",
              net_amount: "24000.00",
              paid_amount: "12000.00",
              balance: "12000.00",
            },
          ],
          preview_rows: [],
        });
      }
      return Promise.resolve({});
    });

    render(<CloudExcelFeeSyncCard />);
    const dropzone = await screen.findByTestId("fee-excel-dropzone");
    const fakeFile = new File(["Sr NO.,Name,Opening Balance\n1,Unknown,24000"], "UNMATCHED.xlsx", {
      type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    });

    fireEvent.drop(dropzone, {
      dataTransfer: { files: [fakeFile], dropEffect: "copy" },
    });

    expect(
      await screen.findByText(/CRITICAL ALERT — Unmatched Fee Records Detected/i),
    ).toBeInTheDocument();
    expect(screen.getByText("Unknown Newcomer")).toBeInTheDocument();
    expect(bellEvents.length).toBeGreaterThanOrEqual(1);
    window.removeEventListener("scholaos-notifications-changed", listener);
  });
});
