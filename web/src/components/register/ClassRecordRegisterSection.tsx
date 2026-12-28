"use client";

import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  Eye,
  ListOrdered,
  Plus,
  Printer,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from "lucide-react";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { IndividualProgressPage } from "@/components/register/IndividualProgressPage";
import {
  type ChecklistRowData,
  ChecklistSheetEditor,
  ExamResultsSheetEditor,
  HappyCallingSheetEditor,
  LdpPerformanceSheetEditor,
  type MarksColumnDef,
  MarksAssessmentSheetEditor,
  MonthlyAttendanceSheetEditor,
  type NotebookCheckRowData,
  NotebookCheckingSheetEditor,
  type PtmRowData,
  PtmRecordSheetEditor,
  StudentProfileSheetEditor,
} from "@/components/register/RegisterSheetRenderers";
import { Alert, Badge, Button, Card, PageHeader } from "@/components/ui/primitives";
import {
  ACADEMIC_MONTH_OPTIONS,
  deleteRegisterSheet,
  getSectionRegisterWorkspace,
  listRegisterSections,
  listRegisterSheetBackups,
  REGISTER_INDEX_PAGES,
  type RegisterPageId,
  type RegisterPageMeta,
  type RegisterSectionSummary,
  type RegisterSheetBackupItem,
  type RegisterSheetPageType,
  type RegisterSheetRecord,
  resetRegisterSheet,
  restoreRegisterSheetBackup,
  type RegisterStudentProfileFields,
  type RegisterWorkspaceResponse,
  saveRegisterSheet,
} from "@/lib/register-api";

const EXAM_TERM1_PRESETS = [
  { key: "unit-test-1", title: "Term-1 (Unit Test-1)", layout: "unit_test" },
  { key: "unit-test-2", title: "Term-1 (Unit Test-2)", layout: "unit_test" },
  { key: "sa-1", title: "Term-1 (SA-1)", layout: "sa_term" },
] as const;

const EXAM_TERM2_PRESETS = [
  { key: "term2-unit-test-1", title: "Term-2 (Unit Test-1)", layout: "unit_test" },
  { key: "term2-unit-test-2", title: "Term-2 (Unit Test-2)", layout: "unit_test" },
  { key: "sa-2", title: "Term-2 (SA-2)", layout: "sa_term" },
] as const;

function getExamPresetsForPage(pageId: RegisterPageId) {
  return pageId === "exam_results_term2" ? EXAM_TERM2_PRESETS : EXAM_TERM1_PRESETS;
}

const READING_PRESETS = [
  { key: "reading-sa-1", title: "Reading Assessment (SA-1)" },
  { key: "reading-sa-2", title: "Reading Assessment (SA-2)" },
  { key: "handwriting-sa-1", title: "Handwriting Assessment (SA-1)" },
  { key: "handwriting-sa-2", title: "Handwriting Assessment (SA-2)" },
] as const;

function currentAcademicMonthName(): string {
  const m = new Date().getMonth();
  const names = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];
  return names[m] ?? "April";
}

function buildDefaultColumns(
  pageType: RegisterSheetPageType,
  classSubjects: string[],
): unknown[] {
  const baseSubjects =
    classSubjects.length > 0
      ? classSubjects
      : ["English", "Hindi", "Math", "E.V.S", "Computer"];

  switch (pageType) {
    case "bookset": {
      const books = [...baseSubjects];
      if (!books.some((b) => b.toLowerCase().includes("diary"))) books.push("School Diary");
      return books.map((b, i) => ({ id: `book_${i + 1}`, label: b }));
    }
    case "notebook_checking": {
      const list = [...baseSubjects];
      if (!list.some((s) => s.toLowerCase() === "diary")) list.push("Diary");
      if (!list.some((s) => s.toLowerCase() === "ldp")) list.push("LDP");
      return list;
    }
    case "reading_assessment":
      return [
        { id: "read_english", label: "English", max_marks: 100 },
        { id: "read_hindi", label: "Hindi", max_marks: 100 },
      ];
    case "exam_results":
    case "exam_results_term2":
      return baseSubjects.map((s, i) => ({
        id: `subj_${i + 1}`,
        label: s,
        date: "",
        max_marks: 40,
      }));
    case "lesson_summary":
      return baseSubjects.slice(0, 3).map((s, i) => ({
        id: `les_${i + 1}`,
        label: s,
        date: new Date().toISOString().slice(5, 10).split("-").reverse().join("-"),
        max_marks: 10,
      }));
    case "foundation_assessment":
      return baseSubjects.map((s, i) => ({
        id: `oral_${i + 1}`,
        label: s,
        max_marks: 20,
      }));
    default:
      return [];
  }
}

function createDraftSheet(
  pageMeta: RegisterPageMeta,
  classSubjects: string[],
  overrideKey?: string,
  overrideTitle?: string,
  overrideDate?: string | null,
  overrideMonth?: string,
  overrideLayout?: string,
): RegisterSheetRecord {
  const today = new Date().toISOString().slice(0, 10);
  const curMonth = currentAcademicMonthName();
  const pageType = pageMeta.id as RegisterSheetPageType;

  let sheetKey = overrideKey ?? "default";
  let title = overrideTitle ?? pageMeta.title;
  let sheetDate: string | null = overrideDate ?? null;
  let monthLabel = overrideMonth ?? "";
  const metaJson: Record<string, unknown> = {};

  if (pageMeta.sheetMode === "date") {
    const dt = overrideDate ?? today;
    sheetKey = overrideKey ?? dt;
    sheetDate = dt;
    title = overrideTitle ?? dt;
  } else if (pageMeta.sheetMode === "month") {
    const mn = overrideMonth ?? curMonth;
    sheetKey = overrideKey ?? mn.toLowerCase();
    monthLabel = mn;
    title = overrideTitle ?? mn;
  } else if (pageMeta.sheetMode === "exam") {
    const presets = getExamPresetsForPage(pageMeta.id);
    const preset = presets.find((p) => p.key === overrideKey) ?? presets[0];
    sheetKey = overrideKey ?? preset.key;
    title = overrideTitle ?? preset.title;
    metaJson.exam_layout = overrideLayout ?? preset.layout;
  } else if (pageMeta.sheetMode === "custom") {
    const preset = READING_PRESETS.find((p) => p.key === overrideKey) ?? READING_PRESETS[0];
    sheetKey = overrideKey ?? preset.key;
    title = overrideTitle ?? preset.title;
  }

  return {
    page_type: pageType,
    sheet_key: sheetKey,
    title,
    sheet_date: sheetDate,
    month_label: monthLabel,
    columns_json: buildDefaultColumns(pageType, classSubjects),
    entries_json: {},
    meta_json: metaJson,
  };
}

export function ClassRecordRegisterSection({
  lockedPageId,
  initialPageId,
}: {
  lockedPageId?: RegisterPageId;
  initialPageId?: RegisterPageId;
} = {}) {
  const isStandalone = Boolean(lockedPageId);
  const [sectionsLoading, setSectionsLoading] = useState(true);
  const [sectionsError, setSectionsError] = useState<string | null>(null);
  const [isInspector, setIsInspector] = useState(false);
  const [sessionName, setSessionName] = useState("");
  const [sections, setSections] = useState<RegisterSectionSummary[]>([]);
  const [selectedSectionId, setSelectedSectionId] = useState("");

  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [backups, setBackups] = useState<RegisterSheetBackupItem[]>([]);
  const [resetting, setResetting] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [workspace, setWorkspace] = useState<RegisterWorkspaceResponse | null>(null);

  const [activePageId, setActivePageId] = useState<RegisterPageId>(
    lockedPageId ?? initialPageId ?? "student_profile",
  );
  const [showIndexSidebar, setShowIndexSidebar] = useState(!lockedPageId);
  const [mobileIndexDrawerOpen, setMobileIndexDrawerOpen] = useState(false);
  const [studentSearch, setStudentSearch] = useState("");

  useEffect(() => {
    if (lockedPageId) {
      setActivePageId(lockedPageId);
      setShowIndexSidebar(false);
    } else if (initialPageId) {
      setActivePageId(initialPageId);
    }
  }, [lockedPageId, initialPageId]);

  const [draftSheet, setDraftSheet] = useState<RegisterSheetRecord | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [newDateInput, setNewDateInput] = useState(() => new Date().toISOString().slice(0, 10));
  const [newCustomTitle, setNewCustomTitle] = useState("");

  const loadSections = useCallback(async () => {
    setSectionsLoading(true);
    setSectionsError(null);
    try {
      const res = await listRegisterSections();
      setIsInspector(res.is_inspector);
      setSessionName(res.active_session.name);
      setSections(res.sections);
      setSelectedSectionId((prev) => {
        if (prev && res.sections.some((s) => s.section_id === prev)) return prev;
        const editable = res.sections.find((s) => s.can_edit);
        return editable?.section_id ?? res.sections[0]?.section_id ?? "";
      });
    } catch (err) {
      setSectionsError(
        err instanceof Error ? err.message : "Could not load Class Record Register sections.",
      );
    } finally {
      setSectionsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSections();
  }, [loadSections]);

  const loadWorkspace = useCallback(async (secId: string) => {
    if (!secId) {
      setWorkspace(null);
      setBackups([]);
      return;
    }
    setWorkspaceLoading(true);
    setActionError(null);
    try {
      const [ws, bk] = await Promise.all([
        getSectionRegisterWorkspace(secId),
        listRegisterSheetBackups(secId).catch(() => []),
      ]);
      setWorkspace(ws);
      setBackups(bk);
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : "Could not load section Record Register.",
      );
    } finally {
      setWorkspaceLoading(false);
    }
  }, []);

  useEffect(() => {
    if (selectedSectionId) {
      void loadWorkspace(selectedSectionId);
    }
  }, [selectedSectionId, loadWorkspace]);

  const activePageMeta = useMemo(
    () => REGISTER_INDEX_PAGES.find((p) => p.id === activePageId) ?? REGISTER_INDEX_PAGES[0],
    [activePageId],
  );

  useEffect(() => {
    if (!workspace || activePageMeta.id === "individual_progress") {
      setDraftSheet(null);
      setIsDirty(false);
      return;
    }
    const pt = activePageMeta.id as RegisterSheetPageType;
    const savedList = workspace.sheets_by_page[pt] ?? [];
    if (savedList.length > 0) {
      const latest = savedList[savedList.length - 1];
      setDraftSheet(JSON.parse(JSON.stringify(latest)) as RegisterSheetRecord);
    } else {
      setDraftSheet(createDraftSheet(activePageMeta, workspace.class_subjects));
    }
    setIsDirty(false);
  }, [workspace, activePageMeta]);

  const confirmDiscardIfDirty = (): boolean => {
    if (!isDirty) return true;
    return window.confirm(
      "You have unsaved changes on this page. Switch page without saving?",
    );
  };

  const handleSelectPage = (nextPageId: RegisterPageId) => {
    if (nextPageId === activePageId) {
      setMobileIndexDrawerOpen(false);
      return;
    }
    if (!confirmDiscardIfDirty()) return;
    setSaveNotice(null);
    setActionError(null);
    setActivePageId(nextPageId);
    setMobileIndexDrawerOpen(false);
  };

  const handleSelectSavedOrPresetSheet = (
    key: string,
    opts?: { title?: string; date?: string | null; month?: string; layout?: string },
  ) => {
    if (!workspace || activePageMeta.id === "individual_progress") return;
    if (draftSheet?.sheet_key === key) return;
    if (!confirmDiscardIfDirty()) return;

    setSaveNotice(null);
    setActionError(null);
    const pt = activePageMeta.id as RegisterSheetPageType;
    const saved = (workspace.sheets_by_page[pt] ?? []).find((s) => s.sheet_key === key);
    if (saved) {
      setDraftSheet(JSON.parse(JSON.stringify(saved)) as RegisterSheetRecord);
    } else {
      setDraftSheet(
        createDraftSheet(
          activePageMeta,
          workspace.class_subjects,
          key,
          opts?.title,
          opts?.date,
          opts?.month,
          opts?.layout,
        ),
      );
    }
    setIsDirty(false);
  };

  const handleSaveCurrentSheet = async () => {
    if (!workspace || !draftSheet || !workspace.section.can_edit) return;

    // Require Call Date for every student who has a Happy Calling remark
    if (draftSheet.page_type === "happy_calling") {
      const entries = (draftSheet.entries_json ?? {}) as Record<
        string,
        { remark?: string; call_date?: string }
      >;
      const missingStudents: string[] = [];
      for (const st of workspace.roster) {
        const row = entries[st.student_id];
        if (row && String(row.remark ?? "").trim() && !String(row.call_date ?? "").trim()) {
          missingStudents.push(st.full_name);
        }
      }
      if (missingStudents.length > 0) {
        setSaveNotice(null);
        setActionError(
          `Please select Call Date before saving Happy Calling for: ${missingStudents.join(", ")}.`,
        );
        return;
      }
    }

    setSaving(true);
    setActionError(null);
    setSaveNotice(null);
    try {
      const saved = await saveRegisterSheet(
        workspace.section.section_id,
        draftSheet.page_type,
        draftSheet.sheet_key,
        {
          title: draftSheet.title,
          sheet_date: draftSheet.sheet_date,
          month_label: draftSheet.month_label,
          columns_json: draftSheet.columns_json,
          entries_json: draftSheet.entries_json,
          meta_json: draftSheet.meta_json,
        },
      );
      setIsDirty(false);
      setSaveNotice(`Saved "${saved.title}" successfully!`);
      const freshWs = await getSectionRegisterWorkspace(workspace.section.section_id);
      setWorkspace(freshWs);
      setDraftSheet(JSON.parse(JSON.stringify(saved)) as RegisterSheetRecord);
      void loadSections();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not save register page.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCurrentSheet = async () => {
    if (!workspace || !draftSheet || !draftSheet.id || !workspace.section.can_edit) return;
    if (!window.confirm(`Delete sheet "${draftSheet.title}"?`)) return;
    setActionError(null);
    setSaveNotice(null);
    try {
      await deleteRegisterSheet(
        workspace.section.section_id,
        draftSheet.page_type,
        draftSheet.sheet_key,
      );
      setIsDirty(false);
      setSaveNotice(`Deleted "${draftSheet.title}".`);
      await loadWorkspace(workspace.section.section_id);
      void loadSections();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not delete sheet.");
    }
  };

  const handleResetCurrentSheet = async () => {
    if (!workspace || !draftSheet || !workspace.section.can_edit) return;
    if (!draftSheet.id) {
      setDraftSheet(createDraftSheet(activePageMeta, workspace.class_subjects));
      setIsDirty(false);
      setSaveNotice("Cleared unsaved changes.");
      return;
    }
    const ok = window.confirm(
      `Reset "${draftSheet.title}" to blank?\n\nA full backup will be kept for 24 hours so you can restore it anytime.`,
    );
    if (!ok) return;
    setResetting(true);
    setActionError(null);
    setSaveNotice(null);
    try {
      await resetRegisterSheet(
        workspace.section.section_id,
        draftSheet.page_type,
        draftSheet.sheet_key,
      );
      setIsDirty(false);
      setSaveNotice(
        `Reset "${draftSheet.title}". A full backup is saved for 24 hours — use Restore below if needed.`,
      );
      await loadWorkspace(workspace.section.section_id);
      void loadSections();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not reset sheet.");
    } finally {
      setResetting(false);
    }
  };

  const handleRestoreBackup = async (bk: RegisterSheetBackupItem) => {
    if (!workspace || !workspace.section.can_edit) return;
    setRestoringId(bk.id);
    setActionError(null);
    setSaveNotice(null);
    try {
      await restoreRegisterSheetBackup(workspace.section.section_id, bk.id);
      setSaveNotice(`Restored "${bk.title}" from 24-hour backup.`);
      await loadWorkspace(workspace.section.section_id);
      void loadSections();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not restore backup.");
    } finally {
      setRestoringId(null);
    }
  };

  const formatBackupTimeLeft = (expiresAtIso: string) => {
    const msLeft = new Date(expiresAtIso).getTime() - Date.now();
    if (msLeft <= 0) return "Expiring soon";
    const hrs = Math.floor(msLeft / 3_600_000);
    const mins = Math.floor((msLeft % 3_600_000) / 60_000);
    return hrs > 0 ? `${hrs}h ${mins}m left` : `${Math.max(1, mins)}m left`;
  };

  const filteredRoster = useMemo(() => {
    const list = workspace?.roster ?? [];
    const q = studentSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (s) =>
        s.full_name.toLowerCase().includes(q) ||
        String(s.sr_no).includes(q) ||
        String(s.roll_number ?? "").includes(q) ||
        s.admission_no.toLowerCase().includes(q),
    );
  }, [workspace, studentSearch]);

  if (sectionsLoading) {
    return (
      <Card>
        <p className="text-sm text-slate-600">Loading Record Register...</p>
      </Card>
    );
  }

  if (sectionsError) {
    return (
      <Alert tone="error" title="Could not load Record Register">
        {sectionsError}
      </Alert>
    );
  }

  if (sections.length === 0) {
    return (
      <div className="space-y-4">
        <PageHeader
          title={isStandalone ? activePageMeta.title : "Record Register"}
          subtitle="Online Record Register maintained by the Class Section Incharge"
        />
        <Card className="py-10 text-center space-y-2">
          <BookOpen className="mx-auto h-8 w-8 text-slate-400" />
          <h3 className="text-base font-bold text-slate-900">
            No Class Section Assigned as Incharge
          </h3>
          <p className="mx-auto max-w-md text-xs text-slate-600">
            {isInspector
              ? "No class sections have been created yet. Create classes and sections in Academic Configuration first."
              : "This Register is filled only by the Class Section Incharge. Ask the School Administrator to assign you as Class Teacher / Incharge of your section."}
          </p>
        </Card>
      </div>
    );
  }

  const canEdit = Boolean(workspace?.section.can_edit);
  const canEditActivePage = canEdit && activePageMeta.id !== "student_profile";
  const currentIdx = REGISTER_INDEX_PAGES.findIndex((p) => p.id === activePageId);
  const prevPage = currentIdx > 0 ? REGISTER_INDEX_PAGES[currentIdx - 1] : null;
  const nextPage =
    currentIdx < REGISTER_INDEX_PAGES.length - 1 ? REGISTER_INDEX_PAGES[currentIdx + 1] : null;
  const savedSheetsForActivePage =
    workspace && activePageMeta.id !== "individual_progress"
      ? workspace.sheets_by_page[activePageMeta.id as RegisterSheetPageType] ?? []
      : [];

  return (
    <div className="space-y-3 sm:space-y-4 pb-20 md:pb-4 print:space-y-2">
      {/* Top Header Bar */}
      <PageHeader
        title={isStandalone ? activePageMeta.title : "Record Register"}
        subtitle={
          workspace
            ? `${workspace.section.label} • Incharge: ${workspace.section.incharge_name} • ${workspace.section.session_name || sessionName}`
            : `Online Class Section Record Register • ${sessionName}`
        }
        actions={
          <div className="flex w-full min-w-0 max-w-full sm:w-auto flex-wrap items-center gap-2 print:hidden">
            {sections.length > 1 ? (
              <select
                aria-label="Select Class Section"
                value={selectedSectionId}
                onChange={(e) => {
                  if (!confirmDiscardIfDirty()) return;
                  setSelectedSectionId(e.target.value);
                }}
                className="h-10 sm:h-9 w-full min-w-0 max-w-full sm:w-auto sm:max-w-[320px] truncate rounded-lg border border-slate-300 bg-white px-3 text-sm sm:text-xs font-bold text-slate-900 shadow-xs focus:border-blue-600 focus:outline-none"
              >
                {sections.map((sec) => (
                  <option key={sec.section_id} value={sec.section_id}>
                    {sec.label} ({sec.student_count} students •{" "}
                    {sec.incharge_name ? sec.incharge_name : "No Incharge"} •{" "}
                    {sec.updated_pages_count}/{sec.total_pages_count})
                  </option>
                ))}
              </select>
            ) : null}

            {!isStandalone ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setShowIndexSidebar((v) => !v)}
                className="hidden lg:inline-flex"
              >
                <ListOrdered className="h-3.5 w-3.5" />
                {showIndexSidebar ? "Hide Index" : `Show Index (1–${REGISTER_INDEX_PAGES.length})`}
              </Button>
            ) : null}

            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => window.print()}
              className="hidden sm:inline-flex"
            >
              <Printer className="h-3.5 w-3.5" />
              Print
            </Button>
          </div>
        }
      />

      {/* Section selection is handled by the compact dropdown selector in the header */}

      {/* Read-Only Inspection Notice for Principal / Admin */}
      {workspace && !canEdit ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50/80 px-3.5 py-2.5 text-xs text-blue-950 print:hidden">
          <div className="flex items-center gap-2">
            <Eye className="h-4 w-4 shrink-0 text-blue-600" />
            <span>
              <strong>Read-Only View</strong> • Filled by Incharge:{" "}
              <strong>{workspace.section.incharge_name}</strong>
            </span>
          </div>
          <Badge tone="blue">{workspace.roster.length} Students</Badge>
        </div>
      ) : null}

      {actionError ? (
        <Alert tone="error" title="Action could not be completed">
          {actionError}
        </Alert>
      ) : null}
      {saveNotice ? (
        <Alert tone="success" title="Saved">
          {saveNotice}
        </Alert>
      ) : null}

      {workspaceLoading || !workspace ? (
        <Card>
          <p className="text-sm text-slate-600">Opening register pages...</p>
        </Card>
      ) : (
        <>
          {/* MOBILE & TABLET (< lg): Compact Index Picker Bar + Swipeable Pill Strip */}
          {!isStandalone ? (
            <div className="space-y-2 lg:hidden print:hidden">
              <button
                type="button"
                onClick={() => setMobileIndexDrawerOpen(true)}
                className="flex w-full cursor-pointer items-center justify-between rounded-xl border-2 border-blue-600 bg-white px-3.5 py-3 text-left shadow-xs active:bg-blue-50"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-xs font-extrabold text-white">
                    {activePageMeta.indexNo}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-blue-600">
                      Tap to Change Register Index ({activePageMeta.indexNo} of{" "}
                      {REGISTER_INDEX_PAGES.length})
                    </p>
                    <p className="truncate text-sm font-extrabold text-slate-900">
                      {activePageMeta.title}
                    </p>
                  </div>
                </div>
                <ChevronDown className="h-5 w-5 shrink-0 text-blue-600" />
              </button>

              {/* Quick Horizontal Swipe Strip */}
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {REGISTER_INDEX_PAGES.map((pg) => {
                  const active = pg.id === activePageId;
                  const st = workspace.page_status[pg.id];
                  const isFilled = Boolean(st?.has_saved_sheets || st?.is_auto_populated);
                  return (
                    <button
                      key={pg.id}
                      type="button"
                      onClick={() => handleSelectPage(pg.id)}
                      className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${
                        active
                          ? "border-slate-900 bg-slate-900 text-white"
                          : "border-slate-200 bg-white text-slate-700"
                      }`}
                    >
                      <span>{pg.indexNo}.</span>
                      <span>{pg.shortTitle}</span>
                      {isFilled ? (
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            active ? "bg-emerald-300" : "bg-emerald-500"
                          }`}
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* MOBILE SLIDE-UP FULL 1–14 INDEX MODAL */}
          {mobileIndexDrawerOpen ? (
            <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-2 sm:items-center lg:hidden print:hidden">
              <div className="max-h-[85vh] w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl flex flex-col">
                <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
                  <div>
                    <h3 className="text-sm font-extrabold text-slate-900">
                      Record Register Index (1–{REGISTER_INDEX_PAGES.length})
                    </h3>
                    <p className="text-xs text-slate-500">Tap any page to open</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setMobileIndexDrawerOpen(false)}
                    className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                    aria-label="Close Register Index"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>
                <div className="overflow-y-auto p-3 space-y-1.5">
                  {REGISTER_INDEX_PAGES.map((pg) => {
                    const active = pg.id === activePageId;
                    const st = workspace.page_status[pg.id];
                    const isFilled = Boolean(st?.has_saved_sheets || st?.is_auto_populated);
                    return (
                      <button
                        key={pg.id}
                        type="button"
                        onClick={() => handleSelectPage(pg.id)}
                        className={`flex min-h-[46px] w-full cursor-pointer items-center justify-between rounded-xl border px-3 py-2.5 text-left ${
                          active
                            ? "border-blue-600 bg-blue-600 text-white"
                            : "border-slate-200/80 bg-slate-50/70 text-slate-800 active:bg-blue-50"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span
                            className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-xs font-extrabold ${
                              active ? "bg-white/20 text-white" : "bg-white text-slate-800 border border-slate-200"
                            }`}
                          >
                            {pg.indexNo}
                          </span>
                          <span className="truncate text-sm font-bold">{pg.title}</span>
                        </div>
                        {isFilled ? (
                          <CheckCircle2
                            className={`h-4 w-4 shrink-0 ${
                              active ? "text-emerald-200" : "text-emerald-600"
                            }`}
                          />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}

          <div className="grid gap-4 lg:grid-cols-12">
            {/* DESKTOP ONLY (lg+): Left Physical Register INDEX (1 to 14) */}
            {!isStandalone && showIndexSidebar ? (
              <Card className="hidden lg:block lg:col-span-3 !p-3 space-y-2 print:hidden">
                <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                  <div>
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
                      Register Index
                    </h3>
                    <p className="text-[11px] text-slate-500">Tap any page to open</p>
                  </div>
                  <Badge tone="blue">{workspace.section.label}</Badge>
                </div>

                <div className="space-y-1">
                  {REGISTER_INDEX_PAGES.map((pg) => {
                    const active = pg.id === activePageId;
                    const st = workspace.page_status[pg.id];
                    const isFilled = Boolean(st?.has_saved_sheets || st?.is_auto_populated);
                    return (
                      <button
                        key={pg.id}
                        type="button"
                        onClick={() => handleSelectPage(pg.id)}
                        className={`flex w-full cursor-pointer items-center justify-between rounded-lg border px-2.5 py-2 text-left transition-all ${
                          active
                            ? "border-blue-600 bg-blue-600 text-white shadow-xs"
                            : "border-transparent bg-white text-slate-700 hover:border-slate-200 hover:bg-slate-50"
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[11px] font-extrabold ${
                              active ? "bg-white/20 text-white" : "bg-slate-100 text-slate-700"
                            }`}
                          >
                            {pg.indexNo}
                          </span>
                          <span className="truncate text-xs font-semibold">{pg.shortTitle}</span>
                        </div>
                        {isFilled ? (
                          <CheckCircle2
                            className={`h-4 w-4 shrink-0 ${
                              active ? "text-emerald-200" : "text-emerald-600"
                            }`}
                          />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </Card>
            ) : null}

            {/* Right Active Register Spread */}
            <div
              className={`min-w-0 space-y-3 ${
                !isStandalone && showIndexSidebar ? "lg:col-span-9" : "lg:col-span-12"
              }`}
            >
              {/* Page Title + Simple Helper Instruction + Save Button */}
              <Card className="!p-3.5 sm:!p-4 space-y-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="hidden lg:inline-flex rounded-md bg-slate-900 px-2 py-0.5 text-xs font-extrabold text-white">
                        {isStandalone
                          ? `Register #${activePageMeta.indexNo}`
                          : `Page ${activePageMeta.indexNo} of ${REGISTER_INDEX_PAGES.length}`}
                      </span>
                      <h2 className="text-base font-extrabold text-slate-900">
                        {activePageMeta.title}
                      </h2>
                      {activePageMeta.id === "student_profile" ? (
                        <Badge tone="blue">Read-Only (Synced from ERP)</Badge>
                      ) : isDirty ? (
                        <Badge tone="amber">Unsaved Changes</Badge>
                      ) : draftSheet?.updated_at ? (
                        <Badge tone="green">
                          Saved ({draftSheet.updated_by_name ?? workspace.section.incharge_name})
                        </Badge>
                      ) : null}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      {activePageMeta.simpleHint}
                    </p>
                  </div>

                  {/* Save Button */}
                  {activePageMeta.id !== "individual_progress" &&
                  canEditActivePage &&
                  draftSheet ? (
                    <div className="flex items-center gap-2 print:hidden">
                      {draftSheet.id && savedSheetsForActivePage.length > 1 ? (
                        <Button
                          type="button"
                          variant="danger"
                          size="sm"
                          onClick={() => void handleDeleteCurrentSheet()}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Delete
                        </Button>
                      ) : null}
                      {activePageMeta.id !== "student_profile" ? (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          disabled={resetting || saving}
                          onClick={() => void handleResetCurrentSheet()}
                          title="Reset this sheet to blank (keeps a 24-hour restorable backup)"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          {resetting ? "Resetting..." : "Reset Sheet"}
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        onClick={() => void handleSaveCurrentSheet()}
                        disabled={saving}
                        className="flex-1 sm:flex-none !bg-emerald-600 !border-emerald-600 hover:!bg-emerald-700 !h-11 sm:!h-10 !px-5 !text-sm"
                      >
                        <Save className="h-4 w-4" />
                        {saving ? "Saving..." : "Save Page"}
                      </Button>
                    </div>
                  ) : null}
                </div>

                {/* 24-Hour Reset Backups Recovery Bar */}
                {(() => {
                  const pageBackups = backups.filter((b) => b.page_type === activePageMeta.id);
                  if (pageBackups.length === 0 || !canEditActivePage) return null;
                  return (
                    <div className="space-y-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950 print:hidden">
                      <p className="font-bold">24-Hour Reset Backup Available</p>
                      {pageBackups.map((bk) => (
                        <div
                          key={bk.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200/80 bg-white px-2.5 py-1.5"
                        >
                          <div>
                            <span className="font-semibold">{bk.title}</span>
                            <span className="ml-2 text-[11px] text-slate-500">
                              {bk.reset_by_name ? `Reset by ${bk.reset_by_name} • ` : ""}
                              {formatBackupTimeLeft(bk.expires_at)}
                            </span>
                          </div>
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            disabled={restoringId === bk.id}
                            onClick={() => void handleRestoreBackup(bk)}
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            {restoringId === bk.id ? "Restoring..." : "Restore"}
                          </Button>
                        </div>
                      ))}
                    </div>
                  );
                })()}

                {/* Date / Month / Exam Switcher + Student Search */}
                {activePageMeta.id !== "individual_progress" && draftSheet ? (
                  <div className="flex flex-col gap-2.5 border-t border-slate-100 pt-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between print:hidden">
                    <div className="flex flex-wrap items-center gap-2">
                      {activePageMeta.sheetMode === "month" ? (
                        <div className="flex w-full sm:w-auto items-center gap-2">
                          <span className="text-xs font-bold text-slate-700 shrink-0">Month:</span>
                          {(() => {
                            const isHappyCalling = activePageMeta.id === "happy_calling";
                            const baseOptions: string[] = isHappyCalling
                              ? ACADEMIC_MONTH_OPTIONS.flatMap((m) => [`${m}-I`, `${m}-II`])
                              : [...ACADEMIC_MONTH_OPTIONS];
                            const currentVal =
                              draftSheet.month_label ||
                              (isHappyCalling
                                ? `${currentAcademicMonthName()}-I`
                                : currentAcademicMonthName());
                            const options = baseOptions.includes(currentVal)
                              ? baseOptions
                              : [currentVal, ...baseOptions];
                            return (
                              <select
                                aria-label="Select Register Month"
                                value={currentVal}
                                onChange={(e) => {
                                  const mn = e.target.value;
                                  handleSelectSavedOrPresetSheet(mn.toLowerCase(), {
                                    title: mn,
                                    month: mn,
                                  });
                                }}
                                className="h-10 sm:h-8 flex-1 sm:flex-none rounded-lg border border-slate-300 bg-white px-2.5 text-base sm:text-xs font-bold text-slate-900 focus:border-blue-600 focus:outline-none"
                              >
                                {options.map((m) => {
                                  const hasSaved = savedSheetsForActivePage.some(
                                    (s) => s.sheet_key === m.toLowerCase(),
                                  );
                                  return (
                                    <option key={m} value={m}>
                                      {m} {hasSaved ? "✓ (Saved)" : ""}
                                    </option>
                                  );
                                })}
                              </select>
                            );
                          })()}
                        </div>
                      ) : null}

                      {activePageMeta.sheetMode === "date" ? (
                        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
                          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                            <Calendar className="h-4 w-4 shrink-0 text-slate-500" />
                            <span className="text-xs font-bold text-slate-700 shrink-0">Date:</span>
                            {savedSheetsForActivePage.map((sh) => (
                              <button
                                key={sh.sheet_key}
                                type="button"
                                onClick={() => handleSelectSavedOrPresetSheet(sh.sheet_key)}
                                className={`shrink-0 cursor-pointer rounded-lg border px-2.5 py-1.5 sm:py-1 text-xs font-semibold ${
                                  draftSheet.sheet_key === sh.sheet_key
                                    ? "border-blue-600 bg-blue-600 text-white"
                                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-white"
                                }`}
                              >
                                {sh.title}
                              </button>
                            ))}
                            {!savedSheetsForActivePage.some(
                              (s) => s.sheet_key === draftSheet.sheet_key,
                            ) ? (
                              <span className="shrink-0 rounded-lg border border-blue-600 bg-blue-600 px-2.5 py-1.5 sm:py-1 text-xs font-semibold text-white">
                                {draftSheet.title} (New)
                              </span>
                            ) : null}
                          </div>
                          {canEdit ? (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="date"
                                value={newDateInput}
                                onChange={(e) => setNewDateInput(e.target.value)}
                                className="h-10 sm:h-8 flex-1 sm:flex-none rounded-lg border border-slate-200 px-2.5 text-base sm:text-xs"
                              />
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                className="!h-10 sm:!h-8"
                                onClick={() => {
                                  if (!newDateInput) return;
                                  handleSelectSavedOrPresetSheet(newDateInput, {
                                    title: newDateInput,
                                    date: newDateInput,
                                  });
                                }}
                              >
                                <Plus className="h-3.5 w-3.5" />
                                Open Date
                              </Button>
                            </div>
                          ) : null}
                        </div>
                      ) : null}

                      {activePageMeta.sheetMode === "exam" ? (
                        <div className="flex w-full items-center gap-1.5 overflow-x-auto pb-0.5 sm:w-auto">
                          <span className="text-xs font-bold text-slate-700 shrink-0">Exam:</span>
                          {getExamPresetsForPage(activePageMeta.id).map((pr) => {
                            const isSaved = savedSheetsForActivePage.some(
                              (s) => s.sheet_key === pr.key,
                            );
                            return (
                              <button
                                key={pr.key}
                                type="button"
                                onClick={() =>
                                  handleSelectSavedOrPresetSheet(pr.key, {
                                    title: pr.title,
                                    layout: pr.layout,
                                  })
                                }
                                className={`shrink-0 cursor-pointer rounded-lg border px-2.5 py-1.5 sm:py-1 text-xs font-semibold ${
                                  draftSheet.sheet_key === pr.key
                                    ? "border-blue-600 bg-blue-600 text-white"
                                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-white"
                                }`}
                              >
                                {pr.title} {isSaved ? "✓" : ""}
                              </button>
                            );
                          })}
                        </div>
                      ) : null}

                      {activePageMeta.sheetMode === "custom" ? (
                        <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
                          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                            <span className="text-xs font-bold text-slate-700 shrink-0">Sheet:</span>
                            {READING_PRESETS.map((pr) => (
                              <button
                                key={pr.key}
                                type="button"
                                onClick={() =>
                                  handleSelectSavedOrPresetSheet(pr.key, { title: pr.title })
                                }
                                className={`shrink-0 cursor-pointer rounded-lg border px-2.5 py-1.5 sm:py-1 text-xs font-semibold ${
                                  draftSheet.sheet_key === pr.key
                                    ? "border-blue-600 bg-blue-600 text-white"
                                    : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-white"
                                }`}
                              >
                                {pr.title}
                              </button>
                            ))}
                            {savedSheetsForActivePage
                              .filter((s) => !READING_PRESETS.some((p) => p.key === s.sheet_key))
                              .map((sh) => (
                                <button
                                  key={sh.sheet_key}
                                  type="button"
                                  onClick={() => handleSelectSavedOrPresetSheet(sh.sheet_key)}
                                  className={`shrink-0 cursor-pointer rounded-lg border px-2.5 py-1.5 sm:py-1 text-xs font-semibold ${
                                    draftSheet.sheet_key === sh.sheet_key
                                      ? "border-blue-600 bg-blue-600 text-white"
                                      : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-white"
                                  }`}
                                >
                                  {sh.title}
                                </button>
                              ))}
                          </div>
                          {canEdit ? (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={newCustomTitle}
                                onChange={(e) => setNewCustomTitle(e.target.value)}
                                placeholder="New sheet title..."
                                className="h-10 sm:h-8 flex-1 sm:w-36 rounded-lg border border-slate-200 px-2.5 text-base sm:text-xs"
                              />
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                className="!h-10 sm:!h-8"
                                onClick={() => {
                                  const t = newCustomTitle.trim();
                                  if (!t) return;
                                  const k = t.toLowerCase().replace(/[^a-z0-9]+/g, "-");
                                  handleSelectSavedOrPresetSheet(k, { title: t });
                                  setNewCustomTitle("");
                                }}
                              >
                                <Plus className="h-3.5 w-3.5" />
                                Add
                              </Button>
                            </div>
                          ) : null}
                        </div>
                      ) : null}
                    </div>

                    {/* Quick Student Search */}
                    <div className="relative w-full sm:w-56">
                      <Search className="pointer-events-none absolute left-3 top-3 sm:left-2.5 sm:top-2 h-4 w-4 text-slate-400" />
                      <input
                        type="text"
                        value={studentSearch}
                        onChange={(e) => setStudentSearch(e.target.value)}
                        placeholder="Search student name..."
                        className="h-10 sm:h-8 w-full rounded-lg border border-slate-200 bg-slate-50/70 pl-9 sm:pl-8 pr-2.5 text-base sm:text-xs text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none"
                      />
                    </div>
                  </div>
                ) : null}
              </Card>

              {/* Active Register Page Body */}
              {activePageMeta.id === "individual_progress" ? (
                <IndividualProgressPage
                  sectionId={workspace.section.section_id}
                  roster={workspace.roster}
                  canEdit={canEdit}
                  notesSummary={workspace.progress_notes_summary}
                  onNotesChanged={() => {
                    void loadWorkspace(workspace.section.section_id);
                    void loadSections();
                  }}
                />
              ) : draftSheet && draftSheet.page_type === activePageMeta.id ? (
                <React.Fragment
                  key={`${workspace.section.section_id}-${activePageMeta.id}-${draftSheet.sheet_key}`}
                >
                  {activePageMeta.id === "student_profile" ? (
                    <StudentProfileSheetEditor
                      roster={filteredRoster}
                      entries={
                        draftSheet.entries_json as Record<
                          string,
                          Partial<RegisterStudentProfileFields>
                        >
                      }
                    />
                  ) : null}

                  {(activePageMeta.id === "bookset" ||
                    activePageMeta.id === "bag_checking" ||
                    activePageMeta.id === "work_discipline") ? (
                    <ChecklistSheetEditor
                      mode={activePageMeta.id}
                      roster={filteredRoster}
                      columns={draftSheet.columns_json as Array<{ id: string; label: string }>}
                      entries={draftSheet.entries_json as Record<string, ChecklistRowData>}
                      canEdit={canEdit}
                      onChangeColumns={(cols) => {
                        setDraftSheet({ ...draftSheet, columns_json: cols });
                        setIsDirty(true);
                      }}
                      onChangeEntries={(next) => {
                        setDraftSheet({ ...draftSheet, entries_json: next });
                        setIsDirty(true);
                      }}
                    />
                  ) : null}

                  {activePageMeta.id === "notebook_checking" ? (
                    <NotebookCheckingSheetEditor
                      roster={filteredRoster}
                      subjects={draftSheet.columns_json as string[]}
                      entries={draftSheet.entries_json as Record<string, NotebookCheckRowData>}
                      canEdit={canEdit}
                      onChangeSubjects={(subs) => {
                        setDraftSheet({ ...draftSheet, columns_json: subs });
                        setIsDirty(true);
                      }}
                      onChangeEntries={(next) => {
                        setDraftSheet({ ...draftSheet, entries_json: next });
                        setIsDirty(true);
                      }}
                    />
                  ) : null}

                  {(activePageMeta.id === "reading_assessment" ||
                    activePageMeta.id === "lesson_summary" ||
                    activePageMeta.id === "foundation_assessment") ? (
                    <MarksAssessmentSheetEditor
                      showDatePerColumn={activePageMeta.id === "lesson_summary"}
                      lockMaxMarks={activePageMeta.id === "reading_assessment"}
                      fixedMaxMarks={activePageMeta.id === "reading_assessment" ? 100 : undefined}
                      roster={filteredRoster}
                      columns={draftSheet.columns_json as MarksColumnDef[]}
                      entries={
                        draftSheet.entries_json as Record<string, { marks?: Record<string, string> }>
                      }
                      canEdit={canEdit}
                      onChangeColumns={(cols) => {
                        setDraftSheet({ ...draftSheet, columns_json: cols });
                        setIsDirty(true);
                      }}
                      onChangeEntries={(next) => {
                        setDraftSheet({ ...draftSheet, entries_json: next });
                        setIsDirty(true);
                      }}
                    />
                  ) : null}

                  {(activePageMeta.id === "exam_results" ||
                    activePageMeta.id === "exam_results_term2") ? (
                    <ExamResultsSheetEditor
                      roster={filteredRoster}
                      columns={draftSheet.columns_json as MarksColumnDef[]}
                      entries={
                        draftSheet.entries_json as Record<
                          string,
                          {
                            marks?: Record<string, string>;
                            sa_marks?: Record<string, { written?: string; oral?: string }>;
                            extra?: Record<string, string>;
                          }
                        >
                      }
                      meta={draftSheet.meta_json}
                      erpSnapshots={workspace.erp_exam_snapshots}
                      canEdit={canEdit}
                      onChangeColumns={(cols) => {
                        setDraftSheet({ ...draftSheet, columns_json: cols });
                        setIsDirty(true);
                      }}
                      onChangeEntries={(next) => {
                        setDraftSheet({ ...draftSheet, entries_json: next });
                        setIsDirty(true);
                      }}
                      onChangeMeta={(nextMeta) => {
                        setDraftSheet({ ...draftSheet, meta_json: nextMeta });
                        setIsDirty(true);
                      }}
                    />
                  ) : null}

                  {activePageMeta.id === "ldp_performance" ? (
                    <LdpPerformanceSheetEditor
                      roster={filteredRoster}
                      entries={
                        draftSheet.entries_json as Record<
                          string,
                          { cells?: Record<string, "" | "yes" | "no" | "pending" | "half"> }
                        >
                      }
                      canEdit={canEdit}
                      onChangeEntries={(next) => {
                        setDraftSheet({ ...draftSheet, entries_json: next });
                        setIsDirty(true);
                      }}
                    />
                  ) : null}

                  {activePageMeta.id === "happy_calling" ? (
                    <HappyCallingSheetEditor
                      roster={filteredRoster}
                      entries={
                        draftSheet.entries_json as Record<
                          string,
                          { remark?: string; call_date?: string }
                        >
                      }
                      canEdit={canEdit}
                      onChangeEntries={(next) => {
                        setDraftSheet({ ...draftSheet, entries_json: next });
                        setIsDirty(true);
                      }}
                    />
                  ) : null}

                  {activePageMeta.id === "monthly_attendance" ? (
                    <MonthlyAttendanceSheetEditor
                      roster={filteredRoster}
                      erpAttendance={workspace.erp_monthly_attendance}
                      entries={draftSheet.entries_json as Record<string, Record<string, string>>}
                      meta={draftSheet.meta_json}
                      canEdit={canEdit}
                      onChangeEntries={(next) => {
                        setDraftSheet({ ...draftSheet, entries_json: next });
                        setIsDirty(true);
                      }}
                      onChangeMeta={(nextMeta) => {
                        setDraftSheet({ ...draftSheet, meta_json: nextMeta });
                        setIsDirty(true);
                      }}
                    />
                  ) : null}

                  {activePageMeta.id === "ptm_record" ? (
                    <PtmRecordSheetEditor
                      roster={filteredRoster}
                      entries={draftSheet.entries_json as Record<string, PtmRowData>}
                      canEdit={canEdit}
                      onChangeEntries={(next) => {
                        setDraftSheet({ ...draftSheet, entries_json: next });
                        setIsDirty(true);
                      }}
                    />
                  ) : null}
                </React.Fragment>
              ) : null}

              {/* Bottom Save Bar (+ Flip-Page Bar) */}
              {(!isStandalone ||
                (activePageMeta.id !== "individual_progress" &&
                  canEditActivePage &&
                  draftSheet)) ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-3 print:hidden">
                  <div>
                    {!isStandalone && prevPage ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => handleSelectPage(prevPage.id)}
                      >
                        <ArrowLeft className="h-3.5 w-3.5" />
                        Prev: {prevPage.indexNo}. {prevPage.shortTitle}
                      </Button>
                    ) : (
                      <span className="text-xs text-slate-500">
                        {workspace.section.label} • {workspace.roster.length} students
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {activePageMeta.id !== "individual_progress" &&
                    canEditActivePage &&
                    draftSheet ? (
                      <Button
                        type="button"
                        onClick={() => void handleSaveCurrentSheet()}
                        disabled={saving}
                        className="!bg-emerald-600 !border-emerald-600 hover:!bg-emerald-700"
                      >
                        <Check className="h-4 w-4" />
                        {saving ? "Saving..." : `Save ${activePageMeta.shortTitle}`}
                      </Button>
                    ) : null}

                    {!isStandalone && nextPage ? (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => handleSelectPage(nextPage.id)}
                      >
                        Next: {nextPage.indexNo}. {nextPage.shortTitle}
                        <ArrowRight className="h-3.5 w-3.5" />
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          </div>

          {/* FLOATING STICKY BOTTOM SAVE BAR ON MOBILE WHEN UNSAVED CHANGES EXIST */}
          {isDirty &&
          canEditActivePage &&
          activePageMeta.id !== "individual_progress" &&
          draftSheet ? (
            <div className="fixed inset-x-0 bottom-0 z-30 border-t border-emerald-300 bg-white/95 p-3 shadow-[0_-4px_16px_rgba(15,23,42,0.12)] backdrop-blur md:hidden print:hidden">
              <div className="mx-auto flex max-w-lg items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-xs font-extrabold text-slate-900">
                    Unsaved changes on {activePageMeta.shortTitle}
                  </p>
                  <p className="text-[11px] text-slate-500">Tap Save so your work is not lost</p>
                </div>
                <Button
                  type="button"
                  onClick={() => void handleSaveCurrentSheet()}
                  disabled={saving}
                  className="shrink-0 !h-11 !px-5 !text-sm !bg-emerald-600 !border-emerald-600 hover:!bg-emerald-700"
                >
                  <Save className="h-4 w-4" />
                  {saving ? "Saving..." : "Save Now"}
                </Button>
              </div>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
