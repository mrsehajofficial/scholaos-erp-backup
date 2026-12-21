"use client";

import React, { useEffect, useState } from "react";
import { PerformanceTrajectoryChart } from "@/components/analytics/performance-chart";
import { Alert, Badge, Button, Card } from "@/components/ui/primitives";
import {
  type HomeworkItem,
  type StudentAttendanceSummary,
  type StudentItem,
  getStudentAttendanceSummary,
  listHomework,
  listStudents,
} from "@/lib/phase3-api";
import {
  type StudentIntelligenceOverview,
  downloadStudentReportCardPdf,
  getStudentIntelligence,
} from "@/lib/phase5-api";
import { type InvoiceItem, listStudentInvoices } from "@/lib/phase6-api";

export function StudentWorkspace() {
  const [profile, setProfile] = useState<StudentItem | null>(null);
  const [attendance, setAttendance] = useState<StudentAttendanceSummary | null>(null);
  const [intel, setIntel] = useState<StudentIntelligenceOverview | null>(null);
  const [invoices, setInvoices] = useState<InvoiceItem[]>([]);
  const [homework, setHomework] = useState<HomeworkItem[]>([]);
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([listStudents(), listHomework()])
      .then(async ([students, hws]) => {
        setHomework(hws);
        if (students.length > 0) {
          setProfile(students[0]);
          const [att, stIntel, invs] = await Promise.all([
            getStudentAttendanceSummary(students[0].id),
            getStudentIntelligence(students[0].id).catch(() => null),
            listStudentInvoices(students[0].id).catch(() => []),
          ]);
          setAttendance(att);
          setIntel(stIntel);
          setInvoices(invs);
        }
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Unable to load student portal.");
      });
  }, []);

  async function handleDownloadPdf() {
    if (!profile) return;
    setDownloadingPdf(true);
    try {
      await downloadStudentReportCardPdf(
        profile.id,
        `report_card_${profile.admission_no}.pdf`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to download report card.");
    } finally {
      setDownloadingPdf(false);
    }
  }

  return (
    <div className="space-y-6">
      {error ? <Alert title="Notice">{error}</Alert> : null}

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="space-y-1">
          <p className="text-xs font-medium uppercase text-slate-500">Enrollment</p>
          <p className="text-lg font-bold">{profile?.section_label ?? "Loading..."}</p>
          <p className="text-xs text-slate-500">
            Admission: {profile?.admission_no ?? "-"} • Roll #{profile?.roll_number ?? "-"}
          </p>
        </Card>
        <Card className="space-y-1">
          <p className="text-xs font-medium uppercase text-slate-500">My Attendance</p>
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
          <p className="text-xs font-medium uppercase text-slate-500">Homework Due</p>
          <p className="text-2xl font-bold tabular-nums">{homework.length}</p>
          <p className="text-xs text-slate-500">Strictly scoped to your enrolled class</p>
        </Card>
      </div>

      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold">Academic Performance Intelligence</h2>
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
            {profile ? (
              <Button
                variant="secondary"
                disabled={downloadingPdf}
                onClick={handleDownloadPdf}
              >
                {downloadingPdf ? "Generating PDF..." : "Download Report Card (PDF)"}
              </Button>
            ) : null}
          </div>
        </div>
        <PerformanceTrajectoryChart history={intel?.history ?? []} />
      </Card>

      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">Fee Invoices</h2>
          <Badge>{invoices.length} invoice(s)</Badge>
        </div>
        {invoices.length === 0 ? (
          <p className="text-sm text-slate-500">No fee invoices issued yet.</p>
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

      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">My Attendance History</h2>
          <Badge>{attendance?.total_records ?? 0} days logged</Badge>
        </div>
        {!attendance || attendance.records.length === 0 ? (
          <p className="text-sm text-slate-500">No attendance records recorded yet.</p>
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
