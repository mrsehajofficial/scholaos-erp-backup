"use client";

import React, { useEffect, useState } from "react";
import { Alert, Badge, Card, Input } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";

export interface StudentPerfMonthPoint {
  month: string;
  month_num: number;
  label: string;
  academic_score: number | null;
  exams_count: number;
  behaviour_delta: number;
  behaviour_points: number;
  behaviour_index: number;
  behaviour_count: number;
  overall_score: number;
}

export interface StudentPerfGraphsResponse {
  year: number;
  student_id: string;
  student_name: string;
  admission_no: string;
  behaviour_baseline: number;
  summary: {
    academic_avg: number | null;
    exams_count: number;
    behaviour_raw_total: number;
    behaviour_index: number;
    behaviour_count: number;
    overall_score: number;
    trend: "increasing" | "decreasing" | "flat";
  };
  months: StudentPerfMonthPoint[];
}

function MetricLineChart({
  points,
  color,
  fillColor,
  unit = "%",
  referenceLine,
}: {
  points: Array<{ label: string; value: number | null; tooltip: string }>;
  color: string;
  fillColor: string;
  unit?: string;
  referenceLine?: number;
}) {
  const width = 760;
  const height = 250;
  const padL = 44;
  const padR = 20;
  const padT = 24;
  const padB = 34;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const yFor = (val: number) =>
    padT + ((100 - Math.max(0, Math.min(100, val))) / 100) * innerH;
  const xFor = (idx: number) =>
    points.length <= 1 ? padL + innerW / 2 : padL + (idx / (points.length - 1)) * innerW;

  const valid = points
    .map((p, idx) => ({ ...p, idx }))
    .filter((p): p is { label: string; value: number; tooltip: string; idx: number } =>
      p.value !== null,
    );

  const linePath = valid
    .map((p, i) => `${i === 0 ? "M" : "L"} ${xFor(p.idx).toFixed(1)} ${yFor(p.value).toFixed(1)}`)
    .join(" ");

  const areaPath =
    valid.length >= 2
      ? `${linePath} L ${xFor(valid[valid.length - 1].idx).toFixed(1)} ${(height - padB).toFixed(1)} L ${xFor(valid[0].idx).toFixed(1)} ${(height - padB).toFixed(1)} Z`
      : "";

  const ticks = [0, 25, 50, 75, 100];

  return (
    <div className="w-full overflow-x-auto">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-64 w-full min-w-[520px]">
        {ticks.map((t) => {
          const y = yFor(t);
          return (
            <g key={t}>
              <line
                x1={padL}
                x2={width - padR}
                y1={y}
                y2={y}
                stroke={t === referenceLine ? "#64748b" : "#e2e8f0"}
                strokeWidth={t === referenceLine ? 1.25 : 0.75}
                strokeDasharray={t === referenceLine ? "4 3" : undefined}
              />
              <text x={padL - 6} y={y + 3.5} textAnchor="end" fontSize={9} fill="#64748b">
                {t}
              </text>
            </g>
          );
        })}

        {areaPath ? <path d={areaPath} fill={fillColor} opacity={0.4} /> : null}
        {linePath ? <path d={linePath} fill="none" stroke={color} strokeWidth={2.5} /> : null}

        {points.map((p, i) => {
          const cx = xFor(i);
          return (
            <g key={`${p.label}-${i}`}>
              {p.value !== null ? (
                <>
                  <circle
                    cx={cx}
                    cy={yFor(p.value)}
                    r={4}
                    fill={color}
                    stroke="#fff"
                    strokeWidth={1.5}
                  >
                    <title>{p.tooltip}</title>
                  </circle>
                  {points.length <= 12 ? (
                    <text
                      x={cx}
                      y={yFor(p.value) - 8}
                      textAnchor="middle"
                      fontSize={8.5}
                      fontWeight={700}
                      fill={color}
                    >
                      {`${Math.round(p.value)}${unit}`}
                    </text>
                  ) : null}
                </>
              ) : null}
              <text x={cx} y={height - 10} textAnchor="middle" fontSize={9.5} fill="#475569">
                {p.label}
              </text>
            </g>
          );
        })}

        {valid.length === 0 ? (
          <text
            x={padL + innerW / 2}
            y={padT + innerH / 2}
            textAnchor="middle"
            fontSize={11}
            fill="#94a3b8"
          >
            No records yet for this year
          </text>
        ) : null}
      </svg>
    </div>
  );
}

export function StudentPerformanceGraphs({
  studentId,
  compact = false,
}: {
  studentId: string;
  compact?: boolean;
}) {
  const [year, setYear] = useState<number>(() => new Date().getFullYear());
  const [data, setData] = useState<StudentPerfGraphsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!studentId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    apiRequest<StudentPerfGraphsResponse>(
      `/student-performance/${encodeURIComponent(studentId)}?year=${year}`,
    )
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Failed to load performance graphs.");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [studentId, year]);

  if (loading && !data) {
    return (
      <Card className="p-4 text-xs text-slate-500">Loading Academic, Behavioural &amp; Overall graphs...</Card>
    );
  }

  if (error) {
    return <Alert title="Performance Graphs">{error}</Alert>;
  }

  if (!data) return null;

  const { summary, months } = data;
  const rawSign = summary.behaviour_raw_total > 0 ? `+${summary.behaviour_raw_total}` : `${summary.behaviour_raw_total}`;

  return (
    <Card className={compact ? "space-y-4 p-4" : "space-y-4"}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            Student Performance Graphs — Academic, Behavioural &amp; Overall
          </h3>
          <p className="text-xs text-slate-500">
            Overall combines Academic (%) and Behavioural Score (baseline {data.behaviour_baseline},
            +5 per positive / -5 per negative point).
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge
            tone={
              summary.trend === "increasing"
                ? "green"
                : summary.trend === "decreasing"
                  ? "red"
                  : "neutral"
            }
          >
            {summary.trend === "increasing"
              ? "Increasing ↑"
              : summary.trend === "decreasing"
                ? "Decreasing ↓"
                : "Steady →"}
          </Badge>
          <div className="w-24">
            <Input
              type="number"
              value={String(year)}
              onChange={(e) => {
                const y = Number(e.target.value);
                if (y >= 2020 && y <= 2100) setYear(y);
              }}
            />
          </div>
        </div>
      </div>

      {/* Summary KPI Row */}
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-blue-700">
            Academic
          </p>
          <p className="mt-0.5 text-xl font-bold tabular-nums text-blue-950">
            {summary.academic_avg !== null ? `${summary.academic_avg}%` : "—"}
          </p>
          <p className="text-[11px] text-blue-800">{summary.exams_count} exam(s) recorded</p>
        </div>
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-emerald-700">
            Behavioural
          </p>
          <p className="mt-0.5 text-xl font-bold tabular-nums text-emerald-950">
            {summary.behaviour_index}%{" "}
            <span className="text-xs font-semibold text-emerald-700">({rawSign} pts)</span>
          </p>
          <p className="text-[11px] text-emerald-800">
            {summary.behaviour_count} approved observation(s)
          </p>
        </div>
        <div className="rounded-lg border border-indigo-200 bg-indigo-50/70 p-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-indigo-700">
            Overall (Academic + Behavioural)
          </p>
          <p className="mt-0.5 text-xl font-bold tabular-nums text-indigo-950">
            {summary.overall_score}%
          </p>
          <p className="text-[11px] text-indigo-800">
            {summary.academic_avg !== null
              ? "Average of Academic & Behavioural"
              : "Based on Behavioural (no exams yet)"}
          </p>
        </div>
      </div>

      {/* 3 Full-Width Graphs */}
      <div className="space-y-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="mb-2 text-sm font-bold text-blue-800">1. Academic Graph (%)</p>
          <MetricLineChart
            color="#2563eb"
            fillColor="#bfdbfe"
            points={months.map((m) => ({
              label: m.label,
              value: m.academic_score,
              tooltip:
                m.academic_score !== null
                  ? `${m.label}: ${m.academic_score}% (${m.exams_count} exam(s))`
                  : `${m.label}: No exam marks`,
            }))}
          />
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="mb-2 text-sm font-bold text-emerald-800">
            2. Behavioural Graph (Index %)
          </p>
          <MetricLineChart
            color="#059669"
            fillColor="#a7f3d0"
            referenceLine={data.behaviour_baseline}
            points={months.map((m) => ({
              label: m.label,
              value: m.behaviour_index,
              tooltip: `${m.label}: ${m.behaviour_index}% (Total pts: ${m.behaviour_points >= 0 ? "+" : ""}${m.behaviour_points}, ${m.behaviour_count} obs)`,
            }))}
          />
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="mb-2 text-sm font-bold text-indigo-800">
            3. Overall Graph (Total Combined %)
          </p>
          <MetricLineChart
            color="#4f46e5"
            fillColor="#c7d2fe"
            points={months.map((m) => ({
              label: m.label,
              value: m.overall_score,
              tooltip: `${m.label}: Overall ${m.overall_score}% (Acad: ${m.academic_score !== null ? `${m.academic_score}%` : "—"}, Beh: ${m.behaviour_index}%)`,
            }))}
          />
        </div>
      </div>
    </Card>
  );
}
