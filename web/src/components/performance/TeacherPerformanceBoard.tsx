"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { MyClassTestPerformanceCard } from "@/components/register/ClassTestPerformancePanel";
import { MyTeacherLdpReportCard } from "@/components/register/TeacherLdpSkillsPanel";
import { Alert, Badge, Button, Card, Input, PageHeader, Select } from "@/components/ui/primitives";
import {
  type TeacherBehaviourItem,
  type TeacherDeadlineItem,
  type TeacherLeaderboardResponse,
  type TeacherLeaderboardRow,
  type TeacherYearlyTrendResponse,
  createTeacherBehaviour,
  createTeacherDeadline,
  deleteTeacherBehaviour,
  getTeacherLeaderboard,
  getTeacherYearlyTrend,
  listTeacherBehaviour,
  listTeacherDeadlines,
  requestTeacherDeadlineChange,
  reviewTeacherDeadlineChange,
  toggleTeacherDeadlineComplete,
} from "@/lib/teacher-performance-api";

function currentMonthValue(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function formatScore(val: number): string {
  if (val > 0) return `+${val % 1 === 0 ? val.toFixed(0) : val.toFixed(1)}`;
  if (val < 0) return `${val % 1 === 0 ? val.toFixed(0) : val.toFixed(1)}`;
  return "0";
}

function NumberLineBar({ score, min = -4, max = 4 }: { score: number; min?: number; max?: number }) {
  const clamped = Math.max(min, Math.min(max, score));
  const span = max - min;
  const zeroPct = ((0 - min) / span) * 100;
  const valPct = ((clamped - min) / span) * 100;
  const left = Math.min(zeroPct, valPct);
  const width = Math.abs(valPct - zeroPct);
  const toneClass =
    score > 0 ? "bg-emerald-500" : score < 0 ? "bg-rose-500" : "bg-slate-400";

  return (
    <div className="w-36">
      <div className="relative h-2.5 rounded-full bg-slate-100">
        <div
          className="absolute top-0 bottom-0 w-px bg-slate-400"
          style={{ left: `${zeroPct}%` }}
        />
        {width > 0 ? (
          <div
            className={`absolute top-0 bottom-0 rounded-full ${toneClass}`}
            style={{ left: `${left}%`, width: `${width}%` }}
          />
        ) : (
          <div
            className="absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-slate-500"
            style={{ left: `${zeroPct}%` }}
          />
        )}
      </div>
      <div className="mt-0.5 flex justify-between text-[9px] font-medium text-slate-400">
        <span>{min}</span>
        <span>0</span>
        <span>+{max}</span>
      </div>
    </div>
  );
}

function NumberLineProgressionChart({
  data,
  month,
  bound,
}: {
  data: Array<{ date: string; day: number; delta: number; score: number }>;
  month: string;
  bound: number;
}) {
  const width = 760;
  const height = 220;
  const padL = 42;
  const padR = 16;
  const padT = 18;
  const padB = 28;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;
  const safeBound = Math.max(1, bound);
  const yFor = (val: number) =>
    padT + ((safeBound - Math.max(-safeBound, Math.min(safeBound, val))) / (2 * safeBound)) * innerH;
  const xFor = (idx: number) =>
    data.length <= 1 ? padL + innerW / 2 : padL + (idx / (data.length - 1)) * innerW;

  const zeroY = yFor(0);
  const pathD = data
    .map((pt, i) => {
      const x = xFor(i).toFixed(1);
      const y = yFor(pt.score).toFixed(1);
      if (i === 0) return `M ${x} ${y}`;
      const prevY = yFor(data[i - 1].score).toFixed(1);
      return `L ${x} ${prevY} L ${x} ${y}`;
    })
    .join(" ");

  const ticks = [-safeBound, -safeBound / 2, 0, safeBound / 2, safeBound];

  return (
    <div className="w-full overflow-x-auto">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-56 w-full min-w-[520px]">
        {/* Positive & negative subtle bands */}
        <rect x={padL} y={padT} width={innerW} height={zeroY - padT} fill="#ecfdf5" opacity={0.45} />
        <rect
          x={padL}
          y={zeroY}
          width={innerW}
          height={height - padB - zeroY}
          fill="#fff1f2"
          opacity={0.45}
        />

        {/* Horizontal gridlines + Y labels */}
        {ticks.map((t) => {
          const y = yFor(t);
          return (
            <g key={t}>
              <line
                x1={padL}
                x2={width - padR}
                y1={y}
                y2={y}
                stroke={t === 0 ? "#475569" : "#cbd5e1"}
                strokeWidth={t === 0 ? 1.5 : 0.75}
                strokeDasharray={t === 0 ? undefined : "4 4"}
              />
              <text
                x={padL - 8}
                y={y + 4}
                textAnchor="end"
                fontSize={10}
                fill={t === 0 ? "#0f172a" : "#64748b"}
                fontWeight={t === 0 ? 700 : 500}
              >
                {formatScore(Number(t.toFixed(1)))}
              </text>
            </g>
          );
        })}

        {/* Step line */}
        {pathD ? <path d={pathD} fill="none" stroke="#2563eb" strokeWidth={2.5} /> : null}

        {/* Data points */}
        {data.map((pt, i) => {
          const cx = xFor(i);
          const cy = yFor(pt.score);
          const color = pt.score > 0 ? "#059669" : pt.score < 0 ? "#e11d48" : "#475569";
          return (
            <g key={pt.date}>
              <circle cx={cx} cy={cy} r={pt.delta !== 0 ? 4.5 : 2.5} fill={color}>
                <title>
                  {`${month}-${String(pt.day).padStart(2, "0")}: ${formatScore(pt.score)} (change ${formatScore(pt.delta)})`}
                </title>
              </circle>
              {data.length <= 16 || i === 0 || i === data.length - 1 || i % 3 === 0 ? (
                <text
                  x={cx}
                  y={height - 8}
                  textAnchor="middle"
                  fontSize={10}
                  fill="#64748b"
                >
                  {pt.day}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function YearlyTrendLineChart({
  months,
}: {
  months: Array<{
    month: string;
    label: string;
    total_score: number;
    leave_score: number;
    syllabus_score: number;
    behaviour_score: number;
    complaint_score: number;
  }>;
}) {
  const width = 760;
  const height = 230;
  const padL = 42;
  const padR = 20;
  const padT = 20;
  const padB = 34;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;
  const maxAbs = Math.max(3, ...months.map((m) => Math.ceil(Math.abs(m.total_score))));
  const yFor = (val: number) =>
    padT + ((maxAbs - Math.max(-maxAbs, Math.min(maxAbs, val))) / (2 * maxAbs)) * innerH;
  const xFor = (idx: number) =>
    months.length <= 1 ? padL + innerW / 2 : padL + (idx / (months.length - 1)) * innerW;

  const zeroY = yFor(0);
  const pathD = months
    .map((m, i) => `${i === 0 ? "M" : "L"} ${xFor(i).toFixed(1)} ${yFor(m.total_score).toFixed(1)}`)
    .join(" ");
  const ticks = [-maxAbs, -maxAbs / 2, 0, maxAbs / 2, maxAbs];

  return (
    <div className="w-full overflow-x-auto">
      <svg viewBox={`0 0 ${width} ${height}`} className="h-60 w-full min-w-[520px]">
        <rect x={padL} y={padT} width={innerW} height={zeroY - padT} fill="#ecfdf5" opacity={0.45} />
        <rect
          x={padL}
          y={zeroY}
          width={innerW}
          height={height - padB - zeroY}
          fill="#fff1f2"
          opacity={0.45}
        />
        {ticks.map((t) => {
          const y = yFor(t);
          return (
            <g key={t}>
              <line
                x1={padL}
                x2={width - padR}
                y1={y}
                y2={y}
                stroke={t === 0 ? "#475569" : "#cbd5e1"}
                strokeWidth={t === 0 ? 1.5 : 0.75}
                strokeDasharray={t === 0 ? undefined : "4 4"}
              />
              <text
                x={padL - 8}
                y={y + 4}
                textAnchor="end"
                fontSize={10}
                fill={t === 0 ? "#0f172a" : "#64748b"}
                fontWeight={t === 0 ? 700 : 500}
              >
                {formatScore(Number(t.toFixed(1)))}
              </text>
            </g>
          );
        })}
        {pathD ? <path d={pathD} fill="none" stroke="#1d4ed8" strokeWidth={2.75} /> : null}
        {months.map((m, i) => {
          const cx = xFor(i);
          const cy = yFor(m.total_score);
          const dotColor = m.total_score > 0 ? "#059669" : m.total_score < 0 ? "#e11d48" : "#475569";
          return (
            <g key={m.month}>
              <circle cx={cx} cy={cy} r={5} fill={dotColor} stroke="#fff" strokeWidth={1.5}>
                <title>
                  {`${m.label} (${m.month}): ${formatScore(m.total_score)} | Leaves: ${formatScore(m.leave_score)}, Syllabus: ${formatScore(m.syllabus_score)}, Behaviour: ${formatScore(m.behaviour_score)}, Complaints: ${formatScore(m.complaint_score)}`}
                </title>
              </circle>
              <text
                x={cx}
                y={cy - 9}
                textAnchor="middle"
                fontSize={10}
                fontWeight={700}
                fill={dotColor}
              >
                {formatScore(m.total_score)}
              </text>
              <text x={cx} y={height - 10} textAnchor="middle" fontSize={11} fill="#334155">
                {m.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

const BEHAVIOUR_OPTIONS = [
  { key: "uniform_incomplete", label: "Uniform Incomplete (-1)" },
  { key: "english_speaking", label: "English Speaking Not Followed (-1)" },
  { key: "misbehaviour", label: "Misbehaviour (-1)" },
  { key: "exceptional_performance", label: "Exceptional Performance (+1)" },
];

export function TeacherPerformanceBoard({
  roleMode,
}: {
  roleMode: "admin" | "teacher";
}) {
  const isAdmin = roleMode === "admin";
  const [month, setMonth] = useState(currentMonthValue);
  const [board, setBoard] = useState<TeacherLeaderboardResponse | null>(null);
  const [behaviour, setBehaviour] = useState<TeacherBehaviourItem[]>([]);
  const [deadlines, setDeadlines] = useState<TeacherDeadlineItem[]>([]);
  const [selectedStaffId, setSelectedStaffId] = useState<string>("");
  const [activeSection, setActiveSection] = useState<"graphs" | "leaderboard">("graphs");
  const [profileModalStaffId, setProfileModalStaffId] = useState<string | null>(null);
  const [yearly, setYearly] = useState<TeacherYearlyTrendResponse | null>(null);
  const [yearlyYear, setYearlyYear] = useState<number>(() => new Date().getFullYear());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Admin behaviour form
  const [bStaffId, setBStaffId] = useState("");
  const [bDate, setBDate] = useState(todayIso);
  const [bCategory, setBCategory] = useState("uniform_incomplete");
  const [bReason, setBReason] = useState("");
  const [bDetails, setBDetails] = useState("");
  const [savingBeh, setSavingBeh] = useState(false);

  // Deadline form
  const [dStaffId, setDStaffId] = useState("");
  const [dTitle, setDTitle] = useState("");
  const [dDate, setDDate] = useState(todayIso);
  const [dNotes, setDNotes] = useState("");
  const [savingDl, setSavingDl] = useState(false);

  // Teacher deadline change-request form
  const [crDeadlineId, setCrDeadlineId] = useState<string | null>(null);
  const [crAction, setCrAction] = useState<"edit" | "delete">("edit");
  const [crTitle, setCrTitle] = useState("");
  const [crDate, setCrDate] = useState("");
  const [crReason, setCrReason] = useState("");
  const [savingCr, setSavingCr] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [lb, beh, dls] = await Promise.all([
        getTeacherLeaderboard(month),
        listTeacherBehaviour(month),
        listTeacherDeadlines(month),
      ]);
      setBoard(lb);
      setBehaviour(beh.items);
      setDeadlines(dls.items);
      if (lb.leaderboard.length > 0) {
        setSelectedStaffId((prev) => {
          if (!isAdmin) {
            return lb.my_staff_id ?? lb.leaderboard.find((r) => r.is_me)?.staff_id ?? "";
          }
          if (prev && lb.leaderboard.some((r) => r.staff_id === prev)) return prev;
          return lb.leaderboard[0].staff_id;
        });
        if (isAdmin) {
          setBStaffId((prev) => prev || lb.leaderboard[0].staff_id);
          setDStaffId((prev) => prev || lb.leaderboard[0].staff_id);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load teacher performance data.");
    } finally {
      setLoading(false);
    }
  }, [month, isAdmin]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!profileModalStaffId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setProfileModalStaffId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [profileModalStaffId]);

  useEffect(() => {
    if (!selectedStaffId) return;
    getTeacherYearlyTrend(selectedStaffId, yearlyYear)
      .then((res) => setYearly(res))
      .catch(() => setYearly(null));
  }, [selectedStaffId, yearlyYear]);

  const selectedTeacher: TeacherLeaderboardRow | null = useMemo(() => {
    if (!board) return null;
    if (!isAdmin) {
      return (
        board.leaderboard.find((r) => r.is_me || r.staff_id === board.my_staff_id) ?? null
      );
    }
    return (
      board.leaderboard.find((r) => r.staff_id === selectedStaffId) ??
      board.leaderboard[0] ??
      null
    );
  }, [board, selectedStaffId, isAdmin]);

  const rangeBound = useMemo(() => {
    const scores = (board?.leaderboard ?? []).map((r) => Math.abs(r.total_score));
    const maxAbs = Math.max(3, ...scores.map((s) => Math.ceil(s)));
    return maxAbs;
  }, [board]);

  const handleRecordBehaviour = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bStaffId || !bReason.trim()) {
      setError("Select a teacher and enter a reason.");
      return;
    }
    setError(null);
    setNotice(null);
    setSavingBeh(true);
    try {
      const created = await createTeacherBehaviour({
        staff_id: bStaffId,
        record_date: bDate,
        category: bCategory,
        reason: bReason.trim(),
        details: bDetails.trim(),
      });
      setNotice(
        `Recorded ${formatScore(created.score_delta)} (${created.category_label}) for ${created.staff_name}` +
          (created.notification_sent ? " and sent an alert notification." : "."),
      );
      setBReason("");
      setBDetails("");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to record behaviour entry.");
    } finally {
      setSavingBeh(false);
    }
  };

  const handleDeleteBehaviour = async (id: string) => {
    setError(null);
    setNotice(null);
    try {
      await deleteTeacherBehaviour(id);
      setNotice("Behaviour entry deleted.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete entry.");
    }
  };

  const handleAddDeadline = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dTitle.trim() || !dDate) {
      setError("Enter a syllabus target title and deadline date.");
      return;
    }
    setError(null);
    setNotice(null);
    setSavingDl(true);
    try {
      await createTeacherDeadline({
        staff_id: isAdmin && dStaffId ? dStaffId : undefined,
        title: dTitle.trim(),
        deadline_date: dDate,
        notes: dNotes.trim(),
      });
      setNotice("Syllabus completion deadline saved.");
      setDTitle("");
      setDNotes("");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save syllabus deadline.");
    } finally {
      setSavingDl(false);
    }
  };

  const handleToggleDeadline = async (id: string) => {
    setError(null);
    try {
      await toggleTeacherDeadlineComplete(id);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update deadline.");
    }
  };

  const handleRequestDeadlineChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!crDeadlineId || !crReason.trim()) {
      setError("Please provide a reason for the change request.");
      return;
    }
    setError(null);
    setNotice(null);
    setSavingCr(true);
    try {
      await requestTeacherDeadlineChange(crDeadlineId, {
        action: crAction,
        requested_title: crAction === "edit" ? crTitle.trim() || undefined : undefined,
        requested_deadline_date: crAction === "edit" ? crDate || undefined : undefined,
        reason: crReason.trim(),
      });
      setNotice("Change request sent to Admin for approval.");
      setCrDeadlineId(null);
      setCrReason("");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit change request.");
    } finally {
      setSavingCr(false);
    }
  };

  const handleReviewDeadlineChange = async (id: string, decision: "approve" | "reject") => {
    setError(null);
    setNotice(null);
    try {
      await reviewTeacherDeadlineChange(id, { decision });
      setNotice(
        decision === "approve"
          ? "Deadline change request approved."
          : "Deadline change request declined.",
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to review change request.");
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title={
          isAdmin
            ? "Teacher Performance, Behaviour & Leaderboard"
            : "My Monthly Performance & Leaderboard"
        }
        subtitle={
          board
            ? `Reporting window: ${board.period_start} to ${board.period_end}`
            : "Monthly number-line scoring centered around 0"
        }
        actions={
          <div className="w-40">
            <Input
              label="Month"
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
            />
          </div>
        }
      />

      {!isAdmin ? <MyTeacherLdpReportCard /> : null}
      {!isAdmin ? <MyClassTestPerformanceCard /> : null}

      {/* Clean scannable scoring legend */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200/80 bg-white px-4 py-2.5 text-[11px] shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <span className="font-bold uppercase tracking-wider text-slate-400">Scoring Rules:</span>
        <Badge tone="green">0 Leaves (no CL): +1</Badge>
        <Badge tone="neutral">1 CL used: 0</Badge>
        <Badge tone="red">Extra leave: -0.5 each</Badge>
        <Badge tone="green">Complaint on time: +1</Badge>
        <Badge tone="green">Exceptional work: +1</Badge>
        <Badge tone="red">Missed deadline / Uniform / English / Misbehaviour: -1</Badge>
      </div>

      {error ? <Alert title="Performance error">{error}</Alert> : null}
      {notice ? (
        <Alert title="Saved" tone="success">
          {notice}
        </Alert>
      ) : null}

      {/* Separate Section Tabs: Graphs vs Leaderboard */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        <button
          type="button"
          onClick={() => setActiveSection("graphs")}
          className={`rounded-lg px-4 py-2 text-xs font-semibold transition ${
            activeSection === "graphs"
              ? "bg-blue-600 text-white shadow-sm"
              : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
          }`}
        >
          {isAdmin ? "Performance Graphs & Register" : "My Performance Graphs"}
        </button>
        <button
          type="button"
          onClick={() => setActiveSection("leaderboard")}
          className={`rounded-lg px-4 py-2 text-xs font-semibold transition ${
            activeSection === "leaderboard"
              ? "bg-blue-600 text-white shadow-sm"
              : "bg-white text-slate-600 border border-slate-200 hover:bg-slate-50"
          }`}
        >
          Monthly Leaderboard
        </button>
      </div>

      {/* Monthly Leaderboard (Separate Section) */}
      {activeSection === "leaderboard" ? (
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Monthly Staff Leaderboard ({month})
            </h2>
            <p className="text-xs text-slate-500">
              {isAdmin
                ? "Ranked by net score (…, -1, 0, +1, …). Click any staff name to open their full performance stats."
                : "Ranked by net score (…, -1, 0, +1, …). For privacy, only your own performance graphs are visible in the My Performance Graphs tab."}
            </p>
          </div>
          {board?.is_current_month ? (
            <Badge tone="blue">Live: 1st of month → Today</Badge>
          ) : (
            <Badge tone="neutral">Closed Month</Badge>
          )}
        </div>

        {loading ? (
          <p className="text-xs text-slate-500">Calculating monthly scores...</p>
        ) : !board || board.leaderboard.length === 0 ? (
          <p className="text-xs text-slate-500">No active teachers found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 uppercase text-slate-500">
                  <th className="py-2 pr-3">Rank</th>
                  <th className="py-2 pr-3">Teacher</th>
                  <th className="py-2 pr-3">Leaves (CL: 1)</th>
                  <th className="py-2 pr-3">Syllabus Missed</th>
                  <th className="py-2 pr-3">Complaints On-Time</th>
                  <th className="py-2 pr-3">Behaviour</th>
                  <th className="py-2 pr-3">Number Line</th>
                  <th className="py-2 text-right">Net Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {board.leaderboard.map((row) => {
                  const canInspectRow = isAdmin || row.is_me;
                  return (
                  <tr
                    key={row.staff_id}
                    onClick={() => {
                      if (canInspectRow) setSelectedStaffId(row.staff_id);
                    }}
                    className={`transition ${
                      canInspectRow ? "cursor-pointer" : ""
                    } ${
                      selectedTeacher?.staff_id === row.staff_id
                        ? "bg-blue-50/70"
                        : canInspectRow
                          ? "hover:bg-slate-50"
                          : ""
                    }`}
                  >
                    <td className="py-2.5 pr-3 font-bold tabular-nums">
                      <Badge
                        tone={
                          row.rank === 1 ? "green" : row.rank <= 3 ? "blue" : "neutral"
                        }
                      >
                        #{row.rank}
                      </Badge>
                    </td>
                    <td className="py-2.5 pr-3">
                      {canInspectRow ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedStaffId(row.staff_id);
                            setProfileModalStaffId(row.staff_id);
                          }}
                          className="text-left font-semibold text-blue-700 hover:text-blue-900 hover:underline"
                        >
                          {row.staff_name}
                          {row.is_me ? (
                            <span className="ml-1.5 text-[10px] font-bold text-blue-600">(You)</span>
                          ) : null}
                        </button>
                      ) : (
                        <span className="font-semibold text-slate-800">{row.staff_name}</span>
                      )}
                      <p className="text-[11px] text-slate-500">
                        {row.employee_code} • {row.designation}
                      </p>
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums">
                      <span className="font-medium text-slate-800">{row.leaves_count}</span>
                      <span className="ml-1.5 text-slate-500">
                        ({formatScore(row.leave_score)})
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums">
                      <span className="font-medium text-slate-800">
                        {row.missed_deadlines_count}/{row.total_deadlines_count}
                      </span>
                      <span className="ml-1.5 text-slate-500">
                        ({formatScore(row.syllabus_score)})
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums">
                      <Badge tone={row.complaint_score > 0 ? "green" : "neutral"}>
                        {row.complaints_resolved_on_time} ({formatScore(row.complaint_score)})
                      </Badge>
                    </td>
                    <td className="py-2.5 pr-3 tabular-nums">
                      <Badge
                        tone={
                          row.behaviour_score > 0
                            ? "green"
                            : row.behaviour_score < 0
                              ? "red"
                              : "neutral"
                        }
                      >
                        {formatScore(row.behaviour_score)}
                      </Badge>
                    </td>
                    <td className="py-2.5 pr-3">
                      <NumberLineBar score={row.total_score} min={-rangeBound} max={rangeBound} />
                    </td>
                    <td className="py-2.5 text-right font-bold tabular-nums">
                      <span
                        className={
                          row.total_score > 0
                            ? "text-emerald-700"
                            : row.total_score < 0
                              ? "text-rose-700"
                              : "text-slate-700"
                        }
                      >
                        {formatScore(row.total_score)}
                      </span>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      ) : null}

      {/* Graphs Section (Separate Section) */}
      {activeSection === "graphs" ? (
      <>
      {isAdmin && board && board.leaderboard.length > 0 ? (
        <div className="flex flex-wrap items-end justify-between gap-3 rounded-xl border border-slate-200/80 bg-white px-4 py-3 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
          <div className="w-full max-w-sm">
            <Select
              label="Select Teacher / Staff"
              value={selectedTeacher?.staff_id ?? selectedStaffId}
              onChange={(e) => setSelectedStaffId(e.target.value)}
            >
              {board.leaderboard.map((row) => (
                <option key={row.staff_id} value={row.staff_id}>
                  {row.staff_name} ({row.employee_code} • {row.designation})
                </option>
              ))}
            </Select>
          </div>
          {selectedTeacher ? (
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span>
                Rank: <strong className="text-slate-900">#{selectedTeacher.rank}</strong>
              </span>
              <Badge
                tone={
                  selectedTeacher.total_score > 0
                    ? "green"
                    : selectedTeacher.total_score < 0
                      ? "red"
                      : "neutral"
                }
              >
                Net Score: {formatScore(selectedTeacher.total_score)}
              </Badge>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Number-Line Cumulative Progression Graph */}
      {selectedTeacher ? (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Number-Line Progression — {selectedTeacher.staff_name}
              </h3>
              <p className="text-xs text-slate-500">
                Uniform: {formatScore(selectedTeacher.uniform_score)} • English:{" "}
                {formatScore(selectedTeacher.english_score)} • Misbehaviour:{" "}
                {formatScore(selectedTeacher.misbehaviour_score)} • Exceptional:{" "}
                {formatScore(selectedTeacher.exceptional_score)} • Leaves:{" "}
                {formatScore(selectedTeacher.leave_score)} • Syllabus:{" "}
                {formatScore(selectedTeacher.syllabus_score)} • Complaints:{" "}
                {formatScore(selectedTeacher.complaint_score)}
              </p>
            </div>
            <Badge
              tone={
                selectedTeacher.total_score > 0
                  ? "green"
                  : selectedTeacher.total_score < 0
                    ? "red"
                    : "neutral"
              }
            >
              Total: {formatScore(selectedTeacher.total_score)}
            </Badge>
          </div>
          <NumberLineProgressionChart
            data={selectedTeacher.progression}
            month={month}
            bound={rangeBound}
          />
        </Card>
      ) : null}

      {/* Whole-Year Monthly Line Graph (Jan -> Current Month) */}
      {selectedTeacher && yearly && yearly.months.length > 0 ? (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Yearly Trend ({yearly.year}) — {yearly.staff_name}
              </h3>
              <p className="text-xs text-slate-500">
                Month-by-month score from January to {yearly.months[yearly.months.length - 1]?.label} •
                Yearly Net Total:{" "}
                <span className="font-semibold text-slate-800">
                  {formatScore(yearly.yearly_total ?? 0)}
                </span>
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Badge
                tone={
                  yearly.trend === "increasing"
                    ? "green"
                    : yearly.trend === "decreasing"
                      ? "red"
                      : "neutral"
                }
              >
                {yearly.trend === "increasing"
                  ? "Increasing ↑"
                  : yearly.trend === "decreasing"
                    ? "Decreasing ↓"
                    : "Steady →"}
              </Badge>
              <div className="w-24">
                <Input
                  type="number"
                  value={String(yearlyYear)}
                  onChange={(e) => {
                    const y = Number(e.target.value);
                    if (y >= 2020 && y <= 2100) setYearlyYear(y);
                  }}
                />
              </div>
            </div>
          </div>

          <YearlyTrendLineChart months={yearly.months} />
        </Card>
      ) : null}

      {/* Teacher Behaviour Register */}
      <Card className="space-y-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            Teacher Behaviour &amp; Recognition Register
          </h3>
          <p className="text-xs text-slate-500">
            {isAdmin
              ? "Admin-only input: Uniform (-1), English Speaking (-1), Misbehaviour (-1), Exceptional Performance (+1). Recording automatically sends an alert notification to the teacher."
              : "Read-only record of behaviour and exceptional performance marks logged by the School Admin."}
          </p>
        </div>

        {isAdmin ? (
          <form onSubmit={handleRecordBehaviour} className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 md:grid-cols-12">
            <div className="md:col-span-2">
              <Input
                label="Date"
                type="date"
                value={bDate}
                onChange={(e) => setBDate(e.target.value)}
                required
              />
            </div>
            <div className="md:col-span-3">
              <Select
                label="Teacher"
                value={bStaffId}
                onChange={(e) => setBStaffId(e.target.value)}
                required
              >
                <option value="">Select teacher...</option>
                {(board?.leaderboard ?? []).map((r) => (
                  <option key={r.staff_id} value={r.staff_id}>
                    {r.staff_name} ({r.employee_code})
                  </option>
                ))}
              </Select>
            </div>
            <div className="md:col-span-3">
              <Select
                label="Category (Marks)"
                value={bCategory}
                onChange={(e) => setBCategory(e.target.value)}
              >
                {BEHAVIOUR_OPTIONS.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            </div>
            <div className="md:col-span-4">
              <Input
                label="Reason"
                value={bReason}
                onChange={(e) => setBReason(e.target.value)}
                placeholder="e.g. Came without ID/uniform or Led Science Expo"
                required
              />
            </div>
            <div className="md:col-span-9">
              <Input
                label="Details (optional)"
                value={bDetails}
                onChange={(e) => setBDetails(e.target.value)}
                placeholder="Additional details included in the teacher's alert..."
              />
            </div>
            <div className="flex items-end md:col-span-3">
              <Button type="submit" disabled={savingBeh} className="w-full">
                {savingBeh ? "Recording..." : "Record & Alert Teacher"}
              </Button>
            </div>
          </form>
        ) : null}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 uppercase text-slate-500">
                <th className="py-2 pr-3">Date</th>
                <th className="py-2 pr-3">Teacher</th>
                <th className="py-2 pr-3">Category</th>
                <th className="py-2 pr-3">Reason &amp; Details</th>
                <th className="py-2 pr-3">Marks</th>
                <th className="py-2 pr-3">Alert</th>
                {isAdmin ? <th className="py-2 text-right">Action</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {behaviour.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 7 : 6} className="py-4 text-center text-slate-500">
                    No behaviour or exceptional performance entries for {month}.
                  </td>
                </tr>
              ) : (
                behaviour.map((item) => (
                  <tr key={item.id}>
                    <td className="py-2 pr-3 tabular-nums text-slate-600">{item.record_date}</td>
                    <td className="py-2 pr-3 font-semibold text-slate-900">{item.staff_name}</td>
                    <td className="py-2 pr-3 text-slate-700">{item.category_label}</td>
                    <td className="py-2 pr-3 text-slate-700">
                      <p>{item.reason}</p>
                      {item.details ? (
                        <p className="text-[11px] text-slate-500">{item.details}</p>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3">
                      <Badge tone={item.score_delta > 0 ? "green" : "red"}>
                        {formatScore(item.score_delta)}
                      </Badge>
                    </td>
                    <td className="py-2 pr-3">
                      <Badge tone={item.notification_sent ? "blue" : "neutral"}>
                        {item.notification_sent ? "Sent" : "No account"}
                      </Badge>
                    </td>
                    {isAdmin ? (
                      <td className="py-2 text-right">
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => void handleDeleteBehaviour(item.id)}
                        >
                          Delete
                        </Button>
                      </td>
                    ) : null}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Syllabus Completion Deadlines */}
      <Card className="space-y-4">
        <div>
          <h3 className="text-sm font-bold text-slate-900">Syllabus Completion Deadlines</h3>
          <p className="text-xs text-slate-500">
            {isAdmin
              ? "Added only by each subject teacher from their own panel. Missing a deadline automatically deducts -1 and sends an alert notification."
              : "Set your own subject syllabus completion deadlines. Missing a deadline automatically deducts -1 and sends an alert notification."}
          </p>
        </div>

        {!isAdmin ? (
          <form onSubmit={handleAddDeadline} className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3 md:grid-cols-12">
            <div className="md:col-span-5">
              <Input
                label="Syllabus Target Title"
                value={dTitle}
                onChange={(e) => setDTitle(e.target.value)}
                placeholder="e.g. Class 5 Math — Ch 1 to Ch 4"
                required
              />
            </div>
            <div className="md:col-span-2">
              <Input
                label="Deadline Date"
                type="date"
                value={dDate}
                onChange={(e) => setDDate(e.target.value)}
                required
              />
            </div>
            <div className="md:col-span-3">
              <Input
                label="Notes (optional)"
                value={dNotes}
                onChange={(e) => setDNotes(e.target.value)}
                placeholder="Topics covered"
              />
            </div>
            <div className="flex items-end md:col-span-2">
              <Button type="submit" disabled={savingDl} className="w-full">
                {savingDl ? "Saving..." : "Set Deadline"}
              </Button>
            </div>
          </form>
        ) : null}

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 uppercase text-slate-500">
                <th className="py-2 pr-3">Deadline</th>
                <th className="py-2 pr-3">Teacher</th>
                <th className="py-2 pr-3">Target</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {deadlines.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-4 text-center text-slate-500">
                    No syllabus deadlines set for {month}.
                  </td>
                </tr>
              ) : (
                deadlines.map((dl) => (
                  <React.Fragment key={dl.id}>
                    <tr>
                      <td className="py-2 pr-3 tabular-nums text-slate-600">{dl.deadline_date}</td>
                      <td className="py-2 pr-3 font-medium text-slate-900">{dl.staff_name}</td>
                      <td className="py-2 pr-3 text-slate-800">
                        <p className="font-semibold">{dl.title}</p>
                        {dl.notes ? (
                          <p className="text-[11px] text-slate-500">{dl.notes}</p>
                        ) : null}
                        {dl.change_request_status === "pending" ? (
                          <p className="mt-1 rounded bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-900">
                            Requested {dl.requested_action === "delete" ? "deletion" : "edit"}
                            {dl.requested_action === "edit" && dl.requested_title
                              ? ` → "${dl.requested_title}"`
                              : ""}
                            {dl.requested_action === "edit" && dl.requested_deadline_date
                              ? ` (due ${dl.requested_deadline_date})`
                              : ""}
                            {dl.change_request_reason ? ` • Reason: ${dl.change_request_reason}` : ""}
                          </p>
                        ) : null}
                      </td>
                      <td className="py-2 pr-3">
                        <div className="flex flex-wrap gap-1">
                          {dl.is_completed ? (
                            <Badge tone="green">Completed</Badge>
                          ) : dl.is_overdue ? (
                            <Badge tone="red">Overdue (-1)</Badge>
                          ) : (
                            <Badge tone="amber">Upcoming</Badge>
                          )}
                          {dl.change_request_status === "pending" ? (
                            <Badge tone="blue">Pending Admin Approval</Badge>
                          ) : null}
                        </div>
                      </td>
                      <td className="py-2 text-right space-x-1 whitespace-nowrap">
                        {isAdmin ? (
                          dl.change_request_status === "pending" ? (
                            <>
                              <Button
                                size="sm"
                                onClick={() => void handleReviewDeadlineChange(dl.id, "approve")}
                              >
                                Approve
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => void handleReviewDeadlineChange(dl.id, "reject")}
                              >
                                Reject
                              </Button>
                            </>
                          ) : (
                            <span className="text-[11px] text-slate-400">Locked</span>
                          )
                        ) : (
                          <>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => void handleToggleDeadline(dl.id)}
                            >
                              {dl.is_completed ? "Mark Pending" : "Mark Completed"}
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              disabled={dl.change_request_status === "pending"}
                              onClick={() => {
                                setCrDeadlineId(crDeadlineId === dl.id ? null : dl.id);
                                setCrAction("edit");
                                setCrTitle(dl.title);
                                setCrDate(dl.deadline_date);
                                setCrReason("");
                              }}
                            >
                              Request Change
                            </Button>
                          </>
                        )}
                      </td>
                    </tr>
                    {!isAdmin && crDeadlineId === dl.id ? (
                      <tr>
                        <td colSpan={5} className="bg-blue-50/60 p-3">
                          <form
                            onSubmit={handleRequestDeadlineChange}
                            className="grid gap-2.5 md:grid-cols-12"
                          >
                            <div className="md:col-span-2">
                              <Select
                                label="Action"
                                value={crAction}
                                onChange={(e) => setCrAction(e.target.value as "edit" | "delete")}
                              >
                                <option value="edit">Edit Deadline</option>
                                <option value="delete">Delete Deadline</option>
                              </Select>
                            </div>
                            {crAction === "edit" ? (
                              <>
                                <div className="md:col-span-3">
                                  <Input
                                    label="New Title"
                                    value={crTitle}
                                    onChange={(e) => setCrTitle(e.target.value)}
                                  />
                                </div>
                                <div className="md:col-span-2">
                                  <Input
                                    label="New Date"
                                    type="date"
                                    value={crDate}
                                    onChange={(e) => setCrDate(e.target.value)}
                                  />
                                </div>
                              </>
                            ) : null}
                            <div className={crAction === "edit" ? "md:col-span-3" : "md:col-span-8"}>
                              <Input
                                label="Reason for Admin"
                                value={crReason}
                                onChange={(e) => setCrReason(e.target.value)}
                                placeholder="Why do you need this change?"
                                required
                              />
                            </div>
                            <div className="flex items-end gap-1.5 md:col-span-2">
                              <Button type="submit" size="sm" disabled={savingCr} className="w-full">
                                {savingCr ? "Sending..." : "Send Request"}
                              </Button>
                            </div>
                          </form>
                        </td>
                      </tr>
                    ) : null}
                  </React.Fragment>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>
      </>
      ) : null}

      {profileModalStaffId && selectedTeacher && selectedTeacher.staff_id === profileModalStaffId ? (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/50 p-4 sm:p-6"
          onClick={() => setProfileModalStaffId(null)}
        >
          <div
            className="my-4 w-full max-w-4xl space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    tone={
                      selectedTeacher.rank === 1
                        ? "green"
                        : selectedTeacher.rank <= 3
                          ? "blue"
                          : "neutral"
                    }
                  >
                    Rank #{selectedTeacher.rank}
                  </Badge>
                  <h2 className="text-lg font-bold text-slate-900">
                    {selectedTeacher.staff_name}
                  </h2>
                </div>
                <p className="mt-0.5 text-xs text-slate-500">
                  {selectedTeacher.employee_code} • {selectedTeacher.designation} • Performance Stats
                  for {month}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <div className="text-right">
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Net Score
                  </p>
                  <p
                    className={`text-xl font-bold tabular-nums ${
                      selectedTeacher.total_score > 0
                        ? "text-emerald-700"
                        : selectedTeacher.total_score < 0
                          ? "text-rose-700"
                          : "text-slate-900"
                    }`}
                  >
                    {formatScore(selectedTeacher.total_score)}
                  </p>
                </div>
                <Button variant="secondary" size="sm" onClick={() => setProfileModalStaffId(null)}>
                  Close
                </Button>
              </div>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <p className="text-[11px] font-medium text-slate-500">Leaves (CL: 1/mo)</p>
                <p className="mt-0.5 text-sm font-bold text-slate-900">
                  {selectedTeacher.leaves_count} leave(s) •{" "}
                  <span
                    className={
                      selectedTeacher.leave_score > 0
                        ? "text-emerald-700"
                        : selectedTeacher.leave_score < 0
                          ? "text-rose-700"
                          : "text-slate-700"
                    }
                  >
                    {formatScore(selectedTeacher.leave_score)}
                  </span>
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <p className="text-[11px] font-medium text-slate-500">Syllabus Deadlines</p>
                <p className="mt-0.5 text-sm font-bold text-slate-900">
                  {selectedTeacher.missed_deadlines_count}/{selectedTeacher.total_deadlines_count}{" "}
                  missed •{" "}
                  <span
                    className={
                      selectedTeacher.syllabus_score < 0 ? "text-rose-700" : "text-slate-700"
                    }
                  >
                    {formatScore(selectedTeacher.syllabus_score)}
                  </span>
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <p className="text-[11px] font-medium text-slate-500">Complaints On-Time</p>
                <p className="mt-0.5 text-sm font-bold text-slate-900">
                  {selectedTeacher.complaints_resolved_on_time} resolved •{" "}
                  <span
                    className={
                      selectedTeacher.complaint_score > 0 ? "text-emerald-700" : "text-slate-700"
                    }
                  >
                    {formatScore(selectedTeacher.complaint_score)}
                  </span>
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <p className="text-[11px] font-medium text-slate-500">Exceptional Work</p>
                <p className="mt-0.5 text-sm font-bold text-emerald-700">
                  {formatScore(selectedTeacher.exceptional_score)}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <p className="text-[11px] font-medium text-slate-500">Uniform</p>
                <p
                  className={`mt-0.5 text-sm font-bold ${
                    selectedTeacher.uniform_score < 0 ? "text-rose-700" : "text-slate-700"
                  }`}
                >
                  {formatScore(selectedTeacher.uniform_score)}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <p className="text-[11px] font-medium text-slate-500">English Speaking</p>
                <p
                  className={`mt-0.5 text-sm font-bold ${
                    selectedTeacher.english_score < 0 ? "text-rose-700" : "text-slate-700"
                  }`}
                >
                  {formatScore(selectedTeacher.english_score)}
                </p>
              </div>
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <p className="text-[11px] font-medium text-slate-500">Misbehaviour</p>
                <p
                  className={`mt-0.5 text-sm font-bold ${
                    selectedTeacher.misbehaviour_score < 0 ? "text-rose-700" : "text-slate-700"
                  }`}
                >
                  {formatScore(selectedTeacher.misbehaviour_score)}
                </p>
              </div>
              <div className="flex flex-col justify-center rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <p className="mb-1 text-[11px] font-medium text-slate-500">Number Line</p>
                <NumberLineBar
                  score={selectedTeacher.total_score}
                  min={-rangeBound}
                  max={rangeBound}
                />
              </div>
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <div className="rounded-xl border border-slate-200 p-3">
                <p className="mb-1 text-xs font-bold text-slate-800">
                  Monthly Progression ({month})
                </p>
                <NumberLineProgressionChart
                  data={selectedTeacher.progression}
                  month={month}
                  bound={rangeBound}
                />
              </div>
              <div className="rounded-xl border border-slate-200 p-3">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-slate-800">
                    Yearly Trend ({yearly?.year ?? yearlyYear})
                  </p>
                  {yearly ? (
                    <Badge
                      tone={
                        yearly.trend === "increasing"
                          ? "green"
                          : yearly.trend === "decreasing"
                            ? "red"
                            : "neutral"
                      }
                    >
                      {yearly.trend === "increasing"
                        ? "Increasing ↑"
                        : yearly.trend === "decreasing"
                          ? "Decreasing ↓"
                          : "Steady →"}
                    </Badge>
                  ) : null}
                </div>
                {yearly && yearly.months.length > 0 ? (
                  <YearlyTrendLineChart months={yearly.months} />
                ) : (
                  <p className="py-10 text-center text-xs text-slate-500">Loading yearly trend...</p>
                )}
              </div>
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              <div className="space-y-2 rounded-xl border border-slate-200 p-3">
                <p className="text-xs font-bold text-slate-800">
                  Behaviour &amp; Recognition Entries ({month})
                </p>
                {behaviour.filter((b) => b.staff_id === selectedTeacher.staff_id).length === 0 ? (
                  <p className="text-xs text-slate-500">No entries recorded this month.</p>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {behaviour
                      .filter((b) => b.staff_id === selectedTeacher.staff_id)
                      .map((b) => (
                        <div key={b.id} className="flex items-start justify-between gap-2 py-1.5">
                          <div>
                            <p className="font-semibold text-slate-800">{b.category_label}</p>
                            <p className="text-[11px] text-slate-500">
                              {b.record_date} • {b.reason}
                            </p>
                          </div>
                          <Badge tone={b.score_delta > 0 ? "green" : "red"}>
                            {formatScore(b.score_delta)}
                          </Badge>
                        </div>
                      ))}
                  </div>
                )}
              </div>

              <div className="space-y-2 rounded-xl border border-slate-200 p-3">
                <p className="text-xs font-bold text-slate-800">Syllabus Deadlines ({month})</p>
                {deadlines.filter((d) => d.staff_id === selectedTeacher.staff_id).length === 0 ? (
                  <p className="text-xs text-slate-500">No deadlines set this month.</p>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {deadlines
                      .filter((d) => d.staff_id === selectedTeacher.staff_id)
                      .map((d) => (
                        <div key={d.id} className="flex items-start justify-between gap-2 py-1.5">
                          <div>
                            <p className="font-semibold text-slate-800">{d.title}</p>
                            <p className="text-[11px] text-slate-500">Due: {d.deadline_date}</p>
                          </div>
                          {d.is_completed ? (
                            <Badge tone="green">Completed</Badge>
                          ) : d.is_overdue ? (
                            <Badge tone="red">Overdue (-1)</Badge>
                          ) : (
                            <Badge tone="amber">Upcoming</Badge>
                          )}
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
