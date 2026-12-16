"use client";

import {
  ArrowLeft,
  ArrowRight,
  Check,
  Phone,
  Plus,
  Search,
  Trash2,
  User,
} from "lucide-react";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card } from "@/components/ui/primitives";
import {
  createStudentProgressNote,
  deleteStudentProgressNote,
  INDIVIDUAL_PROGRESS_READY_POINTS,
  listStudentProgressNotes,
  type ProgressTone,
  type RegisterRosterStudent,
  type StudentProgressNoteItem,
} from "@/lib/register-api";

const TONE_OPTIONS: Array<{
  value: ProgressTone;
  label: string;
  badgeTone: "green" | "blue" | "amber";
  activeClass: string;
}> = [
  {
    value: "good",
    label: "Doing Very Well",
    badgeTone: "green",
    activeClass: "border-emerald-600 bg-emerald-600 text-white",
  },
  {
    value: "improving",
    label: "Improving",
    badgeTone: "blue",
    activeClass: "border-blue-600 bg-blue-600 text-white",
  },
  {
    value: "attention",
    label: "Needs Attention",
    badgeTone: "amber",
    activeClass: "border-amber-600 bg-amber-600 text-white",
  },
];

export function IndividualProgressPage({
  sectionId,
  roster,
  canEdit,
  notesSummary,
  onNotesChanged,
}: {
  sectionId: string;
  roster: RegisterRosterStudent[];
  canEdit: boolean;
  notesSummary: Record<string, { count: number; latest_date: string; latest_tone: ProgressTone }>;
  onNotesChanged: () => void;
}) {
  const [selectedStudentId, setSelectedStudentId] = useState<string>(
    () => roster[0]?.student_id ?? "",
  );
  const [studentSearch, setStudentSearch] = useState("");
  const [notes, setNotes] = useState<StudentProgressNoteItem[]>([]);
  const [loadingNotes, setLoadingNotes] = useState(false);

  const [entryDate, setEntryDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [tone, setTone] = useState<ProgressTone>("good");
  const [selectedPoints, setSelectedPoints] = useState<string[]>([]);
  const [remarks, setRemarks] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  useEffect(() => {
    if (!roster.some((s) => s.student_id === selectedStudentId) && roster.length > 0) {
      setSelectedStudentId(roster[0].student_id);
    }
  }, [roster, selectedStudentId]);

  const loadStudentNotes = useCallback(async () => {
    if (!selectedStudentId) {
      setNotes([]);
      return;
    }
    setLoadingNotes(true);
    setError(null);
    try {
      const items = await listStudentProgressNotes(sectionId, selectedStudentId);
      setNotes(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load student diary notes.");
    } finally {
      setLoadingNotes(false);
    }
  }, [sectionId, selectedStudentId]);

  useEffect(() => {
    void loadStudentNotes();
  }, [loadStudentNotes]);

  const filteredRoster = useMemo(() => {
    const q = studentSearch.trim().toLowerCase();
    if (!q) return roster;
    return roster.filter(
      (s) =>
        s.full_name.toLowerCase().includes(q) ||
        String(s.sr_no).includes(q) ||
        String(s.roll_number ?? "").includes(q),
    );
  }, [roster, studentSearch]);

  const activeIdx = useMemo(
    () => roster.findIndex((s) => s.student_id === selectedStudentId),
    [roster, selectedStudentId],
  );
  const activeStudent = activeIdx >= 0 ? roster[activeIdx] : (roster[0] ?? null);
  const prevStudent = activeIdx > 0 ? roster[activeIdx - 1] : null;
  const nextStudent = activeIdx >= 0 && activeIdx < roster.length - 1 ? roster[activeIdx + 1] : null;

  const togglePoint = (pt: string) => {
    if (!canEdit) return;
    setSelectedPoints((prev) =>
      prev.includes(pt) ? prev.filter((p) => p !== pt) : [...prev, pt],
    );
  };

  const handleSaveNote = async () => {
    if (!activeStudent || !canEdit) return;
    if (selectedPoints.length === 0 && !remarks.trim()) {
      setError("Please tap at least one sentence below or write a short note first.");
      return;
    }
    setSaving(true);
    setError(null);
    setSavedBanner(null);
    try {
      await createStudentProgressNote(sectionId, {
        student_id: activeStudent.student_id,
        entry_date: entryDate,
        tone,
        highlights: selectedPoints,
        remarks: remarks.trim(),
      });
      setSelectedPoints([]);
      setRemarks("");
      setSavedBanner(`Saved progress note for ${activeStudent.full_name}!`);
      await loadStudentNotes();
      onNotesChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save progress note.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    if (!canEdit) return;
    setError(null);
    try {
      await deleteStudentProgressNote(sectionId, noteId);
      await loadStudentNotes();
      onNotesChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete progress note.");
    }
  };

  if (roster.length === 0) {
    return (
      <Card>
        <p className="text-sm text-slate-600">No students are enrolled in this section yet.</p>
      </Card>
    );
  }

  return (
    <div className="space-y-3 lg:space-y-0 lg:grid lg:gap-4 lg:grid-cols-12">
      {/* MOBILE ONLY: Instant Student Dropdown + Prev/Next Buttons (No scrolling past 35 names!) */}
      <Card className="!p-3 space-y-2.5 lg:hidden">
        <label
          htmlFor="mobile-diary-student"
          className="block text-[11px] font-bold uppercase tracking-wide text-slate-500"
        >
          Select Student ({roster.length})
        </label>
        <select
          id="mobile-diary-student"
          value={selectedStudentId}
          onChange={(e) => {
            setSelectedStudentId(e.target.value);
            setSavedBanner(null);
            setError(null);
          }}
          className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base font-bold text-slate-900 focus:border-blue-600 focus:outline-none"
        >
          {roster.map((st) => {
            const cnt = notesSummary[st.student_id]?.count ?? 0;
            return (
              <option key={st.student_id} value={st.student_id}>
                {st.sr_no}. {st.full_name} {cnt > 0 ? `(${cnt} notes)` : ""}
              </option>
            );
          })}
        </select>

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={!prevStudent}
            onClick={() => prevStudent && setSelectedStudentId(prevStudent.student_id)}
            className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-semibold text-slate-700 disabled:opacity-40"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Prev Student
          </button>
          <button
            type="button"
            disabled={!nextStudent}
            onClick={() => nextStudent && setSelectedStudentId(nextStudent.student_id)}
            className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 text-xs font-semibold text-slate-700 disabled:opacity-40"
          >
            Next Student
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </Card>

      {/* DESKTOP ONLY: Left Student List */}
      <Card className="hidden lg:block lg:col-span-4 !p-3.5 space-y-3">
        <div className="flex items-center justify-between">
          <p className="text-xs font-bold uppercase tracking-wide text-slate-500">
            1. Tap Student Name ({roster.length})
          </p>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={studentSearch}
            onChange={(e) => setStudentSearch(e.target.value)}
            placeholder="Find student..."
            className="h-9 w-full rounded-lg border border-slate-200 bg-slate-50/70 pl-8 pr-3 text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
          />
        </div>
        <div className="max-h-[540px] space-y-1 overflow-y-auto pr-1">
          {filteredRoster.map((st) => {
            const isSelected = st.student_id === selectedStudentId;
            const summary = notesSummary[st.student_id];
            return (
              <button
                key={st.student_id}
                type="button"
                onClick={() => {
                  setSelectedStudentId(st.student_id);
                  setSavedBanner(null);
                  setError(null);
                }}
                className={`flex w-full cursor-pointer items-center justify-between rounded-lg border px-3 py-2 text-left transition-all ${
                  isSelected
                    ? "border-blue-600 bg-blue-50/90 text-blue-950 shadow-xs"
                    : "border-transparent bg-white text-slate-700 hover:border-slate-200 hover:bg-slate-50"
                }`}
              >
                <div className="min-w-0">
                  <p className="truncate text-[13px] font-semibold">
                    {st.sr_no}. {st.full_name}
                  </p>
                  <p className="truncate text-[11px] text-slate-500">
                    Roll: {st.roll_number ?? st.sr_no}
                    {st.profile.father_name ? ` • F: ${st.profile.father_name}` : ""}
                  </p>
                </div>
                {summary?.count ? (
                  <Badge
                    tone={
                      summary.latest_tone === "good"
                        ? "green"
                        : summary.latest_tone === "attention"
                          ? "amber"
                          : "blue"
                    }
                  >
                    {summary.count} {summary.count === 1 ? "note" : "notes"}
                  </Badge>
                ) : (
                  <span className="text-[11px] text-slate-400">Empty</span>
                )}
              </button>
            );
          })}
        </div>
      </Card>

      {/* Right Student Progress Page */}
      <div className="space-y-3 sm:space-y-4 lg:col-span-8">
        {activeStudent ? (
          <>
            <Card className="!p-3.5 sm:!p-4 bg-amber-50/40 border-amber-200/80">
              <div className="flex flex-wrap items-start justify-between gap-2.5 border-b border-amber-200/70 pb-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blue-600 text-sm font-bold text-white">
                    {activeStudent.sr_no}
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      {activeStudent.full_name}
                    </h3>
                    <p className="text-xs text-slate-600">
                      Roll:{" "}
                      <span className="font-semibold">
                        {activeStudent.roll_number ?? activeStudent.sr_no}
                      </span>{" "}
                      • Adm: {activeStudent.admission_no}
                    </p>
                  </div>
                </div>
                {(activeStudent.profile.father_phone || activeStudent.profile.mother_phone) && (
                  <a
                    href={`tel:${activeStudent.profile.father_phone || activeStudent.profile.mother_phone}`}
                    className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                  >
                    <Phone className="h-4 w-4" />
                    Call {activeStudent.profile.father_phone || activeStudent.profile.mother_phone}
                  </a>
                )}
              </div>

              <div className="mt-2.5 grid gap-1.5 text-xs text-slate-700 sm:grid-cols-3">
                <div>
                  <span className="font-semibold text-slate-500">Father: </span>
                  <span className="font-medium text-slate-900">
                    {activeStudent.profile.father_name || "—"}
                  </span>
                </div>
                <div>
                  <span className="font-semibold text-slate-500">Mother: </span>
                  <span className="font-medium text-slate-900">
                    {activeStudent.profile.mother_name || "—"}
                  </span>
                </div>
                <div>
                  <span className="font-semibold text-slate-500">Address: </span>
                  <span className="font-medium text-slate-900">
                    {activeStudent.profile.address || "—"}
                  </span>
                </div>
              </div>
            </Card>

            {error ? (
              <Alert tone="error" title="Please check">
                {error}
              </Alert>
            ) : null}
            {savedBanner ? (
              <Alert tone="success" title="Saved">
                {savedBanner}
              </Alert>
            ) : null}

            {canEdit ? (
              <Card className="space-y-3.5 !p-3.5 sm:!p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-bold text-slate-900">
                    Add Progress Note
                  </p>
                  <input
                    id="prog-date"
                    type="date"
                    value={entryDate}
                    onChange={(e) => setEntryDate(e.target.value)}
                    className="h-10 sm:h-8 rounded-lg border border-slate-200 px-2.5 text-base sm:text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                {/* Progress Status Pills */}
                <div className="grid grid-cols-3 gap-1.5 sm:flex sm:flex-wrap sm:gap-2">
                  {TONE_OPTIONS.map((opt) => {
                    const active = tone === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setTone(opt.value)}
                        className={`min-h-[40px] cursor-pointer rounded-lg border px-2.5 py-2 text-center text-xs font-bold transition-all ${
                          active
                            ? opt.activeClass
                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                {/* 1-Tap Ready Sentences — full-width easy tap buttons on mobile */}
                <div className="space-y-1.5">
                  <p className="text-xs font-semibold text-slate-600">
                    Tap ready points (no typing needed):
                  </p>
                  <div className="grid gap-1.5 sm:flex sm:flex-wrap">
                    {INDIVIDUAL_PROGRESS_READY_POINTS.map((pt) => {
                      const chosen = selectedPoints.includes(pt);
                      return (
                        <button
                          key={pt}
                          type="button"
                          onClick={() => togglePoint(pt)}
                          className={`inline-flex min-h-[42px] sm:min-h-0 cursor-pointer items-center gap-2 rounded-xl sm:rounded-lg border px-3 py-2 sm:py-1.5 text-left text-xs font-medium transition-all ${
                            chosen
                              ? "border-emerald-600 bg-emerald-50 text-emerald-950 font-semibold"
                              : "border-slate-200 bg-slate-50/80 text-slate-700 hover:bg-white"
                          }`}
                        >
                          {chosen ? (
                            <Check className="h-4 w-4 shrink-0 text-emerald-600" />
                          ) : (
                            <Plus className="h-4 w-4 shrink-0 text-slate-400" />
                          )}
                          <span>{pt}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Optional Extra Note — text-base on mobile prevents browser auto-zoom */}
                <div className="space-y-1.5">
                  <label
                    htmlFor="prog-remarks"
                    className="block text-xs font-semibold text-slate-600"
                  >
                    Extra Note (Optional — English or Hindi):
                  </label>
                  <textarea
                    id="prog-remarks"
                    rows={2}
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    placeholder="Write short note..."
                    className="w-full rounded-xl border border-slate-200 p-3 text-base sm:text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <Button
                  type="button"
                  onClick={() => void handleSaveNote()}
                  disabled={saving}
                  className="w-full sm:w-auto !h-11 sm:!h-9 !bg-emerald-600 !border-emerald-600 hover:!bg-emerald-700 !text-sm sm:!text-xs"
                >
                  <Check className="h-4 w-4" />
                  {saving ? "Saving Note..." : "Save Student Progress Note"}
                </Button>
              </Card>
            ) : null}

            {/* Recorded Dates Timeline */}
            <Card className="space-y-3 !p-3.5 sm:!p-4">
              <h4 className="text-sm font-bold text-slate-900">
                Saved Progress Notes ({notes.length})
              </h4>

              {loadingNotes ? (
                <p className="text-xs text-slate-500">Loading notes...</p>
              ) : notes.length === 0 ? (
                <div className="rounded-lg border border-dashed border-slate-200 py-8 text-center">
                  <User className="mx-auto h-6 w-6 text-slate-400" />
                  <p className="mt-2 text-xs font-medium text-slate-600">
                    No progress notes recorded for {activeStudent.full_name} yet.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {notes.map((nt) => {
                    const toneMeta =
                      TONE_OPTIONS.find((t) => t.value === nt.tone) ?? TONE_OPTIONS[1];
                    return (
                      <div
                        key={nt.id}
                        className="rounded-xl border border-slate-200 bg-slate-50/50 p-3.5"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded-md bg-slate-900 px-2 py-0.5 text-xs font-bold text-white">
                              {nt.entry_date}
                            </span>
                            <Badge tone={toneMeta.badgeTone}>{toneMeta.label}</Badge>
                          </div>
                          {canEdit ? (
                            <button
                              type="button"
                              onClick={() => void handleDeleteNote(nt.id)}
                              className="inline-flex min-h-[34px] cursor-pointer items-center gap-1 rounded-md px-2.5 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Delete
                            </button>
                          ) : null}
                        </div>

                        {nt.highlights.length > 0 ? (
                          <ul className="mt-2.5 space-y-1.5 text-xs text-slate-800">
                            {nt.highlights.map((h) => (
                              <li key={h} className="flex items-start gap-1.5">
                                <span className="mt-0.5 font-bold text-emerald-600">→</span>
                                <span>{h}</span>
                              </li>
                            ))}
                          </ul>
                        ) : null}

                        {nt.remarks ? (
                          <p className="mt-2 rounded-lg border border-slate-200/80 bg-white p-2.5 text-xs text-slate-800">
                            {nt.remarks}
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          </>
        ) : null}
      </div>
    </div>
  );
}
