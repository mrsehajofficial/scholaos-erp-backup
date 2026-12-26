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
  const [loading, setLoading] = useState(true);
  const [weekOffset, setWeekOffset] = useState(0);
  const [viewMode, setViewMode] = useState<"weekly" | "today">("weekly");

  const [formAllocId, setFormAllocId] = useState("");
  const [formDay, setFormDay] = useState(1);
  const [formStart, setFormStart] = useState("08:30");
  const [formEnd, setFormEnd] = useState("09:10");
  const [formRoom, setFormRoom] = useState("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadSchedule = useCallback(async () => {
    setLoading(true);
    try {
      const [tts, mine] = await Promise.all([
        apiRequest<TimetableSlot[]>("/academics/timetables"),
        mode === "teacher"
          ? apiRequest<{ allocations: MyAllocOpt[] }>("/academics/my-allocations").catch(() => ({
              allocations: [],
            }))
          : Promise.resolve(null),
      ]);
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
    if (!formAllocId) {
      setError("Add your classes & subjects under My Subjects & Classes first.");
      return;
    }
    if (formEnd <= formStart) {
      setError("End time must be after start time.");
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest<TimetableSlot>("/academics/my-timetables", {
        method: "POST",
        body: JSON.stringify({
          class_subject_id: formAllocId,
          day_of_week: formDay,
          start_time: formStart.length === 5 ? `${formStart}:00` : formStart,
          end_time: formEnd.length === 5 ? `${formEnd}:00` : formEnd,
          room_label: formRoom.trim(),
        }),
      });
      setNotice("Period added! Synced to Admin Timetable & Teacher Adjustments.");
      setFormRoom("");
      await loadSchedule();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add period.");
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
      setNotice("Period removed from your schedule.");
      await loadSchedule();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove period.");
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
      new Set(slots.map((s) => `${s.start_time.slice(0, 5)}–${s.end_time.slice(0, 5)}`)),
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
            <h3 className="text-sm font-bold text-slate-900">Add Period to My Schedule</h3>
            <Badge>{myAllocs.length} Subject(s) Configured</Badge>
          </div>
          {myAllocs.length === 0 ? (
            <p className="text-xs text-slate-600">
              First add your classes &amp; subjects under{" "}
              <strong>My Subjects &amp; Classes</strong> in the sidebar, then come back here to add
              your daily period timings.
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
                  onChange={(e) => setFormDay(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {DAYS.map((d) => (
                    <option key={d.num} value={d.num}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <Input
                label="Start Time *"
                type="time"
                value={formStart}
                onChange={(e) => setFormStart(e.target.value)}
                required
              />
              <Input
                label="End Time *"
                type="time"
                value={formEnd}
                onChange={(e) => setFormEnd(e.target.value)}
                required
              />
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <Input
                    label="Room"
                    value={formRoom}
                    onChange={(e) => setFormRoom(e.target.value)}
                    placeholder="Optional"
                  />
                </div>
                <Button type="submit" disabled={saving}>
                  {saving ? "Adding..." : "Add"}
                </Button>
              </div>
            </form>
          )}
        </Card>
      ) : null}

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
              {mode === "teacher"
                ? "Use the form above to add your daily period timings."
                : "Once administrators or teachers add timetable slots, your weekly schedule will appear here."}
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
