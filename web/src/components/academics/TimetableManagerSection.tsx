"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card, Input, PageHeader } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";
import { type AllocationItem, listAllocations } from "@/lib/erp-api";
import { type SectionItem, listSections } from "@/lib/phase3-api";

interface TimetableSlot {
  id: string;
  class_subject_id: string;
  section_label: string;
  subject_name: string;
  teacher_name: string;
  day_of_week: number;
  start_time: string;
  end_time: string;
  room_label: string;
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

const DAYS: Array<{ value: number; label: string }> = [
  { value: 1, label: "Monday" },
  { value: 2, label: "Tuesday" },
  { value: 3, label: "Wednesday" },
  { value: 4, label: "Thursday" },
  { value: 5, label: "Friday" },
  { value: 6, label: "Saturday" },
];

export function TimetableManagerSection() {
  const [sections, setSections] = useState<SectionItem[]>([]);
  const [allocations, setAllocations] = useState<AllocationItem[]>([]);
  const [slots, setSlots] = useState<TimetableSlot[]>([]);
  const [bellPeriods, setBellPeriods] = useState<BellPeriod[]>(DEFAULT_BELL_PERIODS);
  const [showBellEditor, setShowBellEditor] = useState(true);

  const [selectedSectionId, setSelectedSectionId] = useState<string>("");
  const [teacherFilter, setTeacherFilter] = useState<string>("");

  const [formAllocationId, setFormAllocationId] = useState<string>("");
  const [formDay, setFormDay] = useState<string>("all");
  const [formPeriodIdx, setFormPeriodIdx] = useState<number>(0);
  const [formRoom, setFormRoom] = useState<string>("");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savingBell, setSavingBell] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const teachablePeriods = useMemo(
    () => bellPeriods.filter((p) => !p.is_break && p.end_time > p.start_time),
    [bellPeriods],
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [secs, allocs, tts, bell] = await Promise.all([
        listSections(),
        listAllocations(),
        apiRequest<TimetableSlot[]>("/academics/timetables"),
        apiRequest<{ periods: BellPeriod[] }>("/academics/bell-schedule").catch(() => ({
          periods: DEFAULT_BELL_PERIODS,
        })),
      ]);
      setSections(secs);
      setAllocations(allocs);
      setSlots(tts);
      if (bell.periods && bell.periods.length > 0) setBellPeriods(bell.periods);
      setSelectedSectionId((prev) => prev || secs[0]?.id || "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load timetable.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const sectionAllocations = useMemo(() => {
    if (!selectedSectionId) return allocations;
    const sec = sections.find((s) => s.id === selectedSectionId);
    const label = sec ? `${sec.class_name} - ${sec.name}` : "";
    return allocations.filter(
      (a) => a.section_id === selectedSectionId || (label && a.section_label === label),
    );
  }, [allocations, sections, selectedSectionId]);

  useEffect(() => {
    if (sectionAllocations.length > 0) {
      if (!sectionAllocations.some((a) => a.id === formAllocationId)) {
        setFormAllocationId(sectionAllocations[0].id);
      }
    } else {
      setFormAllocationId("");
    }
  }, [sectionAllocations, formAllocationId]);

  const periodLabelByTime = useMemo(() => {
    const map = new Map<string, string>();
    for (const p of bellPeriods) {
      map.set(`${p.start_time.slice(0, 5)}–${p.end_time.slice(0, 5)}`, p.label);
    }
    return map;
  }, [bellPeriods]);

  const uniqueTeachers = useMemo(() => {
    const set = new Set<string>();
    for (const s of slots) {
      if (s.teacher_name) set.add(s.teacher_name);
    }
    return Array.from(set).sort();
  }, [slots]);

  const visibleSlots = useMemo(() => {
    const sec = sections.find((s) => s.id === selectedSectionId);
    const secLabel = sec ? `${sec.class_name} - ${sec.name}` : "";
    return slots
      .filter((sl) => !selectedSectionId || sl.section_label === secLabel)
      .filter((sl) => !teacherFilter || sl.teacher_name === teacherFilter)
      .sort((a, b) => a.start_time.localeCompare(b.start_time));
  }, [slots, sections, selectedSectionId, teacherFilter]);

  const slotsByDay = useMemo(() => {
    const map: Record<number, TimetableSlot[]> = {};
    for (const d of DAYS) map[d.value] = [];
    for (const sl of visibleSlots) {
      if (!map[sl.day_of_week]) map[sl.day_of_week] = [];
      map[sl.day_of_week].push(sl);
    }
    return map;
  }, [visibleSlots]);

  async function handleSaveBellSchedule() {
    setSavingBell(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest("/academics/bell-schedule", {
        method: "PUT",
        body: JSON.stringify({ periods: bellPeriods }),
      });
      setNotice("Master School Bell Schedule saved! Teachers now pick lectures directly.");
      setShowBellEditor(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save bell schedule.");
    } finally {
      setSavingBell(false);
    }
  }

  async function handleAddPeriod(e: React.FormEvent) {
    e.preventDefault();
    const chosenPeriod = teachablePeriods[formPeriodIdx];
    if (!formAllocationId) {
      setError("Please assign a Subject & Teacher in Academics first.");
      return;
    }
    if (!chosenPeriod) {
      setError("Please configure at least one lecture period in the School Bell Schedule.");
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
            sl.class_subject_id === formAllocationId &&
            sl.day_of_week === dayNum &&
            sl.start_time.slice(0, 5) === chosenPeriod.start_time.slice(0, 5),
        );
        if (exists) continue;
        await apiRequest<TimetableSlot>("/academics/timetables", {
          method: "POST",
          body: JSON.stringify({
            class_subject_id: formAllocationId,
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
          ? `Added Lecture "${chosenPeriod.label}" (${chosenPeriod.start_time}–${chosenPeriod.end_time}) for ${formDay === "all" ? "All Days (Mon–Sat)" : DAYS.find((d) => d.value === Number(formDay))?.label}!`
          : "That lecture is already added for the selected day(s).",
      );
      setFormRoom("");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add period.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeletePeriod(slot: TimetableSlot) {
    if (
      !window.confirm(
        `Delete ${slot.subject_name} (${slot.start_time.slice(0, 5)}–${slot.end_time.slice(0, 5)})?`,
      )
    ) {
      return;
    }
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/academics/timetables/${slot.id}`, { method: "DELETE" });
      setNotice("Timetable period removed.");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete period.");
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Timetable"
        subtitle="Edit and save the Master School Bell Schedule below — teachers pick their own lectures (Test, I–VIII, Diary) & All Days (Mon–Sat) in My Schedule. Timings fill automatically!"
        actions={
          <Button
            type="button"
            variant={showBellEditor ? "secondary" : "primary"}
            size="sm"
            onClick={() => setShowBellEditor((v) => !v)}
          >
            {showBellEditor ? "Close Bell Schedule" : "School Bell Schedule"}
          </Button>
        }
      />

      {error ? (
        <Alert title="Timetable Error" tone="error">
          {error}
        </Alert>
      ) : null}
      {notice ? (
        <Alert title="Updated" tone="success">
          {notice}
        </Alert>
      ) : null}

      {/* Master School Bell Schedule Card */}
      {showBellEditor ? (
        <Card className="space-y-3 border-blue-200 bg-blue-50/40">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                Master School Time Table (Periods &amp; Timings)
              </h3>
              <p className="text-xs text-slate-600">
                Pre-loaded with Cosmonaut International School&apos;s bell timings. Teachers never
                type Start/End times — they only pick the lecture name.
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setBellPeriods(DEFAULT_BELL_PERIODS)}
              >
                Reset Default
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => void handleSaveBellSchedule()}
                disabled={savingBell}
              >
                {savingBell ? "Saving..." : "Save Bell Schedule"}
              </Button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 uppercase text-slate-500">
                  <th className="py-1.5 pr-2">Period / Lecture</th>
                  <th className="py-1.5 pr-2">Start Time</th>
                  <th className="py-1.5 pr-2">End Time</th>
                  <th className="py-1.5 pr-2">Break?</th>
                  <th className="py-1.5 text-right">Remove</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70">
                {bellPeriods.map((p, idx) => (
                  <tr key={idx}>
                    <td className="py-1.5 pr-2">
                      <input
                        value={p.label}
                        onChange={(e) =>
                          setBellPeriods((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, label: e.target.value } : x)),
                          )
                        }
                        className="w-32 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-semibold"
                      />
                    </td>
                    <td className="py-1.5 pr-2">
                      <input
                        type="time"
                        value={p.start_time}
                        onChange={(e) =>
                          setBellPeriods((prev) =>
                            prev.map((x, i) =>
                              i === idx ? { ...x, start_time: e.target.value } : x,
                            ),
                          )
                        }
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      />
                    </td>
                    <td className="py-1.5 pr-2">
                      <input
                        type="time"
                        value={p.end_time}
                        onChange={(e) =>
                          setBellPeriods((prev) =>
                            prev.map((x, i) =>
                              i === idx ? { ...x, end_time: e.target.value } : x,
                            ),
                          )
                        }
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      />
                    </td>
                    <td className="py-1.5 pr-2">
                      <input
                        type="checkbox"
                        checked={p.is_break}
                        onChange={(e) =>
                          setBellPeriods((prev) =>
                            prev.map((x, i) =>
                              i === idx ? { ...x, is_break: e.target.checked } : x,
                            ),
                          )
                        }
                      />
                    </td>
                    <td className="py-1.5 text-right">
                      <button
                        type="button"
                        onClick={() =>
                          setBellPeriods((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="cursor-pointer rounded px-2 py-0.5 text-xs font-semibold text-rose-600 hover:bg-rose-100"
                      >
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={() =>
              setBellPeriods((prev) => [
                ...prev,
                { label: `Period ${prev.length + 1}`, start_time: "14:15", end_time: "14:50", is_break: false },
              ])
            }
          >
            + Add Row
          </Button>
        </Card>
      ) : null}

      <Card className="space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                Class &amp; Section
              </label>
              <select
                value={selectedSectionId}
                onChange={(e) => setSelectedSectionId(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">All Classes &amp; Sections</option>
                {sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.class_name} - {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-600">
                Filter by Teacher
              </label>
              <select
                value={teacherFilter}
                onChange={(e) => setTeacherFilter(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">All Teachers</option>
                {uniqueTeachers.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <Badge>{visibleSlots.length} Period(s)</Badge>
        </div>

        <form
          onSubmit={(e) => void handleAddPeriod(e)}
          className="grid gap-3 border-t border-slate-100 pt-4 md:grid-cols-6"
        >
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-600">
              Subject &amp; Teacher *
            </label>
            <select
              value={formAllocationId}
              onChange={(e) => setFormAllocationId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              required
            >
              {sectionAllocations.length === 0 ? (
                <option value="">-- Assign subjects in Academics first --</option>
              ) : (
                sectionAllocations.map((a) => (
                  <option key={a.id} value={a.id}>
                    {selectedSectionId ? "" : `${a.section_label} • `}
                    {a.subject_name} — {a.teacher_name}
                  </option>
                ))
              )}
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
                <option key={d.value} value={String(d.value)}>
                  {d.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">
              Period / Lecture *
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
            <Button type="submit" disabled={saving || sectionAllocations.length === 0}>
              {saving ? "Adding..." : "Add Lecture"}
            </Button>
          </div>
        </form>
      </Card>

      {loading ? (
        <Card>
          <p className="text-xs text-slate-500">Loading timetable...</p>
        </Card>
      ) : (
        <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
          {DAYS.map((day) => {
            const items = slotsByDay[day.value] ?? [];
            return (
              <Card key={day.value} className="space-y-2 p-3">
                <div className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                  <span className="text-xs font-bold uppercase tracking-wide text-slate-800">
                    {day.label}
                  </span>
                  <Badge>{items.length}</Badge>
                </div>
                {items.length === 0 ? (
                  <p className="py-3 text-center text-[11px] italic text-slate-400">
                    No lectures added
                  </p>
                ) : (
                  <div className="space-y-2">
                    {items.map((sl) => {
                      const tKey = `${sl.start_time.slice(0, 5)}–${sl.end_time.slice(0, 5)}`;
                      const pLabel = periodLabelByTime.get(tKey);
                      return (
                        <div
                          key={sl.id}
                          className="rounded-lg border border-slate-200 bg-slate-50 p-2 text-[11px]"
                        >
                          <div className="flex items-start justify-between gap-1">
                            <span className="font-bold text-blue-700 tabular-nums">
                              {pLabel ? `Lec ${pLabel} • ` : ""}
                              {tKey}
                            </span>
                            <button
                              type="button"
                              onClick={() => void handleDeletePeriod(sl)}
                              className="cursor-pointer rounded px-1 text-[10px] font-bold text-rose-600 hover:bg-rose-100"
                              title="Delete period"
                            >
                              Delete
                            </button>
                          </div>
                          <div className="mt-0.5 font-semibold text-slate-900">
                            {sl.subject_name}
                          </div>
                          <div className="text-slate-600">{sl.teacher_name}</div>
                          {!selectedSectionId ? (
                            <div className="text-[10px] text-slate-500">{sl.section_label}</div>
                          ) : null}
                          {sl.room_label ? (
                            <div className="text-[10px] text-slate-500">Room: {sl.room_label}</div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}
