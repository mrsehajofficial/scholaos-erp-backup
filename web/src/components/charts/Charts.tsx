"use client";

import { BarChart3 } from "lucide-react";
import React, { useState } from "react";
import { Card } from "@/components/ui/primitives";

export interface ChartPoint {
  label: string;
  value: number;
  secondaryValue?: number;
}

function EmptyChart({ message }: { message: string }) {
  return (
    <div className="flex h-48 flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-slate-200 bg-slate-50/70 px-6 text-center">
      <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-400">
        <BarChart3 className="h-4 w-4" />
      </div>
      <p className="max-w-xs text-xs leading-relaxed text-slate-500">{message}</p>
    </div>
  );
}

export function LineChartCard({
  title,
  subtitle,
  data,
  valueSuffix = "%",
  color = "#2563eb",
  emptyMessage = "No trend records available yet.",
}: {
  title: string;
  subtitle?: string;
  data: ChartPoint[];
  valueSuffix?: string;
  color?: string;
  emptyMessage?: string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const maxVal = Math.max(100, ...data.map((d) => d.value), 1);
  const avgVal =
    data.length > 0
      ? Math.round((data.reduce((s, d) => s + d.value, 0) / data.length) * 10) / 10
      : null;

  return (
    <Card className="space-y-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div>
          <h3 className="text-sm font-bold tracking-tight text-slate-900">{title}</h3>
          {subtitle ? <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p> : null}
        </div>
        {hoverIdx !== null && data[hoverIdx] ? (
          <span className="rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold tabular-nums text-blue-800">
            {data[hoverIdx].label}: {data[hoverIdx].value.toLocaleString()}
            {valueSuffix}
          </span>
        ) : avgVal !== null ? (
          <span className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold tabular-nums text-slate-600">
            Avg: {avgVal.toLocaleString()}
            {valueSuffix}
          </span>
        ) : null}
      </div>

      {data.length === 0 ? (
        <EmptyChart message={emptyMessage} />
      ) : (
        <div className="w-full overflow-x-auto">
          <svg viewBox="0 0 520 192" className="h-48 w-full min-w-[320px]">
            {[0, 25, 50, 75, 100].map((pct) => {
              const y = 156 - (pct / 100) * 130;
              return (
                <g key={pct}>
                  <line
                    x1={40}
                    y1={y}
                    x2={506}
                    y2={y}
                    stroke="#f1f5f9"
                    strokeWidth={1}
                  />
                  <text
                    x={34}
                    y={y + 3}
                    textAnchor="end"
                    fontSize="9.5"
                    fill="#64748b"
                  >
                    {Math.round((pct / 100) * maxVal)}
                  </text>
                </g>
              );
            })}
            {(() => {
              const step = data.length > 1 ? 448 / (data.length - 1) : 0;
              const pts = data.map((d, i) => {
                const x = data.length === 1 ? 270 : 48 + i * step;
                const y = 156 - (d.value / maxVal) * 130;
                return { x, y, d };
              });
              const pathD = pts
                .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
                .join(" ");
              const areaD =
                pts.length > 1
                  ? `${pathD} L ${pts[pts.length - 1].x.toFixed(1)} 156 L ${pts[0].x.toFixed(1)} 156 Z`
                  : "";
              return (
                <>
                  {areaD ? <path d={areaD} fill={color} fillOpacity={0.07} /> : null}
                  {hoverIdx !== null && pts[hoverIdx] ? (
                    <line
                      x1={pts[hoverIdx].x}
                      y1={24}
                      x2={pts[hoverIdx].x}
                      y2={156}
                      stroke="#cbd5e1"
                      strokeDasharray="3 3"
                      strokeWidth={1}
                    />
                  ) : null}
                  <path
                    d={pathD}
                    fill="none"
                    stroke={color}
                    strokeWidth={2.4}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {pts.map((p, i) => (
                    <g
                      key={p.d.label + i}
                      onMouseEnter={() => setHoverIdx(i)}
                      onMouseLeave={() => setHoverIdx(null)}
                      className="cursor-pointer"
                    >
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={hoverIdx === i ? 5.5 : 3.8}
                        fill={color}
                        stroke="#ffffff"
                        strokeWidth={1.8}
                      />
                      {data.length <= 10 || i === 0 || i === data.length - 1 || i % 2 === 0 ? (
                        <text
                          x={p.x}
                          y={176}
                          textAnchor="middle"
                          fontSize="9.5"
                          fill="#64748b"
                        >
                          {p.d.label.slice(0, 11)}
                        </text>
                      ) : null}
                    </g>
                  ))}
                </>
              );
            })()}
          </svg>
        </div>
      )}
    </Card>
  );
}

export function BarChartCard({
  title,
  subtitle,
  data,
  valueSuffix = "",
  color = "#2563eb",
  emptyMessage = "No chart data available yet.",
}: {
  title: string;
  subtitle?: string;
  data: ChartPoint[];
  valueSuffix?: string;
  color?: string;
  emptyMessage?: string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const maxVal = Math.max(...data.map((d) => d.value), 1);
  const sumVal = data.reduce((s, d) => s + d.value, 0);

  return (
    <Card className="space-y-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div>
          <h3 className="text-sm font-bold tracking-tight text-slate-900">{title}</h3>
          {subtitle ? <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p> : null}
        </div>
        {hoverIdx !== null && data[hoverIdx] ? (
          <span className="rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold tabular-nums text-blue-800">
            {data[hoverIdx].label}: {data[hoverIdx].value.toLocaleString()}
            {valueSuffix}
          </span>
        ) : data.length > 0 && valueSuffix !== "%" ? (
          <span className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold tabular-nums text-slate-600">
            Total: {sumVal.toLocaleString()}
            {valueSuffix}
          </span>
        ) : null}
      </div>

      {data.length === 0 ? (
        <EmptyChart message={emptyMessage} />
      ) : (
        <div className="w-full overflow-x-auto">
          <svg viewBox="0 0 520 192" className="h-48 w-full min-w-[320px]">
            {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
              const y = 156 - ratio * 130;
              return (
                <g key={ratio}>
                  <line
                    x1={42}
                    y1={y}
                    x2={506}
                    y2={y}
                    stroke="#f1f5f9"
                    strokeWidth={1}
                  />
                  <text
                    x={36}
                    y={y + 3}
                    textAnchor="end"
                    fontSize="9.5"
                    fill="#64748b"
                  >
                    {Math.round(ratio * maxVal).toLocaleString()}
                  </text>
                </g>
              );
            })}
            {data.map((d, i) => {
              const slotW = 450 / Math.max(data.length, 1);
              const barW = Math.min(34, Math.max(12, slotW * 0.56));
              const x = 48 + i * slotW + (slotW - barW) / 2;
              const barH = (d.value / maxVal) * 130;
              const y = 156 - barH;
              return (
                <g
                  key={d.label + i}
                  onMouseEnter={() => setHoverIdx(i)}
                  onMouseLeave={() => setHoverIdx(null)}
                  className="cursor-pointer"
                >
                  <rect
                    x={x}
                    y={y}
                    width={barW}
                    height={Math.max(barH, 2)}
                    rx={4}
                    fill={color}
                    fillOpacity={hoverIdx === null || hoverIdx === i ? 1 : 0.65}
                  />
                  <text
                    x={x + barW / 2}
                    y={175}
                    textAnchor="middle"
                    fontSize="9.5"
                    fill="#64748b"
                  >
                    {d.label.slice(0, 10)}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </Card>
  );
}

export function DonutChartCard({
  title,
  subtitle,
  segments,
  emptyMessage = "No breakdown data available yet.",
}: {
  title: string;
  subtitle?: string;
  segments: Array<{ label: string; value: number; color: string }>;
  emptyMessage?: string;
}) {
  const total = segments.reduce((acc, s) => acc + Math.max(0, s.value), 0);
  const r = 52;
  const c = 2 * Math.PI * r;
  let offset = 0;

  return (
    <Card className="space-y-3.5">
      <div className="border-b border-slate-100 pb-2.5">
        <h3 className="text-sm font-bold tracking-tight text-slate-900">{title}</h3>
        {subtitle ? <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p> : null}
      </div>
      {total <= 0 ? (
        <EmptyChart message={emptyMessage} />
      ) : (
        <div className="flex flex-wrap items-center gap-6 py-2">
          <svg viewBox="0 0 144 144" className="h-36 w-36 shrink-0">
            <circle cx={72} cy={72} r={r} fill="none" stroke="#f1f5f9" strokeWidth={16} />
            {segments.map((seg) => {
              const frac = Math.max(0, seg.value) / total;
              const dash = frac * c;
              const segOffset = offset;
              offset += dash;
              return (
                <circle
                  key={seg.label}
                  cx={72}
                  cy={72}
                  r={r}
                  fill="none"
                  stroke={seg.color}
                  strokeWidth={16}
                  strokeDasharray={`${dash} ${c - dash}`}
                  strokeDashoffset={-segOffset}
                  transform="rotate(-90 72 72)"
                />
              );
            })}
            <text
              x={72}
              y={66}
              textAnchor="middle"
              fontSize="9"
              fontWeight="600"
              fill="#64748b"
            >
              TOTAL
            </text>
            <text
              x={72}
              y={81}
              textAnchor="middle"
              fontSize="13.5"
              fontWeight="700"
              fill="#0f172a"
            >
              {total.toLocaleString()}
            </text>
          </svg>
          <div className="min-w-[160px] flex-1 space-y-2">
            {segments.map((seg) => {
              const pct = total > 0 ? Math.round((seg.value / total) * 100) : 0;
              return (
                <div
                  key={seg.label}
                  className="flex items-center justify-between rounded-md border border-slate-100 bg-slate-50/70 px-2.5 py-1.5 text-xs"
                >
                  <span className="flex items-center gap-2 font-medium text-slate-700">
                    <span
                      className="inline-block h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: seg.color }}
                    />
                    <span className="truncate">{seg.label}</span>
                  </span>
                  <span className="ml-2 shrink-0 font-bold tabular-nums text-slate-900">
                    {seg.value.toLocaleString()}{" "}
                    <span className="font-normal text-slate-500">({pct}%)</span>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </Card>
  );
}

export function AreaChartCard({
  title,
  subtitle,
  data,
  valueSuffix = "",
  color = "#2563eb",
  emptyMessage = "No trend records available yet.",
}: {
  title: string;
  subtitle?: string;
  data: ChartPoint[];
  valueSuffix?: string;
  color?: string;
  emptyMessage?: string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const maxVal = Math.max(...data.map((d) => d.value), 1);
  const sumVal = data.reduce((s, d) => s + d.value, 0);

  return (
    <Card className="space-y-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div>
          <h3 className="text-sm font-bold tracking-tight text-slate-900">{title}</h3>
          {subtitle ? <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p> : null}
        </div>
        {hoverIdx !== null && data[hoverIdx] ? (
          <span className="rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold tabular-nums text-blue-800">
            {data[hoverIdx].label}: {data[hoverIdx].value.toLocaleString()}
            {valueSuffix}
          </span>
        ) : data.length > 0 ? (
          <span className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold tabular-nums text-slate-600">
            Total: {sumVal.toLocaleString()}
            {valueSuffix}
          </span>
        ) : null}
      </div>

      {data.length === 0 ? (
        <EmptyChart message={emptyMessage} />
      ) : (
        <div className="w-full overflow-x-auto">
          <svg viewBox="0 0 520 192" className="h-48 w-full min-w-[320px]">
            {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
              const y = 156 - ratio * 130;
              return (
                <g key={ratio}>
                  <line
                    x1={42}
                    y1={y}
                    x2={506}
                    y2={y}
                    stroke="#f1f5f9"
                    strokeWidth={1}
                  />
                  <text x={36} y={y + 3} textAnchor="end" fontSize="9.5" fill="#64748b">
                    {Math.round(ratio * maxVal).toLocaleString()}
                  </text>
                </g>
              );
            })}
            {(() => {
              const step = data.length > 1 ? 450 / (data.length - 1) : 0;
              const pts = data.map((d, i) => {
                const x = data.length === 1 ? 260 : 48 + i * step;
                const y = 156 - (d.value / maxVal) * 130;
                return { x, y, d };
              });
              const lineD = pts
                .map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
                .join(" ");
              const areaD =
                pts.length > 1
                  ? `${lineD} L ${pts[pts.length - 1].x.toFixed(1)} 156 L ${pts[0].x.toFixed(1)} 156 Z`
                  : "";
              return (
                <>
                  {areaD ? <path d={areaD} fill={color} fillOpacity={0.11} /> : null}
                  <path
                    d={lineD}
                    fill="none"
                    stroke={color}
                    strokeWidth={2.4}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                  {pts.map((p, i) => (
                    <g
                      key={p.d.label + i}
                      onMouseEnter={() => setHoverIdx(i)}
                      onMouseLeave={() => setHoverIdx(null)}
                      className="cursor-pointer"
                    >
                      <circle
                        cx={p.x}
                        cy={p.y}
                        r={hoverIdx === i ? 5.5 : 3.8}
                        fill={color}
                        stroke="#ffffff"
                        strokeWidth={1.8}
                      />
                      {data.length <= 10 || i === 0 || i === data.length - 1 || i % 2 === 0 ? (
                        <text x={p.x} y={176} textAnchor="middle" fontSize="9.5" fill="#64748b">
                          {p.d.label.slice(0, 10)}
                        </text>
                      ) : null}
                    </g>
                  ))}
                </>
              );
            })()}
          </svg>
        </div>
      )}
    </Card>
  );
}

export function GroupedBarChartCard({
  title,
  subtitle,
  data,
  primaryLabel = "Primary",
  secondaryLabel = "Secondary",
  primaryColor = "#059669",
  secondaryColor = "#e11d48",
  emptyMessage = "No comparative data available yet.",
}: {
  title: string;
  subtitle?: string;
  data: Array<{ label: string; primary: number; secondary: number }>;
  primaryLabel?: string;
  secondaryLabel?: string;
  primaryColor?: string;
  secondaryColor?: string;
  emptyMessage?: string;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const maxVal = Math.max(...data.flatMap((d) => [d.primary, d.secondary]), 1);

  return (
    <Card className="space-y-3.5">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div>
          <h3 className="text-sm font-bold tracking-tight text-slate-900">{title}</h3>
          {subtitle ? <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p> : null}
        </div>
        <div className="flex items-center gap-3 text-xs text-slate-600">
          {hoverIdx !== null && data[hoverIdx] ? (
            <span className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-0.5 font-semibold tabular-nums text-slate-800">
              {data[hoverIdx].label}: {data[hoverIdx].primary} / {data[hoverIdx].secondary}
            </span>
          ) : null}
          <span className="flex items-center gap-1.5 font-medium">
            <span
              className="inline-block h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: primaryColor }}
            />
            {primaryLabel}
          </span>
          <span className="flex items-center gap-1.5 font-medium">
            <span
              className="inline-block h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: secondaryColor }}
            />
            {secondaryLabel}
          </span>
        </div>
      </div>

      {data.length === 0 ? (
        <EmptyChart message={emptyMessage} />
      ) : (
        <div className="w-full overflow-x-auto">
          <svg viewBox="0 0 520 192" className="h-48 w-full min-w-[320px]">
            {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
              const y = 156 - ratio * 130;
              return (
                <g key={ratio}>
                  <line
                    x1={42}
                    y1={y}
                    x2={506}
                    y2={y}
                    stroke="#f1f5f9"
                    strokeWidth={1}
                  />
                  <text x={36} y={y + 3} textAnchor="end" fontSize="9.5" fill="#64748b">
                    {Math.round(ratio * maxVal)}
                  </text>
                </g>
              );
            })}
            {data.map((d, i) => {
              const slotW = 450 / Math.max(data.length, 1);
              const barW = Math.min(20, Math.max(8, slotW * 0.28));
              const cx = 48 + i * slotW + slotW / 2;
              const h1 = (d.primary / maxVal) * 130;
              const h2 = (d.secondary / maxVal) * 130;
              return (
                <g
                  key={d.label + i}
                  onMouseEnter={() => setHoverIdx(i)}
                  onMouseLeave={() => setHoverIdx(null)}
                  className="cursor-pointer"
                >
                  <rect
                    x={cx - barW - 1.5}
                    y={156 - h1}
                    width={barW}
                    height={Math.max(h1, 2)}
                    rx={3}
                    fill={primaryColor}
                  />
                  <rect
                    x={cx + 1.5}
                    y={156 - h2}
                    width={barW}
                    height={Math.max(h2, 2)}
                    rx={3}
                    fill={secondaryColor}
                  />
                  <text x={cx} y={176} textAnchor="middle" fontSize="9.5" fill="#64748b">
                    {d.label.slice(0, 10)}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </Card>
  );
}
