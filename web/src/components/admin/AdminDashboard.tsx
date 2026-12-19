"use client";

import { OnboardingChecklist } from "@/components/admin/OnboardingChecklist";
import { ArrowRight, Calendar, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import React, { useEffect, useState } from "react";
import {
  AreaChartCard,
  BarChartCard,
  DonutChartCard,
  GroupedBarChartCard,
  LineChartCard,
} from "@/components/charts/Charts";
import { Alert, Badge, Card, PageHeader, StatCard } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { getRoleWorkspaceConfig } from "@/lib/roles";

interface DashboardPayload {
  date: string;
  range?: { from: string; to: string };
  counts: {
    students: number;
    students_boys?: number;
    students_girls?: number;
    teachers: number;
    staff: number;
    non_teaching_staff: number;
    classes: number;
    sections: number;
    total_events?: number;
    pending_marks_submissions: number;
  };
  today_attendance: {
    present: number;
    absent: number;
    late: number;
    total_marked: number;
    rate_pct: number | null;
  };
  staff_today_attendance: {
    present: number;
    absent: number;
    total_marked: number;
  };
  attendance_trend: Array<{ date: string; present: number; absent: number; total: number }>;
  staff_attendance_trend: Array<{ date: string; present: number; absent: number; total: number }>;
  class_distribution: Array<{ class_name: string; students: number }>;
  exam_performance_overview: Array<{ name: string; avg_pct: number }>;
  todays_thought?: { thought_text: string; author?: string | null; thought_date: string } | null;
  payment_method_distribution?: Array<{ label: string; value: number }>;
  staff_by_designation?: Array<{ label: string; value: number }>;
  grade_distribution?: Array<{ label: string; value: number }>;
  monthly_admission_trends?: Array<{ label: string; value: number }>;
  class_attendance_comparison?: Array<{ label: string; present: number; absent: number }>;
  recent_admissions: Array<{
    id: string;
    admission_no: string;
    full_name: string;
    admission_date: string;
    status: string;
  }>;
  upcoming_examinations: Array<{
    id: string;
    name: string;
    assessment_date: string;
    max_marks: string;
    status: string;
  }>;
  finance: {
    fee_expected: string | null;
    fee_collected: string | null;
    fee_collected_today?: string | null;
    fee_outstanding: string | null;
    monthly_collection: Array<{ month: string; amount: number }>;
    recent_payments: Array<{
      id: string;
      receipt_number: string;
      student_name: string;
      amount: string;
      method: string;
      paid_at: string;
    }>;
    pending_invoices: Array<{
      id: string;
      invoice_number: string;
      student_name: string;
      due_date: string;
      balance: string;
      status: string;
    }>;
  };
  recent_announcements: Array<{
    id: string;
    title: string;
    body: string;
    target_role: string | null;
    created_at: string;
  }>;
}

const DONUT_PALETTE = ["#2563eb", "#059669", "#d97706", "#7c3aed", "#e11d48", "#0891b2"];

function formatInr(raw: string | number | null | undefined): string {
  const num = Number(raw ?? 0);
  if (Number.isNaN(num)) return "₹0.00";
  return `₹${num.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function SectionHeading({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2 pt-1">
      <h2 className="text-xs font-bold uppercase tracking-[0.06em] text-slate-500">{title}</h2>
      {subtitle ? <span className="text-[11px] text-slate-400">{subtitle}</span> : null}
    </div>
  );
}

export function AdminDashboard({ onNavigate }: { onNavigate: (tab: string) => void }) {
  const { user } = useAuth();
  const router = useRouter();
  const routeSlug = getRoleWorkspaceConfig(user?.primary_role).routeSlug;

  const [data, setData] = useState<DashboardPayload | null>(null);
  const [sessions, setSessions] = useState<Array<{ id: string; name: string }>>([]);
  const [sessionId, setSessionId] = useState<string>("");
  const [fromDate, setFromDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().slice(0, 10);
  });
  const [targetDate, setTargetDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<Array<{ id: string; name: string }>>("/academics/sessions")
      .then(setSessions)
      .catch(() => {});
  }, []);

  useEffect(() => {
    const params = new URLSearchParams({
      target_date: targetDate,
      from_date: fromDate,
      to_date: targetDate,
    });
    if (sessionId) params.set("academic_session_id", sessionId);
    apiRequest<DashboardPayload>(`/school/dashboard?${params.toString()}`)
      .then(setData)
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Failed to load dashboard metrics."),
      );
  }, [targetDate, fromDate, sessionId]);

  const expectedNum = Number(data?.finance.fee_expected ?? 0);
  const receivedNum = Number(data?.finance.fee_collected ?? 0);
  const pendingNum = Number(data?.finance.fee_outstanding ?? 0);

  return (
    <div className="space-y-6">
      <OnboardingChecklist onNavigate={onNavigate} />
      <PageHeader
        title="Institutional Overview"
        subtitle="Real-time metrics across student enrollments, faculty, attendance, examinations, and finance"
        actions={
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/80 p-1.5">
            {sessions.length > 0 ? (
              <select
                aria-label="Academic session filter"
                value={sessionId}
                onChange={(e) => setSessionId(e.target.value)}
                className="h-8 rounded-md border border-slate-200 bg-white pl-2.5 pr-7 text-xs font-semibold text-slate-700"
              >
                <option value="">All Sessions</option>
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    Session {s.name}
                  </option>
                ))}
              </select>
            ) : null}
            <div className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2 py-1">
              <Calendar className="h-3.5 w-3.5 text-slate-400" />
              <input
                type="date"
                aria-label="From date"
                value={fromDate}
                onChange={(e) => setFromDate(e.target.value)}
                className="border-0 bg-transparent p-0 text-xs font-medium text-slate-700 focus:shadow-none"
              />
              <span className="px-0.5 text-[11px] text-slate-400">to</span>
              <input
                type="date"
                aria-label="Dashboard date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
                className="border-0 bg-transparent p-0 text-xs font-medium text-slate-700 focus:shadow-none"
              />
            </div>
          </div>
        }
      />

      {error ? <Alert title="Dashboard Notice">{error}</Alert> : null}

      {data?.todays_thought ? (
        <div className="flex items-start gap-3 rounded-xl border border-blue-200/90 bg-blue-50/60 px-4 py-3 text-xs text-slate-800 shadow-2xs">
          <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
          <div>
            <span className="font-bold text-blue-800">Thought of the Day: </span>
            <span className="italic">&ldquo;{data.todays_thought.thought_text}&rdquo;</span>
            {data.todays_thought.author ? (
              <span className="ml-2 font-medium text-slate-500">
                — {data.todays_thought.author}
              </span>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Section 1: Institutional Directory & Academic Capacity */}
      <div className="space-y-2.5">
        <SectionHeading
          title="Enrollment & Workforce Capacity"
          subtitle="Click any metric card to inspect the underlying module"
        />
        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
          <StatCard
            label="Total Students"
            value={(data?.counts.students ?? 0).toLocaleString("en-IN")}
            hint={`Boys: ${data?.counts.students_boys ?? 0} • Girls: ${data?.counts.students_girls ?? 0}`}
            onClick={() => onNavigate("students")}
          />
          <StatCard
            label="Teaching Faculty"
            value={data?.counts.teachers ?? 0}
            hint="Active academic faculty"
            onClick={() => onNavigate("staff")}
          />
          <StatCard
            label="Support Staff"
            value={data?.counts.non_teaching_staff ?? 0}
            hint={`${data?.counts.staff ?? 0} total personnel`}
            onClick={() => onNavigate("staff")}
          />
          <StatCard
            label="Classes & Sections"
            value={`${data?.counts.classes ?? 0} / ${data?.counts.sections ?? 0}`}
            hint="Configured grades & sections"
            onClick={() => onNavigate("academics")}
          />
          <StatCard
            label="Campus Events"
            value={data?.counts.total_events ?? 0}
            hint="Scheduled calendar events"
            onClick={() => onNavigate("notifications")}
          />
          <StatCard
            label="Pending Marks"
            value={data?.counts.pending_marks_submissions ?? 0}
            hint="Assessments awaiting approval"
            onClick={() => onNavigate("examination")}
          />
        </div>
      </div>

      {/* Section 2: Daily Attendance & Financial Snapshot */}
      <div className="space-y-2.5">
        <SectionHeading
          title="Daily Attendance & Financial Ledger"
          subtitle={`Selected Date: ${targetDate}`}
        />
        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-4">
          <StatCard
            label="Student Attendance"
            value={`${data?.today_attendance.present ?? 0} / ${data?.today_attendance.absent ?? 0}`}
            hint={
              data?.today_attendance.rate_pct !== null &&
              data?.today_attendance.rate_pct !== undefined
                ? `Present / Absent (${data.today_attendance.rate_pct}% rate)`
                : "No attendance submitted today"
            }
            onClick={() => onNavigate("attendance")}
          />
          <StatCard
            label="Collected Today"
            value={formatInr(data?.finance.fee_collected_today)}
            hint={`Staff Present: ${data?.staff_today_attendance.present ?? 0} • Absent: ${data?.staff_today_attendance.absent ?? 0}`}
            onClick={() => onNavigate("fees")}
          />
          <StatCard
            label="Total Fees Received"
            value={formatInr(data?.finance.fee_collected)}
            hint={`Expected Billed: ${formatInr(data?.finance.fee_expected)}`}
            onClick={() => onNavigate("fees")}
          />
          <StatCard
            label="Outstanding Dues"
            value={formatInr(data?.finance.fee_outstanding)}
            hint="Unpaid balance across active invoices"
            onClick={() => onNavigate("fees")}
          />
        </div>
      </div>

      {/* Section 3: Attendance, Academic & Financial Visualizations */}
      <div className="space-y-3.5">
        <SectionHeading
          title="Institutional Performance & Analytics"
          subtitle={`Reporting Window: ${fromDate} to ${targetDate}`}
        />
        <div className="grid gap-4 lg:grid-cols-2">
          <LineChartCard
            title="Student Attendance Trend (7 Days)"
            subtitle="Daily student attendance percentage"
            data={(data?.attendance_trend ?? []).map((t) => ({
              label: t.date.slice(5),
              value: t.total > 0 ? Math.round((t.present / t.total) * 100) : 0,
            }))}
            valueSuffix="%"
            emptyMessage="No student attendance records in the last 7 days."
          />
          <LineChartCard
            title="Staff Attendance Trend (7 Days)"
            subtitle="Daily faculty and staff attendance percentage"
            data={(data?.staff_attendance_trend ?? []).map((t) => ({
              label: t.date.slice(5),
              value: t.total > 0 ? Math.round((t.present / t.total) * 100) : 0,
            }))}
            valueSuffix="%"
            color="#0f766e"
            emptyMessage="No staff attendance records in the last 7 days."
          />
          <BarChartCard
            title="Class-Wise Student Distribution"
            subtitle="Active student enrollments across grades"
            data={(data?.class_distribution ?? []).map((c) => ({
              label: c.class_name,
              value: c.students,
            }))}
            emptyMessage="No active student enrollments yet."
          />
          <GroupedBarChartCard
            title="Class-Wise Attendance Comparison"
            subtitle="Present vs. absent students on selected date"
            primaryLabel="Present"
            secondaryLabel="Absent"
            data={(data?.class_attendance_comparison ?? []).map((c) => ({
              label: c.label,
              primary: c.present,
              secondary: c.absent,
            }))}
            emptyMessage="No class attendance recorded for selected date."
          />
          <BarChartCard
            title="Monthly Fee Collection"
            subtitle="Verified fee receipts collected by month"
            data={(data?.finance.monthly_collection ?? []).map((m) => ({
              label: m.month,
              value: m.amount,
            }))}
            emptyMessage="No monthly fee payments recorded yet."
          />
          <DonutChartCard
            title="Received vs. Pending Fees"
            subtitle={`Total Expected: ${formatInr(expectedNum)}`}
            segments={[
              { label: "Received Fees", value: receivedNum, color: "#059669" },
              { label: "Pending Dues", value: Math.max(0, pendingNum), color: "#d97706" },
            ]}
            emptyMessage="No fee invoices issued yet."
          />
          <BarChartCard
            title="Examination Performance Overview"
            subtitle="Average score percentage across published assessments"
            data={(data?.exam_performance_overview ?? []).map((e) => ({
              label: e.name,
              value: e.avg_pct,
            }))}
            valueSuffix="%"
            color="#1d4ed8"
            emptyMessage="No published examination results yet."
          />
          <AreaChartCard
            title="Monthly Admission Trends"
            subtitle="New student admissions recorded by month"
            data={data?.monthly_admission_trends ?? []}
            color="#2563eb"
            emptyMessage="No historical admission records yet."
          />
        </div>

        {/* Balanced 3-Column Distribution Row (Zero Orphan Cards) */}
        <div className="grid gap-4 lg:grid-cols-3">
          <DonutChartCard
            title="Payment Method Breakdown"
            subtitle="Collections split by payment mode"
            segments={(data?.payment_method_distribution ?? []).map((p, idx) => ({
              label: p.label,
              value: p.value,
              color: DONUT_PALETTE[idx % DONUT_PALETTE.length],
            }))}
            emptyMessage="No payments recorded in selected date range."
          />
          <DonutChartCard
            title="Examination Grade Bands"
            subtitle="Published assessment score distribution"
            segments={(data?.grade_distribution ?? []).map((g, idx) => ({
              label: g.label,
              value: g.value,
              color: DONUT_PALETTE[idx % DONUT_PALETTE.length],
            }))}
            emptyMessage="No published marks available yet."
          />
          <DonutChartCard
            title="Personnel by Designation"
            subtitle="Active faculty and staff composition"
            segments={(data?.staff_by_designation ?? []).map((s, idx) => ({
              label: s.label,
              value: s.value,
              color: DONUT_PALETTE[idx % DONUT_PALETTE.length],
            }))}
            emptyMessage="No active staff profiles yet."
          />
        </div>
      </div>

      {/* Section 4: Recent Operational Feeds */}
      <div className="space-y-2.5">
        <SectionHeading title="Recent Institutional Activity" />
        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h3 className="text-sm font-bold tracking-tight text-slate-900">
                Recent Admissions
              </h3>
              <button
                type="button"
                onClick={() => onNavigate("students")}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700"
              >
                <span>Directory</span>
                <ArrowRight className="h-3 w-3" />
              </button>
            </div>
            {(data?.recent_admissions ?? []).length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No recent student admissions recorded.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 text-xs">
                {data!.recent_admissions.map((s) => (
                  <li key={s.id} className="flex items-center justify-between py-2.5">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() =>
                          router.push(`/workspace/${routeSlug}/students/${s.id}`)
                        }
                        className="truncate font-semibold text-slate-900 hover:text-blue-600 hover:underline"
                      >
                        {s.full_name}
                      </button>
                      <p className="font-mono text-[11px] text-slate-500">Adm #{s.admission_no}</p>
                    </div>
                    <Badge tone="neutral">{s.admission_date}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card className="space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h3 className="text-sm font-bold tracking-tight text-slate-900">
                Recent Fee Receipts
              </h3>
              <button
                type="button"
                onClick={() => onNavigate("fees")}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700"
              >
                <span>Fee Ledger</span>
                <ArrowRight className="h-3 w-3" />
              </button>
            </div>
            {(data?.finance.recent_payments ?? []).length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No fee receipts recorded yet.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 text-xs">
                {data!.finance.recent_payments.map((p) => (
                  <li key={p.id} className="flex items-center justify-between py-2.5">
                    <div>
                      <p className="font-semibold text-slate-900">{p.student_name}</p>
                      <p className="font-mono text-[11px] text-slate-500">{p.receipt_number}</p>
                    </div>
                    <Badge tone="green">{formatInr(p.amount)}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card className="space-y-3">
            <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
              <h3 className="text-sm font-bold tracking-tight text-slate-900">
                Upcoming Examinations
              </h3>
              <button
                type="button"
                onClick={() => onNavigate("examination")}
                className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700"
              >
                <span>Examinations</span>
                <ArrowRight className="h-3 w-3" />
              </button>
            </div>
            {(data?.upcoming_examinations ?? []).length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No upcoming assessments scheduled.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100 text-xs">
                {data!.upcoming_examinations.map((ex) => (
                  <li key={ex.id} className="flex items-center justify-between py-2.5">
                    <div>
                      <p className="font-semibold text-slate-900">{ex.name}</p>
                      <p className="text-[11px] text-slate-500">Max Marks: {ex.max_marks}</p>
                    </div>
                    <Badge tone="blue">{ex.assessment_date}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </div>
  );
}
