"use client";

import { useRouter } from "next/navigation";
import React, { useEffect, useState } from "react";
import { DailyHomeworkSection } from "@/components/academics/DailyHomeworkSection";
import { StudentBehaviourSection } from "@/components/academics/StudentBehaviourSection";
import { SyllabusTrackingSection } from "@/components/academics/SyllabusTrackingSection";
import { AIAssistantWorkspace } from "@/components/ai/AIAssistantWorkspace";
import { getRoleWorkspaceConfig } from "@/lib/roles";
import { AttendanceCalendar } from "@/components/attendance/AttendanceCalendar";
import { BarChartCard, DonutChartCard, LineChartCard } from "@/components/charts/Charts";
import { NotificationsView } from "@/components/shared/NotificationsView";
import { PerformanceAnalyticsView } from "@/components/shared/PerformanceAnalyticsView";
import { StudentPerformanceGraphs } from "@/components/performance/StudentPerformanceGraphs";
import { SchoolCalendarSection } from "@/components/calendar/SchoolCalendarSection";
import { ProfileHub } from "@/components/shared/ProfileHub";
import { WeeklyScheduleView } from "@/components/shared/WeeklyScheduleView";
import { Badge, Button, Card, PageHeader, StatCard } from "@/components/ui/primitives";
import { useAuth } from "@/lib/auth-context";
import {
  getStudentAttendanceSummary,
  listHomework,
  type HomeworkItem,
  type StudentAttendanceSummary,
} from "@/lib/phase3-api";
import { listStudentInvoices, type InvoiceItem } from "@/lib/phase6-api";
import {
  getMyProfile,
  getPerformanceExplorer,
  type MyProfileResponse,
  type PerformanceExplorerResponse,
} from "@/lib/redesign-api";

export function StudentPortal({
  activeTab,
  onNavigate,
}: {
  activeTab: string;
  onNavigate: (tab: string) => void;
}) {
  const { user } = useAuth();
  const router = useRouter();
  const routeSlug = getRoleWorkspaceConfig(user?.primary_role).routeSlug;
  const [profile, setProfile] = useState<MyProfileResponse | null>(null);
  const [attendance, setAttendance] = useState<StudentAttendanceSummary | null>(null);
  const [invoices, setInvoices] = useState<InvoiceItem[]>([]);
  const [homework, setHomework] = useState<HomeworkItem[]>([]);
  const [perf, setPerf] = useState<PerformanceExplorerResponse | null>(null);

  useEffect(() => {
    Promise.all([
      getMyProfile().catch(() => null),
      listHomework().catch(() => []),
      getPerformanceExplorer({ category: "overall" }).catch(() => null),
    ]).then(async ([prof, hws, perfRes]) => {
      setProfile(prof);
      setHomework(hws);
      setPerf(perfRes);
      if (prof?.student?.id) {
        const [att, invs] = await Promise.all([
          getStudentAttendanceSummary(prof.student.id).catch(() => null),
          listStudentInvoices(prof.student.id).catch(() => []),
        ]);
        setAttendance(att);
        setInvoices(invs);
      }
    });
  }, []);

  const tab = activeTab || "dashboard";
  const st = profile?.student;

  if (tab === "ai_assistant") {
    return <AIAssistantWorkspace roleExperience="student" />;
  }

  if (tab === "calendar") {
    return <SchoolCalendarSection readOnlyOverride={true} />;
  }

  if (tab === "my_attendance") {
    return (
      <div className="space-y-5">
        <PageHeader
          title="My Attendance"
          subtitle="Monthly attendance calendar and daily classroom check history"
        />
        <AttendanceCalendar
          title="My Monthly Attendance"
          records={(attendance?.records ?? []).map((r) => ({
            date: r.attendance_date,
            status: r.status,
            remarks: r.remarks,
            homework_completed: r.homework_completed,
            book_completed: r.book_completed,
            uniform_proper: r.uniform_proper,
            uniform_remark: r.uniform_remark,
          }))}
        />
      </div>
    );
  }

  if (tab === "my_schedule") {
    return <WeeklyScheduleView mode="student" ownerName={st?.full_name ?? user?.full_name ?? "Student"} />;
  }

  if (tab === "my_performance") {
    return (
      <div className="space-y-6">
        {st?.id ? <StudentPerformanceGraphs studentId={st.id} /> : null}
        <PerformanceAnalyticsView mode="student" titleOverride="My Subject Exam Analytics" />
      </div>
    );
  }

  if (tab === "my_fees") {
    return (
      <div className="space-y-5">
        <PageHeader title="My Fees" subtitle="Personal fee summary, invoices, and pending balances" />
        <div className="grid gap-3 sm:grid-cols-3">
          <StatCard label="Total Fees" value={st?.total_fees ?? "0.00"} />
          <StatCard label="Fees Paid" value={st?.fees_paid ?? "0.00"} />
          <StatCard label="Pending Fees" value={st?.pending_fees ?? "0.00"} />
        </div>
        <Card className="overflow-x-auto p-0">
          {invoices.length === 0 ? (
            <p className="p-6 text-xs text-slate-500">No fee invoices issued yet.</p>
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="px-3 py-2.5 font-semibold">Invoice #</th>
                  <th className="px-3 py-2.5 font-semibold">Due Date</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Net Amount</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Paid</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Pending</th>
                  <th className="px-3 py-2.5 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {invoices.map((inv) => (
                  <tr key={inv.id}>
                    <td className="px-3 py-2 font-medium">{inv.invoice_number}</td>
                    <td className="px-3 py-2 tabular-nums">{inv.due_date}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{inv.net_amount}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{inv.paid_amount}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">{inv.balance}</td>
                    <td className="px-3 py-2">
                      <Badge tone={inv.status === "paid" ? "green" : "amber"}>{inv.status}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    );
  }

  if (tab === "homework") {
    return <DailyHomeworkSection roleMode="student" />;
  }

  if (tab === "academics") {
    return (
      <div className="space-y-5">
        <PageHeader title="Academics & Homework" subtitle="Homework and assignments for your class" />
        <Card className="space-y-3">
          <h3 className="text-sm font-semibold">Homework ({homework.length})</h3>
          {homework.length === 0 ? (
            <p className="text-xs text-slate-500">No homework posted yet.</p>
          ) : (
            <ul className="divide-y divide-slate-200 text-xs">
              {homework.map((hw) => (
                <li key={hw.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <p className="font-medium">{hw.title}</p>
                    <p className="text-slate-500">{hw.instructions}</p>
                  </div>
                  <Badge tone="blue">Due {hw.due_date}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    );
  }

  if (tab === "behaviour") {
    return <StudentBehaviourSection roleMode="student" />;
  }

  if (tab === "syllabus") {
    return <SyllabusTrackingSection roleMode="student" />;
  }

  if (tab === "notifications") {
    return <NotificationsView canBroadcast={false} />;
  }

  if (tab === "profile") {
    return <ProfileHub roleExperience="student" />;
  }

  // Default: Student Dashboard
  const leaveDays = (attendance?.excused ?? 0) + (attendance?.half_day ?? 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Student Dashboard — ${st?.full_name ?? user?.full_name ?? "Student"}`}
        subtitle={
          st
            ? `Admission No: ${st.admission_no} • Class: ${st.class_name ?? "—"} ${st.section_name ? `- ${st.section_name}` : ""}`
            : "Personal academic progress, attendance, and fee overview"
        }
        actions={
          st?.id ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => router.push(`/workspace/${routeSlug}/students/${st.id}`)}
            >
              View My Profile
            </Button>
          ) : null
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard
          label="Attendance %"
          value={
            attendance?.attendance_percentage !== null &&
            attendance?.attendance_percentage !== undefined
              ? `${attendance.attendance_percentage}%`
              : "—"
          }
          hint={`P: ${attendance?.present ?? 0} • A: ${attendance?.absent ?? 0} • L: ${leaveDays}`}
          onClick={() => onNavigate("my_attendance")}
        />
        <StatCard
          label="Overall Academic %"
          value={
            perf?.summary.percentage !== null && perf?.summary.percentage !== undefined
              ? `${perf.summary.percentage}%`
              : "—"
          }
          hint={`Grade: ${perf?.summary.grade ?? "N/A"}`}
          onClick={() => onNavigate("my_performance")}
        />
        <StatCard label="Total Fees" value={st?.total_fees ?? "0.00"} onClick={() => onNavigate("my_fees")} />
        <StatCard label="Fees Paid" value={st?.fees_paid ?? "0.00"} onClick={() => onNavigate("my_fees")} />
        <StatCard label="Pending Fees" value={st?.pending_fees ?? "0.00"} onClick={() => onNavigate("my_fees")} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <LineChartCard
          title="Academic Performance Trend"
          subtitle="Your chronological percentage across published assessments"
          data={(perf?.trend ?? []).map((t) => ({
            label: t.name,
            value: t.average_pct,
          }))}
          valueSuffix="%"
          emptyMessage="No published examination results yet."
        />
        <BarChartCard
          title="Subject-wise Marks Comparison"
          subtitle="Weighted percentage by subject"
          data={(perf?.subject_averages ?? []).map((s) => ({
            label: s.subject,
            value: s.average_pct,
          }))}
          valueSuffix="%"
          emptyMessage="No subject marks available yet."
        />
        <DonutChartCard
          title="Attendance Breakdown"
          subtitle="Present vs Absent vs Leave days"
          segments={[
            { label: "Present", value: (attendance?.present ?? 0) + (attendance?.late ?? 0), color: "#16a34a" },
            { label: "Absent", value: attendance?.absent ?? 0, color: "#dc2626" },
            { label: "Leave", value: leaveDays, color: "#f59e0b" },
          ]}
          emptyMessage="No attendance records logged yet."
        />
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Recent Examination Results</h3>
            <button
              type="button"
              onClick={() => onNavigate("my_performance")}
              className="text-xs font-medium text-blue-600 hover:underline"
            >
              Full analytics
            </button>
          </div>
          {(perf?.rows ?? []).length === 0 ? (
            <p className="text-xs text-slate-500">No published examination results yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {perf!.rows.slice(0, 6).map((r) => (
                <li key={r.mark_id} className="flex items-center justify-between py-2">
                  <div>
                    <p className="font-medium">{r.subject_name}</p>
                    <p className="text-slate-500">
                      {r.assessment_name} • {r.assessment_date}
                    </p>
                  </div>
                  <Badge tone="blue">
                    {r.obtained_marks ?? r.status}/{r.max_marks} ({r.grade ?? "—"})
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
