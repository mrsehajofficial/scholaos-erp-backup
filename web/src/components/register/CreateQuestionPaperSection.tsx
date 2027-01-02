"use client";

import {
  CheckCircle2,
  Download,
  FilePlus2,
  FileText,
  Lock,
  RefreshCw,
  Save,
  Send,
  SlidersHorizontal,
  Trash2,
  Upload,
} from "lucide-react";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Badge, Button, Card, Input, PageHeader } from "@/components/ui/primitives";
import { apiRequest, getCsrfToken } from "@/lib/api-client";
import { type ClassItem, type SubjectItem, listClasses, listSubjects } from "@/lib/erp-api";

const PAPER_TYPES = ["UT", "TERM", "Class Test", "Foundation", "Class Foundation"] as const;
const LEVEL_TYPES = [
  { id: "type_1", label: "Type 1: Kindergarten", short: "Kindergarten" },
  { id: "type_2", label: "Type 2: 1 to 4", short: "Classes 1–4" },
  { id: "type_3", label: "Type 3: 5 to 10th", short: "Classes 5–10" },
] as const;

interface QpTemplateField {
  key: string;
  label: string;
  input_type: "text" | "textarea" | "date";
  required: boolean;
  placeholder: string;
  default_value: string;
  tokens?: string[];
}

interface QpPreviewSegment {
  kind: "locked" | "field";
  text?: string;
  key?: string;
  label?: string;
  input_type?: string;
}

type QpPreviewBlock =
  | { type: "header" | "paragraph" | "footer"; segments: QpPreviewSegment[] }
  | { type: "table"; rows: Array<Array<{ segments: QpPreviewSegment[] }>> };

interface QpTemplateItem {
  id: string;
  name: string;
  paper_type: string;
  level_type: string;
  level_label: string;
  class_label: string;
  subject: string;
  filename: string;
  size_bytes: number;
  fields: QpTemplateField[];
  blocks: QpPreviewBlock[];
  created_by?: string;
  updated_at?: string;
}

interface QpTemplateListResponse {
  is_admin: boolean;
  items: QpTemplateItem[];
}

interface QpTemplateMatchResponse {
  matched: boolean;
  match_score: number;
  template: QpTemplateItem | null;
}

interface QpDraftItem {
  id: string;
  template_id: string;
  template_name: string;
  paper_type: string;
  level_type: string;
  class_label: string;
  subject: string;
  exam_name: string;
  copies: string;
  deadline_at: string;
  submission_note: string;
  values: Record<string, string>;
  updated_at: string;
}

function classMatchesLevel(className: string, levelType: string): boolean {
  const low = className.trim().toLowerCase();
  const isKg =
    low.includes("nursery") ||
    low.includes("lkg") ||
    low.includes("ukg") ||
    low.includes("kg") ||
    low.includes("pre") ||
    low.includes("play");
  if (levelType === "type_1") return isKg;
  const numMatch = low.match(/\d+/);
  const num = numMatch ? Number(numMatch[0]) : NaN;
  if (Number.isNaN(num)) return true;
  if (levelType === "type_2") return num >= 1 && num <= 4;
  if (levelType === "type_3") return num >= 5 && num <= 10;
  return true;
}

function isAutoSubjectKey(key: string): boolean {
  const kl = key.trim().toLowerCase();
  return kl === "subject" || kl === "subject_name";
}

function isAutoClassKey(key: string): boolean {
  const kl = key.trim().toLowerCase();
  return kl === "class" || kl === "class_name" || kl === "grade";
}

export function CreateQuestionPaperSection({
  roleMode = "teacher",
  onNavigateTab,
}: {
  roleMode?: "admin" | "teacher";
  onNavigateTab?: (tab: string) => void;
}) {
  const [isAdmin, setIsAdmin] = useState(roleMode === "admin");
  const [activeView, setActiveView] = useState<"builder" | "manage">("builder");
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [templates, setTemplates] = useState<QpTemplateItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Builder cascading selectors
  const [paperType, setPaperType] = useState<string>("UT");
  const [levelType, setLevelType] = useState<string>("type_1");
  const [classLabel, setClassLabel] = useState<string>("");
  const [subject, setSubject] = useState<string>("");
  const [customSubject, setCustomSubject] = useState<string>("");

  // Matched template & editable field values
  const [matchedTemplate, setMatchedTemplate] = useState<QpTemplateItem | null>(null);
  const [matchScore, setMatchScore] = useState<number>(-1);
  const [matchingLoading, setMatchingLoading] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});

  // Submission metadata
  const [examName, setExamName] = useState("UT-1");
  const [copies, setCopies] = useState("");
  const [deadlineAt, setDeadlineAt] = useState("");
  const [submissionNote, setSubmissionNote] = useState("");
  const [busyAction, setBusyAction] = useState<"download" | "pdf" | "submit" | "draft" | null>(null);

  // Drafts & Auto-save
  const [drafts, setDrafts] = useState<QpDraftItem[]>([]);
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null);
  const [autoSaveState, setAutoSaveState] = useState<"idle" | "dirty" | "saving" | "saved" | "error">("idle");
  const [lastSavedAt, setLastSavedAt] = useState<string>("");
  const skipAutosaveRef = useRef(true);
  const skipExamNameResetRef = useRef(false);
  const lastSavedSigRef = useRef<string>("");

  // Admin format upload form
  const [uName, setUName] = useState("");
  const [uPaperType, setUPaperType] = useState<string>("UT");
  const [uLevelType, setULevelType] = useState<string>("type_1");
  const [uClassLabel, setUClassLabel] = useState<string>("");
  const [uSubject, setUSubject] = useState<string>("");
  const [uFile, setUFile] = useState<File | null>(null);
  const [uploadingTpl, setUploadingTpl] = useState(false);

  // Admin customize fields state
  const [editingTpl, setEditingTpl] = useState<QpTemplateItem | null>(null);
  const [editFields, setEditFields] = useState<QpTemplateField[]>([]);
  const [savingFields, setSavingFields] = useState(false);

  const effectiveSubject = subject === "__custom__" ? customSubject.trim() : subject;

  const loadBase = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [tplRes, clsList, subList, draftsRes] = await Promise.all([
        apiRequest<QpTemplateListResponse>("/register/qp-templates"),
        listClasses().catch(() => [] as ClassItem[]),
        listSubjects().catch(() => [] as SubjectItem[]),
        apiRequest<{ items: QpDraftItem[] }>("/register/qp-templates/drafts").catch(() => ({
          items: [] as QpDraftItem[],
        })),
      ]);
      setIsAdmin(Boolean(tplRes.is_admin || roleMode === "admin"));
      setTemplates(tplRes.items ?? []);
      setClasses(clsList);
      setSubjects(subList);
      setDrafts(draftsRes.items ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load question paper formats.");
    } finally {
      setLoading(false);
    }
  }, [roleMode]);

  useEffect(() => {
    void loadBase();
  }, [loadBase]);

  const filteredClasses = useMemo(() => {
    const matched = classes.filter((c) => classMatchesLevel(c.name, levelType));
    return matched.length > 0 ? matched : classes;
  }, [classes, levelType]);

  const adminFilteredClasses = useMemo(() => {
    const matched = classes.filter((c) => classMatchesLevel(c.name, uLevelType));
    return matched.length > 0 ? matched : classes;
  }, [classes, uLevelType]);

  useEffect(() => {
    if (classLabel && !filteredClasses.some((c) => c.name === classLabel)) {
      setClassLabel("");
    }
  }, [filteredClasses, classLabel]);

  useEffect(() => {
    if (skipExamNameResetRef.current) {
      skipExamNameResetRef.current = false;
      return;
    }
    setExamName(paperType === "UT" ? "UT-1" : paperType === "TERM" ? "Term 1 / SA-1" : paperType);
  }, [paperType]);

  const fetchMatch = useCallback(async () => {
    setMatchingLoading((prev) => (matchedTemplate ? prev : true));
    try {
      const qs = new URLSearchParams({
        paper_type: paperType,
        level_type: levelType,
        class_label: classLabel,
        subject: effectiveSubject,
      });
      const res = await apiRequest<QpTemplateMatchResponse>(
        `/register/qp-templates/match?${qs.toString()}`,
      );
      const nextTpl = res.matched ? res.template : null;
      setMatchedTemplate(nextTpl);
      setMatchScore(res.match_score ?? -1);
      if (nextTpl) {
        setValues((prev) => {
          const next: Record<string, string> = {};
          for (const fld of nextTpl.fields || []) {
            const k = fld.key;
            const kl = k.toLowerCase();
            if (isAutoSubjectKey(k)) {
              next[k] = effectiveSubject;
            } else if (isAutoClassKey(k)) {
              next[k] = classLabel || prev[k] || fld.default_value || "";
            } else if (prev[k] !== undefined && prev[k] !== "") {
              // Preserve everything the user already typed when selecting/changing Subject
              next[k] = prev[k];
            } else if (fld.default_value) {
              next[k] = fld.default_value;
            } else if (kl === "exam" || kl === "exam_name" || kl === "paper_type") {
              next[k] = paperType;
            } else if (kl.includes("date")) {
              next[k] = new Date().toISOString().slice(0, 10);
            } else {
              next[k] = prev[k] ?? "";
            }
          }
          return next;
        });
      }
    } catch {
      setMatchedTemplate(null);
      setMatchScore(-1);
    } finally {
      setMatchingLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paperType, levelType, classLabel, effectiveSubject]);

  // Keep auto-filled Subject/Class synced immediately without resetting form fields
  useEffect(() => {
    if (!matchedTemplate) return;
    setValues((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const fld of matchedTemplate.fields || []) {
        if (isAutoSubjectKey(fld.key) && next[fld.key] !== effectiveSubject) {
          next[fld.key] = effectiveSubject;
          changed = true;
        } else if (isAutoClassKey(fld.key) && classLabel && next[fld.key] !== classLabel) {
          next[fld.key] = classLabel;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [effectiveSubject, classLabel, matchedTemplate]);

  useEffect(() => {
    if (loading) return;
    void fetchMatch();
  }, [fetchMatch, loading, templates]);

  function openUploadForCurrentSelection() {
    setUPaperType(paperType);
    setULevelType(levelType);
    setUClassLabel(classLabel);
    setUSubject(effectiveSubject);
    setActiveView("manage");
  }

  async function handleUploadTemplate(e: React.FormEvent) {
    e.preventDefault();
    if (!uFile) {
      setError("Please select a .docx format file.");
      return;
    }
    setUploadingTpl(true);
    setError(null);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append("file", uFile);
      fd.append("name", uName.trim());
      fd.append("paper_type", uPaperType);
      fd.append("level_type", uLevelType);
      fd.append("class_label", uClassLabel);
      fd.append("subject", uSubject);

      const res = await fetch("/api/v1/register/qp-templates", {
        method: "POST",
        credentials: "include",
        headers: { "X-CSRF-Token": getCsrfToken() ?? "" },
        body: fd,
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.detail || errBody.message || "Failed to upload .docx format.");
      }
      const created = (await res.json()) as QpTemplateItem;
      setUName("");
      setUFile(null);
      setNotice(
        `Uploaded "${created.name}" — scanned ${created.fields.length} editable field(s).`,
      );
      await loadBase();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to upload DOCX template.");
    } finally {
      setUploadingTpl(false);
    }
  }

  async function handleSaveFieldConfig() {
    if (!editingTpl) return;
    setSavingFields(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/register/qp-templates/${editingTpl.id}`, {
        method: "PUT",
        body: JSON.stringify({ fields: editFields }),
      });
      setNotice(`Saved field settings for "${editingTpl.name}".`);
      setEditingTpl(null);
      await loadBase();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save field settings.");
    } finally {
      setSavingFields(false);
    }
  }

  async function handleDeleteTemplate(tpl: QpTemplateItem) {
    if (!window.confirm(`Delete format "${tpl.name}"?`)) return;
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/register/qp-templates/${tpl.id}`, { method: "DELETE" });
      if (editingTpl?.id === tpl.id) setEditingTpl(null);
      setNotice(`Deleted format "${tpl.name}".`);
      await loadBase();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete format.");
    }
  }

  function buildEffectiveValues(): Record<string, string> {
    const merged: Record<string, string> = { ...values };
    for (const fld of matchedTemplate?.fields || []) {
      if (isAutoSubjectKey(fld.key)) {
        merged[fld.key] = effectiveSubject;
      } else if (isAutoClassKey(fld.key) && classLabel) {
        merged[fld.key] = classLabel;
      }
    }
    return merged;
  }

  function validateRequiredFields(): string | null {
    if (!matchedTemplate) return "No matching format found.";
    const effective = buildEffectiveValues();
    for (const fld of matchedTemplate.fields || []) {
      if (isAutoSubjectKey(fld.key)) {
        if (fld.required && !effectiveSubject) {
          return "Please select a Subject from selector 4 above.";
        }
        continue;
      }
      if (fld.required && !(effective[fld.key] || "").trim()) {
        return `Please fill in "${fld.label}".`;
      }
    }
    return null;
  }

  async function handleDownloadFilled() {
    if (!matchedTemplate) return;
    const missingErr = validateRequiredFields();
    if (missingErr) {
      setError(missingErr);
      return;
    }
    setBusyAction("download");
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/register/qp-templates/${matchedTemplate.id}/generate`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": getCsrfToken() ?? "",
        },
        body: JSON.stringify({ values: buildEffectiveValues() }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.detail || "Failed to generate .docx.");
      }
      const blob = await res.blob();
      const disp = res.headers.get("content-disposition") || "";
      const nameMatch = disp.match(/filename="([^"]+)"/);
      const dlName = nameMatch ? nameMatch[1] : `${paperType}_question_paper.docx`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = dlName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice(`Downloaded "${dlName}" with all school formatting locked intact.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to download DOCX.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSaveDraft(isAuto = false) {
    if (!matchedTemplate) return;
    const effective = buildEffectiveValues();
    const hasContent = Object.entries(effective).some(
      ([k, v]) => !isAutoSubjectKey(k) && !isAutoClassKey(k) && String(v || "").trim().length > 0,
    );
    if (isAuto && !hasContent) return;

    const sig = JSON.stringify({
      tid: matchedTemplate.id,
      classLabel,
      effectiveSubject,
      examName,
      copies,
      deadlineAt,
      submissionNote,
      effective,
    });
    if (isAuto && sig === lastSavedSigRef.current) return;

    setAutoSaveState("saving");
    if (!isAuto) {
      setBusyAction("draft");
      setError(null);
      setNotice(null);
    }
    try {
      const saved = await apiRequest<QpDraftItem>(
        `/register/qp-templates/${matchedTemplate.id}/draft`,
        {
          method: "POST",
          body: JSON.stringify({
            draft_id: activeDraftId ?? undefined,
            paper_type: paperType,
            level_type: levelType,
            class_label: classLabel,
            subject: effectiveSubject,
            exam_name: examName,
            copies,
            deadline_at: deadlineAt,
            submission_note: submissionNote,
            values: effective,
          }),
        },
      );
      lastSavedSigRef.current = sig;
      setActiveDraftId(saved.id);
      setLastSavedAt(
        new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      );
      setAutoSaveState("saved");
      setDrafts((prev) => [saved, ...prev.filter((d) => d.id !== saved.id)]);
      if (!isAuto) setNotice(`Draft saved for ${saved.exam_name || saved.paper_type}.`);
    } catch (err) {
      setAutoSaveState("error");
      if (!isAuto) {
        setError(err instanceof Error ? err.message : "Failed to save draft.");
      }
    } finally {
      if (!isAuto) setBusyAction(null);
    }
  }

  function handleResumeDraft(d: QpDraftItem) {
    skipAutosaveRef.current = true;
    if ((d.paper_type || "UT") !== paperType) {
      skipExamNameResetRef.current = true;
    }
    setActiveDraftId(d.id);
    setPaperType(d.paper_type || "UT");
    setLevelType(d.level_type || "type_1");
    setClassLabel(d.class_label || "");
    if (d.subject && subjects.some((s) => s.name === d.subject)) {
      setSubject(d.subject);
      setCustomSubject("");
    } else if (d.subject) {
      setSubject("__custom__");
      setCustomSubject(d.subject);
    } else {
      setSubject("");
      setCustomSubject("");
    }
    setExamName(d.exam_name || d.paper_type || "UT-1");
    setCopies(d.copies || "");
    setDeadlineAt(d.deadline_at || "");
    setSubmissionNote(d.submission_note || "");
    setValues(d.values || {});
    setAutoSaveState("saved");
    setLastSavedAt((d.updated_at || "").replace("T", " ").slice(11, 16));
    setActiveView("builder");
    setNotice(`Resumed draft "${d.exam_name || d.paper_type}${d.subject ? ` • ${d.subject}` : ""}".`);
  }

  async function handleDeleteDraft(draftId: string) {
    try {
      await apiRequest(`/register/qp-templates/drafts/${draftId}`, { method: "DELETE" });
      setDrafts((prev) => prev.filter((d) => d.id !== draftId));
      if (activeDraftId === draftId) setActiveDraftId(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete draft.");
    }
  }

  // Debounced auto-save (2.5s after user stops typing)
  useEffect(() => {
    if (!matchedTemplate || activeView !== "builder") return;
    if (skipAutosaveRef.current) {
      skipAutosaveRef.current = false;
      return;
    }
    const hasContent = Object.entries(values).some(
      ([k, v]) => !isAutoSubjectKey(k) && !isAutoClassKey(k) && String(v || "").trim().length > 0,
    );
    if (!hasContent) return;
    setAutoSaveState("dirty");
    const timer = window.setTimeout(() => {
      void handleSaveDraft(true);
    }, 2500);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [values, examName, copies, deadlineAt, submissionNote, classLabel, effectiveSubject, matchedTemplate?.id, activeView]);

  async function handleDownloadPdf() {
    if (!matchedTemplate) return;
    const missingErr = validateRequiredFields();
    if (missingErr) {
      setError(missingErr);
      return;
    }
    setBusyAction("pdf");
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/v1/register/qp-templates/${matchedTemplate.id}/generate-pdf`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
          "X-CSRF-Token": getCsrfToken() ?? "",
        },
        body: JSON.stringify({ values: buildEffectiveValues() }),
      });
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody.detail || "Failed to generate PDF from .docx.");
      }
      const blob = await res.blob();
      const disp = res.headers.get("content-disposition") || "";
      const nameMatch = disp.match(/filename="([^"]+)"/);
      const dlName = nameMatch ? nameMatch[1] : `${paperType}_question_paper.pdf`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = dlName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice(`Downloaded "${dlName}" (converted from exact .docx; temporary .docx deleted automatically).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to convert DOCX to PDF.");
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSubmitToAdmin() {
    if (!matchedTemplate) return;
    const missingErr = validateRequiredFields();
    if (missingErr) {
      setError(missingErr);
      return;
    }
    if (!classLabel || !effectiveSubject) {
      setError("Please select both Class and Subject before submitting to Admin.");
      return;
    }
    setBusyAction("submit");
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ submitted_format?: string }>(
        `/register/qp-templates/${matchedTemplate.id}/submit`,
        {
          method: "POST",
          body: JSON.stringify({
            draft_id: activeDraftId ?? undefined,
            exam_name: examName.trim() || paperType,
            class_label: classLabel,
            subject: effectiveSubject,
            copies: Number(copies) || 0,
            deadline_at: deadlineAt.trim(),
            submission_note: submissionNote.trim(),
            values: buildEffectiveValues(),
          }),
        },
      );
      if (activeDraftId) {
        setDrafts((prev) => prev.filter((d) => d.id !== activeDraftId));
        setActiveDraftId(null);
      }
      setAutoSaveState("idle");
      const fmtNote =
        res.submitted_format === "pdf"
          ? "exact PDF converted from .docx (temp .docx deleted)"
          : "exact filled .docx";
      setNotice(
        `Submitted "${examName.trim() || paperType} — ${classLabel} (${effectiveSubject})" as ${fmtNote} to Admin for approval.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit question paper.");
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Create Question Paper"
        subtitle="Select paper type, class group, class & subject — only editable fields open while the official school DOCX format stays locked"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isAdmin ? (
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1">
                <button
                  type="button"
                  onClick={() => setActiveView("builder")}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                    activeView === "builder"
                      ? "bg-blue-600 text-white"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Build Paper
                </button>
                <button
                  type="button"
                  onClick={() => setActiveView("manage")}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                    activeView === "manage"
                      ? "bg-blue-600 text-white"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Manage DOCX Formats ({templates.length})
                </button>
              </div>
            ) : null}
            <Button size="sm" variant="secondary" onClick={() => void loadBase()}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </Button>
          </div>
        }
      />

      {error ? (
        <Alert tone="error" title="Question Paper Builder">
          {error}
        </Alert>
      ) : null}
      {notice ? (
        <Alert tone="success" title="Success">
          <div className="flex flex-wrap items-center gap-3">
            <span>{notice}</span>
            {onNavigateTab ? (
              <button
                type="button"
                onClick={() => onNavigateTab("question_papers")}
                className="font-semibold text-emerald-900 underline"
              >
                Open Question Papers →
              </button>
            ) : null}
          </div>
        </Alert>
      ) : null}

      {activeView === "manage" && isAdmin ? (
        <div className="space-y-5">
          <Card className="space-y-4">
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 pb-3">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Upload School Standard DOCX Format
                </h2>
                <p className="text-xs text-slate-500">
                  Mark editable places inside your Word file with{" "}
                  <code className="rounded bg-slate-100 px-1 font-mono text-[11px]">
                    {"{{FIELD_NAME}}"}
                  </code>{" "}
                  (also supports{" "}
                  <code className="rounded bg-slate-100 px-1 font-mono text-[11px]">
                    {"[[FIELD]]"}
                  </code>{" "}
                  or{" "}
                  <code className="rounded bg-slate-100 px-1 font-mono text-[11px]">
                    {"<<FIELD>>"}
                  </code>
                  ). All other text, headers, fonts, borders &amp; tables stay permanently locked.
                </p>
              </div>
            </div>

            <form onSubmit={handleUploadTemplate} className="grid gap-3 md:grid-cols-3">
              <label className="space-y-1 text-xs font-medium text-slate-700">
                <span>1. Paper Type</span>
                <select
                  value={uPaperType}
                  onChange={(e) => setUPaperType(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  {PAPER_TYPES.map((pt) => (
                    <option key={pt} value={pt}>
                      {pt}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-xs font-medium text-slate-700">
                <span>2. Type (Class Group)</span>
                <select
                  value={uLevelType}
                  onChange={(e) => {
                    setULevelType(e.target.value);
                    setUClassLabel("");
                  }}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  {LEVEL_TYPES.map((lt) => (
                    <option key={lt.id} value={lt.id}>
                      {lt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-xs font-medium text-slate-700">
                <span>3. Class (Optional)</span>
                <select
                  value={uClassLabel}
                  onChange={(e) => setUClassLabel(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  <option value="">All Classes in this Type</option>
                  {adminFilteredClasses.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-xs font-medium text-slate-700">
                <span>4. Subject (Optional)</span>
                <input
                  list="qp-tpl-subject-list"
                  type="text"
                  value={uSubject}
                  onChange={(e) => setUSubject(e.target.value)}
                  placeholder="Blank = All Subjects (e.g. Hindi)"
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
                <datalist id="qp-tpl-subject-list">
                  {subjects.map((s) => (
                    <option key={s.id} value={s.name} />
                  ))}
                </datalist>
              </label>

              <Input
                label="Format Name (Optional)"
                value={uName}
                onChange={(e) => setUName(e.target.value)}
                placeholder="e.g. UT Type 1 — Hindi Format"
              />

              <label className="space-y-1 text-xs font-medium text-slate-700">
                <span>DOCX Template File *</span>
                <input
                  type="file"
                  accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  onChange={(e) => setUFile(e.target.files?.[0] ?? null)}
                  className="block w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 file:mr-2.5 file:rounded file:border-0 file:bg-blue-600 file:px-2.5 file:py-1 file:text-xs file:font-semibold file:text-white hover:file:bg-blue-700"
                  required
                />
              </label>

              <div className="flex items-end md:col-span-3">
                <Button type="submit" disabled={uploadingTpl}>
                  <Upload className="h-3.5 w-3.5" />
                  <span>{uploadingTpl ? "Scanning & Uploading..." : "Upload & Scan DOCX Format"}</span>
                </Button>
              </div>
            </form>
          </Card>

          <Card className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">Uploaded DOCX Formats</h3>
              <Badge tone="blue">{templates.length} format(s)</Badge>
            </div>
            {templates.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No .docx formats uploaded yet. Upload your first format above — teachers will only
                be able to edit the marked fields.
              </p>
            ) : (
              <div className="space-y-2.5">
                {templates.map((tpl) => (
                  <div
                    key={tpl.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 p-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <FileText className="h-4 w-4 text-blue-600" />
                        <span className="text-sm font-bold text-slate-900">{tpl.name}</span>
                        <Badge tone="blue">{tpl.paper_type}</Badge>
                        <Badge tone="neutral">{tpl.level_label}</Badge>
                        {tpl.class_label ? <Badge tone="neutral">{tpl.class_label}</Badge> : null}
                        <Badge tone={tpl.subject ? "green" : "amber"}>
                          {tpl.subject || "All Subjects"}
                        </Badge>
                      </div>
                      <p className="text-[11px] text-slate-500">
                        File: <span className="font-mono">{tpl.filename}</span> •{" "}
                        {tpl.fields.length} scanned editable field(s) •{" "}
                        {tpl.blocks.length} locked preview block(s)
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setPaperType(tpl.paper_type);
                          setLevelType(tpl.level_type);
                          setClassLabel(tpl.class_label || "");
                          setSubject(tpl.subject || "");
                          setActiveView("builder");
                        }}
                      >
                        Preview
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setEditingTpl(tpl);
                          setEditFields(tpl.fields.map((f) => ({ ...f })));
                        }}
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        <span>Fields</span>
                      </Button>
                      <a
                        href={`/api/v1/register/qp-templates/${tpl.id}/file`}
                        download={tpl.filename}
                        className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>DOCX</span>
                      </a>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => void handleDeleteTemplate(tpl)}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>

          {editingTpl ? (
            <Card className="space-y-3 border-blue-200">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Customize Editable Fields — {editingTpl.name}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Configure labels, input types, defaults, and required status for teachers.
                  </p>
                </div>
                <Button size="sm" variant="secondary" onClick={() => setEditingTpl(null)}>
                  Close
                </Button>
              </div>
              {editFields.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No placeholder tags were found in this DOCX. Use{" "}
                  <code>{"{{FIELD_NAME}}"}</code> markers in the Word file and re-upload.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 uppercase text-slate-500">
                        <th className="py-2 pr-3">Marker Key</th>
                        <th className="py-2 pr-3">Label Shown to Teacher</th>
                        <th className="py-2 pr-3">Input Type</th>
                        <th className="py-2 pr-3">Default Value</th>
                        <th className="py-2">Required</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {editFields.map((fld, idx) => (
                        <tr key={fld.key}>
                          <td className="py-2 pr-3 font-mono text-[11px] text-slate-600">
                            {fld.key}
                          </td>
                          <td className="py-2 pr-3">
                            <input
                              type="text"
                              value={fld.label}
                              onChange={(e) =>
                                setEditFields((prev) =>
                                  prev.map((x, i) =>
                                    i === idx ? { ...x, label: e.target.value } : x,
                                  ),
                                )
                              }
                              className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
                            />
                          </td>
                          <td className="py-2 pr-3">
                            <select
                              value={fld.input_type}
                              onChange={(e) =>
                                setEditFields((prev) =>
                                  prev.map((x, i) =>
                                    i === idx
                                      ? {
                                          ...x,
                                          input_type: e.target.value as
                                            | "text"
                                            | "textarea"
                                            | "date",
                                        }
                                      : x,
                                  ),
                                )
                              }
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                            >
                              <option value="text">Single Line</option>
                              <option value="textarea">Multi-line</option>
                              <option value="date">Date</option>
                            </select>
                          </td>
                          <td className="py-2 pr-3">
                            <input
                              type="text"
                              value={fld.default_value}
                              onChange={(e) =>
                                setEditFields((prev) =>
                                  prev.map((x, i) =>
                                    i === idx ? { ...x, default_value: e.target.value } : x,
                                  ),
                                )
                              }
                              placeholder="Optional default"
                              className="w-full rounded border border-slate-300 px-2 py-1 text-xs"
                            />
                          </td>
                          <td className="py-2">
                            <input
                              type="checkbox"
                              checked={fld.required}
                              onChange={(e) =>
                                setEditFields((prev) =>
                                  prev.map((x, i) =>
                                    i === idx ? { ...x, required: e.target.checked } : x,
                                  ),
                                )
                              }
                              className="h-4 w-4"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="flex justify-end">
                <Button disabled={savingFields} onClick={() => void handleSaveFieldConfig()}>
                  {savingFields ? "Saving..." : "Save Field Settings"}
                </Button>
              </div>
            </Card>
          ) : null}
        </div>
      ) : (
        <div className="space-y-5">
          {/* Saved Drafts Strip */}
          {drafts.length > 0 ? (
            <Card className="space-y-2.5 border-blue-200/80 bg-blue-50/30">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Save className="h-3.5 w-3.5 text-blue-600" />
                  <h2 className="text-xs font-bold uppercase tracking-wide text-slate-800">
                    My Saved Drafts ({drafts.length})
                  </h2>
                </div>
                <span className="text-[11px] text-slate-500">Auto-saved automatically</span>
              </div>
              <div className="flex flex-wrap gap-2">
                {drafts.slice(0, 8).map((d) => (
                  <div
                    key={d.id}
                    className={`flex items-center gap-2 rounded-lg border bg-white px-2.5 py-1.5 text-xs ${
                      activeDraftId === d.id ? "border-blue-600 ring-1 ring-blue-600/20" : "border-slate-200"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleResumeDraft(d)}
                      className="text-left hover:text-blue-700"
                    >
                      <span className="font-semibold text-slate-900">
                        {d.exam_name || d.paper_type}
                      </span>
                      <span className="ml-1 text-slate-500">
                        • {d.class_label || "Class?"} • {d.subject || "Subject?"}
                      </span>
                      <span className="ml-1.5 text-[10px] text-slate-400">
                        ({(d.updated_at || "").replace("T", " ").slice(0, 16)})
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteDraft(d.id)}
                      className="rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      title="Delete draft"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            </Card>
          ) : null}

          {/* Cascading Selectors */}
          <Card className="space-y-3">
            <div className="flex items-center gap-2">
              <FilePlus2 className="h-4 w-4 text-blue-600" />
              <h2 className="text-sm font-bold text-slate-900">Select Question Paper Format</h2>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <label className="space-y-1 text-xs font-medium text-slate-700">
                <span>1. Types of Paper</span>
                <select
                  value={paperType}
                  onChange={(e) => setPaperType(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  {PAPER_TYPES.map((pt) => (
                    <option key={pt} value={pt}>
                      {pt}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-xs font-medium text-slate-700">
                <span>2. Type</span>
                <select
                  value={levelType}
                  onChange={(e) => setLevelType(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  {LEVEL_TYPES.map((lt) => (
                    <option key={lt.id} value={lt.id}>
                      {lt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-xs font-medium text-slate-700">
                <span>3. Class</span>
                <select
                  value={classLabel}
                  onChange={(e) => setClassLabel(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  <option value="">Select Class...</option>
                  {filteredClasses.map((c) => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="space-y-1 text-xs font-medium text-slate-700">
                <span>4. Subject</span>
                <select
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  <option value="">Select Subject...</option>
                  {subjects.map((s) => (
                    <option key={s.id} value={s.name}>
                      {s.name}
                    </option>
                  ))}
                  <option value="__custom__">Other / Custom Subject</option>
                </select>
              </label>
            </div>
            {subject === "__custom__" ? (
              <div className="max-w-xs">
                <Input
                  label="Custom Subject Name"
                  value={customSubject}
                  onChange={(e) => setCustomSubject(e.target.value)}
                  placeholder="e.g. Hindi, Sanskrit, GK"
                />
              </div>
            ) : null}
          </Card>

          {matchingLoading ? (
            <Card>
              <p className="py-6 text-center text-xs text-slate-500">
                Checking official DOCX format...
              </p>
            </Card>
          ) : !matchedTemplate ? (
            <Card className="space-y-3 border-amber-200 bg-amber-50/40">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <h3 className="text-sm font-bold text-slate-900">
                    No DOCX Format Uploaded Yet
                  </h3>
                  <p className="text-xs text-slate-600">
                    No locked school template found for{" "}
                    <strong>{paperType}</strong> •{" "}
                    <strong>
                      {LEVEL_TYPES.find((x) => x.id === levelType)?.label ?? levelType}
                    </strong>
                    {classLabel ? ` • ${classLabel}` : ""}
                    {effectiveSubject ? ` • ${effectiveSubject}` : ""}.
                  </p>
                </div>
                {isAdmin ? (
                  <Button size="sm" onClick={openUploadForCurrentSelection}>
                    <Upload className="h-3.5 w-3.5" />
                    <span>Upload DOCX Format</span>
                  </Button>
                ) : (
                  <Badge tone="amber">Awaiting Admin Format</Badge>
                )}
              </div>
            </Card>
          ) : (
            <div className="grid gap-5 lg:grid-cols-2">
              {/* Left: ONLY Editable Fields */}
              <Card className="space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900">Editable Fields</h3>
                      <Badge tone="green">
                        <CheckCircle2 className="h-3 w-3" />
                        {matchScore >= 9 ? "Exact Format" : "Matched Format"}
                      </Badge>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Template: <strong>{matchedTemplate.name}</strong> •{" "}
                      <Lock className="inline h-3 w-3" /> All school formatting is locked
                    </p>
                    <p className="mt-1 text-[11px] text-slate-600">
                      Auto-filled Subject:{" "}
                      <strong className={effectiveSubject ? "text-blue-700" : "text-amber-700"}>
                        {effectiveSubject || "Select Subject in step 4 above"}
                      </strong>
                    </p>
                  </div>
                </div>

                {matchedTemplate.fields.filter((f) => !isAutoSubjectKey(f.key)).length === 0 ? (
                  <p className="text-xs text-slate-500">
                    This DOCX template has no marked editable fields. Admin should mark fields
                    using <code>{"{{FIELD_NAME}}"}</code> and re-upload.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {matchedTemplate.fields
                      .filter((fld) => !isAutoSubjectKey(fld.key))
                      .map((fld) => (
                      <label key={fld.key} className="block space-y-1 text-xs font-medium text-slate-700">
                        <span>
                          {fld.label}{" "}
                          {fld.required ? <span className="text-rose-600">*</span> : null}
                        </span>
                        {fld.input_type === "textarea" ? (
                          <textarea
                            rows={4}
                            value={values[fld.key] ?? ""}
                            onChange={(e) =>
                              setValues((prev) => ({ ...prev, [fld.key]: e.target.value }))
                            }
                            placeholder={fld.placeholder || `Enter ${fld.label}...`}
                            className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                          />
                        ) : (
                          <input
                            type={fld.input_type === "date" ? "date" : "text"}
                            value={values[fld.key] ?? ""}
                            onChange={(e) =>
                              setValues((prev) => ({ ...prev, [fld.key]: e.target.value }))
                            }
                            placeholder={fld.placeholder || `Enter ${fld.label}...`}
                            className="h-9 w-full rounded-md border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-600/15"
                          />
                        )}
                      </label>
                    ))}
                  </div>
                )}

                <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-slate-600">
                    Submit Details (For Admin Approval)
                  </p>
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <Input
                      label="Exam Name"
                      value={examName}
                      onChange={(e) => setExamName(e.target.value)}
                      placeholder="UT-1, Term 1..."
                    />
                    <Input
                      label="Copies Needed (Optional)"
                      type="number"
                      min={0}
                      value={copies}
                      onChange={(e) => setCopies(e.target.value)}
                      placeholder="e.g. 35"
                    />
                    <Input
                      label="Deadline (Optional)"
                      type="date"
                      value={deadlineAt}
                      onChange={(e) => setDeadlineAt(e.target.value)}
                    />
                    <Input
                      label="Note for Admin (Optional)"
                      value={submissionNote}
                      onChange={(e) => setSubmissionNote(e.target.value)}
                      placeholder="Optional note"
                    />
                  </div>
                </div>

                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] text-slate-600">
                      PDF is rendered from the exact filled <strong>.docx</strong> via LibreOffice
                      and the temporary <code>.docx</code> is deleted right after conversion.
                    </p>
                    <span className="text-[11px] font-medium text-slate-500">
                      {autoSaveState === "saving"
                        ? "Saving draft..."
                        : autoSaveState === "saved"
                          ? `Draft saved${lastSavedAt ? ` at ${lastSavedAt}` : ""}`
                          : autoSaveState === "dirty"
                            ? "Unsaved changes..."
                            : autoSaveState === "error"
                              ? "Auto-save failed"
                              : ""}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={busyAction !== null}
                      onClick={() => void handleSaveDraft(false)}
                    >
                      <Save className="h-3.5 w-3.5" />
                      <span>{busyAction === "draft" ? "Saving..." : "Save Draft"}</span>
                    </Button>
                    <Button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void handleDownloadPdf()}
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span>{busyAction === "pdf" ? "Converting PDF..." : "Download Exact PDF"}</span>
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={busyAction !== null}
                      onClick={() => void handleDownloadFilled()}
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>
                        {busyAction === "download" ? "Generating .docx..." : "Download .docx"}
                      </span>
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={busyAction !== null}
                      onClick={() => void handleSubmitToAdmin()}
                    >
                      <Send className="h-3.5 w-3.5" />
                      <span>
                        {busyAction === "submit" ? "Submitting..." : "Submit to Admin"}
                      </span>
                    </Button>
                  </div>
                </div>
              </Card>

              {/* Right: Live Field Placement Guide */}
              <Card className="space-y-3 self-start bg-slate-50/50 lg:sticky lg:top-4">
                <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <Lock className="h-3.5 w-3.5 text-slate-600" />
                      <h3 className="text-sm font-bold text-slate-900">
                        Field Placement Guide
                      </h3>
                    </div>
                    <p className="text-[10px] text-slate-500">
                      Exact logo, borders, fonts &amp; spacing are kept inside the downloaded .docx
                    </p>
                  </div>
                  <Badge tone="neutral">{matchedTemplate.filename}</Badge>
                </div>

                <div className="max-h-[700px] overflow-y-auto rounded-lg border border-slate-300 bg-white p-6 shadow-sm">
                  {matchedTemplate.blocks.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      No readable preview text found in template. Download the filled .docx to
                      verify formatting.
                    </p>
                  ) : (
                    <div className="space-y-2.5 text-[13px] leading-relaxed text-slate-900">
                      {matchedTemplate.blocks.map((block, bIdx) => {
                        if (block.type === "table") {
                          return (
                            <table
                              key={bIdx}
                              className="w-full border-collapse text-xs"
                            >
                              <tbody>
                                {block.rows.map((row, rIdx) => (
                                  <tr key={rIdx}>
                                    {row.map((cell, cIdx) => (
                                      <td
                                        key={cIdx}
                                        className="border border-dashed border-slate-200 px-2 py-1 align-top"
                                      >
                                        {cell.segments.map((seg, sIdx) =>
                                          seg.kind === "locked" ? (
                                            <span key={sIdx} className="whitespace-pre-wrap">
                                              {seg.text}
                                            </span>
                                          ) : (
                                            <span
                                              key={sIdx}
                                              className={`whitespace-pre-wrap rounded px-1 font-medium ${
                                                (values[seg.key || ""] || "").trim()
                                                  ? "bg-blue-50 text-blue-900"
                                                  : "bg-amber-50 text-amber-800"
                                              }`}
                                            >
                                              {(values[seg.key || ""] || "").trim() ||
                                                `[${seg.label}]`}
                                            </span>
                                          ),
                                        )}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          );
                        }
                        return (
                          <div
                            key={bIdx}
                            className={
                              block.type === "header"
                                ? "border-b border-slate-300 pb-2 text-center font-bold"
                                : block.type === "footer"
                                  ? "border-t border-slate-300 pt-2 text-center text-[11px] text-slate-500"
                                  : "whitespace-pre-wrap"
                            }
                          >
                            {block.segments.map((seg, sIdx) =>
                              seg.kind === "locked" ? (
                                <span key={sIdx}>{seg.text}</span>
                              ) : (
                                <span
                                  key={sIdx}
                                  className={`rounded px-1 font-medium ${
                                    (values[seg.key || ""] || "").trim()
                                      ? "bg-blue-50 text-blue-900"
                                      : "bg-amber-50 text-amber-800"
                                  }`}
                                >
                                  {(values[seg.key || ""] || "").trim() || `[${seg.label}]`}
                                </span>
                              ),
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </Card>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
