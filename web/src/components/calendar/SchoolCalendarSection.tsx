"use client";

import {
  BellOff,
  Calendar as CalendarIcon,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  RotateCcw,
  Users,
  X,
} from "lucide-react";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card, Input, PageHeader, Select } from "@/components/ui/primitives";
import { UpdateCyclesPanel } from "@/components/calendar/UpdateCyclesPanel";
import { apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

type DayType = "working" | "holiday" | "staff_only";

interface CalendarEntry {
  date: string;
  day_type: "holiday" | "staff_only";
  label: string;
  updated_at?: string | null;
  updated_by?: string | null;
}

interface MonthCalendarResponse {
  month: string | null;
  total_days: number;
  holidays_count: number;
  staff_only_count: number;
  working_days_count: number;
  entries: CalendarEntry[];
  entries_map: Record<string, CalendarEntry>;
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function toMonthStr(year: number, monthIdx0: number): string {
  return `${year}-${String(monthIdx0 + 1).padStart(2, "0")}`;
}

function toIsoDate(year: number, monthIdx0: number, day: number): string {
  return `${year}-${String(monthIdx0 + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function formatReadableDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  const dt = new Date(y, m - 1, d);
  return dt.toLocaleDateString("en-IN", {
    weekday: "short",
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function SchoolCalendarSection({ readOnlyOverride }: { readOnlyOverride?: boolean }) {
  const { user } = useAuth();
  const canManage =
    !readOnlyOverride &&
    (user?.primary_role === "school_admin" ||
      user?.primary_role === "principal" ||
      Boolean(user?.is_platform_admin) ||
      Boolean(user?.permissions?.includes("settings.manage")));

  const now = useMemo(() => new Date(), []);
  const todayIso = useMemo(
    () => toIsoDate(now.getFullYear(), now.getMonth(), now.getDate()),
    [now],
  );

  const [year, setYear] = useState(now.getFullYear());
  const [monthIdx, setMonthIdx] = useState(now.getMonth());
  const monthStr = useMemo(() => toMonthStr(year, monthIdx), [year, monthIdx]);

  const [data, setData] = useState<MonthCalendarResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Day editor state
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [editDayType, setEditDayType] = useState<DayType>("holiday");
  const [editLabel, setEditLabel] = useState("");

  // Range bulk tool state
  const [showRangeTool, setShowRangeTool] = useState(false);
  const [rangeStart, setRangeStart] = useState("");
  const [rangeEnd, setRangeEnd] = useState("");
  const [rangeType, setRangeType] = useState<"holiday" | "staff_only" | "working">("holiday");
  const [rangeLabel, setRangeLabel] = useState("");

  const loadMonth = useCallback(async (targetMonth: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<MonthCalendarResponse>(`/school/calendar?month=${targetMonth}`);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load school calendar.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMonth(monthStr);
  }, [monthStr, loadMonth]);

  const entriesMap = useMemo(() => data?.entries_map ?? {}, [data]);

  const calendarCells = useMemo(() => {
    const firstWeekday = new Date(year, monthIdx, 1).getDay(); // 0=Sun
    const daysInMonth = new Date(year, monthIdx + 1, 0).getDate();
    const cells: Array<{ day: number | null; iso: string | null; isSunday: boolean }> = [];
    for (let i = 0; i < firstWeekday; i++) {
      cells.push({ day: null, iso: null, isSunday: i % 7 === 0 });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = toIsoDate(year, monthIdx, d);
      const wd = new Date(year, monthIdx, d).getDay();
      cells.push({ day: d, iso, isSunday: wd === 0 });
    }
    while (cells.length % 7 !== 0) {
      cells.push({ day: null, iso: null, isSunday: false });
    }
    return cells;
  }, [year, monthIdx]);

  function openDayEditor(iso: string) {
    if (!canManage) return;
    const existing = entriesMap[iso];
    setSelectedDate(iso);
    setEditDayType(existing?.day_type ?? "holiday");
    setEditLabel(existing?.label ?? "");
    setNotice(null);
    setError(null);
  }

  async function saveDay() {
    if (!selectedDate || !canManage) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ month_summary: MonthCalendarResponse }>("/school/calendar/day", {
        method: "PUT",
        body: JSON.stringify({
          date: selectedDate,
          day_type: editDayType,
          label: editDayType === "working" ? "" : editLabel.trim(),
        }),
      });
      setData(res.month_summary);
      setNotice(
        editDayType === "working"
          ? `${formatReadableDate(selectedDate)} reset to Normal Working Day.`
          : `${formatReadableDate(selectedDate)} marked as ${
              editDayType === "holiday" ? "Holiday" : "Staff Only"
            }${editLabel.trim() ? ` — ${editLabel.trim()}` : ""}.`,
      );
      setSelectedDate(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save calendar day.");
    } finally {
      setSaving(false);
    }
  }

  async function runBulkAction(payload: {
    mode: "range" | "sundays" | "saturdays_2_4" | "clear_month";
    day_type?: DayType;
    label?: string;
    month?: string;
    start_date?: string;
    end_date?: string;
  }) {
    if (!canManage) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ affected_days: number; month_summary: MonthCalendarResponse }>(
        "/school/calendar/bulk",
        {
          method: "POST",
          body: JSON.stringify({ ...payload, month: payload.month ?? monthStr }),
        },
      );
      setData(res.month_summary);
      setNotice(`Updated ${res.affected_days} day(s) in calendar.`);
      if (payload.mode === "range") {
        setShowRangeTool(false);
        setRangeLabel("");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bulk calendar update failed.");
    } finally {
      setSaving(false);
    }
  }

  function prevMonth() {
    if (monthIdx === 0) {
      setYear((y) => y - 1);
      setMonthIdx(11);
    } else {
      setMonthIdx((m) => m - 1);
    }
    setSelectedDate(null);
  }

  function nextMonth() {
    if (monthIdx === 11) {
      setYear((y) => y + 1);
      setMonthIdx(0);
    } else {
      setMonthIdx((m) => m + 1);
    }
    setSelectedDate(null);
  }

  function goToday() {
    setYear(now.getFullYear());
    setMonthIdx(now.getMonth());
    setSelectedDate(null);
  }

  const totalDays = data?.total_days ?? new Date(year, monthIdx + 1, 0).getDate();
  const holidaysCount = data?.holidays_count ?? 0;
  const staffOnlyCount = data?.staff_only_count ?? 0;
  const workingCount = data?.working_days_count ?? Math.max(0, totalDays - holidaysCount - staffOnlyCount);

  return (
    <div className="space-y-5">
      <PageHeader
        title="School Calendar"
        subtitle={
          canManage
            ? "Mark Holidays and Staff-Only days for every month. Automated WhatsApp & homework reminders pause automatically on marked days."
            : "Monthly school schedule showing Holidays and Staff-Only days."
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={prevMonth} disabled={loading}>
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Select
              className="w-36"
              value={String(monthIdx)}
              onChange={(e) => setMonthIdx(Number(e.target.value))}
            >
              {MONTH_NAMES.map((mn, i) => (
                <option key={mn} value={i}>
                  {mn}
                </option>
              ))}
            </Select>
            <Select
              className="w-24"
              value={String(year)}
              onChange={(e) => setYear(Number(e.target.value))}
            >
              {[2025, 2026, 2027, 2028].map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </Select>
            <Button variant="secondary" size="sm" onClick={nextMonth} disabled={loading}>
              <ChevronRight className="h-4 w-4" />
            </Button>
            <Button variant="ghost" size="sm" onClick={goToday}>
              Today
            </Button>
          </div>
        }
      />

      {error ? <Alert title="Calendar Error">{error}</Alert> : null}
      {notice ? (
        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{notice}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-emerald-600 hover:text-emerald-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {/* Monthly Summary Strip */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Working Days
            </span>
            <CalendarIcon className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900">{workingCount}</div>
          <div className="text-xs text-slate-500">of {totalDays} days in {MONTH_NAMES[monthIdx]}</div>
        </Card>
        <Card className="border-rose-200/70 bg-rose-50/40 p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-rose-700">
              Holidays
            </span>
            <BellOff className="h-4 w-4 text-rose-600" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-rose-800">{holidaysCount}</div>
          <div className="text-xs text-rose-700/80">All reminders paused</div>
        </Card>
        <Card className="border-amber-200/70 bg-amber-50/40 p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-amber-800">
              Staff Only
            </span>
            <Users className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-amber-900">{staffOnlyCount}</div>
          <div className="text-xs text-amber-800/80">Student & HW reminders paused</div>
        </Card>
        <Card className="p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Reminder Rules
          </div>
          <div className="mt-1.5 space-y-1 text-xs text-slate-600">
            <div className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-rose-500" />
              <span><strong>Holiday:</strong> Stops all alerts</span>
            </div>
            <div className="flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-amber-500" />
              <span><strong>Staff Only:</strong> Stops student/HW alerts</span>
            </div>
          </div>
        </Card>
      </div>

      {/* Admin Quick Actions */}
      {canManage ? (
        <Card className="p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs font-medium text-slate-600">
              Click any date on the calendar below to mark it as Holiday or Staff Only, or use quick actions:
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="secondary"
                size="sm"
                disabled={saving}
                onClick={() =>
                  void runBulkAction({
                    mode: "sundays",
                    day_type: "holiday",
                    label: "Sunday Holiday",
                  })
                }
              >
                Mark All Sundays
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={saving}
                onClick={() =>
                  void runBulkAction({
                    mode: "saturdays_2_4",
                    day_type: "holiday",
                  })
                }
              >
                Mark 2nd &amp; 4th Sat
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={saving}
                onClick={() => {
                  setShowRangeTool((v) => !v);
                  if (!rangeStart) setRangeStart(toIsoDate(year, monthIdx, 1));
                  if (!rangeEnd) setRangeEnd(toIsoDate(year, monthIdx, 1));
                }}
              >
                Date Range
              </Button>
              <Button
                variant="ghost"
                size="sm"
                disabled={saving || (holidaysCount === 0 && staffOnlyCount === 0)}
                onClick={() => {
                  if (
                    window.confirm(
                      `Clear all Holidays and Staff-Only marks for ${MONTH_NAMES[monthIdx]} ${year}?`,
                    )
                  ) {
                    void runBulkAction({ mode: "clear_month" });
                  }
                }}
              >
                <RotateCcw className="mr-1 h-3.5 w-3.5" />
                Clear Month
              </Button>
            </div>
          </div>

          {showRangeTool ? (
            <div className="mt-4 grid gap-3 border-t border-slate-100 pt-4 sm:grid-cols-2 lg:grid-cols-5">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">From Date</label>
                <Input
                  type="date"
                  value={rangeStart}
                  onChange={(e) => setRangeStart(e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">To Date</label>
                <Input
                  type="date"
                  value={rangeEnd}
                  onChange={(e) => setRangeEnd(e.target.value)}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">Day Type</label>
                <Select
                  value={rangeType}
                  onChange={(e) =>
                    setRangeType(e.target.value as "holiday" | "staff_only" | "working")
                  }
                >
                  <option value="holiday">Holiday</option>
                  <option value="staff_only">Staff Only</option>
                  <option value="working">Normal Working Day</option>
                </Select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-600">
                  Label / Reason
                </label>
                <Input
                  placeholder="e.g. Winter Break"
                  value={rangeLabel}
                  onChange={(e) => setRangeLabel(e.target.value)}
                />
              </div>
              <div className="flex items-end gap-2">
                <Button
                  size="sm"
                  disabled={saving || !rangeStart || !rangeEnd}
                  onClick={() =>
                    void runBulkAction({
                      mode: "range",
                      day_type: rangeType,
                      label: rangeLabel,
                      start_date: rangeStart,
                      end_date: rangeEnd,
                    })
                  }
                >
                  Apply Range
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setShowRangeTool(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : null}
        </Card>
      ) : null}

      {/* Main Monthly Grid */}
      <Card className="overflow-hidden p-0">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/70 px-4 py-3">
          <h3 className="text-sm font-semibold text-slate-900">
            {MONTH_NAMES[monthIdx]} {year}
          </h3>
          <div className="flex items-center gap-3 text-xs text-slate-600">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm border border-slate-300 bg-white" />
              Working
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-rose-200" />
              Holiday
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-amber-200" />
              Staff Only
            </span>
          </div>
        </div>

        <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50/40 text-center text-xs font-semibold uppercase tracking-wide text-slate-500">
          {WEEKDAYS.map((wd) => (
            <div
              key={wd}
              className={`py-2.5 ${wd === "Sun" ? "text-rose-600" : ""}`}
            >
              {wd}
            </div>
          ))}
        </div>

        {loading ? (
          <div className="p-10 text-center text-sm text-slate-500">Loading calendar...</div>
        ) : (
          <div className="grid grid-cols-7 divide-x divide-y divide-slate-200/80 border-b border-slate-200/80">
            {calendarCells.map((cell, idx) => {
              if (!cell.iso || cell.day === null) {
                return <div key={`empty-${idx}`} className="min-h-[82px] bg-slate-50/50 sm:min-h-[96px]" />;
              }
              const entry = entriesMap[cell.iso];
              const isToday = cell.iso === todayIso;
              const isSelected = cell.iso === selectedDate;

              let bgClass = "bg-white hover:bg-slate-50";
              if (entry?.day_type === "holiday") {
                bgClass = "bg-rose-50/90 hover:bg-rose-100/80";
              } else if (entry?.day_type === "staff_only") {
                bgClass = "bg-amber-50/90 hover:bg-amber-100/80";
              }

              return (
                <button
                  key={cell.iso}
                  type="button"
                  disabled={!canManage}
                  onClick={() => openDayEditor(cell.iso!)}
                  className={`group flex min-h-[82px] flex-col items-start justify-between p-2 text-left transition sm:min-h-[96px] sm:p-2.5 ${bgClass} ${
                    isSelected ? "ring-2 ring-inset ring-indigo-500" : ""
                  } ${canManage ? "cursor-pointer" : "cursor-default"}`}
                >
                  <div className="flex w-full items-center justify-between">
                    <span
                      className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold sm:h-7 sm:w-7 ${
                        isToday
                          ? "bg-indigo-600 text-white"
                          : entry?.day_type === "holiday"
                            ? "text-rose-800"
                            : entry?.day_type === "staff_only"
                              ? "text-amber-900"
                              : cell.isSunday
                                ? "text-rose-600"
                                : "text-slate-700"
                      }`}
                    >
                      {cell.day}
                    </span>
                    {entry ? (
                      <Badge tone={entry.day_type === "holiday" ? "red" : "amber"}>
                        {entry.day_type === "holiday" ? "Holiday" : "Staff"}
                      </Badge>
                    ) : null}
                  </div>
                  <div className="mt-1.5 w-full">
                    {entry?.label ? (
                      <div
                        className={`line-clamp-2 text-[11px] font-medium leading-tight ${
                          entry.day_type === "holiday" ? "text-rose-700" : "text-amber-800"
                        }`}
                      >
                        {entry.label}
                      </div>
                    ) : entry ? (
                      <div
                        className={`text-[10px] ${
                          entry.day_type === "holiday" ? "text-rose-600/80" : "text-amber-700/80"
                        }`}
                      >
                        {entry.day_type === "holiday" ? "Reminders paused" : "No student alerts"}
                      </div>
                    ) : canManage ? (
                      <div className="text-[10px] text-slate-400 opacity-0 transition group-hover:opacity-100">
                        + Mark day
                      </div>
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </Card>

      {/* Selected Day Editor Modal / Inline Card */}
      {canManage && selectedDate ? (
        <Card className="border-indigo-200 bg-indigo-50/30 p-5">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h4 className="text-sm font-semibold text-slate-900">
                Edit Day — {formatReadableDate(selectedDate)}
              </h4>
              <p className="mt-0.5 text-xs text-slate-600">
                Choose whether this is a normal working day, a school holiday, or a staff-only day.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedDate(null)}
              className="rounded-md p-1 text-slate-400 hover:bg-slate-200/60 hover:text-slate-700"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            {(
              [
                {
                  id: "working",
                  title: "Working Day",
                  desc: "Normal classes & reminders active",
                  ring: "border-emerald-500 bg-emerald-50 text-emerald-900",
                },
                {
                  id: "holiday",
                  title: "Holiday",
                  desc: "School closed • All reminders paused",
                  ring: "border-rose-500 bg-rose-50 text-rose-900",
                },
                {
                  id: "staff_only",
                  title: "Staff Only",
                  desc: "No students • HW & student alerts paused",
                  ring: "border-amber-500 bg-amber-50 text-amber-900",
                },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setEditDayType(opt.id)}
                className={`rounded-xl border p-3 text-left transition ${
                  editDayType === opt.id
                    ? `${opt.ring} ring-1 ring-current`
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <div className="text-sm font-semibold">{opt.title}</div>
                <div className="mt-0.5 text-xs opacity-80">{opt.desc}</div>
              </button>
            ))}
          </div>

          {editDayType !== "working" ? (
            <div className="mt-4 max-w-md">
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Label / Reason (Optional)
              </label>
              <Input
                placeholder={
                  editDayType === "holiday"
                    ? "e.g. Republic Day, Diwali Break, Rain Holiday"
                    : "e.g. Staff Planning Day, PTM Preparation, Result Prep"
                }
                value={editLabel}
                onChange={(e) => setEditLabel(e.target.value)}
              />
            </div>
          ) : null}

          <div className="mt-4 flex items-center gap-2">
            <Button size="sm" disabled={saving} onClick={() => void saveDay()}>
              {saving ? "Saving..." : "Save Day"}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setSelectedDate(null)}>
              Cancel
            </Button>
          </div>
        </Card>
      ) : null}

      {/* List of Marked Days this Month */}
      <Card className="p-4">
        <h4 className="text-sm font-semibold text-slate-900">
          Marked Days in {MONTH_NAMES[monthIdx]} {year} ({data?.entries.length ?? 0})
        </h4>
        {!data || data.entries.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">
            No holidays or staff-only days marked for this month yet. All days are treated as normal
            working days.
          </p>
        ) : (
          <div className="mt-3 divide-y divide-slate-100">
            {data.entries.map((entry) => (
              <div
                key={entry.date}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm"
              >
                <div className="flex items-center gap-3">
                  <Badge tone={entry.day_type === "holiday" ? "red" : "amber"}>
                    {entry.day_type === "holiday" ? "Holiday" : "Staff Only"}
                  </Badge>
                  <div>
                    <div className="font-medium text-slate-800">
                      {formatReadableDate(entry.date)}
                    </div>
                    <div className="text-xs text-slate-500">
                      {entry.label ||
                        (entry.day_type === "holiday"
                          ? "School closed — reminders paused"
                          : "Staff working day — student/HW reminders paused")}
                    </div>
                  </div>
                </div>
                {canManage ? (
                  <Button variant="ghost" size="sm" onClick={() => openDayEditor(entry.date)}>
                    Edit
                  </Button>
                ) : null}
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* School Reminder & Update Cycles */}
      <UpdateCyclesPanel canManage={Boolean(canManage)} />
    </div>
  );
}
