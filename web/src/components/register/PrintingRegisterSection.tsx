"use client";

import {
  CheckCircle2,
  Download,
  Eye,
  Plus,
  Printer,
  RefreshCw,
} from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import {
  PrintFilePreviewModal,
  type PreviewFileTarget,
} from "@/components/register/PrintFilePreviewModal";
import { Alert, Badge, Button, Card, Input } from "@/components/ui/primitives";
import { apiRequest, getCsrfToken } from "@/lib/api-client";

interface PrintingEntry {
  id: string;
  sr_no: number;
  request_date: string;
  teacher_name: string;
  phone: string;
  class_label: string;
  subject_label: string;
  material_details: string;
  copies_text: string;
  total_copies: number;
  pages_per_set?: string | null;
  total_pages?: number | null;
  ai_pages_check?: string | null;
  notes: string;
  direct_text?: string;
  status: "pending" | "approved" | "printed" | "handed_over" | "rejected";
  rejection_reason?: string | null;
  approved_by?: string | null;
  rejected_by?: string | null;
  created_by_name: string;
  created_at: string;
  printed_by?: string | null;
  printed_at?: string | null;
  handed_over_by?: string | null;
  handed_over_at?: string | null;
  pdf_filename?: string | null;
  pdf_size_bytes?: number | null;
  pdf_has_file?: boolean | null;
  pdf_deleted_at?: string | null;
  attachments?: Array<{
    id: string;
    filename: string;
    stored_ext: string;
    mime_type: string;
    size_bytes: number;
    uploaded_at: string;
  }>;
}

interface PrintingRegisterResponse {
  can_manage_status: boolean;
  is_printing_staff?: boolean;
  current_user_name: string;
  summary: {
    total: number;
    pending: number;
    approved?: number;
    printed: number;
    handed_over: number;
    rejected?: number;
    total_copies: number;
    total_pages?: number | null;
  };
  entries: PrintingEntry[];
  staff_options: Array<{ id: string; name: string; phone: string }>;
  class_options: string[];
}

function parseAutoTotalCopies(text: string): number {
  const nums = (text.match(/\d+/g) || []).map((n) => Number(n)).filter((n) => n > 0 && n < 50000);
  if (nums.length === 0) return 0;
  if (nums.length === 1) return nums[0];
  if (/[-+&,\/]/.test(text)) {
    return nums.reduce((a, b) => a + b, 0);
  }
  return nums[0];
}

function computeTotalPages(copiesText: string, totalCopies: number, pagesText: string): number {
  const raw = (pagesText || "").trim();
  if (!raw) return 0;
  const pageNums = (raw.match(/\d+/g) || []).map(Number).filter((n) => Number.isFinite(n) && n >= 0);
  if (pageNums.length === 0) return 0;
  const copyNums = (copiesText.match(/\d+/g) || [])
    .map(Number)
    .filter((n) => Number.isFinite(n) && n > 0);
  if (pageNums.length > 1 && copyNums.length === pageNums.length) {
    return copyNums.reduce((sum, c, idx) => sum + c * pageNums[idx], 0);
  }
  if (pageNums.length === 1) {
    const effCopies =
      totalCopies > 0 ? totalCopies : copyNums.reduce((a, b) => a + b, 0) || 1;
    return effCopies * pageNums[0];
  }
  return pageNums.reduce((a, b) => a + b, 0);
}

function csvCell(val: string | number | null | undefined): string {
  const s = String(val ?? "");
  return `"${s.replace(/"/g, '""')}"`;
}

export function PrintingRegisterSection() {
  const [data, setData] = useState<PrintingRegisterResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<
    "all" | "pending" | "approved" | "printed" | "handed_over" | "rejected"
  >("all");
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState("");

  // New Request Form
  const todayIso = new Date().toISOString().slice(0, 10);
  const [requestDate, setRequestDate] = useState(todayIso);
  const [teacherName, setTeacherName] = useState("");
  const [classLabel, setClassLabel] = useState("");
  const [subjectLabel, setSubjectLabel] = useState("");
  const [materialType, setMaterialType] = useState("");
  const [materialDetails, setMaterialDetails] = useState("");
  const [copiesText, setCopiesText] = useState("");
  const [totalCopies, setTotalCopies] = useState("");
  const [notes, setNotes] = useState("");
  const [directText, setDirectText] = useState("");
  const [pdfFiles, setPdfFiles] = useState<File[]>([]);
  const [previewFile, setPreviewFile] = useState<PreviewFileTarget | null>(null);
  const [pagesInputs, setPagesInputs] = useState<Record<string, string>>({});

  const loadRegister = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (statusFilter !== "all") qs.set("status", statusFilter);
      if (search.trim()) qs.set("q", search.trim());
      const suffix = qs.toString() ? `?${qs.toString()}` : "";
      const res = await apiRequest<PrintingRegisterResponse>(`/register/printing${suffix}`);
      setData(res);
      setTeacherName((prev) => prev || res.current_user_name || "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Printing Register.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    void loadRegister();
  }, [loadRegister]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleanCopies = copiesText.trim();
    const resolvedMaterial =
      materialType === "Other" ? materialDetails.trim() : materialType.trim();
    if (!teacherName.trim() || !resolvedMaterial || !cleanCopies) {
      setError("Teacher Name, What to Print, and Copies are required.");
      return;
    }
    if (!/^\d+(-\d+)*$/.test(cleanCopies)) {
      setError("Copies must contain only numbers and '-' (e.g. 50 or 50-20-40).");
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const parsedTotal =
        totalCopies.trim() !== "" ? Number(totalCopies) : parseAutoTotalCopies(copiesText);
      const created = await apiRequest<{ id: string }>("/register/printing", {
        method: "POST",
        body: JSON.stringify({
          request_date: requestDate,
          teacher_name: teacherName.trim(),
          class_label: classLabel.trim(),
          subject_label: subjectLabel.trim(),
          material_details: resolvedMaterial,
          copies_text: copiesText.trim(),
          total_copies: Number.isFinite(parsedTotal) && parsedTotal > 0 ? Math.round(parsedTotal) : 0,
          notes: notes.trim(),
          direct_text: directText.trim(),
        }),
      });
      let pdfMsg = "";
      if (pdfFiles.length > 0 && created?.id) {
        let okCount = 0;
        let failCount = 0;
        for (const f of pdfFiles) {
          const fd = new FormData();
          fd.append("file", f);
          const upRes = await fetch(`/api/v1/register/printing/${created.id}/file`, {
            method: "POST",
            credentials: "include",
            headers: { "X-CSRF-Token": getCsrfToken() ?? "" },
            body: fd,
          });
          if (upRes.ok) okCount += 1;
          else failCount += 1;
        }
        if (okCount > 0 && failCount === 0) {
          pdfMsg = ` ${okCount} file(s) attached directly (auto-deleted after handover).`;
        } else if (okCount > 0) {
          pdfMsg = ` ${okCount} file(s) attached, ${failCount} failed — please check.`;
        } else {
          pdfMsg = " (Note: File upload failed — please re-upload from the row.)";
        }
      }
      setMaterialType("");
      setMaterialDetails("");
      setCopiesText("");
      setTotalCopies("");
      setNotes("");
      setDirectText("");
      setPdfFiles([]);
      setNotice(`Printing request saved permanently!${pdfMsg}`);
      await loadRegister();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save printing request.");
    } finally {
      setSaving(false);
    }
  }

  async function handleStatusChange(
    entryId: string,
    nextStatus: "pending" | "approved" | "printed" | "handed_over" | "rejected",
    reason?: string,
    pagesPerSet?: string,
  ) {
    setError(null);
    setNotice(null);
    if (nextStatus === "rejected" && !(reason ?? "").trim()) {
      setError("Please enter a reason when rejecting a printing request.");
      return;
    }
    if (nextStatus === "printed") {
      const cleanPps = (pagesPerSet ?? "").trim();
      if (!cleanPps) {
        setError("Please enter the number of pages per set before marking as Printed.");
        return;
      }
      if (!/^\d+(-\d+)*$/.test(cleanPps)) {
        setError("Pages per set must contain only numbers and '-' (e.g. 4 or 38-79-52).");
        return;
      }
    }
    try {
      await apiRequest(`/register/printing/${entryId}/status`, {
        method: "PATCH",
        body: JSON.stringify({
          status: nextStatus,
          rejection_reason: nextStatus === "rejected" ? (reason ?? "").trim() : "",
          pages_per_set: (pagesPerSet ?? "").trim(),
        }),
      });
      setRejectingId(null);
      setRejectReason("");
      const label =
        nextStatus === "handed_over"
          ? "Handed Over"
          : nextStatus === "printed"
            ? "Printed"
            : nextStatus === "approved"
              ? "Approved (teacher notified on ERP)"
              : nextStatus === "rejected"
                ? "Rejected (teacher notified with reason on ERP)"
                : "Pending";
      setNotice(`Status updated to ${label}.`);
      await loadRegister();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update status.");
    }
  }

  function handleExportCsv() {
    if (!data?.entries.length) return;
    const headers = [
      "Sr.",
      "Date",
      "Teacher Name",
      "Class",
      "Subject",
      "Material to Print",
      "Copies",
      "Total Copies",
      "Status",
      "Notes",
    ];
    const lines = [
      headers.map(csvCell).join(","),
      ...data.entries.map((e) =>
        [
          e.sr_no,
          e.request_date,
          e.teacher_name,
          e.class_label,
          e.subject_label,
          e.material_details,
          e.copies_text,
          e.total_copies,
          e.status,
          e.notes,
        ]
          .map(csvCell)
          .join(","),
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `printing_register_${todayIso}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4">
      {error ? <Alert title="Printing Register notice">{error}</Alert> : null}
      {notice ? (
        <Alert title="Saved" tone="success">
          {notice}
        </Alert>
      ) : null}

      {/* KPI Summary */}
      <div
        className={`grid grid-cols-2 gap-3 ${data?.is_printing_staff ? "sm:grid-cols-4" : "sm:grid-cols-5"}`}
      >
        <Card className="space-y-0.5 p-3">
          <p className="text-[11px] font-semibold uppercase text-slate-500">Total Requests</p>
          <p className="text-xl font-bold tabular-nums text-slate-900">
            {data?.summary.total ?? 0}
          </p>
        </Card>
        <Card className="space-y-0.5 p-3">
          <p className="text-[11px] font-semibold uppercase text-amber-700">Pending Print</p>
          <p className="text-xl font-bold tabular-nums text-amber-700">
            {data?.summary.pending ?? 0}
          </p>
        </Card>
        <Card className="space-y-0.5 p-3">
          <p className="text-[11px] font-semibold uppercase text-blue-700">Printed (Ready)</p>
          <p className="text-xl font-bold tabular-nums text-blue-700">
            {data?.summary.printed ?? 0}
          </p>
        </Card>
        <Card className="space-y-0.5 p-3">
          <p className="text-[11px] font-semibold uppercase text-emerald-700">Handed Over</p>
          <p className="text-xl font-bold tabular-nums text-emerald-700">
            {data?.summary.handed_over ?? 0}
          </p>
        </Card>
        {!data?.is_printing_staff ? (
          <Card className="space-y-0.5 p-3">
            <p className="text-[11px] font-semibold uppercase text-slate-500">Total Pages</p>
            <p className="text-xl font-bold tabular-nums text-slate-900">
              {(data?.summary.total_pages ?? 0).toLocaleString("en-IN")}
            </p>
          </Card>
        ) : null}
      </div>

      {/* Add New Printing Request Form */}
      <Card className="space-y-3 print:hidden">
        <div className="flex items-center gap-2">
          <Printer className="h-4 w-4 text-blue-600" />
          <div>
            <h2 className="text-sm font-extrabold text-slate-900">
              Log New Printing / Photocopy Request
            </h2>
            <p className="text-xs text-slate-500">
              Record teacher name, class, material to print, and copies needed. Records are saved
              permanently.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Input
            label="Date"
            type="date"
            value={requestDate}
            onChange={(e) => setRequestDate(e.target.value)}
            required
          />

          <div className="space-y-1">
            <label className="block text-xs font-semibold text-slate-700">Teacher Name</label>
            <select
              aria-label="Select Teacher"
              value={teacherName}
              onChange={(e) => {
                setTeacherName(e.target.value);
              }}
              className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-900"
            >
              <option value="">Select teacher...</option>
              {teacherName && !data?.staff_options.some((s) => s.name === teacherName) ? (
                <option value={teacherName}>{teacherName}</option>
              ) : null}
              {(data?.staff_options ?? []).map((s) => (
                <option key={s.id} value={s.name}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1">
            <label className="block text-xs font-semibold text-slate-700">Class</label>
            <select
              aria-label="Select Class"
              value={classLabel}
              onChange={(e) => setClassLabel(e.target.value)}
              className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-900"
            >
              <option value="">Select class...</option>
              {(data?.class_options ?? []).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
              <option value="All / General">All / General</option>
            </select>
          </div>

          <Input
            label="Subject"
            value={subjectLabel}
            onChange={(e) => setSubjectLabel(e.target.value)}
            placeholder="e.g. Foundation, English, SSt"
          />

          <div className="space-y-1 sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700">
              What to Print{" "}
              <span className="ml-1 font-bold text-rose-600">
                (Don&apos;t add Question Papers Here)
              </span>
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <select
                aria-label="What to Print"
                value={materialType}
                onChange={(e) => {
                  setMaterialType(e.target.value);
                  if (e.target.value !== "Other") setMaterialDetails("");
                }}
                required
                className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-900"
              >
                <option value="">Select what to print...</option>
                <option value="Summary">Summary</option>
                <option value="Activities">Activities</option>
                <option value="Overview">Overview</option>
                <option value="Chapter wise Foundation">Chapter wise Foundation</option>
                <option value="Other">Other</option>
              </select>
              {materialType === "Other" ? (
                <input
                  type="text"
                  value={materialDetails}
                  onChange={(e) => setMaterialDetails(e.target.value)}
                  placeholder="Specify material to print..."
                  required
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs text-slate-900"
                />
              ) : null}
            </div>
          </div>

          <Input
            label="Copies (numbers & - only, e.g. 50 or 50-20-40)"
            value={copiesText}
            onChange={(e) => {
              const sanitized = e.target.value.replace(/[^0-9-]/g, "");
              setCopiesText(sanitized);
              const auto = parseAutoTotalCopies(sanitized);
              setTotalCopies(auto > 0 ? String(auto) : "");
            }}
            pattern="[0-9]+(-[0-9]+)*"
            inputMode="numeric"
            placeholder="e.g. 50 or 50-50-50"
            required
          />

          <Input
            label="Total Copies #"
            type="number"
            min={0}
            value={totalCopies}
            onChange={(e) => setTotalCopies(e.target.value)}
            placeholder="Auto-calculated"
          />

          <div className="sm:col-span-2">
            <Input
              label="Extra Note / Follow-up Info (Optional)"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Double-sided, Page 8 only..."
            />
          </div>

          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Direct Text / Content to Print (Optional — use when sending data without a file)
            </label>
            <textarea
              rows={3}
              maxLength={10000}
              value={directText}
              onChange={(e) => setDirectText(e.target.value)}
              placeholder="Paste or type questions, notice text, or content directly here..."
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Attach Files — PDF, DOCX, or Photos (Multiple allowed, max 15 MB each — auto-deleted on Handover)
            </label>
            <input
              type="file"
              multiple
              accept=".pdf,.doc,.docx,image/*,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? []);
                if (picked.length > 0) {
                  setPdfFiles((prev) => [...prev, ...picked]);
                }
                e.target.value = "";
              }}
              className="block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 file:mr-3 file:rounded-md file:border-0 file:bg-blue-50 file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-blue-700 hover:file:bg-blue-100"
            />
            {pdfFiles.length > 0 ? (
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {pdfFiles.map((f, idx) => (
                  <span
                    key={`${f.name}-${idx}`}
                    className="inline-flex items-center gap-1.5 rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800"
                  >
                    <span>
                      {f.name} ({Math.max(1, Math.round(f.size / 1024))} KB)
                    </span>
                    <button
                      type="button"
                      onClick={() => setPdfFiles((prev) => prev.filter((_, i) => i !== idx))}
                      className="font-bold text-emerald-700 hover:text-rose-600"
                      aria-label={`Remove ${f.name}`}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
          </div>

          <div className="flex items-end">
            <Button type="submit" disabled={saving} className="w-full">
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              {saving ? "Saving..." : "Add to Printing Register"}
            </Button>
          </div>
        </form>
      </Card>

      {/* Register Table */}
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search teacher, class, material..."
              className="w-64 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
            />
            <select
              aria-label="Filter printing status"
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(
                  e.target.value as
                    | "all"
                    | "pending"
                    | "approved"
                    | "printed"
                    | "handed_over"
                    | "rejected",
                )
              }
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold"
            >
              <option value="all">All Statuses</option>
              <option value="pending">Pending Approval</option>
              <option value="approved">Approved</option>
              <option value="printed">Printed (Ready)</option>
              <option value="handed_over">Handed Over</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="secondary" onClick={() => void loadRegister()}>
              <RefreshCw className="mr-1 h-3.5 w-3.5" />
              Refresh
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={handleExportCsv}>
              <Download className="mr-1 h-3.5 w-3.5" />
              CSV
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={() => window.print()}>
              <Printer className="mr-1 h-3.5 w-3.5" />
              Print
            </Button>
          </div>
        </div>

        {loading ? (
          <p className="py-6 text-center text-xs text-slate-500">Loading Printing Register...</p>
        ) : !data?.entries.length ? (
          <p className="py-8 text-center text-xs text-slate-500">
            No printing requests logged yet. Use the form above to add the first entry.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-left text-xs">
              <thead>
                <tr className="border-b-2 border-slate-800 bg-slate-50 text-[11px] font-bold uppercase text-slate-700">
                  <th className="px-2.5 py-2">Sr.</th>
                  <th className="px-2.5 py-2">Date</th>
                  <th className="px-2.5 py-2">Teacher Name</th>
                  <th className="px-2.5 py-2">Class &amp; Subject</th>
                  <th className="px-2.5 py-2">Material to Print</th>
                  <th className="px-2.5 py-2">Copies</th>
                  <th className="px-2.5 py-2">Status</th>
                  <th className="px-2.5 py-2 text-right print:hidden">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {data.entries.map((entry) => {
                  return (
                    <tr key={entry.id} className="hover:bg-slate-50/80">
                      <td className="px-2.5 py-2.5 font-semibold tabular-nums text-slate-500">
                        {entry.sr_no}
                      </td>
                      <td className="px-2.5 py-2.5 whitespace-nowrap font-medium text-slate-800">
                        {entry.request_date}
                      </td>
                      <td className="px-2.5 py-2.5 font-bold text-slate-900">
                        {entry.teacher_name}
                      </td>
                      <td className="px-2.5 py-2.5">
                        <div className="font-semibold text-slate-900">
                          {entry.class_label || "—"}
                        </div>
                        {entry.subject_label ? (
                          <div className="text-[11px] text-slate-500">{entry.subject_label}</div>
                        ) : null}
                      </td>
                      <td className="max-w-xs px-2.5 py-2.5">
                        <div className="font-medium text-slate-900">{entry.material_details}</div>
                        {entry.pdf_has_file && entry.attachments && entry.attachments.length > 0 ? (
                          <div className="mt-1 flex flex-wrap gap-1 print:hidden">
                            {entry.attachments.map((att) => {
                              const dlUrl = `/api/v1/register/printing/${entry.id}/file?file_id=${encodeURIComponent(att.id)}`;
                              const viewUrl = `${dlUrl}&inline=1`;
                              return (
                                <span
                                  key={att.id}
                                  className="inline-flex items-center overflow-hidden rounded border border-blue-200 bg-blue-50 text-[11px] font-semibold text-blue-700"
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
                                    className="inline-flex items-center gap-1 border-r border-blue-200 px-2 py-0.5 hover:bg-blue-100"
                                    title={`View ${att.filename}`}
                                  >
                                    <Eye className="h-3 w-3" />
                                    <span>View</span>
                                  </button>
                                  <a
                                    href={dlUrl}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 hover:bg-blue-100"
                                    title={`Download ${att.filename}`}
                                  >
                                    <Download className="h-3 w-3" />
                                    <span className="max-w-[140px] truncate">{att.filename}</span>
                                  </a>
                                </span>
                              );
                            })}
                          </div>
                        ) : entry.pdf_has_file ? (
                          <span className="mt-1 inline-flex items-center overflow-hidden rounded border border-blue-200 bg-blue-50 text-[11px] font-semibold text-blue-700 print:hidden">
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewFile({
                                  filename: entry.pdf_filename || "document.pdf",
                                  viewUrl: `/api/v1/register/printing/${entry.id}/file?inline=1`,
                                  downloadUrl: `/api/v1/register/printing/${entry.id}/file`,
                                })
                              }
                              className="inline-flex items-center gap-1 border-r border-blue-200 px-2 py-0.5 hover:bg-blue-100"
                            >
                              <Eye className="h-3 w-3" />
                              <span>View</span>
                            </button>
                            <a
                              href={`/api/v1/register/printing/${entry.id}/file`}
                              className="inline-flex items-center gap-1 px-2 py-0.5 hover:bg-blue-100"
                            >
                              <Download className="h-3 w-3" />
                              <span>{entry.pdf_filename || "Download File"}</span>
                            </a>
                          </span>
                        ) : entry.pdf_deleted_at ? (
                          <div className="mt-1 text-[10px] font-medium text-slate-400">
                            File(s) auto-deleted after handover ({entry.pdf_filename || "file"})
                          </div>
                        ) : null}
                        {entry.direct_text ? (
                          <div className="mt-1 max-h-24 overflow-y-auto whitespace-pre-wrap rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-700">
                            {entry.direct_text}
                          </div>
                        ) : null}
                        {entry.notes ? (
                          <div className="mt-0.5 text-[11px] italic text-slate-500">
                            {entry.notes}
                          </div>
                        ) : null}
                        {entry.status === "rejected" && entry.rejection_reason ? (
                          <div className="mt-1 rounded border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-800">
                            Rejected Reason: {entry.rejection_reason}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-2.5 py-2.5 whitespace-nowrap">
                        <div className="font-bold text-slate-900">{entry.copies_text}</div>
                        {entry.total_copies > 0 ? (
                          <div className="text-[10px] text-slate-500">
                            Total: {entry.total_copies}
                          </div>
                        ) : null}
                      </td>
                      <td className="px-2.5 py-2.5 whitespace-nowrap">
                        {entry.status === "handed_over" ? (
                          <Badge tone="green">Handed Over</Badge>
                        ) : entry.status === "printed" ? (
                          <Badge tone="blue">Printed</Badge>
                        ) : entry.status === "approved" ? (
                          <Badge tone="blue">Approved</Badge>
                        ) : entry.status === "rejected" ? (
                          <Badge tone="red">Rejected</Badge>
                        ) : (
                          <Badge tone="amber">Pending Approval</Badge>
                        )}
                      </td>
                      <td className="px-2.5 py-2.5 text-right whitespace-nowrap print:hidden">
                        {data.can_manage_status ? (
                          entry.status === "pending" ? (
                            rejectingId === entry.id ? (
                              <div className="flex flex-col items-end gap-1.5">
                                <input
                                  type="text"
                                  value={rejectReason}
                                  onChange={(e) => setRejectReason(e.target.value)}
                                  placeholder="Enter rejection reason..."
                                  className="w-48 rounded border border-rose-300 bg-white px-2 py-1 text-[11px]"
                                />
                                <div className="flex items-center gap-1">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="secondary"
                                    onClick={() => {
                                      setRejectingId(null);
                                      setRejectReason("");
                                    }}
                                  >
                                    Cancel
                                  </Button>
                                  <Button
                                    type="button"
                                    size="sm"
                                    onClick={() =>
                                      void handleStatusChange(entry.id, "rejected", rejectReason)
                                    }
                                  >
                                    Confirm Reject
                                  </Button>
                                </div>
                              </div>
                            ) : (
                              <div className="flex items-center justify-end gap-1.5">
                                <Button
                                  type="button"
                                  size="sm"
                                  onClick={() => void handleStatusChange(entry.id, "approved")}
                                >
                                  Approve
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => {
                                    setRejectingId(entry.id);
                                    setRejectReason("");
                                  }}
                                >
                                  Reject
                                </Button>
                              </div>
                            )
                          ) : entry.status === "approved" ? (
                            (() => {
                              const rawPages = pagesInputs[entry.id] ?? entry.pages_per_set ?? "";
                              const livePages = computeTotalPages(
                                entry.copies_text,
                                entry.total_copies,
                                rawPages,
                              );
                              const canMarkPrinted =
                                /^\d+(-\d+)*$/.test(rawPages.trim()) && livePages > 0;
                              return (
                                <div className="flex flex-col items-end gap-1.5">
                                  <input
                                    type="text"
                                    inputMode="numeric"
                                    pattern="[0-9]+(-[0-9]+)*"
                                    value={rawPages}
                                    onChange={(e) => {
                                      const sanitized = e.target.value.replace(/[^0-9-]/g, "");
                                      setPagesInputs((prev) => ({
                                        ...prev,
                                        [entry.id]: sanitized,
                                      }));
                                    }}
                                    placeholder="Pages/set (e.g. 38-79-52)"
                                    required
                                    className={`w-40 rounded border bg-white px-2 py-1 text-[11px] text-slate-900 ${
                                      canMarkPrinted ? "border-slate-300" : "border-amber-400"
                                    }`}
                                  />
                                  <div className="flex items-center gap-1.5">
                                    {livePages > 0 ? (
                                      <span className="text-[11px] font-bold text-blue-700">
                                        Total: {livePages.toLocaleString("en-IN")} pages
                                      </span>
                                    ) : (
                                      <span className="text-[10px] font-medium text-amber-700">
                                        Enter pages required
                                      </span>
                                    )}
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="secondary"
                                      disabled={!canMarkPrinted}
                                      title={
                                        canMarkPrinted
                                          ? "Mark as Printed"
                                          : "Enter pages per set first"
                                      }
                                      onClick={() =>
                                        void handleStatusChange(
                                          entry.id,
                                          "printed",
                                          undefined,
                                          rawPages,
                                        )
                                      }
                                    >
                                      Mark Printed
                                    </Button>
                                  </div>
                                </div>
                              );
                            })()
                          ) : entry.status === "printed" ? (
                            <div className="flex flex-col items-end gap-1">
                              {entry.total_pages && entry.total_pages > 0 ? (
                                <span className="text-[10px] font-semibold text-slate-600">
                                  {entry.total_pages.toLocaleString("en-IN")} pages used
                                </span>
                              ) : null}
                              {entry.ai_pages_check ? (
                                <span
                                  title={entry.ai_pages_check}
                                  className="max-w-[180px] truncate text-[10px] text-emerald-700"
                                >
                                  AI: {entry.ai_pages_check}
                                </span>
                              ) : null}
                              <Button
                                type="button"
                                size="sm"
                                onClick={() => void handleStatusChange(entry.id, "handed_over")}
                              >
                                <CheckCircle2 className="mr-1 h-3.5 w-3.5" />
                                Handed Over
                              </Button>
                            </div>
                          ) : entry.status === "rejected" ? (
                            <span className="text-[11px] font-semibold text-rose-700">
                              Rejected
                            </span>
                          ) : (
                            <span className="text-[11px] font-semibold text-emerald-700">
                              Done
                            </span>
                          )
                        ) : (
                          <span className="text-[11px] text-slate-400">Logged</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <PrintFilePreviewModal file={previewFile} onClose={() => setPreviewFile(null)} />
    </div>
  );
}
