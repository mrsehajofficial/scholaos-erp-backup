"use client";

import {
  CheckCircle2,
  Clock,
  Plus,
  RefreshCw,
  Trash2,
  UserCheck,
  UserX,
  X,
} from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card, Input, PageHeader, Select } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";

const DEFAULT_BELL_PERIODS = [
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

interface TeacherAvailability {
  teacher_id: string;
  full_name: string;
  designation: string;
  employee_code: string;
  attendance_status: string;
  periods_today: number;
  adjustments_today: number;
  busy_reason: string | null;
}

interface AbsentTeacherItem {
  teacher_id: string;
  full_name: string;
  designation: string;
  employee_code: string;
  status: string;
  leave_type: string;
  remarks: string;
  periods_today: number;
}

interface AdjustmentRecord {
  id: string;
  date: string;
  timetable_slot_id: string | null;
  period_label: string;
  start_time: string;
  end_time: string;
  section_id: string | null;
  section_label: string;
  subject_name: string;
  absent_teacher_id: string;
  absent_teacher_name: string;
  substitute_teacher_id: string;
  substitute_teacher_name: string;
  notes: string;
  created_by: string;
  created_at: string;
}

interface SlotNeedingCover {
  timetable_slot_id: string;
  section_id: string;
  section_label: string;
  subject_name: string;
  start_time: string;
  end_time: string;
  room_label: string;
  absent_teacher_id: string;
  absent_teacher_name: string;
  attendance_status: string;
  existing_adjustment: AdjustmentRecord | null;
  free_teachers: TeacherAvailability[];
  busy_teachers: TeacherAvailability[];
}

interface TeacherScheduleSlot {
  timetable_slot_id: string;
  section_id: string;
  section_label: string;
  subject_name: string;
  start_time: string;
  end_time: string;
  room_label: string;
  already_assigned_to: string | null;
}

interface AdjustmentBoardResponse {
  date: string;
  day_of_week: number;
  weekday_name: string;
  absent_teachers: AbsentTeacherItem[];
  slots_needing_cover: SlotNeedingCover[];
  adjustments: AdjustmentRecord[];
  all_teachers: Array<{
    teacher_id: string;
    full_name: string;
    designation: string;
    employee_code: string;
    attendance_status: string;
    periods_today: number;
  }>;
  teacher_slots?: Record<string, TeacherScheduleSlot[]>;
  sections: Array<{ section_id: string; label: string }>;
  summary: {
    absent_teachers_count: number;
    periods_needing_cover: number;
    covered_count: number;
    pending_count: number;
    total_adjustments_today: number;
  };
}

interface FreeTeachersResponse {
  date: string;
  weekday_name: string;
  start_time: string;
  end_time: string;
  free_teachers: TeacherAvailability[];
  busy_teachers: TeacherAvailability[];
}

function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function TeacherAdjustmentSection() {
  const [dateStr, setDateStr] = useState(getTodayIso);
  const [board, setBoard] = useState<AdjustmentBoardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Selected substitute teacher per timetable slot row
  const [slotChoices, setSlotChoices] = useState<Record<string, string>>({});

  // Manual adjustment form state
  const [manualAbsentId, setManualAbsentId] = useState("");
  const [manualSlotId, setManualSlotId] = useState<string>("");
  const [manualSectionId, setManualSectionId] = useState("");
  const [manualSubject, setManualSubject] = useState("");
  const [manualPeriodLabel, setManualPeriodLabel] = useState("");
  const [manualStart, setManualStart] = useState("09:50");
  const [manualEnd, setManualEnd] = useState("10:20");
  const [bellPeriods, setBellPeriods] = useState(DEFAULT_BELL_PERIODS);
  const [manualSubId, setManualSubId] = useState("");
  const [manualNotes, setManualNotes] = useState("");
  const [manualFreeData, setManualFreeData] = useState<FreeTeachersResponse | null>(null);
  const [loadingFree, setLoadingFree] = useState(false);

  useEffect(() => {
    apiRequest<{ periods: typeof DEFAULT_BELL_PERIODS }>("/academics/bell-schedule")
      .then((res) => {
        if (res.periods && res.periods.length > 0) setBellPeriods(res.periods);
      })
      .catch(() => undefined);
  }, []);

  function getPeriodLabelForSlot(startTime: string, endTime: string, fallbackIndex = -1): string {
    const st = startTime.slice(0, 5);
    const et = endTime.slice(0, 5);
    const match = bellPeriods.find(
      (p) => p.start_time.slice(0, 5) === st && p.end_time.slice(0, 5) === et,
    );
    if (match) return match.label;
    return fallbackIndex >= 0 ? `Lecture ${fallbackIndex + 1}` : "";
  }

  const selectedTeacherSlots = manualAbsentId
    ? (board?.teacher_slots?.[manualAbsentId] ?? [])
    : [];

  function applyTeacherSlot(slot: TeacherScheduleSlot, fallbackIndex = -1) {
    setManualSlotId(slot.timetable_slot_id);
    setManualSectionId(slot.section_id);
    setManualSubject(slot.subject_name);
    setManualStart(slot.start_time);
    setManualEnd(slot.end_time);
    setManualPeriodLabel(getPeriodLabelForSlot(slot.start_time, slot.end_time, fallbackIndex));
    setManualSubId("");
  }

  function handleManualTeacherChange(tid: string) {
    setManualAbsentId(tid);
    setManualSubId("");
    const tSlots = tid ? (board?.teacher_slots?.[tid] ?? []) : [];
    if (tSlots.length > 0) {
      const firstUncoveredIdx = tSlots.findIndex((s) => !s.already_assigned_to);
      const pickIdx = firstUncoveredIdx >= 0 ? firstUncoveredIdx : 0;
      applyTeacherSlot(tSlots[pickIdx], pickIdx);
    } else {
      setManualSlotId("");
      setManualPeriodLabel("");
    }
  }

  const loadBoard = useCallback(async (targetDate: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<AdjustmentBoardResponse>(
        `/academics/teacher-adjustments?date=${targetDate}`,
      );
      setBoard(res);
      const nextChoices: Record<string, string> = {};
      for (const sl of res.slots_needing_cover) {
        if (sl.existing_adjustment) {
          nextChoices[sl.timetable_slot_id] = sl.existing_adjustment.substitute_teacher_id;
        }
      }
      setSlotChoices(nextChoices);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load teacher adjustments.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadBoard(dateStr);
  }, [dateStr, loadBoard]);

  // Automatically fetch free teachers whenever manual date / time / absent teacher changes
  const fetchManualFreeTeachers = useCallback(async () => {
    if (!dateStr || !manualStart || !manualEnd || manualEnd <= manualStart) {
      setManualFreeData(null);
      return;
    }
    setLoadingFree(true);
    try {
      const params = new URLSearchParams({
        date: dateStr,
        start_time: manualStart,
        end_time: manualEnd,
      });
      if (manualAbsentId) params.set("exclude_teacher_id", manualAbsentId);
      const res = await apiRequest<FreeTeachersResponse>(
        `/academics/teacher-adjustments/free-teachers?${params.toString()}`,
      );
      setManualFreeData(res);
      // Reset substitute choice if no longer in free list
      if (manualSubId && !res.free_teachers.some((t) => t.teacher_id === manualSubId)) {
        setManualSubId("");
      }
    } catch {
      setManualFreeData(null);
    } finally {
      setLoadingFree(false);
    }
  }, [dateStr, manualStart, manualEnd, manualAbsentId, manualSubId]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void fetchManualFreeTeachers();
    }, 200);
    return () => window.clearTimeout(timer);
  }, [fetchManualFreeTeachers]);

  async function assignSlotAdjustment(slot: SlotNeedingCover) {
    const subId = slotChoices[slot.timetable_slot_id];
    if (!subId) {
      setError("Please select a free teacher first.");
      return;
    }
    setSavingKey(slot.timetable_slot_id);
    setError(null);
    setNotice(null);
    try {
      const rec = await apiRequest<AdjustmentRecord>("/academics/teacher-adjustments", {
        method: "POST",
        body: JSON.stringify({
          date: dateStr,
          timetable_slot_id: slot.timetable_slot_id,
          period_label: "",
          start_time: slot.start_time,
          end_time: slot.end_time,
          section_id: slot.section_id,
          section_label: slot.section_label,
          subject_name: slot.subject_name,
          absent_teacher_id: slot.absent_teacher_id,
          substitute_teacher_id: subId,
          notes: "",
        }),
      });
      setNotice(
        `Assigned ${rec.substitute_teacher_name} to cover ${rec.section_label} (${rec.subject_name}) ${rec.start_time}–${rec.end_time}. Teacher notified in-app.`,
      );
      await loadBoard(dateStr);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save adjustment.");
    } finally {
      setSavingKey(null);
    }
  }

  async function assignManualAdjustment(e: React.FormEvent) {
    e.preventDefault();
    if (!manualAbsentId || !manualSubId) {
      setError("Select both the absent teacher and a free substitute teacher.");
      return;
    }
    if (manualEnd <= manualStart) {
      setError("End time must be after start time.");
      return;
    }
    const secLabel =
      board?.sections.find((s) => s.section_id === manualSectionId)?.label ?? "";
    setSavingKey("manual");
    setError(null);
    setNotice(null);
    try {
      const rec = await apiRequest<AdjustmentRecord>("/academics/teacher-adjustments", {
        method: "POST",
        body: JSON.stringify({
          date: dateStr,
          timetable_slot_id: manualSlotId || null,
          period_label: manualPeriodLabel.trim(),
          start_time: manualStart,
          end_time: manualEnd,
          section_id: manualSectionId || null,
          section_label: secLabel,
          subject_name: manualSubject.trim(),
          absent_teacher_id: manualAbsentId,
          substitute_teacher_id: manualSubId,
          notes: manualNotes.trim(),
        }),
      });
      setNotice(
        `Manual adjustment saved: ${rec.substitute_teacher_name} covering ${rec.absent_teacher_name} (${rec.start_time}–${rec.end_time}).`,
      );
      setManualSubId("");
      setManualSubject("");
      setManualPeriodLabel("");
      setManualNotes("");
      await loadBoard(dateStr);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save manual adjustment.");
    } finally {
      setSavingKey(null);
    }
  }

  async function removeAdjustment(id: string) {
    setSavingKey(id);
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/academics/teacher-adjustments/${id}`, { method: "DELETE" });
      setNotice("Adjustment removed.");
      await loadBoard(dateStr);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove adjustment.");
    } finally {
      setSavingKey(null);
    }
  }

  const summary = board?.summary;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Teacher Adjustments"
        subtitle="Automatically detects absent teachers and lists only teachers who are free during each period so you can assign substitutions without clashes."
        actions={
            <div className="flex items-center gap-2">
              <div className="flex flex-col">
                <span className="text-[10px] font-bold uppercase tracking-wide text-slate-500">
                  Adjustment Date ({board?.weekday_name || "—"})
                </span>
                <Input
                  type="date"
                  className="w-40"
                  value={dateStr}
                  onChange={(e) => setDateStr(e.target.value)}
                />
              </div>
            <Button
              variant="secondary"
              size="sm"
              disabled={loading}
              onClick={() => void loadBoard(dateStr)}
            >
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </Button>
          </div>
        }
      />

      {error ? <Alert title="Adjustment Error">{error}</Alert> : null}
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

      {/* Summary Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border-rose-200/70 bg-rose-50/40 p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-rose-700">
              Absent / On Leave
            </span>
            <UserX className="h-4 w-4 text-rose-600" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-rose-900">
            {summary?.absent_teachers_count ?? 0}
          </div>
          <div className="text-xs text-rose-700/80">
            {board?.weekday_name || "Day"} attendance
          </div>
        </Card>
        <Card className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-slate-500">
              Periods Needing Cover
            </span>
            <Clock className="h-4 w-4 text-indigo-600" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-slate-900">
            {summary?.periods_needing_cover ?? 0}
          </div>
          <div className="text-xs text-slate-500">From timetable slots</div>
        </Card>
        <Card className="border-emerald-200/70 bg-emerald-50/40 p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-emerald-700">
              Covered / Assigned
            </span>
            <UserCheck className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-emerald-900">
            {summary?.covered_count ?? 0}
          </div>
          <div className="text-xs text-emerald-700/80">
            {summary?.total_adjustments_today ?? 0} total saved today
          </div>
        </Card>
        <Card className="border-amber-200/70 bg-amber-50/40 p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wide text-amber-800">
              Pending Cover
            </span>
            <Clock className="h-4 w-4 text-amber-600" />
          </div>
          <div className="mt-1.5 text-2xl font-bold text-amber-900">
            {summary?.pending_count ?? 0}
          </div>
          <div className="text-xs text-amber-800/80">Awaiting substitute</div>
        </Card>
      </div>

      {/* Absent Teachers Strip */}
      {board && board.absent_teachers.length > 0 ? (
        <Card className="p-4">
          <h3 className="text-sm font-semibold text-slate-900">
            Absent / On-Leave Teachers on {dateStr} ({board.absent_teachers.length})
          </h3>
          <div className="mt-3 flex flex-wrap gap-2">
            {board.absent_teachers.map((t) => (
              <div
                key={t.teacher_id}
                className="flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs"
              >
                <span className="font-semibold text-rose-900">{t.full_name}</span>
                <Badge tone="red">{t.status.replace("_", " ")}</Badge>
                <span className="text-rose-700">{t.periods_today} period(s)</span>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {/* Auto-Detected Timetable Periods Needing Cover */}
      <Card className="overflow-hidden p-0">
        <div className="border-b border-slate-200 bg-slate-50/70 px-4 py-3">
          <h3 className="text-sm font-semibold text-slate-900">
            Auto-Detected Periods Needing Adjustment
          </h3>
          <p className="text-xs text-slate-500">
            Each dropdown shows only teachers who are <strong>present &amp; free</strong> at that exact time (sorted by lightest workload).
          </p>
        </div>

        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">Loading schedule...</div>
        ) : !board || board.slots_needing_cover.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            {board?.absent_teachers.length
              ? "No scheduled timetable periods found for the absent teacher(s) on this day. Use the Manual Adjustment form below if needed."
              : "No teachers are marked absent/on leave for this date. Use the Manual Adjustment form below to assign a cover for any period."}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/40 text-slate-600">
                  <th className="px-4 py-2.5 font-semibold">Date &amp; Time</th>
                  <th className="px-4 py-2.5 font-semibold">Which Lecture (Class &amp; Subject)</th>
                  <th className="px-4 py-2.5 font-semibold">Ab Teacher Name</th>
                  <th className="px-4 py-2.5 font-semibold">Best Matches Selector (Schedule)</th>
                  <th className="px-4 py-2.5 font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {board.slots_needing_cover.map((sl) => {
                  const existing = sl.existing_adjustment;
                  const chosen = slotChoices[sl.timetable_slot_id] ?? "";
                  return (
                    <tr key={sl.timetable_slot_id} className="hover:bg-slate-50/60">
                      <td className="whitespace-nowrap px-4 py-3 font-medium tabular-nums text-slate-800">
                        <div className="text-[11px] font-semibold text-indigo-700">{dateStr}</div>
                        <div>
                          {sl.start_time} – {sl.end_time}
                        </div>
                        {sl.room_label ? (
                          <div className="text-[11px] font-normal text-slate-500">
                            Room: {sl.room_label}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{sl.section_label}</div>
                        <div className="text-slate-500">{sl.subject_name}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-rose-800">{sl.absent_teacher_name}</div>
                        <Badge tone="red">{sl.attendance_status.replace("_", " ")}</Badge>
                      </td>
                      <td className="min-w-[260px] px-4 py-3">
                        <Select
                          value={chosen}
                          onChange={(e) =>
                            setSlotChoices((prev) => ({
                              ...prev,
                              [sl.timetable_slot_id]: e.target.value,
                            }))
                          }
                        >
                          <option value="">
                            Select free teacher ({sl.free_teachers.length} available)...
                          </option>
                          {sl.free_teachers.map((ft, ftIdx) => (
                            <option key={ft.teacher_id} value={ft.teacher_id}>
                              {ftIdx === 0 ? "★ Best Match — " : ""}
                              {ft.full_name} — Free ({ft.adjustments_today} adj, {ft.periods_today} periods)
                            </option>
                          ))}
                        </Select>
                        {existing ? (
                          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-emerald-700">
                            <CheckCircle2 className="h-3 w-3" />
                            <span>Assigned: {existing.substitute_teacher_name}</span>
                          </div>
                        ) : null}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <div className="flex items-center gap-2">
                          <Button
                            size="sm"
                            disabled={!chosen || savingKey === sl.timetable_slot_id}
                            onClick={() => void assignSlotAdjustment(sl)}
                          >
                            {savingKey === sl.timetable_slot_id
                              ? "Saving..."
                              : existing
                                ? "Update"
                                : "Assign"}
                          </Button>
                          {existing ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={savingKey === existing.id}
                              onClick={() => void removeAdjustment(existing.id)}
                            >
                              <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Manual Teacher Adjustment Form */}
      <Card className="p-5">
        <div className="mb-4 flex items-center gap-2">
          <Plus className="h-4 w-4 text-indigo-600" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Add Manual Teacher Adjustment
            </h3>
            <p className="text-xs text-slate-500">
              Pick the date &amp; time window — the Substitute Teacher dropdown automatically filters to show only free teachers for that period.
            </p>
          </div>
        </div>

        <form onSubmit={assignManualAdjustment} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Date *
            </label>
            <Input
              type="date"
              required
              value={dateStr}
              onChange={(e) => setDateStr(e.target.value)}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Absent / Leaving Teacher *
            </label>
            <Select
              required
              value={manualAbsentId}
              onChange={(e) => handleManualTeacherChange(e.target.value)}
            >
              <option value="">Select teacher...</option>
              {(board?.all_teachers ?? []).map((t) => (
                <option key={t.teacher_id} value={t.teacher_id}>
                  {t.full_name} ({t.designation}) — {t.periods_today} period(s)
                  {t.attendance_status !== "unmarked" ? ` • ${t.attendance_status}` : ""}
                </option>
              ))}
            </Select>
          </div>

          {manualAbsentId ? (
            <div className="sm:col-span-2 lg:col-span-4 rounded-xl border border-indigo-100 bg-indigo-50/40 p-3">
              {selectedTeacherSlots.length > 0 ? (
                <div>
                  <div className="mb-2 text-xs font-semibold text-indigo-900">
                    Auto-Loaded Timetable for {board?.weekday_name} ({selectedTeacherSlots.length} lecture
                    {selectedTeacherSlots.length === 1 ? "" : "s"}) — click a lecture to auto-fill timing &amp; free teachers:
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {selectedTeacherSlots.map((sl, idx) => {
                      const active = manualSlotId === sl.timetable_slot_id;
                      const lecLabel = getPeriodLabelForSlot(sl.start_time, sl.end_time, idx);
                      return (
                        <button
                          key={sl.timetable_slot_id}
                          type="button"
                          onClick={() => applyTeacherSlot(sl, idx)}
                          className={`rounded-lg border px-3 py-1.5 text-left text-xs transition ${
                            active
                              ? "border-indigo-600 bg-indigo-600 text-white shadow-sm"
                              : "border-slate-200 bg-white text-slate-700 hover:border-indigo-300 hover:bg-indigo-50"
                          }`}
                        >
                          <div className="font-semibold tabular-nums">
                            {lecLabel ? `${lecLabel} • ` : ""}
                            {sl.start_time} – {sl.end_time}
                          </div>
                          <div className={active ? "text-indigo-100" : "text-slate-500"}>
                            {sl.section_label} • {sl.subject_name}
                            {sl.already_assigned_to ? ` (Assigned: ${sl.already_assigned_to})` : ""}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : (
                <div className="text-xs text-slate-600">
                  No timetable lecture is scheduled for this teacher on <strong>{board?.weekday_name}</strong>. You can still pick the class and lecture timing manually below.
                </div>
              )}
            </div>
          ) : null}

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Class / Section
            </label>
            <Select
              value={manualSectionId}
              onChange={(e) => setManualSectionId(e.target.value)}
            >
              <option value="">Select class...</option>
              {(board?.sections ?? []).map((s) => (
                <option key={s.section_id} value={s.section_id}>
                  {s.label}
                </option>
              ))}
            </Select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Subject
            </label>
            <Input
              placeholder="e.g. English, Math"
              value={manualSubject}
              onChange={(e) => setManualSubject(e.target.value)}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Period Label
            </label>
            <Input
              placeholder="e.g. Period 3"
              value={manualPeriodLabel}
              onChange={(e) => setManualPeriodLabel(e.target.value)}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Start Time *
            </label>
            <Input
              type="time"
              required
              value={manualStart}
              onChange={(e) => setManualStart(e.target.value)}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              End Time *
            </label>
            <Input
              type="time"
              required
              value={manualEnd}
              onChange={(e) => setManualEnd(e.target.value)}
            />
          </div>

          <div className="lg:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Free Substitute Teacher *{" "}
              <span className="font-normal text-emerald-700">
                {loadingFree
                  ? "(checking availability...)"
                  : manualFreeData
                    ? `(${manualFreeData.free_teachers.length} free at ${manualStart}–${manualEnd})`
                    : ""}
              </span>
            </label>
            <Select
              required
              value={manualSubId}
              onChange={(e) => setManualSubId(e.target.value)}
              disabled={loadingFree || !manualFreeData}
            >
              <option value="">
                {manualFreeData
                  ? `Select free teacher (${manualFreeData.free_teachers.length} available)...`
                  : "Set valid start & end time..."}
              </option>
              {(manualFreeData?.free_teachers ?? []).map((ft, ftIdx) => (
                <option key={ft.teacher_id} value={ft.teacher_id}>
                  {ftIdx === 0 ? "★ Best Match — " : ""}
                  {ft.full_name} — Free ({ft.adjustments_today} adj, {ft.periods_today} periods)
                </option>
              ))}
            </Select>
          </div>

          <div className="sm:col-span-2 lg:col-span-3">
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Notes / Instructions (Optional)
            </label>
            <Input
              placeholder="e.g. Revise Ch-4 worksheet, maintain discipline..."
              value={manualNotes}
              onChange={(e) => setManualNotes(e.target.value)}
            />
          </div>

          <div className="flex items-end">
            <Button
              type="submit"
              className="w-full"
              disabled={savingKey === "manual" || !manualAbsentId || !manualSubId}
            >
              {savingKey === "manual" ? "Assigning..." : "Assign Adjustment"}
            </Button>
          </div>
        </form>
      </Card>

      {/* Saved Adjustments List */}
      <Card className="overflow-hidden p-0">
        <div className="border-b border-slate-200 bg-slate-50/70 px-4 py-3">
          <h3 className="text-sm font-semibold text-slate-900">
            All Adjustments on {dateStr} ({board?.adjustments.length ?? 0})
          </h3>
        </div>
        {!board || board.adjustments.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No teacher adjustments recorded for {dateStr} yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/40 text-slate-600">
                  <th className="px-4 py-2.5 font-semibold">Date &amp; Time</th>
                  <th className="px-4 py-2.5 font-semibold">Which Lecture</th>
                  <th className="px-4 py-2.5 font-semibold">Ab Teacher Name</th>
                  <th className="px-4 py-2.5 font-semibold">Best Match Assigned</th>
                  <th className="px-4 py-2.5 font-semibold">Notes</th>
                  <th className="px-4 py-2.5 font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {board.adjustments.map((adj) => (
                  <tr key={adj.id}>
                    <td className="whitespace-nowrap px-4 py-2.5 tabular-nums font-medium text-slate-800">
                      <div className="text-[11px] font-semibold text-indigo-700">{adj.date}</div>
                      <div>
                        {adj.start_time} – {adj.end_time}
                      </div>
                      {adj.period_label ? (
                        <div className="text-[11px] font-normal text-slate-500">
                          {adj.period_label}
                        </div>
                      ) : null}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-medium text-slate-900">
                        {adj.section_label || "—"}
                      </div>
                      <div className="text-slate-500">{adj.subject_name || ""}</div>
                    </td>
                    <td className="px-4 py-2.5 text-rose-800 font-medium">
                      {adj.absent_teacher_name}
                    </td>
                    <td className="px-4 py-2.5">
                      <Badge tone="green">{adj.substitute_teacher_name}</Badge>
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">{adj.notes || "—"}</td>
                    <td className="px-4 py-2.5">
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={savingKey === adj.id}
                        onClick={() => void removeAdjustment(adj.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
