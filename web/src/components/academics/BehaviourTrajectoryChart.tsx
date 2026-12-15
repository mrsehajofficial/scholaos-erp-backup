"use client";

import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import React, { useState } from "react";
import { Badge, Card } from "@/components/ui/primitives";
import type { BehaviourTrajectoryPoint } from "@/lib/behaviour-api";

export function BehaviourTrajectoryChart({
  title = "Behaviour & Conduct Progression",
  subtitle = "Chronological conduct score (Baseline 75 — rises upward as student behaviour improves)",
  points,
  baseline = 75,
  currentScore,
  netDelta,
  emptyMessage = "No behaviour observations recorded yet. Record positive improvements or observations to generate the progression graph.",
}: {
  title?: string;
  subtitle?: string;
  points: BehaviourTrajectoryPoint[];
  baseline?: number;
  currentScore?: number;
  netDelta?: number;
  emptyMessage?: string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const effectiveDelta =
    netDelta !== undefined
      ? netDelta
      : points.length > 0
        ? Number((points[points.length - 1].score - baseline).toFixed(1))
        : 0;
  const latestScore =
    currentScore !== undefined
      ? currentScore
      : points.length > 0
        ? points[points.length - 1].score
        : baseline;

  const isImproving = effectiveDelta > 0;
  const isDeclining = effectiveDelta < 0;
  const lineColor = isDeclining ? "#d97706" : isImproving ? "#059669" : "#2563eb";
  const areaFillColor = isDeclining
    ? "rgba(217, 119, 6, 0.08)"
    : isImproving
      ? "rgba(5, 150, 105, 0.09)"
      : "rgba(37, 99, 235, 0.08)";

  return (
    <Card className="space-y-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          <p className="text-xs text-slate-500">{subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hoverIdx !== null && points[hoverIdx] ? (
            <span className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-800">
              {points[hoverIdx].title ? `${points[hoverIdx].title} • ` : ""}
              {points[hoverIdx].date || points[hoverIdx].label}:{" "}
              <strong>{points[hoverIdx].score} / 100</strong>
              {points[hoverIdx].delta !== undefined && points[hoverIdx].delta !== 0
                ? ` (${points[hoverIdx].delta > 0 ? `+${points[hoverIdx].delta}` : points[hoverIdx].delta})`
                : ""}
            </span>
          ) : null}

          <Badge tone={isImproving ? "green" : isDeclining ? "amber" : "blue"}>
            <span className="inline-flex items-center gap-1 tabular-nums">
              {isImproving ? (
                <ArrowUpRight className="h-3.5 w-3.5" />
              ) : isDeclining ? (
                <ArrowDownRight className="h-3.5 w-3.5" />
              ) : (
                <Minus className="h-3.5 w-3.5" />
              )}
              <span>
                Score: {latestScore}/100 (
                {effectiveDelta > 0
                  ? `+${effectiveDelta} Improving`
                  : effectiveDelta < 0
                    ? `${effectiveDelta} Needs Support`
                    : "Baseline Steady"}
                )
              </span>
            </span>
          </Badge>
        </div>
      </div>

      {points.length === 0 ? (
        <div className="flex h-52 items-center justify-center rounded-lg border border-dashed border-slate-200 bg-slate-50/60 px-6 text-center text-xs text-slate-500">
          {emptyMessage}
        </div>
      ) : (
        <div className="w-full overflow-x-auto">
          <svg viewBox="0 0 560 205" className="h-52 w-full min-w-[340px]">
            {[0, 25, 50, 75, 100].map((val) => {
              const y = 168 - (val / 100) * 140;
              const isBase = val === baseline;
              return (
                <g key={val}>
                  <line
                    x1={44}
                    y1={y}
                    x2={538}
                    y2={y}
                    stroke={isBase ? "#94a3b8" : "#e2e8f0"}
                    strokeDasharray={isBase ? "4 3" : "2 3"}
                    strokeWidth={isBase ? 1.2 : 1}
                  />
                  <text
                    x={38}
                    y={y + 3}
                    textAnchor="end"
                    fontSize="9.5"
                    fontWeight={isBase ? "600" : "400"}
                    fill={isBase ? "#334155" : "#64748b"}
                  >
                    {val}
                  </text>
                </g>
              );
            })}

            {(() => {
              const step = points.length > 1 ? 476 / (points.length - 1) : 0;
              const coords = points.map((pt, idx) => {
                const x = points.length === 1 ? 290 : 52 + idx * step;
                const clamped = Math.max(0, Math.min(100, pt.score));
                const y = 168 - (clamped / 100) * 140;
                return { x, y, pt };
              });

              const linePath = coords
                .map((c, i) => `${i === 0 ? "M" : "L"} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`)
                .join(" ");
              const areaPath =
                coords.length > 1
                  ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} 168 L ${coords[0].x.toFixed(1)} 168 Z`
                  : "";

              return (
                <>
                  {areaPath ? <path d={areaPath} fill={areaFillColor} /> : null}
                  <path
                    d={linePath}
                    fill="none"
                    stroke={lineColor}
                    strokeWidth={2.5}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {coords.map((c, idx) => {
                    const ptDelta = c.pt.delta ?? 0;
                    const dotColor =
                      idx === 0
                        ? "#64748b"
                        : ptDelta > 0
                          ? "#059669"
                          : ptDelta < 0
                            ? "#e11d48"
                            : "#2563eb";
                    const showLabel =
                      points.length <= 8 ||
                      idx === 0 ||
                      idx === points.length - 1 ||
                      idx % Math.ceil(points.length / 6) === 0;

                    return (
                      <g
                        key={`${c.pt.label}-${idx}`}
                        onMouseEnter={() => setHoverIdx(idx)}
                        onMouseLeave={() => setHoverIdx(null)}
                        className="cursor-pointer"
                      >
                        <circle
                          cx={c.x}
                          cy={c.y}
                          r={hoverIdx === idx ? 6 : 4}
                          fill={dotColor}
                          stroke="#ffffff"
                          strokeWidth={1.8}
                        />
                        {showLabel ? (
                          <text
                            x={c.x}
                            y={188}
                            textAnchor="middle"
                            fontSize="9"
                            fill="#64748b"
                          >
                            {c.pt.label.slice(0, 12)}
                          </text>
                        ) : null}
                      </g>
                    );
                  })}
                </>
              );
            })()}
          </svg>
        </div>
      )}
    </Card>
  );
}
