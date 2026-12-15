"use client";

import { Calendar as CalendarIcon, ChevronLeft, ChevronRight } from "lucide-react";
import React, { useEffect, useMemo, useState } from "react";
import { Badge, Button, Card, PageHeader } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";

interface TimetableSlot {
  id: string;
  class_subject_id: string;
  section_label: string;
  subject_name: string;
  teacher_name: string;
  day_of_week: number; // 1 = Mon ... 6 = Sat
  start_time: string;
  end_time: string;
  room_label: string;
}

const DAYS = [
  { num: 1, name: "Monday" },
  { num: 2, name: "Tuesday" },
  { num: 3, name: "Wednesday" },
  { num: 4, name: "Thursday" },
  { num: 5, name: "Friday" },
  { num: 6, name: "Saturday" },
];

export function WeeklyScheduleView({
  mode,
  ownerName,
}: {
  mode: "teacher" | "student";
  ownerName: string;
}) {
  const [slots, setSlots] = useState<TimetableSlot[]>([]);
  const [loading, setLoading] = useState(true);
  const [weekOffset, setWeekOffset] = useState(0);
  const [viewMode, setViewMode] = useState<"weekly" | "today">("weekly");

  useEffect(() => {
    setLoading(true);
    apiRequest<TimetableSlot[]>("/academics/timetables")
      .then(setSlots)
      .catch(() => setSlots([]))
      .finally(() => setLoading(false));
  }, []);

  const todayDow = useMemo(() => {
    const d = new Date().getDay();
    return d === 0 ? 7 : d;
  }, []);

  const weekRangeLabel = useMemo(() => {
    const now = new Date();
    const monday = new Date(now);
    const diff = (now.getDay() + 6) % 7;
    monday.setDate(now.getDate() - diff + weekOffset * 7);
    const saturday = new Date(monday);
    saturday.setDate(monday.getDate() + 5);
    return `${monday.toISOString().slice(0, 10)} to ${saturday.toISOString().slice(0, 10)}`;
  }, [weekOffset]);

  const timeRows = useMemo(() => {
    const keys = Array.from(
      new Set(slots.map((s) => `${s.start_time.slice(0, 5)}–${s.end_time.slice(0, 5)}`))
    ).sort();
    return keys.map((timing, idx) => {
      const byDay: Record<number, TimetableSlot[]> = {};
      for (const s of slots) {
        const t = `${s.start_time.slice(0, 5)}–${s.end_time.slice(0, 5)}`;
        if (t === timing) {
          byDay[s.day_of_week] = [...(byDay[s.day_of_week] ?? []), s];
        }
      }
      return { srNo: idx + 1, timing, byDay };
    });
  }, [slots]);

  const title =
    mode === "teacher" ? `Teacher Schedule — ${ownerName}` : `Class Schedule — ${ownerName}`;

  const visibleDays = viewMode === "today" ? DAYS.filter((d) => d.num === todayDow) : DAYS;

  return (
    <div className="space-y-4">
      <PageHeader
        title={title}
        subtitle={`Weekly timetable (${weekRangeLabel})`}
        actions={
          <>
            <Button
              size="sm"
              variant={viewMode === "weekly" ? "primary" : "secondary"}
              onClick={() => setViewMode("weekly")}
            >
              Weekly
            </Button>
            <Button
              size="sm"
              variant={viewMode === "today" ? "primary" : "secondary"}
              onClick={() => setViewMode("today")}
            >
              Today&apos;s Schedule
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setWeekOffset((w) => w - 1)}>
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setWeekOffset(0)}>
              Current Week
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setWeekOffset((w) => w + 1)}>
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </>
        }
      />

      <Card className="overflow-x-auto p-0">
        {loading ? (
          <div className="p-6 text-xs text-slate-500">Loading timetable slots...</div>
        ) : timeRows.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 p-10 text-center">
            <CalendarIcon className="h-6 w-6 text-slate-400" />
            <p className="text-sm font-medium text-slate-700">
              No timetable periods configured yet
            </p>
            <p className="text-xs text-slate-500">
              Once administrators add timetable slots, your weekly schedule will appear here.
            </p>
          </div>
        ) : (
          <table className="w-full min-w-[720px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="px-3 py-2.5 font-semibold">Sr. No.</th>
                <th className="px-3 py-2.5 font-semibold">Timing</th>
                {visibleDays.map((d) => (
                  <th key={d.num} className="px-3 py-2.5 font-semibold">
                    <div className="flex items-center gap-1.5">
                      <span>{d.name}</span>
                      {d.num === todayDow && weekOffset === 0 ? (
                        <Badge tone="blue">Today</Badge>
                      ) : null}
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {timeRows.map((row) => (
                <tr key={row.timing} className="hover:bg-slate-50/70">
                  <td className="px-3 py-3 font-medium tabular-nums text-slate-500">{row.srNo}</td>
                  <td className="px-3 py-3 font-medium tabular-nums text-slate-800">
                    {row.timing}
                  </td>
                  {visibleDays.map((d) => {
                    const cellSlots = row.byDay[d.num] ?? [];
                    return (
                      <td key={d.num} className="px-3 py-2.5 align-top">
                        {cellSlots.length === 0 ? (
                          <span className="text-slate-300">—</span>
                        ) : (
                          <div className="space-y-1.5">
                            {cellSlots.map((slot) => (
                              <div
                                key={slot.id}
                                className="rounded border border-slate-200 bg-slate-50 px-2 py-1.5"
                              >
                                <p className="font-semibold text-slate-900">
                                  {slot.subject_name}
                                </p>
                                {mode === "teacher" ? (
                                  <p className="text-[11px] text-blue-700">
                                    {slot.section_label}
                                  </p>
                                ) : null}
                                {slot.room_label ? (
                                  <p className="text-[11px] text-slate-500">{slot.room_label}</p>
                                ) : null}
                              </div>
                            ))}
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
