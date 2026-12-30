"use client";

import { Check, RefreshCw, Save, Sparkles } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card, StatCard } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";
import { LDP_SKILL_COLUMNS } from "@/lib/register-api";

type SkillVal = "" | "yes" | "half" | "no" | "pending";

interface TeacherLdpRow {
  staff_id: string;
  user_id: string | null;
  name: string;
  designation: string;
  cells: Record<string, SkillVal>;
  remark: string;
  score: number | null;
  max_score: number;
  percentage: number | null;
  marked_count: number;
}

interface TeacherLdpResponse {
  month: string;
  available_months: string[];
  can_edit: boolean;
  max_score: number;
  teachers: TeacherLdpRow[];
  summary: {
    total_teachers: number;
    marked_count: number;
    average_score: number | null;
    average_percentage: number | null;
  };
  updated_at?: string | null;
  updated_by?: string;
}

interface MyTeacherLdpReport {
  teacher_name: string;
  average_score: number | null;
  average_percentage: number | null;
  months_evaluated: number;
  history: Array<{
    month: string;
    score: number | null;
    max_score: number;
    percentage: number;
    marked_count: number;
    cells: Record<string, SkillVal>;
    remark: string;
    updated_at?: string | null;
    updated_by?: string;
  }>;
}

const CYCLE_ORDER: SkillVal[] = ["", "yes", "half", "no"];

function nextCellVal(cur: SkillVal | undefined): SkillVal {
  const idx = CYCLE_ORDER.indexOf(cur ?? "");
  return CYCLE_ORDER[(idx + 1) % CYCLE_ORDER.length];
}

function cellLabel(v: SkillVal | undefined): string {
  if (v === "yes") return "✓";
  if (v === "half") return "½";
  if (v === "no") return "✗";
  return "·";
}

function cellClass(v: SkillVal | undefined): string {
  if (v === "yes") return "border-emerald-300 bg-emerald-50 text-emerald-700";
  if (v === "half") return "border-amber-300 bg-amber-50 text-amber-700";
  if (v === "no") return "border-rose-300 bg-rose-50 text-rose-700";
  return "border-slate-200 bg-white text-slate-400 hover:bg-slate-50";
}

function computeScore(cells: Record<string, SkillVal>): { score: number | null; pct: number | null } {
  let total = 0;
  let marked = 0;
  for (const col of LDP_SKILL_COLUMNS) {
    const v = cells[col.id];
    if (v === "yes") {
      total += 1;
      marked += 1;
    } else if (v === "half") {
      total += 0.5;
      marked += 1;
    } else if (v === "no") {
      marked += 1;
    }
  }
  if (marked === 0) return { score: null, pct: null };
  const s = Math.round(total * 100) / 100;
  return { score: s, pct: Math.round((s / 19) * 1000) / 10 };
}

export function TeacherLdpSkillsPanel() {
  const currentMonth = new Date().toISOString().slice(0, 7);
  const [month, setMonth] = useState(currentMonth);
  const [data, setData] = useState<TeacherLdpResponse | null>(null);
  const [draft, setDraft] = useState<
    Record<string, { cells: Record<string, SkillVal>; remark: string }>
  >({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async (targetMonth: string) => {
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<TeacherLdpResponse>(
        `/register/teacher-ldp-skills?month=${encodeURIComponent(targetMonth)}`,
      );
      setData(res);
      const nextDraft: Record<string, { cells: Record<string, SkillVal>; remark: string }> = {};
      for (const t of res.teachers) {
        nextDraft[t.staff_id] = { cells: { ...(t.cells ?? {}) }, remark: t.remark ?? "" };
      }
      setDraft(nextDraft);
      setDirty(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Teacher LDP Skills.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(month);
  }, [load, month]);

  const setCell = (staffId: string, skillId: string, val: SkillVal) => {
    setDraft((prev) => {
      const row = prev[staffId] ?? { cells: {}, remark: "" };
      return { ...prev, [staffId]: { ...row, cells: { ...row.cells, [skillId]: val } } };
    });
    setDirty(true);
  };

  const markAllYes = (staffId: string) => {
    const cells: Record<string, SkillVal> = {};
    for (const col of LDP_SKILL_COLUMNS) cells[col.id] = "yes";
    setDraft((prev) => {
      const row = prev[staffId] ?? { cells: {}, remark: "" };
      return { ...prev, [staffId]: { ...row, cells } };
    });
    setDirty(true);
  };

  const setRemark = (staffId: string, remark: string) => {
    setDraft((prev) => {
      const row = prev[staffId] ?? { cells: {}, remark: "" };
      return { ...prev, [staffId]: { ...row, remark } };
    });
    setDirty(true);
  };

  async function handleSave() {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<TeacherLdpResponse>("/register/teacher-ldp-skills", {
        method: "PUT",
        body: JSON.stringify({ month, entries: draft }),
      });
      setData(res);
      setDirty(false);
      setNotice(`Saved Teacher LDP Skills for ${res.month}. Results synced to each teacher's report.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save Teacher LDP Skills.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div>
          <h3 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
            <Sparkles className="h-4 w-4 text-blue-600" />
            Teacher LDP Skills Register (19 Marks)
          </h3>
          <p className="text-xs text-slate-500">
            {data?.can_edit
              ? "Evaluate teachers on the same 19 LDP skills as students (✓ = 1, ½ = 0.5, ✗ = 0). Scores automatically sync to each teacher's Performance Report."
              : "Your monthly LDP Skills evaluation report."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-800"
          />
          <Button type="button" size="sm" variant="secondary" onClick={() => void load(month)}>
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </Button>
          {data?.can_edit ? (
            <Button type="button" size="sm" disabled={saving || !dirty} onClick={() => void handleSave()}>
              <Save className="h-3.5 w-3.5" />
              {saving ? "Saving..." : "Save Report"}
            </Button>
          ) : null}
        </div>
      </div>

      {error ? <Alert title="Teacher LDP Skills">{error}</Alert> : null}
      {notice ? (
        <Alert title="Teacher LDP Skills" tone="success">
          {notice}
        </Alert>
      ) : null}

      {data ? (
        <div className="grid gap-3 sm:grid-cols-3">
          <StatCard label="Teachers Listed" value={data.summary.total_teachers} />
          <StatCard label="Teachers Marked" value={data.summary.marked_count} />
          <StatCard
            label="Whole School Teacher Avg"
            value={
              data.summary.average_score !== null
                ? `${data.summary.average_score} / 19 (${data.summary.average_percentage}%)`
                : "—"
            }
          />
        </div>
      ) : null}

      {loading ? (
        <p className="py-6 text-center text-xs text-slate-500">Loading Teacher LDP Skills...</p>
      ) : !data?.teachers.length ? (
        <p className="py-6 text-center text-xs text-slate-500">
          No teacher records available for this view.
        </p>
      ) : (
        <div className="max-w-full overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-max min-w-full table-fixed border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-300 bg-slate-50 text-[10px] font-bold uppercase text-slate-700">
                <th className="sticky left-0 z-20 w-[200px] min-w-[200px] border-r border-slate-300 bg-slate-50 px-3 py-2.5 shadow-[2px_0_4px_-2px_rgba(15,23,42,0.12)]">
                  Teacher
                </th>
                {LDP_SKILL_COLUMNS.map((col) => (
                  <th
                    key={col.id}
                    title={col.label}
                    className="w-[84px] min-w-[84px] border-r border-slate-200 px-1.5 py-2.5 text-center align-bottom"
                  >
                    <div className="whitespace-normal break-words text-[10px] leading-snug">
                      {col.label}
                    </div>
                  </th>
                ))}
                <th className="w-[84px] min-w-[84px] border-r border-slate-200 px-2 py-2.5 text-center align-bottom">
                  Score / 19
                </th>
                <th className="w-[74px] min-w-[74px] border-r border-slate-200 px-2 py-2.5 text-center align-bottom">
                  %
                </th>
                <th className="w-[170px] min-w-[170px] px-2.5 py-2.5 align-bottom">Remark</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {data.teachers.map((t) => {
                const row = draft[t.staff_id] ?? { cells: t.cells ?? {}, remark: t.remark ?? "" };
                const { score, pct } = computeScore(row.cells);
                return (
                  <tr key={t.staff_id} className="group hover:bg-slate-50/60">
                    <td className="sticky left-0 z-10 w-[200px] min-w-[200px] border-r border-slate-300 bg-white px-3 py-2 shadow-[2px_0_4px_-2px_rgba(15,23,42,0.12)] group-hover:bg-slate-50">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="truncate font-bold text-slate-900">{t.name}</div>
                          <div className="truncate text-[10px] text-slate-500">
                            {t.designation}
                          </div>
                        </div>
                        {data.can_edit ? (
                          <button
                            type="button"
                            onClick={() => markAllYes(t.staff_id)}
                            title="Mark all 19 skills ✓"
                            className="inline-flex shrink-0 items-center gap-0.5 rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 hover:bg-emerald-100"
                          >
                            <Check className="h-3 w-3" />
                            All
                          </button>
                        ) : null}
                      </div>
                    </td>
                    {LDP_SKILL_COLUMNS.map((col) => {
                      const val = row.cells[col.id] ?? "";
                      return (
                        <td
                          key={col.id}
                          className="w-[84px] min-w-[84px] border-r border-slate-200 p-1 text-center"
                        >
                          <button
                            type="button"
                            disabled={!data.can_edit}
                            onClick={() => setCell(t.staff_id, col.id, nextCellVal(val))}
                            title={`${col.label}: click to cycle ✓ / ½ / ✗`}
                            className={`h-7 w-7 rounded border text-xs font-black transition ${cellClass(val)} disabled:cursor-default`}
                          >
                            {cellLabel(val)}
                          </button>
                        </td>
                      );
                    })}
                    <td className="border-r border-slate-200 px-2 py-2 text-center font-extrabold text-slate-900">
                      {score !== null ? `${score} / 19` : "—"}
                    </td>
                    <td className="border-r border-slate-200 px-2 py-2 text-center">
                      {pct !== null ? (
                        <Badge tone={pct >= 75 ? "green" : pct >= 50 ? "amber" : "red"}>
                          {pct}%
                        </Badge>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td className="px-2 py-1.5">
                      {data.can_edit ? (
                        <input
                          type="text"
                          value={row.remark}
                          onChange={(e) => setRemark(t.staff_id, e.target.value)}
                          placeholder="Remark..."
                          className="w-36 rounded border border-slate-200 px-2 py-1 text-[11px]"
                        />
                      ) : (
                        <span className="text-[11px] text-slate-600">{row.remark || "—"}</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function MyTeacherLdpReportCard() {
  const [report, setReport] = useState<MyTeacherLdpReport | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiRequest<MyTeacherLdpReport>("/register/teacher-ldp-skills/me")
      .then((res) => setReport(res))
      .catch(() => setReport(null))
      .finally(() => setLoading(false));
  }, []);

  if (loading || !report || report.history.length === 0) return null;

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
            <Sparkles className="h-4 w-4 text-blue-600" />
            My LDP Skills Report (19 Marks)
          </h3>
          <p className="text-xs text-slate-500">
            Evaluated across {report.months_evaluated} month(s)
          </p>
        </div>
        {report.average_score !== null ? (
          <Badge tone={(report.average_percentage ?? 0) >= 75 ? "green" : "amber"}>
            Avg: {report.average_score} / 19 ({report.average_percentage}%)
          </Badge>
        ) : null}
      </div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {report.history.map((h) => (
          <div key={h.month} className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-800">{h.month}</span>
              <Badge tone={h.percentage >= 75 ? "green" : h.percentage >= 50 ? "amber" : "red"}>
                {h.score} / 19 ({h.percentage}%)
              </Badge>
            </div>
            {h.remark ? (
              <p className="mt-1 text-[11px] italic text-slate-600">{h.remark}</p>
            ) : null}
          </div>
        ))}
      </div>
    </Card>
  );
}
