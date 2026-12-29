"use client";

import React, { useCallback, useEffect, useState } from "react";
import { SchoolAveragesCard } from "@/components/register/SchoolAveragesCard";
import { Alert, Badge, Card, Input } from "@/components/ui/primitives";
import { type SchoolDashboardData, getSchoolDashboard } from "@/lib/erp-api";

export function SchoolDashboard({
  onNavigateTab,
}: {
  onNavigateTab?: (tabId: string) => void;
}) {
  const [dateFilter, setDateFilter] = useState<string>(
    new Date().toISOString().slice(0, 10),
  );
  const [data, setData] = useState<SchoolDashboardData | null>(null);
  const [activeTab, setActiveTab] = useState<"overview" | "students_averages">("overview");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (dt: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await getSchoolDashboard(dt);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load dashboard.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(dateFilter);
  }, [dateFilter, load]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold">School Operations Overview</h2>
          <p className="text-xs text-slate-500">
            Live metrics directly from PostgreSQL for {data?.date ?? dateFilter}.
          </p>
        </div>
        <div className="w-44">
          <Input
            label="Attendance Date"
            type="date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        <button
          type="button"
          onClick={() => setActiveTab("overview")}
          className={`cursor-pointer rounded-lg border px-3.5 py-2 text-xs font-bold transition ${
            activeTab === "overview"
              ? "border-blue-600 bg-blue-600 text-white"
              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          Overview
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("students_averages")}
          className={`cursor-pointer rounded-lg border px-3.5 py-2 text-xs font-bold transition ${
            activeTab === "students_averages"
              ? "border-blue-600 bg-blue-600 text-white"
              : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          Students, Admissions &amp; Whole-School Averages
        </button>
      </div>

      {error ? <Alert title="Dashboard unavailable">{error}</Alert> : null}

      {loading && !data ? (
        <p className="text-sm text-slate-500">Loading live school metrics...</p>
      ) : data && activeTab === "overview" ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Card className="space-y-1">
              <p className="text-xs font-medium uppercase text-slate-500">Active Students</p>
              <p className="text-2xl font-bold tabular-nums">{data.counts.students}</p>
              {onNavigateTab ? (
                <button
                  type="button"
                  onClick={() => onNavigateTab("students")}
                  className="text-xs font-semibold text-indigo-600 hover:underline"
                >
                  Open Student Directory →
                </button>
              ) : null}
            </Card>
            <Card className="space-y-1">
              <p className="text-xs font-medium uppercase text-slate-500">Teachers &amp; Staff</p>
              <p className="text-2xl font-bold tabular-nums">
                {data.counts.teachers} / {data.counts.staff}
              </p>
              <p className="text-xs text-slate-500">Faculty / Total active employees</p>
            </Card>
            <Card className="space-y-1">
              <p className="text-xs font-medium uppercase text-slate-500">Attendance ({data.date})</p>
              <p className="text-2xl font-bold tabular-nums">
                {data.today_attendance.rate_pct != null
                  ? `${data.today_attendance.rate_pct}%`
                  : "Not Marked"}
              </p>
              <p className="text-xs text-slate-500">
                Present: {data.today_attendance.present} • Absent: {data.today_attendance.absent} •
                Late: {data.today_attendance.late}
              </p>
            </Card>
            <Card className="space-y-1">
              <p className="text-xs font-medium uppercase text-slate-500">
                {data.finance.fee_collected != null ? "Fee Collection" : "Pending Marks"}
              </p>
              {data.finance.fee_collected != null ? (
                <>
                  <p className="text-2xl font-bold tabular-nums">{data.finance.fee_collected}</p>
                  <p className="text-xs text-slate-500">
                    Outstanding: {data.finance.fee_outstanding}
                  </p>
                </>
              ) : (
                <>
                  <p className="text-2xl font-bold tabular-nums">
                    {data.counts.pending_marks_submissions}
                  </p>
                  <p className="text-xs text-slate-500">Assessments awaiting publication</p>
                </>
              )}
            </Card>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">7-Day Attendance Trend</h3>
                <Badge>{data.attendance_trend.length} day(s)</Badge>
              </div>
              {data.attendance_trend.length === 0 ? (
                <p className="text-xs text-slate-500">No attendance marked in the last 7 days.</p>
              ) : (
                <div className="space-y-2">
                  {data.attendance_trend.map((d) => {
                    const pct = d.total > 0 ? Math.round((d.present / d.total) * 100) : 0;
                    return (
                      <div key={d.date} className="space-y-1 text-xs">
                        <div className="flex justify-between">
                          <span className="tabular-nums font-medium">{d.date}</span>
                          <span className="tabular-nums text-slate-500">
                            {d.present}/{d.total} ({pct}%)
                          </span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                          <div
                            className="h-full rounded-full bg-emerald-500"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>

            <Card className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">Upcoming &amp; Pending Examinations</h3>
                <Badge>{data.counts.pending_marks_submissions} pending</Badge>
              </div>
              {data.upcoming_examinations.length === 0 ? (
                <p className="text-xs text-slate-500">No upcoming assessments scheduled.</p>
              ) : (
                <ul className="divide-y divide-slate-100 text-xs">
                  {data.upcoming_examinations.map((a) => (
                    <li key={a.id} className="flex items-center justify-between py-2">
                      <div>
                        <p className="font-semibold">{a.name}</p>
                        <p className="text-slate-500">
                          {a.assessment_date} • Max {a.max_marks}
                        </p>
                      </div>
                      <Badge>{a.status}</Badge>
                    </li>
                  ))}
                </ul>
              )}
            </Card>

            <Card className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold">School Announcements</h3>
                <Badge>{data.recent_announcements.length}</Badge>
              </div>
              {data.recent_announcements.length === 0 ? (
                <p className="text-xs text-slate-500">No announcements published yet.</p>
              ) : (
                <ul className="space-y-2 text-xs">
                  {data.recent_announcements.map((n) => (
                    <li
                      key={n.id}
                      className="rounded-lg border border-slate-200 p-2.5"
                    >
                      <div className="flex justify-between">
                        <p className="font-semibold">{n.title}</p>
                        <Badge>{n.target_role}</Badge>
                      </div>
                      <p className="mt-1 text-slate-600">{n.body}</p>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      ) : data && activeTab === "students_averages" ? (
        <div className="space-y-5">
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold">Students &amp; Recent Admissions</h3>
                <p className="text-xs text-slate-500">
                  Total active students: <strong>{data.counts.students}</strong>
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge>{data.recent_admissions.length} recent</Badge>
                {onNavigateTab ? (
                  <button
                    type="button"
                    onClick={() => onNavigateTab("students")}
                    className="cursor-pointer rounded-md border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-xs font-semibold text-indigo-700 hover:bg-indigo-100"
                  >
                    Open Student Directory →
                  </button>
                ) : null}
              </div>
            </div>
            {data.recent_admissions.length === 0 ? (
              <p className="text-xs text-slate-500">No students admitted yet.</p>
            ) : (
              <ul className="divide-y divide-slate-100 text-xs">
                {data.recent_admissions.map((s) => (
                  <li key={s.id} className="flex items-center justify-between py-2">
                    <div>
                      <p className="font-semibold">{s.full_name}</p>
                      <p className="text-slate-500">
                        {s.admission_no} • Admitted {s.admission_date}
                      </p>
                    </div>
                    <Badge>{s.status}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <SchoolAveragesCard />
        </div>
      ) : null}
    </div>
  );
}
