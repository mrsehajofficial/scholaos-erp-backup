"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ClassTestPerformancePanel } from "@/components/register/ClassTestPerformancePanel";
import { Badge, Card } from "@/components/ui/primitives";
import {
  type SchoolAveragesResponse,
  getSchoolRegisterAverages,
} from "@/lib/register-api";

export function SchoolAveragesCard() {
  const [data, setData] = useState<SchoolAveragesResponse | null>(null);
  const [reportView, setReportView] = useState<
    "all" | "tasks" | "happy_calling" | "ptm" | "notebook_checking"
  >("tasks");
  const [classFilter, setClassFilter] = useState<string>("all");
  const [activeKey, setActiveKey] = useState<string>("ldp_performance");
  const [hcSheetKey, setHcSheetKey] = useState<string>("all");
  const [ptmSheetKey, setPtmSheetKey] = useState<string>("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    async (opts?: { hc?: string; ptm?: string }) => {
      const nextHc = opts?.hc ?? hcSheetKey;
      const nextPtm = opts?.ptm ?? ptmSheetKey;
      setLoading(true);
      setError(null);
      try {
        const res = await getSchoolRegisterAverages({
          happy_calling_sheet_key: nextHc,
          ptm_sheet_key: nextPtm,
        });
        setData(res);
        // Auto-select first category with filled data if current is empty
        const currentHasData = res.categories.some(
          (c) => c.key === activeKey && c.classes_filled > 0,
        );
        if (!currentHasData) {
          const firstFilled = res.categories.find((c) => c.classes_filled > 0);
          if (firstFilled) setActiveKey(firstFilled.key);
        }
      } catch (err) {
        // Silently hide if user does not have leadership access
        const msg = err instanceof Error ? err.message : "";
        if (msg.toLowerCase().includes("leadership") || msg.includes("403")) {
          setData(null);
        } else {
          setError(msg || "Could not load school averages.");
        }
      } finally {
        setLoading(false);
      }
    },
    [activeKey, hcSheetKey, ptmSheetKey],
  );

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !data) {
    return (
      <Card className="p-4">
        <p className="text-xs text-slate-500">Loading whole-school task &amp; exam averages...</p>
      </Card>
    );
  }
  if (error) {
    return (
      <Card className="p-4">
        <p className="text-xs text-rose-600">{error}</p>
      </Card>
    );
  }
  if (!data) return null;

  const activeCategory =
    data.categories.find((c) => c.key === activeKey) ?? data.categories[0] ?? null;

  const allSectionLabels = Array.from(
    new Set([
      ...(data.categories.flatMap((c) => c.classes.map((r) => r.section_label))),
      ...(data.happy_calling?.classes.map((r) => r.section_label) ?? []),
      ...(data.ptm?.classes.map((r) => r.section_label) ?? []),
      ...(data.notebook_checking?.rows.map((r) => r.section_label) ?? []),
    ]),
  ).sort();

  const matchesClass = (lbl: string) => classFilter === "all" || lbl === classFilter;
  const showTasks = reportView === "all" || reportView === "tasks";
  const showHc = reportView === "all" || reportView === "happy_calling";
  const showPtm = reportView === "all" || reportView === "ptm";
  const showNb = reportView === "all" || reportView === "notebook_checking";

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-bold text-slate-900">
            School-Wide Task, Call, PTM &amp; Checking Reports
          </h3>
          <p className="text-xs text-slate-500">
            Select a report table and optional class/section filter ({data.session_name})
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select report table"
            value={reportView}
            onChange={(e) =>
              setReportView(
                e.target.value as "all" | "tasks" | "happy_calling" | "ptm" | "notebook_checking",
              )
            }
            className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-bold text-slate-800"
          >
            <option value="tasks">All Task &amp; Exam Averages (LDP / Obs / Exams / Bookset)</option>
            <option value="happy_calling">Happy Calling Report</option>
            <option value="ptm">PTM Record Report</option>
            <option value="notebook_checking">Notebook &amp; Book Checking</option>
            <option value="all">Show All Tables Together</option>
          </select>

          <select
            aria-label="Filter by class and section"
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800"
          >
            <option value="all">All Classes &amp; Sections</option>
            {allSectionLabels.map((lbl) => (
              <option key={lbl} value={lbl}>
                {lbl}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => void load()}
            className="h-8 cursor-pointer rounded-md border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Refresh
          </button>
        </div>
      </div>

      {/* Category Summary Tiles (Whole School Avg per Task) */}
      {showTasks ? (
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
        {data.categories.map((cat) => {
          const isActive = cat.key === activeCategory?.key;
          return (
            <button
              key={cat.key}
              type="button"
              onClick={() => setActiveKey(cat.key)}
              className={`cursor-pointer rounded-xl border p-3 text-left transition ${
                isActive
                  ? "border-blue-600 bg-blue-50/70 ring-1 ring-blue-500"
                  : "border-slate-200 bg-white hover:bg-slate-50"
              }`}
            >
              <p className="truncate text-[11px] font-bold uppercase tracking-wide text-slate-500">
                {cat.title}
              </p>
              <p className="mt-1 text-xl font-extrabold tabular-nums text-slate-900">
                {cat.whole_school_avg_pct !== null ? `${cat.whole_school_avg_pct}%` : "—"}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                {cat.whole_school_avg_score !== null && cat.max_score !== null
                  ? `Avg ${cat.whole_school_avg_score}/${cat.max_score} • `
                  : ""}
                {cat.classes_filled} sheet(s)
              </p>
            </button>
          );
        })}
        </div>
      ) : null}

      {/* Per-Class Breakdown + Combined Whole-School Average Row */}
      {showTasks && activeCategory ? (
        activeCategory.classes.filter((r) => matchesClass(r.section_label)).length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-200 py-5 text-center text-xs text-slate-500">
            No {activeCategory.title} entries have been saved by teachers yet.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-100 text-[11px] font-bold uppercase text-slate-600">
                  <th className="px-3 py-2">Class &amp; Section</th>
                  <th className="px-3 py-2">Sheet / Term</th>
                  <th className="px-3 py-2 text-center">Students Marked</th>
                  <th className="px-3 py-2 text-center">Average Score</th>
                  <th className="px-3 py-2 text-right">Average %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {activeCategory.classes
                  .filter((r) => matchesClass(r.section_label))
                  .map((row, i) => (
                  <tr key={`${row.section_id}-${row.sheet_title}-${i}`} className="hover:bg-slate-50">
                    <td className="px-3 py-2 font-semibold text-slate-900">{row.section_label}</td>
                    <td className="px-3 py-2 text-slate-600">{row.sheet_title}</td>
                    <td className="px-3 py-2 text-center tabular-nums">{row.students_marked}</td>
                    <td className="px-3 py-2 text-center font-semibold tabular-nums">
                      {row.avg_score} / {row.max_score}
                    </td>
                    <td className="px-3 py-2 text-right">
                      <Badge tone={row.avg_pct >= 75 ? "green" : row.avg_pct >= 50 ? "blue" : "amber"}>
                        {row.avg_pct.toFixed(1)}%
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-blue-200 bg-blue-50 text-xs font-extrabold text-blue-950">
                  <td colSpan={2} className="px-3 py-2.5">
                    Whole School Average ({activeCategory.classes_filled} Class Sheet
                    {activeCategory.classes_filled === 1 ? "" : "s"})
                  </td>
                  <td className="px-3 py-2.5 text-center tabular-nums">
                    {activeCategory.total_students_marked}
                  </td>
                  <td className="px-3 py-2.5 text-center tabular-nums">
                    {activeCategory.whole_school_avg_score !== null && activeCategory.max_score !== null
                      ? `${activeCategory.whole_school_avg_score} / ${activeCategory.max_score}`
                      : "—"}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {activeCategory.whole_school_avg_pct !== null
                      ? `${activeCategory.whole_school_avg_pct.toFixed(1)}%`
                      : "—"}
                    {activeCategory.weighted_student_avg_pct !== null &&
                    activeCategory.weighted_student_avg_pct !==
                      activeCategory.whole_school_avg_pct ? (
                      <span className="ml-1.5 text-[10px] font-semibold text-blue-800">
                        (Weighted: {activeCategory.weighted_student_avg_pct.toFixed(1)}%)
                      </span>
                    ) : null}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )
      ) : null}

      {/* Whole-School Happy Calling Report */}
      {showHc && data.happy_calling ? (
        <div className="space-y-3 border-t border-slate-200 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                Happy Calling — Whole School Report
              </h4>
              <p className="text-xs text-slate-500">
                Percentage breakdown of all parent calls across every class ({data.happy_calling.classes_filled}{" "}
                sheet(s) • {data.happy_calling.total_called} parent(s) called)
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter Happy Calling month"
                value={hcSheetKey}
                onChange={(e) => {
                  const val = e.target.value;
                  setHcSheetKey(val);
                  void load({ hc: val });
                }}
                className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800"
              >
                <option value="all">All Months</option>
                {(data.happy_calling.available_sheets ?? []).map((sh) => (
                  <option key={sh.key} value={sh.key}>
                    {sh.label}
                  </option>
                ))}
              </select>
              <Badge tone={data.happy_calling.total_called > 0 ? "green" : "neutral"}>
                {data.happy_calling.total_called} Called
              </Badge>
            </div>
          </div>

          {data.happy_calling.total_called === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-200 py-4 text-center text-xs text-slate-500">
              No Happy Calling entries saved yet. Percentages will appear here automatically as
              teachers record calls.
            </p>
          ) : (
            <>
              <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {data.happy_calling.breakdown.map((item) => {
                  const tone =
                    item.label === "Satisfied"
                      ? "bg-emerald-500"
                      : item.label === "All OK, No Problem"
                        ? "bg-blue-500"
                        : item.label === "Call Not Picked"
                          ? "bg-amber-500"
                          : "bg-slate-500";
                  return (
                    <div
                      key={item.label}
                      className="rounded-xl border border-slate-200 bg-slate-50/60 p-3"
                    >
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-bold text-slate-800">{item.label}</span>
                        <span className="font-extrabold tabular-nums text-slate-900">
                          {item.pct.toFixed(1)}%
                        </span>
                      </div>
                      <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                        <div
                          className={`h-full rounded-full ${tone}`}
                          style={{ width: `${Math.min(100, Math.max(0, item.pct))}%` }}
                        />
                      </div>
                      <p className="mt-1 text-[11px] text-slate-500">
                        {item.count} of {data.happy_calling?.total_called} parents
                      </p>
                    </div>
                  );
                })}
              </div>

              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-100 text-[11px] font-bold uppercase text-slate-600">
                      <th className="px-3 py-2">Class &amp; Section</th>
                      <th className="px-3 py-2">Month / Sheet</th>
                      <th className="px-3 py-2 text-center">Called</th>
                      <th className="px-3 py-2 text-center text-emerald-700">Satisfied</th>
                      <th className="px-3 py-2 text-center text-blue-700">All OK</th>
                      <th className="px-3 py-2 text-center text-amber-700">Not Picked</th>
                      <th className="px-3 py-2 text-right">Other</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {data.happy_calling.classes
                      .filter((r) => matchesClass(r.section_label))
                      .map((row, i) => (
                      <tr
                        key={`${row.section_id}-${row.sheet_title}-${i}`}
                        className="hover:bg-slate-50"
                      >
                        <td className="px-3 py-2 font-semibold text-slate-900">
                          {row.section_label}
                        </td>
                        <td className="px-3 py-2 text-slate-600">{row.sheet_title}</td>
                        <td className="px-3 py-2 text-center tabular-nums">{row.total_called}</td>
                        <td className="px-3 py-2 text-center font-semibold text-emerald-700 tabular-nums">
                          {row.satisfied_pct.toFixed(1)}%
                        </td>
                        <td className="px-3 py-2 text-center font-semibold text-blue-700 tabular-nums">
                          {row.all_ok_pct.toFixed(1)}%
                        </td>
                        <td className="px-3 py-2 text-center font-semibold text-amber-700 tabular-nums">
                          {row.not_picked_pct.toFixed(1)}%
                        </td>
                        <td className="px-3 py-2 text-right text-slate-600 tabular-nums">
                          {row.other_pct.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      ) : null}

      {/* Whole-School PTM Record Report (Present/Absent % + Feedback %) */}
      {showPtm && data.ptm ? (
        <div className="space-y-3 border-t border-slate-200 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                PTM Record — Whole School Report
              </h4>
              <p className="text-xs text-slate-500">
                Attendance &amp; parent feedback breakdown across every class (
                {data.ptm.classes_filled} sheet(s) • {data.ptm.total_students} parent record(s))
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter PTM date"
                value={ptmSheetKey}
                onChange={(e) => {
                  const val = e.target.value;
                  setPtmSheetKey(val);
                  void load({ ptm: val });
                }}
                className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800"
              >
                <option value="all">All PTM Dates</option>
                {(data.ptm.available_sheets ?? []).map((sh) => (
                  <option key={sh.key} value={sh.key}>
                    {sh.label}
                  </option>
                ))}
              </select>
              <Badge tone={data.ptm.total_students > 0 ? "blue" : "neutral"}>
                {data.ptm.present} Present / {data.ptm.absent} Absent
              </Badge>
            </div>
          </div>

          {data.ptm.total_students === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-200 py-4 text-center text-xs text-slate-500">
              No PTM Record entries saved yet. Attendance &amp; feedback percentages will appear
              here automatically as teachers record PTMs.
            </p>
          ) : (
            <>
              {/* Present vs Absent Cards */}
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-emerald-900">Present in PTM</span>
                    <span className="text-base font-extrabold tabular-nums text-emerald-800">
                      {data.ptm.present_pct.toFixed(1)}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-emerald-200/70">
                    <div
                      className="h-full rounded-full bg-emerald-600"
                      style={{ width: `${Math.min(100, Math.max(0, data.ptm.present_pct))}%` }}
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-emerald-800">
                    {data.ptm.present} of {data.ptm.total_students} parents attended
                  </p>
                </div>

                <div className="rounded-xl border border-rose-200 bg-rose-50/70 p-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-rose-900">Absent in PTM</span>
                    <span className="text-base font-extrabold tabular-nums text-rose-800">
                      {data.ptm.absent_pct.toFixed(1)}%
                    </span>
                  </div>
                  <div className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full bg-rose-200/70">
                    <div
                      className="h-full rounded-full bg-rose-500"
                      style={{ width: `${Math.min(100, Math.max(0, data.ptm.absent_pct))}%` }}
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-rose-800">
                    {data.ptm.absent} of {data.ptm.total_students} parents absent
                  </p>
                </div>
              </div>

              {/* Feedback Breakdown Cards */}
              {data.ptm.total_feedback > 0 ? (
                <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {data.ptm.feedback_breakdown.map((item) => {
                    const tone = item.label.includes("Very Happy")
                      ? "bg-emerald-600"
                      : item.label.includes("Satisfied")
                        ? "bg-blue-500"
                        : item.label.includes("Study")
                          ? "bg-amber-500"
                          : "bg-slate-500";
                    return (
                      <div
                        key={item.label}
                        className="rounded-xl border border-slate-200 bg-slate-50/60 p-3"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-bold text-slate-800">{item.label}</span>
                          <span className="font-extrabold tabular-nums text-slate-900">
                            {item.pct.toFixed(1)}%
                          </span>
                        </div>
                        <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                          <div
                            className={`h-full rounded-full ${tone}`}
                            style={{ width: `${Math.min(100, Math.max(0, item.pct))}%` }}
                          />
                        </div>
                        <p className="mt-1 text-[11px] text-slate-500">
                          {item.count} of {data.ptm?.total_feedback} feedbacks
                        </p>
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {/* Per-Class PTM Breakdown Table */}
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-100 text-[11px] font-bold uppercase text-slate-600">
                      <th className="px-3 py-2">Class &amp; Section</th>
                      <th className="px-3 py-2">PTM / Sheet</th>
                      <th className="px-3 py-2 text-center text-emerald-700">Present %</th>
                      <th className="px-3 py-2 text-center text-rose-700">Absent %</th>
                      <th className="px-3 py-2 text-center text-blue-700">Satisfied</th>
                      <th className="px-3 py-2 text-center text-emerald-700">Very Happy</th>
                      <th className="px-3 py-2 text-right text-amber-700">Needs Study</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {data.ptm.classes
                      .filter((r) => matchesClass(r.section_label))
                      .map((row, i) => (
                      <tr
                        key={`${row.section_id}-${row.sheet_title}-${i}`}
                        className="hover:bg-slate-50"
                      >
                        <td className="px-3 py-2 font-semibold text-slate-900">
                          {row.section_label}
                        </td>
                        <td className="px-3 py-2 text-slate-600">{row.sheet_title}</td>
                        <td className="px-3 py-2 text-center font-semibold text-emerald-700 tabular-nums">
                          {row.present_pct.toFixed(1)}%
                        </td>
                        <td className="px-3 py-2 text-center font-semibold text-rose-700 tabular-nums">
                          {row.absent_pct.toFixed(1)}%
                        </td>
                        <td className="px-3 py-2 text-center font-semibold text-blue-700 tabular-nums">
                          {row.satisfied_pct.toFixed(1)}%
                        </td>
                        <td className="px-3 py-2 text-center font-semibold text-emerald-700 tabular-nums">
                          {row.very_happy_pct.toFixed(1)}%
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-amber-700 tabular-nums">
                          {row.needs_study_pct.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      ) : null}

      {/* Whole-School Notebook & Book Checking Report */}
      {showNb && data.notebook_checking ? (
        <div className="space-y-3 border-t border-slate-200 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-sm font-bold text-slate-900">
                Notebook &amp; Book Checking — Whole School Report
              </h4>
              <p className="text-xs text-slate-500">
                Combined checking percentage across all Subject Teacher Diaries (
                {data.notebook_checking.sheets_filled} sheet(s) •{" "}
                {data.notebook_checking.total_checked_items} entries)
              </p>
            </div>
            <Badge tone={data.notebook_checking.total_checked_items > 0 ? "green" : "neutral"}>
              {data.notebook_checking.checked_pct.toFixed(1)}% Checked
            </Badge>
          </div>

          {data.notebook_checking.total_checked_items === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-200 py-4 text-center text-xs text-slate-500">
              No Notebook &amp; Book Checking entries saved yet.
            </p>
          ) : (
            <>
              <div className="grid gap-2.5 sm:grid-cols-3">
                {[
                  {
                    label: "Checked (✓)",
                    count: data.notebook_checking.checked,
                    pct: data.notebook_checking.checked_pct,
                    bar: "bg-emerald-600",
                    text: "text-emerald-800",
                  },
                  {
                    label: "Not Checked (✗)",
                    count: data.notebook_checking.not_checked,
                    pct: data.notebook_checking.not_checked_pct,
                    bar: "bg-rose-500",
                    text: "text-rose-800",
                  },
                  {
                    label: "Incomplete (—)",
                    count: data.notebook_checking.incomplete,
                    pct: data.notebook_checking.incomplete_pct,
                    bar: "bg-slate-500",
                    text: "text-slate-700",
                  },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-xl border border-slate-200 bg-slate-50/60 p-3"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-800">{item.label}</span>
                      <span className={`font-extrabold tabular-nums ${item.text}`}>
                        {item.pct.toFixed(1)}%
                      </span>
                    </div>
                    <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className={`h-full rounded-full ${item.bar}`}
                        style={{ width: `${Math.min(100, Math.max(0, item.pct))}%` }}
                      />
                    </div>
                    <p className="mt-1 text-[11px] text-slate-500">
                      {item.count} of {data.notebook_checking?.total_checked_items} checks
                    </p>
                  </div>
                ))}
              </div>

              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-100 text-[11px] font-bold uppercase text-slate-600">
                      <th className="px-3 py-2">Class &amp; Section</th>
                      <th className="px-3 py-2">Subject</th>
                      <th className="px-3 py-2">Term</th>
                      <th className="px-3 py-2 text-center text-emerald-700">Checked %</th>
                      <th className="px-3 py-2 text-center text-rose-700">Not Checked %</th>
                      <th className="px-3 py-2 text-right text-slate-700">Incomplete %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {data.notebook_checking.rows
                      .filter((r) => matchesClass(r.section_label))
                      .map((row, i) => (
                      <tr
                        key={`${row.section_label}-${row.subject_name}-${row.term}-${i}`}
                        className="hover:bg-slate-50"
                      >
                        <td className="px-3 py-2 font-semibold text-slate-900">
                          {row.section_label}
                        </td>
                        <td className="px-3 py-2 text-slate-700">{row.subject_name}</td>
                        <td className="px-3 py-2 text-slate-600">{row.term}</td>
                        <td className="px-3 py-2 text-center font-semibold text-emerald-700 tabular-nums">
                          {row.checked_pct.toFixed(1)}%
                        </td>
                        <td className="px-3 py-2 text-center font-semibold text-rose-700 tabular-nums">
                          {row.not_checked_pct.toFixed(1)}%
                        </td>
                        <td className="px-3 py-2 text-right font-semibold text-slate-600 tabular-nums">
                          {row.incomplete_pct.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      ) : null}
      <div className="pt-2">
        <ClassTestPerformancePanel />
      </div>
    </Card>
  );
}
