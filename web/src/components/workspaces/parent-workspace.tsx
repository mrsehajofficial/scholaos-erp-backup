"use client";

import React, { useEffect, useState } from "react";
import { PerformanceTrajectoryChart } from "@/components/analytics/performance-chart";
import { Alert, Badge, Button, Card } from "@/components/ui/primitives";
import {
  type StudentAttendanceSummary,
  type StudentItem,
  getStudentAttendanceSummary,
  listLinkedChildren,
} from "@/lib/phase3-api";
import {
  type StudentIntelligenceOverview,
  downloadStudentReportCardPdf,
  getStudentIntelligence,
} from "@/lib/phase5-api";
import { type InvoiceItem, listStudentInvoices } from "@/lib/phase6-api";

export function ParentWorkspace() {
  const [children, setChildren] = useState<StudentItem[]>([]);
  const [activeChildId, setActiveChildId] = useState<string>("");
  const [attendance, setAttendance] = useState<StudentAttendanceSummary | null>(null);
  const [intel, setIntel] = useState<StudentIntelligenceOverview | null>(null);
  const [invoices, setInvoices] = useState<InvoiceItem[]>([]);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listLinkedChildren()
      .then((list) => {
        setChildren(list);
        if (list.length > 0) {
          setActiveChildId(list[0].id);
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Failed to load linked children.");
      });
  }, []);

  useEffect(() => {
    if (!activeChildId) return;
    Promise.all([
      getStudentAttendanceSummary(activeChildId),
      getStudentIntelligence(activeChildId).catch(() => null),
      listStudentInvoices(activeChildId).catch(() => []),
    ])
      .then(([att, stIntel, invs]) => {
        setAttendance(att);
        setIntel(stIntel);
        setInvoices(invs);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Failed to load child overview.");
      });
  }, [activeChildId]);

  const activeChild = children.find((c) => c.id === activeChildId) ?? null;

  async function handleDownloadPdf() {
    if (!activeChild) return;
    setDownloadingPdf(true);
    try {
      await downloadStudentReportCardPdf(
        activeChild.id,
        `report_card_${activeChild.admission_no}.pdf`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to download report card.");
    } finally {
      setDownloadingPdf(false);
    }
  }

  return (
    <div className="space-y-6">
      {error ? <Alert title="Parent portal notice">{error}</Alert> : null}

      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold">Linked Child Profile Switcher</h2>
            <p className="text-xs text-slate-500">
              Select a linked child to inspect verified attendance and academic records.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {children.map((child) => (
              <Button
                key={child.id}
                variant={child.id === activeChildId ? "primary" : "secondary"}
                className="px-3 py-1.5 text-xs"
                onClick={() => setActiveChildId(child.id)}
              >
                {child.full_name} ({child.section_label ?? "Unassigned"})
              </Button>
            ))}
          </div>
        </div>
      </Card>

      {activeChild ? (
        <div className="grid gap-4 md:grid-cols-3">
          <Card className="space-y-1">
            <p className="text-xs font-medium uppercase text-slate-500">Selected Child</p>
            <p className="text-lg font-bold">{activeChild.full_name}</p>
            <p className="text-xs text-slate-500">
              {activeChild.section_label ?? "-"} • {activeChild.admission_no}
            </p>
          </Card>
          <Card className="space-y-1">
            <p className="text-xs font-medium uppercase text-slate-500">Attendance Rate</p>
            <p className="text-2xl font-bold tabular-nums">
              {attendance?.attendance_percentage != null
                ? `${attendance.attendance_percentage}%`
                : "N/A"}
            </p>
            <p className="text-xs text-slate-500">
              Present: {attendance?.present ?? 0} • Late: {attendance?.late ?? 0} • Absent:{" "}
              {attendance?.absent ?? 0}
            </p>
          </Card>
          <Card className="space-y-1">
            <p className="text-xs font-medium uppercase text-slate-500">Linked Profiles</p>
            <p className="text-2xl font-bold tabular-nums">{children.length}</p>
            <p className="text-xs text-slate-500">Unlinked student records are strictly blocked</p>
          </Card>
        </div>
      ) : null}

      {activeChild ? (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold">
                {activeChild.full_name} — Academic Trajectory
              </h2>
              <p className="text-xs text-slate-500">
                {intel?.calculation_explanation ??
                  "Normalized historical progress across published assessments."}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {intel ? (
                <Badge>
                  {intel.trend}
                  {intel.overall_percentage != null
                    ? ` • ${intel.overall_percentage}% avg`
                    : ""}
                </Badge>
              ) : null}
              <Button
                variant="secondary"
                disabled={downloadingPdf}
                onClick={handleDownloadPdf}
              >
                {downloadingPdf ? "Generating PDF..." : "Download Report Card (PDF)"}
              </Button>
            </div>
          </div>
          <PerformanceTrajectoryChart history={intel?.history ?? []} />
        </Card>
      ) : null}

      {activeChild ? (
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold">
              {activeChild.full_name} — Fee Invoices
            </h2>
            <Badge>{invoices.length} invoice(s)</Badge>
          </div>
          {invoices.length === 0 ? (
            <p className="text-sm text-slate-500">No fee invoices issued for this child.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {invoices.map((inv) => (
                <li key={inv.id} className="flex justify-between py-2">
                  <span className="font-semibold">
                    {inv.invoice_number} (Due {inv.due_date})
                  </span>
                  <span>
                    Net: {inv.net_amount} • Paid: {inv.paid_amount} •{" "}
                    <strong>Balance: {inv.balance}</strong>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">Child Attendance &amp; Punctuality Log</h2>
          <Badge>{attendance?.total_records ?? 0} records</Badge>
        </div>
        {!attendance || attendance.records.length === 0 ? (
          <p className="text-sm text-slate-500">No attendance records for this child yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Homework</th>
                  <th className="py-2 pr-3">Book</th>
                  <th className="py-2 pr-3">Uniform &amp; Hygiene</th>
                  <th className="py-2">Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {attendance.records.map((rec) => (
                  <tr key={rec.id}>
                    <td className="py-2 pr-3 tabular-nums">{rec.attendance_date}</td>
                    <td className="py-2 pr-3">
                      <Badge>{rec.status}</Badge>
                    </td>
                    <td className="py-2 pr-3 text-xs">
                      {rec.homework_completed === true
                        ? "Complete"
                        : rec.homework_completed === false
                          ? "Incomplete"
                          : "-"}
                    </td>
                    <td className="py-2 pr-3 text-xs">
                      {rec.book_completed === true
                        ? "Complete"
                        : rec.book_completed === false
                          ? "Incomplete"
                          : "-"}
                    </td>
                    <td className="py-2 pr-3 text-xs">
                      {rec.uniform_proper === true
                        ? "Proper"
                        : rec.uniform_proper === false
                          ? `Improper${rec.uniform_remark ? ` (${rec.uniform_remark})` : ""}`
                          : "-"}
                    </td>
                    <td className="py-2 text-xs text-slate-500">{rec.remarks ?? "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
