"use client";

import { BarChart3, RefreshCw } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card, StatCard } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";

interface ClassTestClassRow {
  section_label: string;
  obtained: number;
  max_total: number;
  entries: number;
  sheets: number;
  percentage: number | null;
}

interface ClassTestSubjectRow {
  section_label: string;
  subject_name: string;
  teacher_name: string;
  obtained: number;
  max_total: number;
  entries: number;
  sheets: number;
  percentage: number | null;
}

interface ClassTestTeacherRow {
  staff_id: string;
  teacher_name: string;
  obtained: number;
  max_total: number;
  entries: number;
  sheets: number;
  percentage: number | null;
  classes: string[];
  subjects: string[];
}

interface ClassTestPerformanceResponse {
  whole_school: {
    percentage: number | null;
    obtained: number;
    max_total: number;
    entries_count: number;
    sheets_count: number;
  };
  by_class: ClassTestClassRow[];
  by_subject: ClassTestSubjectRow[];
  by_teacher: ClassTestTeacherRow[];
}

function pctTone(pct: number | null): "green" | "amber" | "red" | "neutral" {
  if (pct === null) return "neutral";
  if (pct >= 75) return "green";
  if (pct >= 50) return "amber";
  return "red";
}

export function ClassTestPerformancePanel() {
  const [data, setData] = useState<ClassTestPerformanceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState<"class" | "subject" | "teacher">("class");
  const [classFilter, setClassFilter] = useState<string>("all");
  const [teacherFilter, setTeacherFilter] = useState<string>("all");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<ClassTestPerformanceResponse>(
        "/register/class-test-performance",
      );
      setData(res);
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !data) {
    return (
      <Card className="p-4 text-xs text-slate-500">Loading Class Test Performance...</Card>
    );
  }
  if (!data) return null;

  const classOptions = Array.from(
    new Set([
      ...data.by_class.map((r) => r.section_label),
      ...data.by_subject.map((r) => r.section_label),
    ]),
  ).sort();

  const subjectRows =
    classFilter === "all"
      ? data.by_subject
      : data.by_subject.filter((r) => r.section_label === classFilter);

  const teacherRows =
    teacherFilter === "all"
      ? data.by_teacher
      : data.by_teacher.filter((r) => r.staff_id === teacherFilter);

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
            <BarChart3 className="h-4 w-4 text-blue-600" />
            Class Test Performance (Live Auto-Updated)
          </h3>
          <p className="text-xs text-slate-500">
            Automatically updates whenever teachers save Class Test (Term-I &amp; II) marks.
          </p>
        </div>
        <Button type="button" size="sm" variant="secondary" onClick={() => void load()}>
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </Button>
      </div>

      {/* Whole School Summary */}
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard
          label="Whole School Class Test Avg"
          value={
            data.whole_school.percentage !== null ? `${data.whole_school.percentage}%` : "—"
          }
          detail={`${data.whole_school.obtained} / ${data.whole_school.max_total} marks`}
        />
        <StatCard label="Class-Test Sheets Saved" value={data.whole_school.sheets_count} />
        <StatCard label="Total Marks Entries" value={data.whole_school.entries_count} />
      </div>

      {/* 3 Breakdown Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: "class", label: "Class-wise Overall" },
            { id: "subject", label: "Subject-wise" },
            { id: "teacher", label: "Teacher-wise" },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setMode(t.id as "class" | "subject" | "teacher")}
              className={`rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                mode === t.id
                  ? "border-blue-600 bg-blue-600 text-white"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {mode === "subject" ? (
          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold"
          >
            <option value="all">All Classes</option>
            {classOptions.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        ) : null}

        {mode === "teacher" ? (
          <select
            value={teacherFilter}
            onChange={(e) => setTeacherFilter(e.target.value)}
            className="h-8 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold"
          >
            <option value="all">All Teachers</option>
            {data.by_teacher.map((t) => (
              <option key={t.staff_id} value={t.staff_id}>
                {t.teacher_name}
              </option>
            ))}
          </select>
        ) : null}
      </div>

      {data.whole_school.sheets_count === 0 ? (
        <p className="py-6 text-center text-xs text-slate-500">
          No class test marks entered yet. Averages will appear automatically as soon as teachers
          save Class Test (Term-I / Term-II) sheets.
        </p>
      ) : mode === "class" ? (
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[11px] font-bold uppercase text-slate-600">
              <tr>
                <th className="px-3 py-2">Class &amp; Section</th>
                <th className="px-3 py-2 text-center">Test Sheets</th>
                <th className="px-3 py-2 text-center">Marks Entries</th>
                <th className="px-3 py-2 text-center">Total Marks</th>
                <th className="px-3 py-2 text-right">Overall %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {data.by_class.map((r) => (
                <tr key={r.section_label}>
                  <td className="px-3 py-2 font-bold text-slate-900">{r.section_label}</td>
                  <td className="px-3 py-2 text-center">{r.sheets}</td>
                  <td className="px-3 py-2 text-center">{r.entries}</td>
                  <td className="px-3 py-2 text-center">
                    {r.obtained} / {r.max_total}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Badge tone={pctTone(r.percentage)}>
                      {r.percentage !== null ? `${r.percentage}%` : "—"}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : mode === "subject" ? (
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[11px] font-bold uppercase text-slate-600">
              <tr>
                <th className="px-3 py-2">Class &amp; Section</th>
                <th className="px-3 py-2">Subject</th>
                <th className="px-3 py-2">Teacher</th>
                <th className="px-3 py-2 text-center">Total Marks</th>
                <th className="px-3 py-2 text-right">Average %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {subjectRows.map((r) => (
                <tr key={`${r.section_label}-${r.subject_name}`}>
                  <td className="px-3 py-2 font-semibold text-slate-900">{r.section_label}</td>
                  <td className="px-3 py-2 font-bold text-slate-900">{r.subject_name}</td>
                  <td className="px-3 py-2 text-slate-600">{r.teacher_name}</td>
                  <td className="px-3 py-2 text-center">
                    {r.obtained} / {r.max_total}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Badge tone={pctTone(r.percentage)}>
                      {r.percentage !== null ? `${r.percentage}%` : "—"}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[11px] font-bold uppercase text-slate-600">
              <tr>
                <th className="px-3 py-2">Teacher</th>
                <th className="px-3 py-2">Classes Taught</th>
                <th className="px-3 py-2">Subjects</th>
                <th className="px-3 py-2 text-center">Total Marks</th>
                <th className="px-3 py-2 text-right">Overall Avg %</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {teacherRows.map((r) => (
                <tr key={r.staff_id}>
                  <td className="px-3 py-2 font-bold text-slate-900">{r.teacher_name}</td>
                  <td className="px-3 py-2 text-slate-600">{r.classes.join(", ")}</td>
                  <td className="px-3 py-2 text-slate-600">{r.subjects.join(", ")}</td>
                  <td className="px-3 py-2 text-center">
                    {r.obtained} / {r.max_total}
                  </td>
                  <td className="px-3 py-2 text-right">
                    <Badge tone={pctTone(r.percentage)}>
                      {r.percentage !== null ? `${r.percentage}%` : "—"}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function MyClassTestPerformanceCard() {
  const [data, setData] = useState<ClassTestPerformanceResponse | null>(null);

  useEffect(() => {
    apiRequest<ClassTestPerformanceResponse>("/register/class-test-performance/me")
      .then((res) => setData(res))
      .catch(() => setData(null));
  }, []);

  if (!data || data.whole_school.sheets_count === 0) return null;

  return (
    <Card className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1.5 text-sm font-extrabold text-slate-900">
            <BarChart3 className="h-4 w-4 text-blue-600" />
            My Class Test Average (All Classes &amp; Subjects)
          </h3>
          <p className="text-xs text-slate-500">
            Auto-calculated from {data.whole_school.sheets_count} saved Class Test sheet(s) (
            {data.whole_school.entries_count} marks)
          </p>
        </div>
        <Badge tone={pctTone(data.whole_school.percentage)}>
          Overall: {data.whole_school.percentage}%
        </Badge>
      </div>
      <div className="flex flex-wrap gap-2">
        {data.by_subject.map((r) => (
          <div
            key={`${r.section_label}-${r.subject_name}`}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px]"
          >
            <span className="font-bold text-slate-900">
              {r.section_label} • {r.subject_name}:
            </span>{" "}
            <span className="font-semibold text-blue-700">{r.percentage}%</span>
          </div>
        ))}
      </div>
    </Card>
  );
}
