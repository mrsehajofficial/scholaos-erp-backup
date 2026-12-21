"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import React, { useMemo, useState } from "react";
import { Badge, Button, Card, StatCard } from "@/components/ui/primitives";

export interface CalendarAttendanceEntry {
  date: string; // YYYY-MM-DD
  status: string; // present | absent | leave | excused | late | half_day
  remarks?: string | null;
  homework_completed?: boolean | null;
  book_completed?: boolean | null;
  uniform_proper?: boolean | null;
  uniform_remark?: string | null;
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

function normalizeBucket(status: string): "present" | "absent" | "leave" {
  const s = status.toLowerCase();
  if (s === "present" || s === "late") return "present";
  if (s === "absent") return "absent";
  return "leave";
}

export function AttendanceCalendar({
  title = "Monthly Attendance Calendar",
  records,
}: {
  title?: string;
  records: CalendarAttendanceEntry[];
}) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth()); // 0-indexed
  const [selectedDate, setSelectedDate] = useState<string>(now.toISOString().slice(0, 10));

  const todayIso = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate()
  ).padStart(2, "0")}`;

  const recordMap = useMemo(() => {
    const m = new Map<string, CalendarAttendanceEntry>();
    for (const r of records) {
      m.set(r.date, r);
    }
    return m;
  }, [records]);

  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstWeekday = new Date(year, month, 1).getDay(); // 0 = Sun

  const monthStats = useMemo(() => {
    const prefix = `${year}-${String(month + 1).padStart(2, "0")}-`;
    let present = 0;
    let absent = 0;
    let leave = 0;
    for (let day = 1; day <= daysInMonth; day++) {
      const iso = `${prefix}${String(day).padStart(2, "0")}`;
      const rec = recordMap.get(iso);
      if (!rec) continue;
      const b = normalizeBucket(rec.status);
      if (b === "present") present += 1;
      else if (b === "absent") absent += 1;
      else leave += 1;
    }
    const marked = present + absent + leave;
    const notMarked = daysInMonth - marked;
    const pct = marked > 0 ? Math.round((present / marked) * 1000) / 10 : null;
    return { present, absent, leave, notMarked, marked, pct };
  }, [year, month, daysInMonth, recordMap]);

  const selectedRecord = recordMap.get(selectedDate) ?? null;

  const prevMonth = () => {
    if (month === 0) {
      setMonth(11);
      setYear((y) => y - 1);
    } else {
      setMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (month === 11) {
      setMonth(0);
      setYear((y) => y + 1);
    } else {
      setMonth((m) => m + 1);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard
          label="Monthly Attendance %"
          value={monthStats.pct !== null ? `${monthStats.pct}%` : "—"}
          hint={`${monthStats.marked} day(s) marked`}
        />
        <StatCard label="Present Days" value={monthStats.present} />
        <StatCard label="Absent Days" value={monthStats.absent} />
        <StatCard label="Leave Days" value={monthStats.leave} />
        <StatCard label="Not Marked" value={monthStats.notMarked} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="space-y-4 lg:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="secondary" onClick={prevMonth} aria-label="Previous month">
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <select
                aria-label="Select month"
                value={month}
                onChange={(e) => setMonth(Number(e.target.value))}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium"
              >
                {MONTH_NAMES.map((mn, idx) => (
                  <option key={mn} value={idx}>
                    {mn}
                  </option>
                ))}
              </select>
              <select
                aria-label="Select year"
                value={year}
                onChange={(e) => setYear(Number(e.target.value))}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium"
              >
                {[year - 2, year - 1, year, year + 1].map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>
              <Button size="sm" variant="secondary" onClick={nextMonth} aria-label="Next month">
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>

          <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-medium text-slate-500">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (
              <div key={d} className="py-1">
                {d}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1.5">
            {Array.from({ length: firstWeekday }).map((_, i) => (
              <div key={`empty-${i}`} className="h-11 rounded-md bg-transparent" />
            ))}
            {Array.from({ length: daysInMonth }).map((_, idx) => {
              const day = idx + 1;
              const iso = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
              const rec = recordMap.get(iso);
              const isToday = iso === todayIso;
              const isSelected = iso === selectedDate;

              // Exact required color rules:
              // Present -> Green | Absent -> Red | Leave -> Yellow | Not Marked -> White with black text
              // Today -> Blue indicator without overriding the underlying attendance status!
              let cellClasses = "bg-white text-slate-900 border-slate-200 hover:bg-slate-50";
              if (rec) {
                const bucket = normalizeBucket(rec.status);
                if (bucket === "present") {
                  cellClasses =
                    "bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700";
                } else if (bucket === "absent") {
                  cellClasses = "bg-rose-600 text-white border-rose-600 hover:bg-rose-700";
                } else {
                  cellClasses =
                    "bg-amber-400 text-slate-900 border-amber-500 hover:bg-amber-500";
                }
              }

              return (
                <button
                  key={iso}
                  type="button"
                  onClick={() => setSelectedDate(iso)}
                  className={`relative flex h-11 flex-col items-center justify-center rounded-md border text-xs font-medium transition-colors ${cellClasses} ${
                    isToday ? "ring-2 ring-blue-600 ring-offset-1" : ""
                  } ${isSelected ? "outline outline-2 outline-slate-900" : ""}`}
                >
                  <span className="tabular-nums">{day}</span>
                  {isToday ? (
                    <span
                      title="Today"
                      className="mt-0.5 h-1.5 w-1.5 rounded-full bg-blue-600 ring-1 ring-white"
                    />
                  ) : null}
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-4 border-t border-slate-200 pt-3 text-xs">
            <span className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-sm bg-emerald-600" /> Present
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-sm bg-rose-600" /> Absent
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-sm bg-amber-400" /> Leave
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-sm border border-blue-600 ring-2 ring-blue-600/50" />{" "}
              Today Indicator
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-sm border border-slate-300 bg-white" /> Not Marked
            </span>
          </div>
        </Card>

        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              Date Details
            </h3>
            <Badge tone={selectedDate === todayIso ? "blue" : "neutral"}>{selectedDate}</Badge>
          </div>
          {selectedRecord ? (
            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                <span className="text-slate-500">Status</span>
                <Badge
                  tone={
                    normalizeBucket(selectedRecord.status) === "present"
                      ? "green"
                      : normalizeBucket(selectedRecord.status) === "absent"
                        ? "red"
                        : "amber"
                  }
                >
                  {selectedRecord.status}
                </Badge>
              </div>
              {selectedRecord.homework_completed !== undefined &&
              selectedRecord.homework_completed !== null ? (
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="text-slate-500">Homework</span>
                  <span className="font-medium">
                    {selectedRecord.homework_completed ? "Complete" : "Incomplete"}
                  </span>
                </div>
              ) : null}
              {selectedRecord.book_completed !== undefined &&
              selectedRecord.book_completed !== null ? (
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="text-slate-500">Book / Notebook</span>
                  <span className="font-medium">
                    {selectedRecord.book_completed ? "Complete" : "Incomplete"}
                  </span>
                </div>
              ) : null}
              {selectedRecord.uniform_proper !== undefined &&
              selectedRecord.uniform_proper !== null ? (
                <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                  <span className="text-slate-500">Uniform &amp; Hygiene</span>
                  <span className="font-medium">
                    {selectedRecord.uniform_proper
                      ? "Proper"
                      : `Improper${selectedRecord.uniform_remark ? ` (${selectedRecord.uniform_remark})` : ""}`}
                  </span>
                </div>
              ) : null}
              <div>
                <span className="text-slate-500">Remarks</span>
                <p className="mt-0.5 font-medium text-slate-800">
                  {selectedRecord.remarks || "No remarks logged."}
                </p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500">
              No attendance record marked on {selectedDate}.
            </p>
          )}
        </Card>
      </div>
    </div>
  );
}
