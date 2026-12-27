"use client";

import { Calendar as CalendarIcon, ChevronLeft, ChevronRight } from "lucide-react";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card, Input, PageHeader } from "@/components/ui/primitives";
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

interface MyAllocOpt {
  id: string;
  section_label: string;
  subject_name: string;
}

interface BellPeriod {
  label: string;
  start_time: string;
  end_time: string;
  is_break: boolean;
}

const DEFAULT_BELL_PERIODS: BellPeriod[] = [
  { label: "Assembly", start_time: "09:10", end_time: "09:50", is_break: true },
  { label: "Test", start_time: "09:50", end_time: "10:20", is_break: false },
  { label: "I Lecture", start_time: "10:20", end_time: "10:50", is_break: false },
  { label: "II Lecture", start_time: "10:50", end_time: "11:20", is_break: false },
  { label: "III Lecture", start_time: "11:20", end_time: "11:50", is_break: false },
  { label: "Recess", start_time: "11:50", end_time: "12:05", is_break: true },
  { label: "IV Lecture", start_time: "12:05", end_time: "12:35", is_break: false },
  { label: "V Lecture", start_time: "12:35", end_time: "13:05", is_break: false },
  { label: "VI Lecture", start_time: "13:05", end_time: "13:35", is_break: false },
  { label: "VII Lecture", start_time: "13:35", end_time: "14:05", is_break: false },
  { label: "Diary Lecture", start_time: "14:05", end_time: "14:10", is_break: false },
  { label: "VIII Lecture", start_time: "14:10", end_time: "14:35", is_break: false },
];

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
  const [myAllocs, setMyAllocs] = useState<MyAllocOpt[]>([]);
  const [bellPeriods, setBellPeriods] = useState<BellPeriod[]>(DEFAULT_BELL_PERIODS);
  const [loading, setLoading] = useState(true);
  const [weekOffset, setWeekOffset] = useState(0);
  const [viewMode, setViewMode] = useState<"weekly" | "today">("weekly");

  const [formAllocId, setFormAllocId] = useState("");
  const [formDay, setFormDay] = useState<string>("all");
  const [formPeriodIdx, setFormPeriodIdx] = useState<number>(0);
  const [formRoom, setFormRoom] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const teachablePeriods = useMemo(
    () => bellPeriods.filter((p) => !p.is_break && p.end_time > p.start_time),
    [bellPeriods],
  );

  const periodLabelByTime = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of bellPeriods) {
      map.set(`${p.start_time.slice(0, 5)}–${p.end_time.slice(0, 5)}`, p.label);
    }
    return map;
  }, [bellPeriods]);

  const loadSchedule = useCallback(async () => {
    setLoading(true);
    try {
      const [tts, mine, bell] = await Promise.all([
        apiRequest<TimetableSlot[]>("/academics/timetables"),
        mode === "teacher"
          ? apiRequest<{ allocations: MyAllocOpt[] }>("/academics/my-allocations").catch(() => ({
              allocations: [],
            }))
          : Promise.resolve(null),
        apiRequest<{ periods: BellPeriod[] }>("/academics/bell-schedule").catch(() => ({
          periods: DEFAULT_BELL_PERIODS,
        })),
      ]);
      if (bell.periods && bell.periods.length > 0) setBellPeriods(bell.periods);
      if (mode === "teacher" && mine) {
        const allocs = mine.allocations ?? [];
        setMyAllocs(allocs);
        setFormAllocId((prev) =>
          prev && allocs.some((a) => a.id === prev) ? prev : allocs[0]?.id ?? "",
        );
        const myIds = new Set(allocs.map((a) => a.id));
        setSlots(tts.filter((s) => myIds.has(s.class_subject_id)));
      } else {
        setSlots(tts);
      }
    } catch {
      setSlots([]);
    } finally {
      setLoading(false);
    }
  }, [mode]);

  useEffect(() => {
    void loadSchedule();
  }, [loadSchedule]);

  async function handleAddPeriod(e: React.FormEvent) {
    e.preventDefault();
    const chosenPeriod = teachablePeriods[formPeriodIdx];
    if (!formAllocId) {
      setError("Add your classes & subjects under My Subjects & Classes first.");
      return;
    }
    if (!chosenPeriod) {
      setError("No lecture periods configured by Admin yet.");
      return;
    }
    const targetDays = formDay === "all" ? [1, 2, 3, 4, 5, 6] : [Number(formDay)];
    const startSec = `${chosenPeriod.start_time.slice(0, 5)}:00`;
    const endSec = `${chosenPeriod.end_time.slice(0, 5)}:00`;

    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      let added = 0;
      for (const dayNum of targetDays) {
        const exists = slots.some(
          (sl) =>
            sl.class_subject_id === formAllocId &&
            sl.day_of_week === dayNum &&
            sl.start_time.slice(0, 5) === chosenPeriod.start_time.slice(0, 5),
        );
        if (exists) continue;
        await apiRequest<TimetableSlot>("/academics/my-timetables", {
          method: "POST",
          body: JSON.stringify({
            class_subject_id: formAllocId,
            day_of_week: dayNum,
            start_time: startSec,
            end_time: endSec,
            room_label: formRoom.trim(),
          }),
        });
        added += 1;
      }
      setNotice(
        added > 0
          ? `Added Lecture "${chosenPeriod.label}" (${chosenPeriod.start_time}–${chosenPeriod.end_time}) for ${formDay === "all" ? "All Days (Mon–Sat)" : DAYS.find((d) => d.num === Number(formDay))?.name}!`
          : "That lecture is already added for the selected day(s).",
      );
      setFormRoom("");
      await loadSchedule();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add lecture.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeletePeriod(slot: TimetableSlot) {
    if (
      !window.confirm(
        `Remove ${slot.subject_name} (${slot.section_label}, ${slot.start_time.slice(0, 5)}–${slot.end_time.slice(0, 5)})?`,
      )
    ) {
      return;
    }
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/academics/my-timetables/${slot.id}`, { method: "DELETE" });
      setNotice("Lecture removed from your schedule.");
      await loadSchedule();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove lecture.");
    }
  }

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
      new Set([
        ...bellPeriods
          .filter((p) => p.end_time > p.start_time)
          .map((p) => `${p.start_time.slice(0, 5)}–${p.end_time.slice(0, 5)}`),
        ...slots.map((s) => `${s.start_time.slice(0, 5)}–${s.end_time.slice(0, 5)}`),
      ]),
    ).sort();
    return keys.map((timing, idx) => {
      const byDay: Record<number, TimetableSlot[]> = {};
      for (const s of slots) {
        const t = `${s.start_time.slice(0, 5)}–${s.end_time.slice(0, 5)}`;
        if (t === timing) {
          byDay[s.day_of_week] = [...(byDay[s.day_of_week] ?? []), s];
        }
      }
      const label = periodLabelByTime.get(timing) ?? "";
      const isBreak =
        bellPeriods.find((p) => `${p.start_time.slice(0, 5)}–${p.end_time.slice(0, 5)}` === timing)
          ?.is_break ?? false;
      return { srNo: idx + 1, timing, label, isBreak, byDay };
    });
  }, [slots, bellPeriods, periodLabelByTime]);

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

      {error ? (
        <Alert title="Schedule Error" tone="error">
          {error}
        </Alert>
      ) : null}
      {notice ? (
        <Alert title="Updated" tone="success">
          {notice}
        </Alert>
      ) : null}

      {mode === "teacher" ? (
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900">Add Lecture to My Schedule</h3>
            <Badge>{myAllocs.length} Subject(s) Configured</Badge>
          </div>
          {myAllocs.length === 0 ? (
            <p className="text-xs text-slate-600">
              First add your classes &amp; subjects under{" "}
              <strong>My Subjects &amp; Classes</strong> in the sidebar, then come back here to pick
              your lectures (PDP, I, II, III, IV, V, VI, VII, Diary).
            </p>
          ) : (
            <form onSubmit={(e) => void handleAddPeriod(e)} className="grid gap-3 md:grid-cols-6">
              <div className="md:col-span-2">
                <label className="mb-1 block text-xs font-semibold text-slate-600">
                  Class &amp; Subject *
                </label>
                <select
                  value={formAllocId}
                  onChange={(e) => setFormAllocId(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                  required
                >
                  {myAllocs.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.section_label} — {a.subject_name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">Day *</label>
                <select
                  value={formDay}
                  onChange={(e) => setFormDay(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="all">All Days (Mon–Sat)</option>
                  {DAYS.map((d) => (
                    <option key={d.num} value={String(d.num)}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-600">
                  Lecture / Period *
                </label>
                <select
                  value={formPeriodIdx}
                  onChange={(e) => setFormPeriodIdx(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold"
                  required
                >
                  {teachablePeriods.map((p, idx) => (
                    <option key={`${p.label}-${idx}`} value={idx}>
                      {p.label} ({p.start_time}–{p.end_time})
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-2 flex items-end gap-2">
                <div className="flex-1">
                  <Input
                    label="Room"
                    value={formRoom}
                    onChange={(e) => setFormRoom(e.target.value)}
                    placeholder="Optional"
                  />
                </div>
                <Button type="submit" disabled={saving}>
                  {saving ? "Adding..." : "Add Lecture"}
                </Button>
              </div>
            </form>
          )}
        </Card>
      ) : null}

      <Card className="overflow-x-auto p-0">
        {loading ? (
          <div className="p-6 text-xs text-slate-500">Loading timetable...</div>
        ) : timeRows.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 p-10 text-center">
            <CalendarIcon className="h-6 w-6 text-slate-400" />
            <p className="text-sm font-medium text-slate-700">No lectures configured yet</p>
          </div>
        ) : (
          <table className="w-full min-w-[720px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="px-3 py-2.5 font-semibold">Period</th>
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
                <tr
                  key={row.timing}
                  className={row.isBreak ? "bg-amber-50/70" : "hover:bg-slate-50/70"}
                >
                  <td className="px-3 py-3 font-bold text-slate-800">
                    {row.label || `#${row.srNo}`}
                  </td>
                  <td className="px-3 py-3 font-medium tabular-nums text-slate-600">
                    {row.timing}
                  </td>
                  {row.isBreak ? (
                    <td
                      colSpan={visibleDays.length}
                      className="px-3 py-2.5 text-center text-xs font-bold uppercase tracking-wider text-amber-800"
                    >
                      {row.label || "Break"}
                    </td>
                  ) : (
                    visibleDays.map((d) => {
                      const cellSlots = row.byDay[d.num] ?? [];
                      return (
                        <td key={d.num} className="px-3 py-2.5 align-top">
                          {cellSlots.length === 0 ? (
                            <span className="text-[11px] font-medium text-emerald-600">Free</span>
                          ) : (
                            <div className="space-y-1.5">
                              {cellSlots.map((slot) => (
                                <div
                                  key={slot.id}
                                  className="rounded border border-slate-200 bg-slate-50 px-2 py-1.5"
                                >
                                  <div className="flex items-start justify-between gap-1">
                                    <p className="font-semibold text-slate-900">
                                      {slot.subject_name}
                                    </p>
                                    {mode === "teacher" ? (
                                      <button
                                        type="button"
                                        onClick={() => void handleDeletePeriod(slot)}
                                        className="cursor-pointer rounded px-1 text-[10px] font-bold text-rose-600 hover:bg-rose-100"
                                      >
                                        Delete
                                      </button>
                                    ) : null}
                                  </div>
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
                    })
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
