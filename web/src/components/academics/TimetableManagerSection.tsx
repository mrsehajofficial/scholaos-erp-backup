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

const DAYS: Array<{ value: number; label: string; short: string }> = [
  { value: 1, label: "Monday", short: "Mon" },
  { value: 2, label: "Tuesday", short: "Tue" },
  { value: 3, label: "Wednesday", short: "Wed" },
  { value: 4, label: "Thursday", short: "Thu" },
  { value: 5, label: "Friday", short: "Fri" },
  { value: 6, label: "Saturday", short: "Sat" },
];

export function TimetableManagerSection() {
  const [sections, setSections] = useState<SectionItem[]>([]);
  const [allocations, setAllocations] = useState<AllocationItem[]>([]);
  const [slots, setSlots] = useState<TimetableSlot[]>([]);
  const [selectedSectionId, setSelectedSectionId] = useState<string>("");
  const [teacherFilter, setTeacherFilter] = useState<string>("");

  const [formAllocationId, setFormAllocationId] = useState<string>("");
  const [formDay, setFormDay] = useState<number>(1);
  const [formStart, setFormStart] = useState<string>("08:30");
  const [formEnd, setFormEnd] = useState<string>("09:10");
  const [formRoom, setFormRoom] = useState<string>("");

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [secs, allocs, tts] = await Promise.all([
        listSections(),
        listAllocations(),
        apiRequest<TimetableSlot[]>("/academics/timetables"),
      ]);
      setSections(secs);
      setAllocations(allocs);
      setSlots(tts);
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
      .filter((sl) => (!selectedSectionId || sl.section_label === secLabel))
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

  async function handleAddPeriod(e: React.FormEvent) {
    e.preventDefault();
    if (!formAllocationId) {
      setError("Please assign a Subject & Teacher in Academics first.");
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
      await apiRequest<TimetableSlot>("/academics/timetables", {
        method: "POST",
        body: JSON.stringify({
          class_subject_id: formAllocationId,
          day_of_week: formDay,
          start_time: formStart.length === 5 ? `${formStart}:00` : formStart,
          end_time: formEnd.length === 5 ? `${formEnd}:00` : formEnd,
          room_label: formRoom.trim(),
        }),
      });
      setNotice("Timetable period added! Synced to My Schedule & Teacher Adjustments.");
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
        subtitle="Manage weekly Mon–Sat class periods. Automatically syncs with every teacher's My Schedule and Teacher Adjustments."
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

        <form onSubmit={(e) => void handleAddPeriod(e)} className="grid gap-3 border-t border-slate-100 pt-4 md:grid-cols-6">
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
                    {selectedSectionId ? "" : `${a.section_label} • `}{a.subject_name} — {a.teacher_name}
                  </option>
                ))
              )}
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
                <option key={d.value} value={d.value}>
                  {d.label}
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
            <Button type="submit" disabled={saving || sectionAllocations.length === 0}>
              {saving ? "Adding..." : "Add"}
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
                    No periods added
                  </p>
                ) : (
                  <div className="space-y-2">
                    {items.map((sl) => (
                      <div
                        key={sl.id}
                        className="rounded-lg border border-slate-200 bg-slate-50 p-2 text-[11px]"
                      >
                        <div className="flex items-start justify-between gap-1">
                          <span className="font-bold text-blue-700 tabular-nums">
                            {sl.start_time.slice(0, 5)}–{sl.end_time.slice(0, 5)}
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
                        <div className="mt-0.5 font-semibold text-slate-900">{sl.subject_name}</div>
                        <div className="text-slate-600">{sl.teacher_name}</div>
                        {!selectedSectionId ? (
                          <div className="text-[10px] text-slate-500">{sl.section_label}</div>
                        ) : null}
                        {sl.room_label ? (
                          <div className="text-[10px] text-slate-500">Room: {sl.room_label}</div>
                        ) : null}
                      </div>
                    ))}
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
