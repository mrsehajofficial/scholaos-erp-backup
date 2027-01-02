"use client";

import { CalendarDays, FileUp, Pencil, Plus, Trash2 } from "lucide-react";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card, Input } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";
import { type ClassItem, type SubjectItem, listClasses, listSubjects } from "@/lib/erp-api";
import {
  type ExamDatesheetItem,
  QP_PREFILL_STORAGE_KEY,
  computeDayBeforeDate,
  deleteExamDatesheet,
  listExamDatesheets,
  saveExamDatesheet,
} from "@/lib/phase4-api";

interface QpStatusLite {
  exam_name: string;
  class_label: string;
  subject: string;
  status: "pending" | "submitted" | "approved" | "rejected";
  deadline_at?: string;
}

interface EditableRow {
  id: string;
  subject_id: string;
  subject_name: string;
  exam_date: string;
  max_marks: string;
  timing: string;
  notes: string;
}

const UT_PRESETS = ["Unit Test 1", "Unit Test 2", "Unit Test 3"];
const TERM_PRESETS = ["Term 1 / SA-1", "Term 2 / SA-2"];

function makeEmptyRow(defaultMm: string): EditableRow {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    subject_id: "",
    subject_name: "",
    exam_date: "",
    max_marks: defaultMm,
    timing: "",
    notes: "",
  };
}

export function ExamDatesheetSection({
  roleMode = "admin",
  onNavigateTab,
}: {
  roleMode?: "admin" | "teacher";
  onNavigateTab?: (tab: string) => void;
}) {
  const isAdmin = roleMode === "admin";
  const [datesheets, setDatesheets] = useState<ExamDatesheetItem[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [qpItems, setQpItems] = useState<QpStatusLite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<"all" | "UT" | "TERM_SA">("all");

  // Admin table editor state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [examType, setExamType] = useState<"UT" | "TERM_SA">("UT");
  const [examName, setExamName] = useState("Unit Test 1");
  const [classId, setClassId] = useState("");
  const [defaultMm, setDefaultMm] = useState("40");
  const [rows, setRows] = useState<EditableRow[]>([makeEmptyRow("40")]);
  const [saving, setSaving] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [dsRes, clsList, subList, qpRes] = await Promise.all([
        listExamDatesheets(),
        listClasses().catch(() => [] as ClassItem[]),
        listSubjects().catch(() => [] as SubjectItem[]),
        apiRequest<{ items: QpStatusLite[] }>("/register/question-papers").catch(() => ({
          items: [] as QpStatusLite[],
        })),
      ]);
      setDatesheets(dsRes.items ?? []);
      setClasses(clsList);
      setSubjects(subList);
      setQpItems(qpRes.items ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load datesheets.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const filteredDatesheets = useMemo(() => {
    if (typeFilter === "all") return datesheets;
    return datesheets.filter((d) => d.exam_type === typeFilter);
  }, [datesheets, typeFilter]);

  function findQpMatch(dsExamName: string, dsClassLabel: string, subjName: string): QpStatusLite | null {
    const en = dsExamName.trim().toLowerCase();
    const cl = dsClassLabel.trim().toLowerCase();
    const sb = subjName.trim().toLowerCase();
    return (
      qpItems.find((q) => {
        const qe = (q.exam_name || "").trim().toLowerCase();
        const qc = (q.class_label || "").trim().toLowerCase();
        const qs = (q.subject || "").trim().toLowerCase();
        const examMatch = qe === en || qe.includes(en) || en.includes(qe);
        const subjMatch = qs === sb;
        const classMatch = cl === "all classes" || !cl || qc.includes(cl) || cl.includes(qc);
        return examMatch && subjMatch && classMatch;
      }) ?? null
    );
  }

  function resetForm() {
    setEditingId(null);
    setExamType("UT");
    setExamName("Unit Test 1");
    setClassId("");
    setDefaultMm("40");
    setRows([makeEmptyRow("40")]);
  }

  function startEdit(ds: ExamDatesheetItem) {
    setEditingId(ds.id);
    setExamType(ds.exam_type);
    setExamName(ds.exam_name);
    setClassId(ds.class_id || "");
    setDefaultMm(ds.default_max_marks || "40");
    setRows(
      ds.rows.length > 0
        ? ds.rows.map((r) => ({
            id: r.id,
            subject_id: r.subject_id || "",
            subject_name: r.subject_name,
            exam_date: r.exam_date,
            max_marks: r.max_marks || ds.default_max_marks || "40",
            timing: r.timing || "",
            notes: r.notes || "",
          }))
        : [makeEmptyRow(ds.default_max_marks || "40")],
    );
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function fillAllSubjects() {
    if (subjects.length === 0) return;
    setRows(
      subjects.map((sub, idx) => ({
        id: `${sub.id}-${idx}`,
        subject_id: sub.id,
        subject_name: sub.name,
        exam_date: "",
        max_marks: defaultMm || "40",
        timing: "",
        notes: "",
      })),
    );
  }

  async function handleSave(targetStatus: "draft" | "published") {
    const cleanRows = rows
      .map((r) => ({
        id: r.id,
        subject_id: r.subject_id,
        subject_name: r.subject_name.trim(),
        exam_date: r.exam_date.trim(),
        max_marks: (r.max_marks || defaultMm || "40").trim(),
        timing: r.timing.trim(),
        notes: r.notes.trim(),
      }))
      .filter((r) => r.subject_name || r.exam_date);

    if (!examName.trim()) {
      setError("Please enter an examination name (e.g. Unit Test 1 or Term 1 / SA-1).");
      return;
    }
    if (cleanRows.length === 0) {
      setError("Add at least one row with Subject and Exam Date.");
      return;
    }
    if (cleanRows.some((r) => !r.subject_name || !r.exam_date)) {
      setError("Every filled row must include both Subject and Exam Date.");
      return;
    }

    const pickedClass = classes.find((c) => c.id === classId);
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await saveExamDatesheet({
        id: editingId ?? undefined,
        exam_type: examType,
        exam_name: examName.trim(),
        class_id: classId,
        class_label: pickedClass ? pickedClass.name : "All Classes",
        default_max_marks: defaultMm.trim() || "40",
        status: targetStatus,
        rows: cleanRows,
      });
      setNotice(
        `Datesheet "${examName.trim()}" saved (${targetStatus === "published" ? "published to teachers" : "draft"}).`,
      );
      resetForm();
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save datesheet.");
    } finally {
      setSaving(false);
    }
  }

  async function handleTogglePublish(ds: ExamDatesheetItem) {
    setError(null);
    setNotice(null);
    const nextStatus = ds.status === "published" ? "draft" : "published";
    try {
      await saveExamDatesheet({
        id: ds.id,
        exam_type: ds.exam_type,
        exam_name: ds.exam_name,
        class_id: ds.class_id,
        class_label: ds.class_label,
        default_max_marks: ds.default_max_marks,
        status: nextStatus,
        rows: ds.rows,
      });
      setNotice(`"${ds.exam_name}" moved to ${nextStatus}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update datesheet status.");
    }
  }

  async function handleDelete(ds: ExamDatesheetItem) {
    if (!window.confirm(`Delete datesheet "${ds.exam_name}" (${ds.class_label})?`)) return;
    setError(null);
    setNotice(null);
    try {
      await deleteExamDatesheet(ds.id);
      if (editingId === ds.id) resetForm();
      setNotice(`Deleted datesheet "${ds.exam_name}".`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete datesheet.");
    }
  }

  function handleOpenQuestionPaper(ds: ExamDatesheetItem, row: { subject_name: string; deadline_date: string }) {
    try {
      window.sessionStorage.setItem(
        QP_PREFILL_STORAGE_KEY,
        JSON.stringify({
          exam_name: ds.exam_name,
          class_label: ds.class_label === "All Classes" ? "" : ds.class_label,
          subject: row.subject_name,
          deadline_at: row.deadline_date ? `${row.deadline_date}T23:59` : "",
        }),
      );
    } catch {
      // ignore storage errors
    }
    onNavigateTab?.("question_papers");
  }

  const todayIso = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-4">
      {error ? (
        <Alert tone="error" title="Datesheet error">
          {error}
        </Alert>
      ) : null}
      {notice ? (
        <Alert tone="success" title="Datesheet updated">
          {notice}
        </Alert>
      ) : null}

      {isAdmin ? (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div className="flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-blue-600" />
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  {editingId ? "Edit Datesheet Table" : "UT & Term / SA Datesheet Table"}
                </h3>
                <p className="text-xs text-slate-500">
                  Simple table entry only for Unit Tests (UT) and Term / SA exams — no file upload needed.
                  Deadline auto-sets to 1 day before each exam date.
                </p>
              </div>
            </div>
            {editingId ? (
              <Button size="sm" variant="secondary" onClick={resetForm}>
                Cancel Edit
              </Button>
            ) : null}
          </div>

          <div className="grid gap-3 md:grid-cols-4">
            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>Exam Type</span>
              <select
                value={examType}
                onChange={(e) => {
                  const next = e.target.value as "UT" | "TERM_SA";
                  setExamType(next);
                  if (!editingId) {
                    setExamName(next === "UT" ? "Unit Test 1" : "Term 1 / SA-1");
                    setDefaultMm(next === "UT" ? "40" : "80");
                  }
                }}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="UT">UT (Unit Test)</option>
                <option value="TERM_SA">Term / SA Exam</option>
              </select>
            </label>
            <Input
              label="Examination Name"
              value={examName}
              onChange={(e) => setExamName(e.target.value)}
              placeholder={examType === "UT" ? "Unit Test 1" : "Term 1 / SA-1"}
            />
            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>Class</span>
              <select
                value={classId}
                onChange={(e) => setClassId(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value="">All Classes</option>
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <Input
              label="Default Max Marks (MM)"
              type="number"
              min={1}
              value={defaultMm}
              onChange={(e) => setDefaultMm(e.target.value)}
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="font-medium text-slate-500">Quick Name:</span>
            {(examType === "UT" ? UT_PRESETS : TERM_PRESETS).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setExamName(preset)}
                className={`rounded-md border px-2.5 py-1 text-xs font-medium ${
                  examName === preset
                    ? "border-blue-600 bg-blue-50 text-blue-700"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {preset}
              </button>
            ))}
          </div>

          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 uppercase text-slate-500">
                  <th className="px-2.5 py-2 w-10">Sr.</th>
                  <th className="px-2.5 py-2 min-w-[160px]">Subject</th>
                  <th className="px-2.5 py-2 min-w-[140px]">Exam Date</th>
                  <th className="px-2.5 py-2 min-w-[115px]">Deadline (-1 Day)</th>
                  <th className="px-2.5 py-2 w-24">MM</th>
                  <th className="px-2.5 py-2 min-w-[120px]">Timing (Opt)</th>
                  <th className="px-2.5 py-2 min-w-[150px]">Note (Opt)</th>
                  <th className="px-2.5 py-2 w-14 text-right">Row</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((r, idx) => {
                  const dl = computeDayBeforeDate(r.exam_date);
                  return (
                    <tr key={r.id}>
                      <td className="px-2.5 py-2 tabular-nums text-slate-500">{idx + 1}</td>
                      <td className="px-2.5 py-2">
                        <input
                          list="ds-subject-options"
                          type="text"
                          value={r.subject_name}
                          onChange={(e) => {
                            const val = e.target.value;
                            const match = subjects.find(
                              (s) => s.name.toLowerCase() === val.trim().toLowerCase(),
                            );
                            setRows((prev) =>
                              prev.map((x) =>
                                x.id === r.id
                                  ? { ...x, subject_name: val, subject_id: match?.id ?? "" }
                                  : x,
                              ),
                            );
                          }}
                          placeholder="e.g. Math"
                          className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </td>
                      <td className="px-2.5 py-2">
                        <input
                          type="date"
                          value={r.exam_date}
                          onChange={(e) =>
                            setRows((prev) =>
                              prev.map((x) =>
                                x.id === r.id ? { ...x, exam_date: e.target.value } : x,
                              ),
                            )
                          }
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                        />
                      </td>
                      <td className="px-2.5 py-2 tabular-nums text-slate-600">
                        {dl || "—"}
                      </td>
                      <td className="px-2.5 py-2">
                        <input
                          type="number"
                          min={1}
                          value={r.max_marks}
                          onChange={(e) =>
                            setRows((prev) =>
                              prev.map((x) =>
                                x.id === r.id ? { ...x, max_marks: e.target.value } : x,
                              ),
                            )
                          }
                          placeholder={defaultMm || "40"}
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                        />
                      </td>
                      <td className="px-2.5 py-2">
                        <input
                          type="text"
                          value={r.timing}
                          onChange={(e) =>
                            setRows((prev) =>
                              prev.map((x) =>
                                x.id === r.id ? { ...x, timing: e.target.value } : x,
                              ),
                            )
                          }
                          placeholder="9:00 - 10:30 AM"
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                        />
                      </td>
                      <td className="px-2.5 py-2">
                        <input
                          type="text"
                          value={r.notes}
                          onChange={(e) =>
                            setRows((prev) =>
                              prev.map((x) =>
                                x.id === r.id ? { ...x, notes: e.target.value } : x,
                              ),
                            )
                          }
                          placeholder="Optional note"
                          className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-xs"
                        />
                      </td>
                      <td className="px-2.5 py-2 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            setRows((prev) =>
                              prev.length > 1 ? prev.filter((x) => x.id !== r.id) : prev,
                            )
                          }
                          className="rounded p-1 text-rose-600 hover:bg-rose-50"
                          title="Remove row"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <datalist id="ds-subject-options">
              {subjects.map((sub) => (
                <option key={sub.id} value={sub.name} />
              ))}
            </datalist>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setRows((prev) => [...prev, makeEmptyRow(defaultMm || "40")])}
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add Row</span>
              </Button>
              {subjects.length > 0 ? (
                <Button type="button" size="sm" variant="secondary" onClick={fillAllSubjects}>
                  Fill All Subjects ({subjects.length})
                </Button>
              ) : null}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="secondary"
                disabled={saving}
                onClick={() => void handleSave("draft")}
              >
                Save Draft
              </Button>
              <Button
                type="button"
                disabled={saving}
                onClick={() => void handleSave("published")}
              >
                {saving ? "Saving..." : editingId ? "Update & Publish" : "Publish Datesheet"}
              </Button>
            </div>
          </div>
        </Card>
      ) : null}

      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              {isAdmin ? "Saved UT & Term / SA Datesheets" : "Official UT & Term / SA Datesheet"}
            </h3>
            <p className="text-xs text-slate-500">
              {isAdmin
                ? "Published datesheets appear directly in the Teacher Examination panel with 1-day-prior question paper deadlines."
                : "Submit question papers at least 1 day before each exam date via Question Papers for Admin approval."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "all", label: "All" },
                { id: "UT", label: "UT" },
                { id: "TERM_SA", label: "Term / SA" },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTypeFilter(t.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  typeFilter === t.id
                    ? "bg-blue-600 text-white"
                    : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {t.label}
              </button>
            ))}
            <Badge>{filteredDatesheets.length}</Badge>
          </div>
        </div>

        {loading ? (
          <p className="py-4 text-xs text-slate-500">Loading datesheets...</p>
        ) : filteredDatesheets.length === 0 ? (
          <p className="py-4 text-xs text-slate-500">
            {isAdmin
              ? "No UT or Term / SA datesheets added yet. Use the table above to publish one."
              : "No UT or Term / SA datesheets published by Admin yet."}
          </p>
        ) : (
          <div className="space-y-4">
            {filteredDatesheets.map((ds) => (
              <div key={ds.id} className="space-y-2 rounded-lg border border-slate-200 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-slate-900">{ds.exam_name}</span>
                    <Badge tone="blue">{ds.exam_type === "UT" ? "UT" : "Term / SA"}</Badge>
                    <Badge tone="neutral">{ds.class_label}</Badge>
                    {isAdmin ? (
                      <Badge tone={ds.status === "published" ? "green" : "amber"}>
                        {ds.status}
                      </Badge>
                    ) : null}
                  </div>
                  {isAdmin ? (
                    <div className="flex flex-wrap gap-1.5">
                      <Button size="sm" variant="secondary" onClick={() => startEdit(ds)}>
                        <Pencil className="h-3 w-3" />
                        <span>Edit</span>
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => void handleTogglePublish(ds)}
                      >
                        {ds.status === "published" ? "Move to Draft" : "Publish"}
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => void handleDelete(ds)}
                      >
                        Delete
                      </Button>
                    </div>
                  ) : null}
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 uppercase text-slate-500">
                        <th className="py-2 pr-3">Examination</th>
                        <th className="py-2 pr-3">Class</th>
                        <th className="py-2 pr-3">Subject</th>
                        <th className="py-2 pr-3">Date</th>
                        <th className="py-2 pr-3">MM</th>
                        <th className="py-2 pr-3">Deadline</th>
                        {!isAdmin ? (
                          <>
                            <th className="py-2 pr-3">Note</th>
                            <th className="py-2 pr-3">Status</th>
                            <th className="py-2 text-right">Action</th>
                          </>
                        ) : (
                          <>
                            <th className="py-2 pr-3">Timing</th>
                            <th className="py-2">Note</th>
                          </>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {ds.rows.map((r) => {
                        const qp = findQpMatch(ds.exam_name, ds.class_label, r.subject_name);
                        const qpSubmitted =
                          qp && (qp.status === "submitted" || qp.status === "approved");
                        const isOverdue =
                          !qpSubmitted && r.deadline_date && todayIso > r.deadline_date;
                        const statusLabel = qp?.status === "approved"
                          ? "Approved"
                          : qp?.status === "submitted"
                            ? "Submitted"
                            : qp?.status === "rejected"
                              ? "Rejected"
                              : "Not Submitted";
                        const statusTone =
                          qp?.status === "approved"
                            ? "green"
                            : qp?.status === "submitted"
                              ? "blue"
                              : qp?.status === "rejected"
                                ? "red"
                                : "amber";
                        const noteText =
                          qp?.status === "approved"
                            ? "Question paper approved by Admin"
                            : qp?.status === "submitted"
                              ? "Submitted — awaiting Admin approval"
                              : qp?.status === "rejected"
                                ? "Rejected — please re-upload question paper"
                                : "Please upload your question paper";

                        return (
                          <tr key={r.id}>
                            <td className="py-2 pr-3 font-semibold text-slate-900">
                              {ds.exam_name}
                            </td>
                            <td className="py-2 pr-3">{ds.class_label}</td>
                            <td className="py-2 pr-3 font-medium">{r.subject_name}</td>
                            <td className="py-2 pr-3 tabular-nums">{r.exam_date}</td>
                            <td className="py-2 pr-3 tabular-nums">{r.max_marks || ds.default_max_marks}</td>
                            <td className="py-2 pr-3 tabular-nums">
                              <span className={isOverdue ? "font-semibold text-rose-600" : "text-slate-700"}>
                                {r.deadline_date || "—"}
                              </span>
                            </td>
                            {!isAdmin ? (
                              <>
                                <td className="py-2 pr-3 text-slate-600">{noteText}</td>
                                <td className="py-2 pr-3">
                                  <Badge tone={statusTone}>{statusLabel}</Badge>
                                </td>
                                <td className="py-2 text-right">
                                  {onNavigateTab ? (
                                    <Button
                                      size="sm"
                                      variant={qpSubmitted ? "secondary" : "primary"}
                                      onClick={() => handleOpenQuestionPaper(ds, r)}
                                    >
                                      <FileUp className="h-3.5 w-3.5" />
                                      <span>
                                        {qp?.status === "rejected"
                                          ? "Re-submit Paper"
                                          : qpSubmitted
                                            ? "View / Update Paper"
                                            : "Submit Question Paper"}
                                      </span>
                                    </Button>
                                  ) : null}
                                </td>
                              </>
                            ) : (
                              <>
                                <td className="py-2 pr-3 text-slate-600">{r.timing || "—"}</td>
                                <td className="py-2 text-slate-600">{r.notes || "—"}</td>
                              </>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
