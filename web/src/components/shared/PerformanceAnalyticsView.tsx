"use client";

import React, { useCallback, useEffect, useState } from "react";
import { BarChartCard, LineChartCard } from "@/components/charts/Charts";
import { ExamDateCalendar } from "@/components/performance/ExamDateCalendar";
import { Alert, Badge, Card, PageHeader, Select, StatCard } from "@/components/ui/primitives";
import { listSubjects, type SubjectItem } from "@/lib/erp-api";
import { listAcademicSessions, listSections, type AcademicSessionItem, type SectionItem } from "@/lib/phase3-api";
import { getPerformanceExplorer, type PerformanceExplorerResponse } from "@/lib/redesign-api";

type PerfCategory = "unit_test" | "weekly_test" | "semester" | "overall";

const CATEGORIES: Array<{ id: PerfCategory; label: string }> = [
  { id: "unit_test", label: "Unit Test Performance" },
  { id: "weekly_test", label: "Weekly Test Performance" },
  { id: "semester", label: "Semester Performance" },
  { id: "overall", label: "Overall Performance" },
];

export function PerformanceAnalyticsView({
  mode,
  teacherId,
  titleOverride,
}: {
  mode: "student" | "teacher" | "admin";
  teacherId?: string;
  titleOverride?: string;
}) {
  const [category, setCategory] = useState<PerfCategory>("unit_test");
  const [sessions, setSessions] = useState<AcademicSessionItem[]>([]);
  const [sections, setSections] = useState<SectionItem[]>([]);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);

  const [sessionId, setSessionId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [subjectId, setSubjectId] = useState("");
  const [selectedDate, setSelectedDate] = useState("");
  const [studentSearch, setStudentSearch] = useState("");

  const [data, setData] = useState<PerformanceExplorerResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      listAcademicSessions().catch(() => []),
      mode !== "student" ? listSections().catch(() => []) : Promise.resolve([]),
      listSubjects().catch(() => []),
    ]).then(([sess, secs, subs]) => {
      setSessions(sess);
      setSections(secs);
      setSubjects(subs);
      const active = sess.find((s) => s.is_active) ?? sess[0];
      if (active) setSessionId(active.id);
    });
  }, [mode]);

  const loadPerformance = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getPerformanceExplorer({
        category,
        academic_session_id: sessionId || undefined,
        assessment_date: selectedDate || undefined,
        section_id: sectionId || undefined,
        subject_id: subjectId || undefined,
        teacher_id: teacherId || undefined,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load performance analytics.");
    } finally {
      setLoading(false);
    }
  }, [category, sessionId, selectedDate, sectionId, subjectId, teacherId]);

  useEffect(() => {
    void loadPerformance();
  }, [loadPerformance]);

  const activeCategoryLabel = CATEGORIES.find((c) => c.id === category)?.label ?? "Performance";

  const filteredRows = (data?.rows ?? []).filter((r) => {
    if (!studentSearch.trim()) return true;
    const q = studentSearch.toLowerCase();
    return (
      r.student_name.toLowerCase().includes(q) ||
      r.admission_no.toLowerCase().includes(q) ||
      r.assessment_name.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title={titleOverride ?? "Academic Performance Analytics"}
        subtitle="Session-wide performance calculated strictly from published examination records"
      />

      {/* Category Switcher */}
      <div className="flex flex-wrap gap-2">
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => {
              setCategory(c.id);
              setSelectedDate("");
            }}
            className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
              category === c.id
                ? "border-blue-600 bg-blue-600 text-white"
                : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>

      {error ? <Alert title="Analytics notice">{error}</Alert> : null}

      {/* Filters */}
      <Card className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Select
          label="Academic Session"
          value={sessionId}
          onChange={(e) => setSessionId(e.target.value)}
        >
          <option value="">All Sessions</option>
          {sessions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} {s.is_active ? "(Active)" : ""}
            </option>
          ))}
        </Select>
        {mode !== "student" ? (
          <Select
            label="Class / Section"
            value={sectionId}
            onChange={(e) => setSectionId(e.target.value)}
          >
            <option value="">All Assigned Sections</option>
            {sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.class_name} - {s.name}
              </option>
            ))}
          </Select>
        ) : null}
        <Select label="Subject" value={subjectId} onChange={(e) => setSubjectId(e.target.value)}>
          <option value="">All Subjects</option>
          {subjects.map((sub) => (
            <option key={sub.id} value={sub.id}>
              {sub.name}
            </option>
          ))}
        </Select>
        <div className="space-y-1">
          <label className="block text-xs font-medium text-slate-700">
            Search Student / Exam
          </label>
          <input
            type="text"
            value={studentSearch}
            onChange={(e) => setStudentSearch(e.target.value)}
            placeholder="Filter by name or exam..."
            className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm"
          />
        </div>
      </Card>

      {/* Summary KPIs */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard
          label="Overall Percentage"
          value={
            data?.summary.percentage !== null && data?.summary.percentage !== undefined
              ? `${data.summary.percentage}%`
              : "—"
          }
          hint={`Grade: ${data?.summary.grade ?? "N/A"}`}
        />
        <StatCard
          label="Total Obtained / Max"
          value={data ? `${data.summary.total_om} / ${data.summary.total_mm}` : "0 / 0"}
          hint="Summed across eligible records"
        />
        <StatCard
          label="Eligible Entries"
          value={data?.summary.eligible_count ?? 0}
          hint="Excludes missing/unmarked"
        />
        <StatCard
          label="Highest Score"
          value={
            data?.summary.highest_pct !== null && data?.summary.highest_pct !== undefined
              ? `${data.summary.highest_pct}%`
              : "—"
          }
        />
        <StatCard
          label="Lowest Score"
          value={
            data?.summary.lowest_pct !== null && data?.summary.lowest_pct !== undefined
              ? `${data.summary.lowest_pct}%`
              : "—"
          }
        />
      </div>

      {/* Category Date Selector + Trend Charts */}
      <div className="grid gap-4 lg:grid-cols-3">
        <ExamDateCalendar
          categoryLabel={activeCategoryLabel}
          markedDates={data?.marked_dates ?? []}
          selectedDate={selectedDate}
          onSelectDate={setSelectedDate}
        />
        <div className="space-y-4 lg:col-span-2">
          <LineChartCard
            title={`${activeCategoryLabel} — Session Progression`}
            subtitle="Chronological average % from start of session"
            data={(data?.trend ?? []).map((t) => ({
              label: `${t.name} (${t.date})`,
              value: t.average_pct,
            }))}
            valueSuffix="%"
            emptyMessage={`No published ${activeCategoryLabel.toLowerCase()} records yet.`}
          />
        </div>
      </div>

      {/* Subject & Class Averages */}
      <div className="grid gap-4 lg:grid-cols-2">
        <BarChartCard
          title="Subject-wise Average (%)"
          subtitle="Weighted by actual maximum marks per assessment"
          data={(data?.subject_averages ?? []).map((s) => ({
            label: `${s.subject} (n=${s.eligible_count})`,
            value: s.average_pct,
          }))}
          valueSuffix="%"
          emptyMessage="No subject averages available for the selected filters."
        />
        {mode !== "student" ? (
          <BarChartCard
            title="Class-wise Average (%)"
            subtitle="Average across eligible students in each assigned class"
            data={(data?.class_averages ?? []).map((c) => ({
              label: `${c.class_label} (n=${c.eligible_count})`,
              value: c.average_pct,
            }))}
            valueSuffix="%"
            color="#0f766e"
            emptyMessage="No class averages available for the selected filters."
          />
        ) : null}
      </div>

      {/* Detailed Examination Table */}
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              {activeCategoryLabel} Results
            </h3>
            <p className="text-xs text-slate-500">
              {selectedDate
                ? `Showing results for ${selectedDate}`
                : "Showing all published results in this category"}
            </p>
          </div>
          <Badge tone="blue">{filteredRows.length} record(s)</Badge>
        </div>

        {loading ? (
          <p className="text-xs text-slate-500">Loading examination results...</p>
        ) : filteredRows.length === 0 ? (
          <p className="text-xs text-slate-500">
            No published examination results match your current filters.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  {mode !== "student" ? <th className="px-3 py-2 font-semibold">Student</th> : null}
                  {mode !== "student" ? <th className="px-3 py-2 font-semibold">Class</th> : null}
                  <th className="px-3 py-2 font-semibold">Examination</th>
                  <th className="px-3 py-2 font-semibold">Date</th>
                  <th className="px-3 py-2 font-semibold">Subject</th>
                  <th className="px-3 py-2 text-right font-semibold">MM</th>
                  <th className="px-3 py-2 text-right font-semibold">OM</th>
                  <th className="px-3 py-2 text-right font-semibold">Percentage</th>
                  <th className="px-3 py-2 font-semibold">Grade</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredRows.map((r) => (
                  <tr key={r.mark_id} className="hover:bg-slate-50/70">
                    {mode !== "student" ? (
                      <td className="px-3 py-2 font-medium text-slate-900">
                        {r.student_name}
                      </td>
                    ) : null}
                    {mode !== "student" ? (
                      <td className="px-3 py-2 text-slate-600">{r.class_label}</td>
                    ) : null}
                    <td className="px-3 py-2 font-medium">{r.assessment_name}</td>
                    <td className="px-3 py-2 tabular-nums text-slate-500">{r.assessment_date}</td>
                    <td className="px-3 py-2">{r.subject_name}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.max_marks}</td>
                    <td className="px-3 py-2 text-right font-semibold tabular-nums">
                      {r.obtained_marks !== null ? r.obtained_marks : r.status}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {r.percentage !== null ? `${r.percentage}%` : "—"}
                    </td>
                    <td className="px-3 py-2">
                      {r.grade ? <Badge tone="blue">{r.grade}</Badge> : "—"}
                    </td>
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
