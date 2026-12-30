"use client";

import { CheckCircle2, Clock3, Send } from "lucide-react";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card, Input, Select } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";

interface SyllabusCheckpointRow {
  topic_id: string;
  class_id: string;
  subject_id: string;
  semester: number;
  chapter_number: number;
  title: string;
  planned_hours: number;
  custom_start_date: string;
  custom_end_date: string;
  notebook_pct: number | null;
  read: boolean;
  test: boolean;
  given_back: boolean;
  marks_updating: boolean;
  schedule_status: "on_time" | "late";
  submitted: boolean;
  submitted_at: string | null;
  submitted_by: string;
}

interface CheckpointsResponse {
  today: string;
  chapters: SyllabusCheckpointRow[];
  class_wise_titles: Array<{
    class_id: string;
    subject_id: string;
    semester: number;
    month: string;
    title: string;
  }>;
}

export function SyllabusCheckpointPanel({
  classId,
  subjectId,
  subjectLabel,
}: {
  classId: string | null;
  subjectId: string | null;
  subjectLabel?: string;
}) {
  const [data, setData] = useState<CheckpointsResponse | null>(null);
  const [semester, setSemester] = useState<1 | 2>(1);
  const [selectedTopicId, setSelectedTopicId] = useState("");
  const [plannedDays, setPlannedDays] = useState("10");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [readDone, setReadDone] = useState(false);
  const [testDone, setTestDone] = useState(false);
  const [givenBackDone, setGivenBackDone] = useState(false);
  const [marksUpdatedDone, setMarksUpdatedDone] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!classId || !subjectId) {
      setData(null);
      return;
    }
    try {
      const qs = new URLSearchParams({ class_id: classId, subject_id: subjectId });
      const res = await apiRequest<CheckpointsResponse>(
        `/academics/syllabus/checkpoints?${qs.toString()}`,
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load syllabus chapters.");
    }
  }, [classId, subjectId]);

  useEffect(() => {
    void load();
  }, [load]);

  const termChapters = useMemo(
    () => (data?.chapters ?? []).filter((c) => c.semester === semester),
    [data, semester],
  );

  useEffect(() => {
    if (termChapters.length === 0) {
      setSelectedTopicId("");
      return;
    }
    const found = termChapters.find((c) => c.topic_id === selectedTopicId) ?? termChapters[0];
    setSelectedTopicId(found.topic_id);
    setPlannedDays(String(found.planned_hours || 10));
    setStartDate(found.custom_start_date || "");
    setEndDate(found.custom_end_date || "");
    setReadDone(found.read);
    setTestDone(found.test);
    setGivenBackDone(found.given_back);
    setMarksUpdatedDone(found.marks_updating);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [semester, data]);

  const activeChapter = useMemo(
    () => termChapters.find((c) => c.topic_id === selectedTopicId) ?? null,
    [termChapters, selectedTopicId],
  );

  function pickChapter(tid: string) {
    setSelectedTopicId(tid);
    const ch = termChapters.find((c) => c.topic_id === tid);
    if (!ch) return;
    setPlannedDays(String(ch.planned_hours || 10));
    setStartDate(ch.custom_start_date || "");
    setEndDate(ch.custom_end_date || "");
    setReadDone(ch.read);
    setTestDone(ch.test);
    setGivenBackDone(ch.given_back);
    setMarksUpdatedDone(ch.marks_updating);
  }

  const todayIso = data?.today || new Date().toISOString().slice(0, 10);
  const effectiveStatus: "on_time" | "late" =
    endDate && todayIso > endDate ? "late" : activeChapter?.schedule_status ?? "on_time";

  async function handleSubmitToAdmin() {
    if (!activeChapter) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<CheckpointsResponse>(
        `/academics/syllabus/${activeChapter.topic_id}/submit-checkpoint`,
        {
          method: "POST",
          body: JSON.stringify({
            planned_hours: Number(plannedDays) || 10,
            custom_start_date: startDate || null,
            custom_end_date: endDate || null,
            read: readDone,
            test: testDone,
            given_back: givenBackDone,
            marks_updating: marksUpdatedDone,
          }),
        },
      );
      setData(res);
      setNotice(
        `Submitted "${activeChapter.title}" to Admin (${effectiveStatus === "on_time" ? "On Time" : "Late"}) ✓`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit chapter to Admin.");
    } finally {
      setSaving(false);
    }
  }

  if (!classId || !subjectId) return null;

  return (
    <Card className="space-y-4 border-blue-200 bg-blue-50/20">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-slate-900">
            Mark Chapter Completion{subjectLabel ? ` — ${subjectLabel}` : ""}
          </h3>
          <p className="text-xs text-slate-500">
            Chapter titles auto-fetch from Class Wise Syllabus (locked). Notebook % auto-syncs from
            Notebook &amp; Book Checking Record.
          </p>
        </div>
        <Badge tone={effectiveStatus === "on_time" ? "green" : "red"}>
          <span className="inline-flex items-center gap-1">
            {effectiveStatus === "on_time" ? (
              <CheckCircle2 className="h-3.5 w-3.5" />
            ) : (
              <Clock3 className="h-3.5 w-3.5" />
            )}
            {effectiveStatus === "on_time" ? "On Time" : "Late"}
          </span>
        </Badge>
      </div>

      {error ? <Alert title="Mark Syllabus">{error}</Alert> : null}
      {notice ? (
        <Alert title="Mark Syllabus" tone="success">
          {notice}
        </Alert>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Select
          label="Semester Term"
          value={String(semester)}
          onChange={(e) => setSemester(Number(e.target.value) === 2 ? 2 : 1)}
        >
          <option value="1">Semester 1 (First Term)</option>
          <option value="2">Semester 2 (Second Term)</option>
        </Select>

        <div className="lg:col-span-2">
          <Select
            label="Chapter Title (Auto-fetched)"
            value={selectedTopicId}
            onChange={(e) => pickChapter(e.target.value)}
            disabled={termChapters.length === 0}
          >
            {termChapters.length === 0 ? (
              <option value="">No chapters in Class Wise Syllabus yet</option>
            ) : (
              termChapters.map((c) => (
                <option key={c.topic_id} value={c.topic_id}>
                  {/^ch-\d+/i.test(c.title.trim())
                    ? c.title.trim()
                    : `Ch-${c.chapter_number}: ${c.title}`}
                </option>
              ))
            )}
          </Select>
        </div>

        <Input
          label="Planned Days (Weight)"
          type="number"
          min="1"
          max="200"
          value={plannedDays}
          onChange={(e) => setPlannedDays(e.target.value)}
        />

        <Input
          label="Override Start (Optional)"
          type="date"
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
        />

        <Input
          label="Override End (Optional)"
          type="date"
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
        />
      </div>

      {activeChapter ? (
        <>
          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-600">
              Complete
            </p>
            <div className="grid gap-3 sm:grid-cols-5">
              <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-center">
                <p className="text-[11px] font-bold text-slate-600">NoteBook</p>
                <p className="mt-1 text-base font-black text-blue-700">
                  {activeChapter.notebook_pct !== null
                    ? `${activeChapter.notebook_pct}%`
                    : "0%"}
                </p>
                <p className="text-[10px] text-slate-400">From B/NB Checking</p>
              </div>

              {(
                [
                  { label: "Read", checked: readDone, set: setReadDone },
                  { label: "Test", checked: testDone, set: setTestDone },
                  { label: "Given Back", checked: givenBackDone, set: setGivenBackDone },
                  { label: "Marks Updating", checked: marksUpdatedDone, set: setMarksUpdatedDone },
                ] as const
              ).map((item) => (
                <label
                  key={item.label}
                  className={`flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-md border px-3 py-2 text-center transition ${
                    item.checked
                      ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  <span className="text-[11px] font-bold">{item.label}</span>
                  <input
                    type="checkbox"
                    checked={item.checked}
                    onChange={(e) => item.set(e.target.checked)}
                    className="h-4 w-4 accent-emerald-600"
                  />
                </label>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-slate-600">
              {(() => {
                const nbOk =
                  activeChapter.notebook_pct !== null && activeChapter.notebook_pct > 0;
                const missing: string[] = [];
                if (!nbOk) missing.push("NoteBook Checking");
                if (!readDone) missing.push("Read");
                if (!testDone) missing.push("Test");
                if (!givenBackDone) missing.push("Given Back");
                if (!marksUpdatedDone) missing.push("Marks Updating");
                if (activeChapter.submitted) {
                  return (
                    <span className="font-semibold text-emerald-700">
                      Submitted to Admin by {activeChapter.submitted_by || "Teacher"} (
                      {activeChapter.schedule_status === "on_time" ? "On Time" : "Late"})
                    </span>
                  );
                }
                if (missing.length > 0) {
                  return (
                    <span className="font-medium text-amber-800">
                      Complete all items before submitting — Pending: {missing.join(", ")}
                    </span>
                  );
                }
                return (
                  <span className="font-semibold text-emerald-700">
                    All checkpoints complete — ready to submit to Admin.
                  </span>
                );
              })()}
            </div>
            <Button
              disabled={
                saving ||
                !(activeChapter.notebook_pct !== null && activeChapter.notebook_pct > 0) ||
                !readDone ||
                !testDone ||
                !givenBackDone ||
                !marksUpdatedDone
              }
              onClick={() => void handleSubmitToAdmin()}
            >
              <Send className="h-3.5 w-3.5" />
              <span>{saving ? "Submitting..." : "Submit to Admin"}</span>
            </Button>
          </div>
        </>
      ) : null}
    </Card>
  );
}
