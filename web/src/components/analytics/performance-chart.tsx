"use client";

import React from "react";
import type { StudentHistoryPoint } from "@/lib/phase5-api";

export function PerformanceTrajectoryChart({
  history,
}: {
  history: StudentHistoryPoint[];
}) {
  const graded = history.filter((h) => h.normalized_pct != null);
  if (graded.length === 0) {
    return (
      <p className="text-sm text-slate-500">
        No graded assessments available yet for a historical trajectory graph.
      </p>
    );
  }

  const w = 520;
  const h = 160;
  const padX = 32;
  const padY = 20;
  const plotW = w - padX * 2;
  const plotH = h - padY * 2;

  const coords = graded.map((pt, idx) => {
    const x =
      graded.length === 1
        ? padX + plotW / 2
        : padX + (idx / (graded.length - 1)) * plotW;
    const pct = Math.max(0, Math.min(100, pt.normalized_pct ?? 0));
    const y = padY + plotH - (pct / 100) * plotH;
    return { x, y, pct, label: pt.name };
  });

  const pointsAttr = coords.map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");

  return (
    <div className="space-y-2">
      <svg
        viewBox={`0 0 ${w} ${h}`}
        className="h-44 w-full rounded-lg border border-slate-200 bg-slate-50/70"
        role="img"
        aria-label="Historical Academic Trajectory Chart"
      >
        {[25, 50, 75, 100].map((tick) => {
          const y = padY + plotH - (tick / 100) * plotH;
          return (
            <g key={tick}>
              <line
                x1={padX}
                y1={y}
                x2={w - padX}
                y2={y}
                stroke="currentColor"
                strokeOpacity={0.12}
                strokeDasharray="3 3"
              />
              <text
                x={4}
                y={y + 3}
                fontSize="9"
                fill="currentColor"
                opacity={0.55}
              >
                {tick}%
              </text>
            </g>
          );
        })}
        {coords.length > 1 ? (
          <polyline
            fill="none"
            stroke="#2563eb"
            strokeWidth="2.5"
            points={pointsAttr}
          />
        ) : null}
        {coords.map((c, idx) => (
          <g key={`${c.label}-${idx}`}>
            <circle cx={c.x} cy={c.y} r="4.5" fill="#2563eb" />
            <text
              x={c.x}
              y={c.y - 8}
              textAnchor="middle"
              fontSize="9"
              fill="currentColor"
              fontWeight="600"
            >
              {c.pct.toFixed(0)}%
            </text>
          </g>
        ))}
      </svg>
      <div className="flex flex-wrap gap-2 text-xs text-slate-500">
        {graded.map((g) => (
          <span key={g.assessment_id} className="rounded bg-slate-100 px-2 py-0.5">
            {g.name} ({g.subject}): {g.normalized_pct}%
          </span>
        ))}
      </div>
    </div>
  );
}
