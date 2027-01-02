"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Plus,
  Printer,
  RefreshCw,
  Trash2,
  Upload,
  XCircle,
} from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import {
  PrintFilePreviewModal,
  type PreviewFileTarget,
} from "@/components/register/PrintFilePreviewModal";
import { Alert, Badge, Button, Card, Input, StatCard } from "@/components/ui/primitives";
import { apiRequest, getCsrfToken } from "@/lib/api-client";
import { QP_PREFILL_STORAGE_KEY, type QuestionPaperPrefill } from "@/lib/phase4-api";

interface QpAttachment {
  id: string;
  filename: string;
  stored_ext: string;
  mime_type: string;
  size_bytes: number;
  uploaded_at: string;
}

interface QuestionPaperItem {
  id: string;
  exam_name: string;
  staff_id: string;
  teacher_name: string;
  teacher_phone: string;
  class_label: string;
  subject: string;
  deadline_at: string;
  penalty_points: number;
  copies: number;
  instructions: string;
  status: "pending" | "submitted" | "approved" | "rejected";
  attachments: QpAttachment[];
  submission_note: string;
  submitted_at: string | null;
  is_late: boolean;
  is_overdue_now?: boolean;
  penalty_applied: boolean;
  reviewed_by: string | null;
  reviewed_at: string | null;
  rejection_reason: string;
  printing_entry_id: string | null;
  created_by: string;
  created_at: string;
}

interface QuestionPaperResponse {
  is_admin: boolean;
  summary: {
    total: number;
    pending: number;
    submitted: number;
    approved: number;
    rejected: number;
    late: number;
    penalties: number;
  };
  items: QuestionPaperItem[];
  staff_options: Array<{
    staff_id: string;
    user_id: string;
    name: string;
    phone: string;
    designation: string;
  }>;
  class_options: string[];
}

function fmtDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  return iso.replace("T", " ").slice(0, 16);
}

export function QuestionPaperSection() {
  const [data, setData] = useState<QuestionPaperResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [search, setSearch] = useState("");

  // Admin create form
  const [examName, setExamName] = useState("UT-I");
  const [staffId, setStaffId] = useState("");
  const [classLabel, setClassLabel] = useState("");
  const [subject, setSubject] = useState("");
  const [deadlineAt, setDeadlineAt] = useState("");
  const [penaltyPts, setPenaltyPts] = useState("1");
  const [copies, setCopies] = useState("");
  const [instructions, setInstructions] = useState("");
  const [creating, setCreating] = useState(false);

  // Per-row state
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [rejectId, setRejectId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [approveCopies, setApproveCopies] = useState<Record<string, string>>({});
  const [applyingPenalties, setApplyingPenalties] = useState(false);
  const [previewFile, setPreviewFile] = useState<PreviewFileTarget | null>(null);

  // Teacher direct upload form
  const [tExamName, setTExamName] = useState("UT-I");
  const [tClassLabel, setTClassLabel] = useState("");
  const [tSubject, setTSubject] = useState("");
  const [tDeadlineAt, setTDeadlineAt] = useState("");
  const [tCopies, setTCopies] = useState("");
  const [tNote, setTNote] = useState("");
  const [tFiles, setTFiles] = useState<File[]>([]);
  const [tSubmitting, setTSubmitting] = useState(false);
  const [prefillBanner, setPrefillBanner] = useState<string | null>(null);

  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem(QP_PREFILL_STORAGE_KEY);
      if (!raw) return;
      window.sessionStorage.removeItem(QP_PREFILL_STORAGE_KEY);
      const parsed = JSON.parse(raw) as Partial<QuestionPaperPrefill>;
      if (parsed.exam_name) setTExamName(parsed.exam_name);
      if (parsed.class_label) setTClassLabel(parsed.class_label);
      if (parsed.subject) setTSubject(parsed.subject);
      if (parsed.deadline_at) setTDeadlineAt(parsed.deadline_at);
      setPrefillBanner(
        `Pre-filled for ${parsed.exam_name || "Exam"}${parsed.class_label ? ` • ${parsed.class_label}` : ""}${parsed.subject ? ` • ${parsed.subject}` : ""}${parsed.deadline_at ? ` (Deadline: ${parsed.deadline_at.replace("T", " ").slice(0, 16)})` : ""}. Attach your file below and submit for Admin approval.`,
      );
    } catch {
      // ignore invalid storage payload
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== "all") qs.set("status", statusFilter);
      if (search.trim()) qs.set("q", search.trim());
      const res = await apiRequest<QuestionPaperResponse>(
        `/register/question-papers?${qs.toString()}`,
      );
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Question Papers.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!examName.trim() || !staffId || !classLabel.trim() || !subject.trim() || !deadlineAt) {
      setError("Exam Name, Teacher, Class, Subject, and Deadline are required.");
      return;
    }
    setCreating(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest("/register/question-papers", {
        method: "POST",
        body: JSON.stringify({
          exam_name: examName.trim(),
          staff_id: staffId,
          class_label: classLabel.trim(),
          subject: subject.trim(),
          deadline_at: deadlineAt,
          penalty_points: Number(penaltyPts) || 1,
          copies: Number(copies) || 0,
          instructions: instructions.trim(),
        }),
      });
      setSubject("");
      setCopies("");
      setInstructions("");
      setNotice("Question paper request assigned & notification sent to teacher.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to assign question paper.");
    } finally {
      setCreating(false);
    }
  }

  async function handleTeacherDirectSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!tExamName.trim() || !tClassLabel.trim() || !tSubject.trim() || tFiles.length === 0) {
      setError("Exam Name, Class, Subject, and at least one file are required.");
      return;
    }
    setTSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const created = await apiRequest<{ id: string }>("/register/question-papers/self-submit", {
        method: "POST",
        body: JSON.stringify({
          exam_name: tExamName.trim(),
          class_label: tClassLabel.trim(),
          subject: tSubject.trim(),
          deadline_at: tDeadlineAt.trim(),
          copies: Number(tCopies) || 0,
          submission_note: tNote.trim(),
        }),
      });
      let ok = 0;
      let failed = 0;
      for (const f of tFiles) {
        const fd = new FormData();
        fd.append("file", f);
        const res = await fetch(`/api/v1/register/question-papers/${created.id}/upload`, {
          method: "POST",
          credentials: "include",
          headers: { "X-CSRF-Token": getCsrfToken() ?? "" },
          body: fd,
        });
        if (res.ok) ok += 1;
        else failed += 1;
      }
      setTSubject("");
      setTDeadlineAt("");
      setTCopies("");
      setTNote("");
      setTFiles([]);
      setPrefillBanner(null);
      setNotice(
        `Question paper sent to Admin for approval (${ok} file(s) uploaded${failed > 0 ? `, ${failed} failed` : ""}).`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit question paper.");
    } finally {
      setTSubmitting(false);
    }
  }

  async function handleUpload(qpId: string, files: File[]) {
    if (files.length === 0) return;
    setUploadingId(qpId);
    setError(null);
    setNotice(null);
    try {
      let ok = 0;
      let failed = 0;
      let lastWasLate = false;
      for (const f of files) {
        const fd = new FormData();
        fd.append("file", f);
        const res = await fetch(`/api/v1/register/question-papers/${qpId}/upload`, {
          method: "POST",
          credentials: "include",
          headers: { "X-CSRF-Token": getCsrfToken() ?? "" },
          body: fd,
        });
        if (res.ok) {
          ok += 1;
          const body = (await res.json()) as QuestionPaperItem;
          if (body.is_late) lastWasLate = true;
        } else {
          failed += 1;
        }
      }
      if (ok > 0) {
        setNotice(
          `${ok} file(s) submitted to Admin for review${lastWasLate ? " (marked LATE — penalty applied)" : ""}${failed > 0 ? ` (${failed} failed)` : ""}.`,
        );
      } else {
        setError("File upload failed. Only PDF, DOC/DOCX, or Photos up to 15 MB are allowed.");
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to upload file.");
    } finally {
      setUploadingId(null);
    }
  }

  async function handleReview(item: QuestionPaperItem, action: "approve" | "reject") {
    if (action === "reject" && !rejectReason.trim()) {
      setError("Please enter a rejection reason to send back to the teacher.");
      return;
    }
    setReviewingId(item.id);
    setError(null);
    setNotice(null);
    try {
      const copiesVal = Number(approveCopies[item.id] ?? item.copies ?? 0);
      await apiRequest(`/register/question-papers/${item.id}/review`, {
        method: "POST",
        body: JSON.stringify({
          action,
          reason: action === "reject" ? rejectReason.trim() : "",
          copies: Number.isFinite(copiesVal) && copiesVal > 0 ? Math.round(copiesVal) : 0,
        }),
      });
      setRejectId(null);
      setRejectReason("");
      setNotice(
        action === "approve"
          ? `Approved '${item.exam_name} — ${item.class_label}' & sent straight to Printing Register.`
          : `Rejected '${item.exam_name} — ${item.class_label}' and notified teacher to re-upload.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Review failed.");
    } finally {
      setReviewingId(null);
    }
  }

  async function handleApplyLatePenalties() {
    setApplyingPenalties(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ applied_count: number }>(
        "/register/question-papers/apply-late-penalties",
        { method: "POST" },
      );
      setNotice(
        res.applied_count > 0
          ? `Applied late penalty to ${res.applied_count} overdue question paper(s).`
          : "No new overdue penalties to apply.",
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to apply late penalties.");
    } finally {
      setApplyingPenalties(false);
    }
  }

  async function handleDelete(item: QuestionPaperItem) {
    if (!window.confirm(`Delete question paper request for ${item.exam_name} (${item.class_label})?`)) {
      return;
    }
    setError(null);
    try {
      await apiRequest(`/register/question-papers/${item.id}`, { method: "DELETE" });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete.");
    }
  }

  return (
    <div className="space-y-4">
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900">
              <FileText className="h-4 w-4 text-blue-600" />
              Question Paper Section
            </h2>
            <p className="text-xs text-slate-500">
              Exam paper notifications, deadline tracking, teacher PDF/DOCX/Photo uploads, Admin
              Approve → Printing Register or Reject & Return, and automatic late penalty marks — all
              in one place.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {data?.is_admin ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={applyingPenalties}
                onClick={() => void handleApplyLatePenalties()}
              >
                <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
                {applyingPenalties ? "Checking..." : "Apply Late Penalties"}
              </Button>
            ) : null}
            <Button type="button" size="sm" variant="secondary" onClick={() => void load()}>
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </Button>
          </div>
        </div>

        {error ? <Alert title="Question Papers">{error}</Alert> : null}
        {notice ? (
          <Alert title="Question Papers" tone="success">
            {notice}
          </Alert>
        ) : null}

        {data ? (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
            <StatCard label="Total" value={data.summary.total} />
            <StatCard label="Pending Upload" value={data.summary.pending} />
            <StatCard label="Needs Review" value={data.summary.submitted} />
            <StatCard label="Approved" value={data.summary.approved} />
            <StatCard label="Rejected" value={data.summary.rejected} />
            <StatCard label="Late / Overdue" value={data.summary.late} />
          </div>
        ) : null}

        {data?.is_admin ? (
          <form
            onSubmit={handleCreate}
            className="grid gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 sm:grid-cols-2 lg:grid-cols-4"
          >
            <div className="sm:col-span-2 lg:col-span-4">
              <p className="text-xs font-extrabold text-slate-800">
                Assign Exam Question Paper & Notify Teacher
              </p>
            </div>
            <Input
              label="Exam Name"
              value={examName}
              onChange={(e) => setExamName(e.target.value)}
              placeholder="UT-I, UT-II, Term-I..."
              required
            />
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Teacher</label>
              <select
                value={staffId}
                onChange={(e) => setStaffId(e.target.value)}
                required
                className="h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-900"
              >
                <option value="">Select Teacher...</option>
                {data.staff_options.map((t) => (
                  <option key={t.staff_id} value={t.staff_id}>
                    {t.name} ({t.designation})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Class</label>
              <select
                value={classLabel}
                onChange={(e) => setClassLabel(e.target.value)}
                required
                className="h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-900"
              >
                <option value="">Select Class...</option>
                {data.class_options.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <Input
              label="Subject"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g. Mathematics"
              required
            />
            <Input
              label="Submission Deadline"
              type="datetime-local"
              value={deadlineAt}
              onChange={(e) => setDeadlineAt(e.target.value)}
              required
            />
            <Input
              label="Late Penalty Marks (-)"
              type="number"
              min="0"
              step="0.5"
              value={penaltyPts}
              onChange={(e) => setPenaltyPts(e.target.value)}
            />
            <Input
              label="Print Copies (Optional)"
              type="number"
              min="0"
              value={copies}
              onChange={(e) => setCopies(e.target.value)}
              placeholder="e.g. 35"
            />
            <Input
              label="Instructions (Optional)"
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="e.g. Max marks 40, Blueprint..."
            />
            <div className="flex items-end sm:col-span-2 lg:col-span-4">
              <Button type="submit" disabled={creating}>
                <Plus className="h-3.5 w-3.5" />
                {creating ? "Assigning..." : "Assign & Notify Teacher"}
              </Button>
            </div>
          </form>
        ) : data ? (
          <form
            onSubmit={handleTeacherDirectSubmit}
            className="grid gap-3 rounded-xl border border-blue-200 bg-blue-50/40 p-3.5 sm:grid-cols-2 lg:grid-cols-4"
          >
            <div className="sm:col-span-2 lg:col-span-4">
              <p className="text-xs font-extrabold text-slate-900">
                Upload Question Paper Directly to Admin
              </p>
              <p className="text-[11px] text-slate-600">
                Select exam, class, subject &amp; attach PDF/DOCX/Photo — Admin can Approve or
                Reject with feedback.
              </p>
              {prefillBanner ? (
                <div className="mt-2 rounded-lg border border-blue-300 bg-white px-3 py-2 text-[11px] font-medium text-blue-900">
                  {prefillBanner}
                </div>
              ) : null}
            </div>
            <Input
              label="Exam Name"
              value={tExamName}
              onChange={(e) => setTExamName(e.target.value)}
              placeholder="UT-I, UT-II, Term-I..."
              required
            />
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">Class</label>
              <select
                value={tClassLabel}
                onChange={(e) => setTClassLabel(e.target.value)}
                required
                className="h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-900"
              >
                <option value="">Select Class...</option>
                {tClassLabel && !data.class_options.includes(tClassLabel) ? (
                  <option value={tClassLabel}>{tClassLabel}</option>
                ) : null}
                {data.class_options.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <Input
              label="Subject"
              value={tSubject}
              onChange={(e) => setTSubject(e.target.value)}
              placeholder="e.g. English"
              required
            />
            <Input
              label="Copies Needed (Optional)"
              type="number"
              min="0"
              value={tCopies}
              onChange={(e) => setTCopies(e.target.value)}
              placeholder="e.g. 30"
            />
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Attach Question Paper (PDF, DOCX, or Photo — multiple allowed)
              </label>
              <input
                type="file"
                multiple
                accept=".pdf,.doc,.docx,image/*,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                onChange={(e) => {
                  const picked = Array.from(e.target.files ?? []);
                  if (picked.length > 0) setTFiles((prev) => [...prev, ...picked]);
                  e.target.value = "";
                }}
                className="block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 file:mr-3 file:rounded-md file:border-0 file:bg-blue-600 file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-white hover:file:bg-blue-700"
              />
              {tFiles.length > 0 ? (
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {tFiles.map((f, idx) => (
                    <span
                      key={`${f.name}-${idx}`}
                      className="inline-flex items-center gap-1 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800"
                    >
                      <span>{f.name}</span>
                      <button
                        type="button"
                        onClick={() => setTFiles((prev) => prev.filter((_, i) => i !== idx))}
                        className="font-bold hover:text-rose-600"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}
            </div>
            <div className="sm:col-span-2">
              <Input
                label="Note for Admin (Optional)"
                value={tNote}
                onChange={(e) => setTNote(e.target.value)}
                placeholder="e.g. Double-sided, Answer key on page 2..."
              />
            </div>
            <div className="flex items-end sm:col-span-2 lg:col-span-4">
              <Button type="submit" disabled={tSubmitting}>
                <Upload className="h-3.5 w-3.5" />
                {tSubmitting ? "Uploading..." : "Upload & Send to Admin"}
              </Button>
            </div>
          </form>
        ) : null}
      </Card>

      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {[
              { id: "all", label: "All" },
              { id: "pending", label: "Pending Upload" },
              { id: "submitted", label: "Needs Review" },
              { id: "approved", label: "Approved" },
              { id: "rejected", label: "Rejected" },
              { id: "late", label: "Late / Overdue" },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-bold transition ${
                  statusFilter === tab.id
                    ? "border-blue-600 bg-blue-600 text-white"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search exam, teacher, class, subject..."
            className="w-64 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
          />
        </div>

        {loading ? (
          <p className="py-6 text-center text-xs text-slate-500">Loading Question Papers...</p>
        ) : !data?.items.length ? (
          <p className="py-8 text-center text-xs text-slate-500">
            No question paper requests found.
          </p>
        ) : (
          <div className="space-y-2.5">
            {data.items.map((item) => {
              const isOverdue = item.is_overdue_now || item.is_late;
              return (
                <div
                  key={item.id}
                  className={`rounded-xl border p-3.5 ${
                    item.status === "approved"
                      ? "border-emerald-200 bg-emerald-50/30"
                      : item.status === "rejected"
                        ? "border-rose-200 bg-rose-50/30"
                        : isOverdue
                          ? "border-amber-300 bg-amber-50/40"
                          : "border-slate-200 bg-white"
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-extrabold text-slate-900">
                          {item.exam_name} • {item.class_label} ({item.subject})
                        </span>
                        {item.status === "approved" ? (
                          <Badge tone="green">Approved</Badge>
                        ) : item.status === "submitted" ? (
                          <Badge tone="blue">Submitted — Needs Review</Badge>
                        ) : item.status === "rejected" ? (
                          <Badge tone="red">Rejected — Re-upload Required</Badge>
                        ) : (
                          <Badge tone="amber">Pending Upload</Badge>
                        )}
                        {item.penalty_applied ? (
                          <Badge tone="red">-{item.penalty_points} Late Penalty Applied</Badge>
                        ) : isOverdue ? (
                          <Badge tone="amber">Past Deadline</Badge>
                        ) : null}
                      </div>
                      <p className="mt-1 text-xs text-slate-600">
                        Teacher: <strong>{item.teacher_name}</strong> • Deadline:{" "}
                        <strong>{fmtDateTime(item.deadline_at)}</strong>
                        {item.copies > 0 ? ` • Copies: ${item.copies}` : ""}
                        {item.submitted_at ? ` • Submitted: ${fmtDateTime(item.submitted_at)}` : ""}
                      </p>
                      {item.instructions ? (
                        <p className="mt-1 text-xs text-slate-500">Note: {item.instructions}</p>
                      ) : null}
                      {item.status === "rejected" && item.rejection_reason ? (
                        <p className="mt-1.5 rounded border border-rose-200 bg-rose-50 px-2.5 py-1 text-xs font-medium text-rose-800">
                          Rejection Reason: {item.rejection_reason}
                        </p>
                      ) : null}
                    </div>

                    {data.is_admin ? (
                      <button
                        type="button"
                        onClick={() => void handleDelete(item)}
                        className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        title="Delete request"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    ) : null}
                  </div>

                  {/* Attachments */}
                  {item.attachments && item.attachments.length > 0 ? (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {item.attachments.map((att) => {
                        const dlUrl = `/api/v1/register/question-papers/${item.id}/file?file_id=${encodeURIComponent(att.id)}`;
                        const viewUrl = `${dlUrl}&inline=1`;
                        return (
                          <span
                            key={att.id}
                            className="inline-flex items-center overflow-hidden rounded border border-blue-200 bg-blue-50 text-xs font-semibold text-blue-700"
                          >
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewFile({
                                  filename: att.filename,
                                  mimeType: att.mime_type,
                                  viewUrl,
                                  downloadUrl: dlUrl,
                                })
                              }
                              className="inline-flex items-center gap-1 border-r border-blue-200 px-2.5 py-1 hover:bg-blue-100"
                              title={`View ${att.filename}`}
                            >
                              <Eye className="h-3.5 w-3.5" />
                              <span>View</span>
                            </button>
                            <a
                              href={dlUrl}
                              className="inline-flex items-center gap-1 px-2.5 py-1 hover:bg-blue-100"
                              title={`Download ${att.filename}`}
                            >
                              <Download className="h-3.5 w-3.5" />
                              <span className="max-w-[180px] truncate">{att.filename}</span>
                            </a>
                          </span>
                        );
                      })}
                    </div>
                  ) : null}

                  {/* Actions */}
                  <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-200/70 pt-2.5">
                    {item.status !== "approved" ? (
                      <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-bold text-blue-700 hover:bg-blue-100">
                        <Upload className="h-3.5 w-3.5" />
                        <span>
                          {uploadingId === item.id
                            ? "Uploading..."
                            : item.attachments.length > 0
                              ? "Add More Files"
                              : "Upload Question Paper (PDF/DOCX/Photo)"}
                        </span>
                        <input
                          type="file"
                          multiple
                          className="hidden"
                          accept=".pdf,.doc,.docx,image/*,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                          disabled={uploadingId === item.id}
                          onChange={(e) => {
                            const files = Array.from(e.target.files ?? []);
                            if (files.length > 0) void handleUpload(item.id, files);
                            e.target.value = "";
                          }}
                        />
                      </label>
                    ) : null}

                    {data.is_admin && item.status === "submitted" ? (
                      <>
                        <input
                          type="number"
                          min="0"
                          placeholder="Copies"
                          value={approveCopies[item.id] ?? (item.copies > 0 ? String(item.copies) : "")}
                          onChange={(e) =>
                            setApproveCopies((prev) => ({ ...prev, [item.id]: e.target.value }))
                          }
                          className="h-8 w-24 rounded-lg border border-slate-300 bg-white px-2 text-xs"
                        />
                        <Button
                          type="button"
                          size="sm"
                          disabled={reviewingId === item.id}
                          onClick={() => void handleReview(item, "approve")}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <Printer className="h-3.5 w-3.5" />
                          <span>Approve</span>
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setRejectId(item.id);
                            setRejectReason("");
                          }}
                        >
                          <XCircle className="h-3.5 w-3.5 text-rose-600" />
                          <span>Reject & Return</span>
                        </Button>
                      </>
                    ) : null}
                  </div>

                  {rejectId === item.id ? (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-2.5">
                      <input
                        type="text"
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder="Enter reason for rejection (sent to teacher)..."
                        className="min-w-[240px] flex-1 rounded border border-rose-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                      <Button
                        type="button"
                        size="sm"
                        disabled={reviewingId === item.id}
                        onClick={() => void handleReview(item, "reject")}
                      >
                        Confirm Reject
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setRejectId(null);
                          setRejectReason("");
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </Card>
      <PrintFilePreviewModal file={previewFile} onClose={() => setPreviewFile(null)} />
    </div>
  );
}
