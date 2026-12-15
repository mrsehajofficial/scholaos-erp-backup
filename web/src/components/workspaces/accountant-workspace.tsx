"use client";

import React, { useEffect, useState } from "react";
import { Alert, Badge, Button, Card, Input } from "@/components/ui/primitives";
import {
  type ReconciliationSummary,
  generateMonthlyPayroll,
  getReconciliationSummary,
} from "@/lib/phase6-api";

export function AccountantWorkspace() {
  const [recon, setRecon] = useState<ReconciliationSummary | null>(null);
  const [monthYear, setMonthYear] = useState("2026-05");
  const [payrollRows, setPayrollRows] = useState<
    Array<{
      staff_id: string;
      full_name: string;
      base_salary: string;
      present_days: number;
      deductions: string;
      net_pay: string;
    }>
  >([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getReconciliationSummary()
      .then(setRecon)
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Unable to load financial reconciliation.");
      });
  }, []);

  async function handleRunPayroll(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setStatusMsg(null);
    try {
      const rows = await generateMonthlyPayroll(monthYear, 22);
      setPayrollRows(rows);
      setStatusMsg(`Generated payroll draft for ${rows.length} active staff member(s).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to generate payroll.");
    }
  }

  return (
    <div className="space-y-6">
      {error ? <Alert title="Finance notice">{error}</Alert> : null}
      {statusMsg ? (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm text-emerald-900">
          {statusMsg}
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="space-y-1">
          <p className="text-xs font-medium uppercase text-slate-500">Total Collected</p>
          <p className="text-2xl font-bold tabular-nums">{recon?.total_collected ?? "0.00"}</p>
          <p className="text-xs text-slate-500">Billed: {recon?.total_billed ?? "0.00"}</p>
        </Card>
        <Card className="space-y-1">
          <p className="text-xs font-medium uppercase text-slate-500">Outstanding Receivables</p>
          <p className="text-2xl font-bold tabular-nums">{recon?.total_outstanding ?? "0.00"}</p>
          <p className="text-xs text-slate-500">Decimal-exact NUMERIC(14,2)</p>
        </Card>
        <Card className="space-y-1">
          <p className="text-xs font-medium uppercase text-slate-500">Double-Entry Ledger</p>
          <p className="text-lg font-bold">
            {recon?.ledger_balanced ? "Balanced" : "Review Required"}
          </p>
          <p className="text-xs text-slate-500">
            Debits {recon?.total_debits ?? "0.00"} = Credits {recon?.total_credits ?? "0.00"}
          </p>
        </Card>
      </div>

      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold">Attendance-Linked Staff Payroll</h2>
            <p className="text-xs text-slate-500">
              Computes deductions from staff_attendance_records using Decimal arithmetic.
            </p>
          </div>
          <Badge>Accountant Operations</Badge>
        </div>
        <form onSubmit={handleRunPayroll} className="flex flex-wrap items-end gap-3">
          <Input
            label="Month (YYYY-MM)"
            value={monthYear}
            onChange={(e) => setMonthYear(e.target.value)}
            placeholder="2026-05"
          />
          <Button type="submit">Generate Payroll Run</Button>
        </form>
        {payrollRows.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 uppercase text-slate-500">
                  <th className="py-2 pr-3">Staff</th>
                  <th className="py-2 pr-3">Present Days</th>
                  <th className="py-2 pr-3">Deductions</th>
                  <th className="py-2">Net Pay</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {payrollRows.map((r) => (
                  <tr key={r.staff_id}>
                    <td className="py-2 pr-3 font-semibold">{r.full_name}</td>
                    <td className="py-2 pr-3 tabular-nums">{r.present_days}</td>
                    <td className="py-2 pr-3 tabular-nums">{r.deductions}</td>
                    <td className="py-2 font-bold tabular-nums">{r.net_pay}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </Card>
    </div>
  );
}
