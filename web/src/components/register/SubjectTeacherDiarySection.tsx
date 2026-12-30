"use client";

import { useSchoolBranding } from "@/lib/school-branding";
import {
  ArrowLeft,
  ArrowRight,
  BookOpenCheck,
  Check,
  ListOrdered,
  Lock,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Users,
} from "lucide-react";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card } from "@/components/ui/primitives";
import {
  evaluateSplitMarks,
  getGeneralMinutesOfMeeting,
  getSubjectDiaryWorkspace,
  isAbsentMark,
  listSubjectDiaryAllocations,
  saveGeneralMinutesOfMeeting,
  saveSubjectDiarySheet,
  SUBJECT_DIARY_INDEX_PAGES,
  type SubjectDiaryAllocationSummary,
  type SubjectDiaryPageId,
  type SubjectDiarySheetRecord,
  type SubjectDiaryWorkspaceResponse,
} from "@/lib/subject-diary-api";

const WEEK_DAYS = [
  { key: "1", label: "Monday" },
  { key: "2", label: "Tuesday" },
  { key: "3", label: "Wednesday" },
  { key: "4", label: "Thursday" },
  { key: "5", label: "Friday" },
  { key: "6", label: "Saturday" },
] as const;

const PERIOD_ROMANS = ["I", "II", "III", "IV", "V", "VI", "VII"] as const;

const SYLLABUS_MONTH_PAIRS: Array<[string, string]> = [
  ["April", "May"],
  ["July", "August"],
  ["September", "October"],
  ["November", "December"],
  ["January", "February"],
];

const RESULT_COLUMNS = [
  { key: "ut1", label: "UT-I", defaultMax: "40" },
  { key: "ut2", label: "UT-II", defaultMax: "30" },
  { key: "term1", label: "TERM-I", defaultMax: "60+20" },
  { key: "ut3", label: "UT-III", defaultMax: "40" },
  { key: "ut4", label: "UT-IV", defaultMax: "30" },
  { key: "term2", label: "TERM-II", defaultMax: "60+20" },
] as const;

interface NbColumnDef {
  id: string;
  chapter: string;
  month: string;
}

interface TestColumnDef {
  id: string;
  chapter: string;
  date: string;
  max_marks: string;
}

interface MeetingMinuteEntry {
  id: string;
  date: string;
  agenda: string;
  chaired_by: string;
  minutes: string;
  signature: string;
  created_at?: string;
  created_by?: string;
  last_edited_at?: string;
  last_edited_by?: string;
  revisions?: MeetingRevision[];
}

interface MeetingRevision {
  saved_at?: string | null;
  saved_by?: string;
  date: string;
  agenda: string;
  chaired_by: string;
  minutes: string;
}

function formatStamp(iso?: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("en-IN");
}

function MeetingHistory({ m }: { m: MeetingMinuteEntry }) {
  const revs = m.revisions ?? [];
  if (!m.created_at && revs.length === 0) return null;
  return (
    <details className="rounded-md border border-slate-200 bg-slate-50/60 px-3 py-2 text-[11px] text-slate-600 print:hidden">
      <summary className="cursor-pointer font-semibold text-slate-700">
        Record history — added {formatStamp(m.created_at)} by {m.created_by || "Administrator"}
        {revs.length > 0 ? ` • ${revs.length} earlier version${revs.length > 1 ? "s" : ""}` : ""}
      </summary>
      <div className="mt-2 space-y-2">
        {m.last_edited_at ? (
          <p>
            Last edited {formatStamp(m.last_edited_at)} by {m.last_edited_by || "Administrator"}
          </p>
        ) : null}
        {[...revs].reverse().map((r, i) => (
          <div key={`${r.saved_at ?? "v"}-${i}`} className="rounded border border-slate-200 bg-white p-2">
            <p className="font-semibold text-slate-700">
              Earlier version — saved {formatStamp(r.saved_at)}
              {r.saved_by ? ` by ${r.saved_by}` : ""}
            </p>
            <p className="mt-0.5 font-medium text-slate-800">{r.agenda || "—"}</p>
            <p className="whitespace-pre-wrap">{r.minutes || "—"}</p>
          </div>
        ))}
      </div>
    </details>
  );
}

const CHECK_CYCLE = ["", "✓", "—", "✗", "Ab"] as const;

function nextCheckSymbol(cur: string | undefined): string {
  const clean = (cur || "").trim();
  const idx = CHECK_CYCLE.indexOf(clean as (typeof CHECK_CYCLE)[number]);
  return CHECK_CYCLE[(idx + 1) % CHECK_CYCLE.length];
}

function buildDefaultDraftForPage(
  pageId: SubjectDiaryPageId,
  ws: SubjectDiaryWorkspaceResponse,
): SubjectDiarySheetRecord {
  const existing = ws.sheets_by_page[pageId];
  if (existing) {
    return {
      ...existing,
      columns_json: JSON.parse(JSON.stringify(existing.columns_json ?? [])),
      entries_json: JSON.parse(JSON.stringify(existing.entries_json ?? {})),
      meta_json: JSON.parse(JSON.stringify(existing.meta_json ?? {})),
    };
  }

  const alloc = ws.allocation;
  switch (pageId) {
    case "timetable":
      return {
        page_type: pageId,
        sheet_key: "default",
        title: "Time Table",
        columns_json: [...PERIOD_ROMANS],
        entries_json: {
          grid1: {},
          grid2: {},
        },
        meta_json: {
          grid1_label: alloc.section_label,
          grid2_label: `${alloc.teacher_name} — Teaching Schedule`,
        },
      };
    case "class_wise_syllabus":
      return {
        page_type: pageId,
        sheet_key: "default",
        title: "Class Wise Syllabus",
        columns_json: [],
        entries_json: {},
        meta_json: {
          term1_verified_note: "",
          term2_verified_note: "",
        },
      };
    case "notebook_book_term1":
    case "notebook_book_term2": {
      const startCh = pageId === "notebook_book_term1" ? 1 : 11;
      const cols: NbColumnDef[] = Array.from({ length: 6 }, (_, i) => ({
        id: `ch_${startCh + i}`,
        chapter: `Ch-${startCh + i}`,
        month: "",
      }));
      return {
        page_type: pageId,
        sheet_key: "default",
        title:
          pageId === "notebook_book_term1"
            ? "Notebook & Book Checking Record ( Term-I )"
            : "Notebook & Book Checking Record ( Term-II )",
        columns_json: cols,
        entries_json: {},
        meta_json: {},
      };
    }
    case "class_test_term1":
    case "class_test_term2": {
      const startCh = pageId === "class_test_term1" ? 1 : 11;
      const defaultMax = pageId === "class_test_term1" ? "15" : "20";
      const cols: TestColumnDef[] = Array.from({ length: 6 }, (_, i) => ({
        id: `test_${startCh + i}`,
        chapter: `Ch-${startCh + i}`,
        date: "",
        max_marks: defaultMax,
      }));
      return {
        page_type: pageId,
        sheet_key: "default",
        title:
          pageId === "class_test_term1"
            ? "Class Test Record ( Term-I )"
            : "Class Test Record ( Term-II )",
        columns_json: cols,
        entries_json: {},
        meta_json: {},
      };
    }
    case "result":
      return {
        page_type: pageId,
        sheet_key: "default",
        title: "Result",
        columns_json: RESULT_COLUMNS.map((c) => c.key),
        entries_json: {},
        meta_json: {
          max_marks: Object.fromEntries(RESULT_COLUMNS.map((c) => [c.key, c.defaultMax])),
        },
      };
    case "minutes_of_meeting":
      return {
        page_type: pageId,
        sheet_key: "default",
        title: "General Staff Minutes of Meeting",
        columns_json: [],
        entries_json: {
          meetings: [
            {
              id: "m_1",
              date: new Date().toISOString().slice(0, 10),
              agenda: "",
              chaired_by: "Principal / School Administration",
              minutes: "",
              signature: "School Administration",
            },
          ],
        },
        meta_json: { scope: "school_wide" },
      };
  }
}

function buildDefaultGeneralMinutesDraft(
  existing: SubjectDiarySheetRecord | null | undefined,
): SubjectDiarySheetRecord {
  if (existing) {
    return JSON.parse(JSON.stringify(existing)) as SubjectDiarySheetRecord;
  }
  return {
    page_type: "minutes_of_meeting",
    sheet_key: "default",
    title: "General Staff Minutes of Meeting",
    columns_json: [],
    entries_json: {
      meetings: [
        {
          id: "m_1",
          date: new Date().toISOString().slice(0, 10),
          agenda: "",
          chaired_by: "Principal / School Administration",
          minutes: "",
          signature: "School Administration",
        },
      ],
    },
    meta_json: { scope: "school_wide" },
  };
}

export function SubjectTeacherDiarySection() {
  const { name: schoolDisplayName } = useSchoolBranding();
  const [allocations, setAllocations] = useState<SubjectDiaryAllocationSummary[]>([]);
  const [isInspector, setIsInspector] = useState(false);
  const [canEditMeetingsGlobal, setCanEditMeetingsGlobal] = useState(false);
  const [generalMinutesSheet, setGeneralMinutesSheet] = useState<SubjectDiarySheetRecord | null>(
    null,
  );
  const [sessionName, setSessionName] = useState("");
  const [minutesArchive, setMinutesArchive] = useState<
    Array<{ session_id: string; session_name: string; meetings: MeetingMinuteEntry[] }>
  >([]);
  const [selectedCsId, setSelectedCsId] = useState<string>("");
  const [workspace, setWorkspace] = useState<SubjectDiaryWorkspaceResponse | null>(null);

  const [activeView, setActiveView] = useState<"index" | SubjectDiaryPageId>("index");
  const [draft, setDraft] = useState<SubjectDiarySheetRecord | null>(null);
  const [dirty, setDirty] = useState(false);

  const [loadingList, setLoadingList] = useState(true);
  const [loadingWs, setLoadingWs] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [allocClassFilter, setAllocClassFilter] = useState("all");
  const [allocSearch, setAllocSearch] = useState("");
  const [studentSearch, setStudentSearch] = useState("");
  const [syllabusTerm, setSyllabusTerm] = useState<1 | 2>(1);

  const loadAllocations = useCallback(async () => {
    setLoadingList(true);
    setError(null);
    try {
      const res = await listSubjectDiaryAllocations();
      setAllocations(res.allocations);
      setIsInspector(res.is_inspector);
      setCanEditMeetingsGlobal(Boolean(res.can_edit_meetings));
      setGeneralMinutesSheet(res.general_minutes_sheet ?? null);
      setSessionName(res.active_session.name);
      if (res.allocations.length > 0) {
        setSelectedCsId((prev) =>
          res.allocations.some((a) => a.class_subject_id === prev)
            ? prev
            : res.allocations[0].class_subject_id,
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Subject Teacher Diaries.");
    } finally {
      setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    void loadAllocations();
  }, [loadAllocations]);

  useEffect(() => {
    if (activeView !== "minutes_of_meeting") return;
    let cancelled = false;
    getGeneralMinutesOfMeeting()
      .then((res) => {
        if (!cancelled) setMinutesArchive((res.archive ?? []) as unknown as typeof minutesArchive);
      })
      .catch(() => {
        if (!cancelled) setMinutesArchive([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeView]);

  const loadWorkspace = useCallback(async (csId: string) => {
    if (!csId) return;
    setLoadingWs(true);
    setError(null);
    try {
      const ws = await getSubjectDiaryWorkspace(csId);
      setWorkspace(ws);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Subject Diary workspace.");
    } finally {
      setLoadingWs(false);
    }
  }, []);

  useEffect(() => {
    if (selectedCsId) {
      void loadWorkspace(selectedCsId);
    }
  }, [selectedCsId, loadWorkspace]);

  // Rebuild draft whenever activeView or workspace changes
  useEffect(() => {
    if (activeView === "index") {
      setDraft(null);
      setDirty(false);
      return;
    }
    if (activeView === "minutes_of_meeting") {
      const srcSheet = workspace?.sheets_by_page.minutes_of_meeting ?? generalMinutesSheet;
      setDraft(buildDefaultGeneralMinutesDraft(srcSheet));
      setDirty(false);
      return;
    }
    if (!workspace) {
      setDraft(null);
      setDirty(false);
      return;
    }
    const built = buildDefaultDraftForPage(activeView, workspace);
    if (activeView === "result" && workspace.erp_autofill.assessments.length > 0) {
      setDraft(mergeAssessmentsIntoResultDraft(built, workspace.erp_autofill.assessments, true));
    } else if (
      activeView === "notebook_book_term1" ||
      activeView === "notebook_book_term2"
    ) {
      const term = activeView === "notebook_book_term1" ? 1 : 2;
      const sylSheet = workspace.sheets_by_page.class_wise_syllabus;
      const months =
        term === 1
          ? ["April", "May", "July", "August", "September"]
          : ["October", "November", "December", "January", "February", "March"];
      const extracted: NbColumnDef[] = [];
      for (const m of months) {
        const raw = String(
          (sylSheet?.entries_json as Record<string, unknown> | undefined)?.[m] ?? "",
        );
        for (const line of raw.split("\n").map((l) => l.trim()).filter(Boolean)) {
          extracted.push({
            id: `ch_${term}_${extracted.length + 1}`,
            chapter: line,
            month: m.slice(0, 3),
          });
        }
      }
      const sourceCols: NbColumnDef[] =
        extracted.length > 0
          ? extracted
          : workspace.erp_autofill.syllabus_chapters
              .filter((c) => c.semester === term)
              .map((c, idx) => ({
                id: `ch_${term}_${idx + 1}_${c.chapter_number}`,
                chapter: c.title || c.unit_code || `Ch-${c.chapter_number}`,
                month: "",
              }));
      if (sourceCols.length > 0) {
        const existingCols = (built.columns_json as NbColumnDef[]) ?? [];
        const isOnlyPlaceholders = existingCols.every((c) =>
          /^ch-\d+$/i.test((c.chapter ?? "").trim()),
        );
        if (existingCols.length === 0 || isOnlyPlaceholders) {
          setDraft({ ...built, columns_json: sourceCols });
        } else {
          setDraft(built);
        }
      } else {
        setDraft(built);
      }
    } else {
      setDraft(built);
    }
    setDirty(false);
  }, [workspace, activeView, generalMinutesSheet]);

  const canEdit = Boolean(workspace?.allocation.can_edit);
  const canEditMeetings = Boolean(
    workspace?.allocation.can_edit_meetings ?? canEditMeetingsGlobal,
  );
  const isMeetingsView = activeView === "minutes_of_meeting";
  const canEditActivePage = isMeetingsView ? canEditMeetings : canEdit;

  const filteredAllocations = useMemo(() => {
    const q = allocSearch.trim().toLowerCase();
    return allocations.filter((a) => {
      if (allocClassFilter !== "all" && a.class_name !== allocClassFilter) return false;
      if (!q) return true;
      return (
        a.section_label.toLowerCase().includes(q) ||
        a.subject_name.toLowerCase().includes(q) ||
        a.teacher_name.toLowerCase().includes(q)
      );
    });
  }, [allocations, allocClassFilter, allocSearch]);

  const allocClassOptions = useMemo(
    () => Array.from(new Set(allocations.map((a) => a.class_name))),
    [allocations],
  );

  const filteredStudents = useMemo(() => {
    const list = workspace?.students ?? [];
    const q = studentSearch.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (st) =>
        st.display_name.toLowerCase().includes(q) ||
        st.admission_no.toLowerCase().includes(q) ||
        st.father_name.toLowerCase().includes(q),
    );
  }, [workspace?.students, studentSearch]);

  const currentPageMeta = useMemo(
    () => SUBJECT_DIARY_INDEX_PAGES.find((p) => p.id === activeView) ?? null,
    [activeView],
  );

  async function handleSaveCurrentPage() {
    if (!draft || activeView === "index") return;
    if (activeView !== "minutes_of_meeting" && !workspace) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      if (activeView === "minutes_of_meeting") {
        const saved = await saveGeneralMinutesOfMeeting({
          title: draft.title || "General Staff Minutes of Meeting",
          columns_json: draft.columns_json,
          entries_json: draft.entries_json,
          meta_json: { ...draft.meta_json, scope: "school_wide" },
        });
        setGeneralMinutesSheet(saved);
        setWorkspace((prev) =>
          prev
            ? {
                ...prev,
                sheets_by_page: {
                  ...prev.sheets_by_page,
                  minutes_of_meeting: saved,
                },
              }
            : prev,
        );
        setDirty(false);
        setNotice(
          "Saved General Staff Minutes of Meeting. All teachers can now view the updated discussion points.",
        );
        void loadAllocations();
      } else if (workspace) {
        const saved = await saveSubjectDiarySheet(
          workspace.allocation.class_subject_id,
          activeView,
          draft.sheet_key || "default",
          {
            title: draft.title,
            columns_json: draft.columns_json,
            entries_json: draft.entries_json,
            meta_json: draft.meta_json,
          },
        );
        setWorkspace((prev) =>
          prev
            ? {
                ...prev,
                sheets_by_page: {
                  ...prev.sheets_by_page,
                  [activeView]: saved,
                },
              }
            : prev,
        );
        setDirty(false);
        setNotice(`Saved "${currentPageMeta?.title ?? activeView}" in Subject Teacher Diary.`);
        void loadAllocations();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save Subject Teacher Diary page.");
    } finally {
      setSaving(false);
    }
  }

  function stepPage(delta: -1 | 1) {
    if (activeView === "index") {
      setActiveView(SUBJECT_DIARY_INDEX_PAGES[0].id);
      return;
    }
    const idx = SUBJECT_DIARY_INDEX_PAGES.findIndex((p) => p.id === activeView);
    const nextIdx = idx + delta;
    if (nextIdx < 0) {
      setActiveView("index");
    } else if (nextIdx < SUBJECT_DIARY_INDEX_PAGES.length) {
      setActiveView(SUBJECT_DIARY_INDEX_PAGES[nextIdx].id);
    }
  }

  // --- Auto-fill helpers from ERP data ---
  function handleAutofillTimetableFromErp() {
    if (!workspace || !draft) return;
    const secTt = workspace.erp_autofill.section_timetable_by_day;
    const tchTt = workspace.erp_autofill.teacher_timetable_by_day;
    const g1: Record<string, Record<string, string>> = {};
    const g2: Record<string, Record<string, string>> = {};
    for (const d of WEEK_DAYS) {
      g1[d.key] = {};
      g2[d.key] = {};
      const sArr = secTt[d.key] ?? [];
      const tArr = tchTt[d.key] ?? [];
      PERIOD_ROMANS.forEach((rom, idx) => {
        if (sArr[idx]) g1[d.key][rom] = sArr[idx];
        if (tArr[idx]) g2[d.key][rom] = tArr[idx];
      });
    }
    setDraft({
      ...draft,
      entries_json: { grid1: g1, grid2: g2 },
    });
    setDirty(true);
    setNotice("Loaded available timetable slots from ERP Timetable. Review and click Save.");
  }

  async function handleSyllabusTermApproval(
    term: 1 | 2,
    nextStatus: "pending" | "approved" | "draft",
  ) {
    if (!workspace || !draft) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    const prefix = term === 1 ? "term1" : "term2";
    const nowIso = new Date().toISOString();
    const nextMeta: Record<string, unknown> = {
      ...draft.meta_json,
      [`${prefix}_approval_status`]: nextStatus,
    };
    if (nextStatus === "pending") {
      nextMeta[`${prefix}_submitted_at`] = nowIso;
    } else if (nextStatus === "approved") {
      nextMeta[`${prefix}_approved_at`] = nowIso;
    }
    try {
      const saved = await saveSubjectDiarySheet(
        workspace.allocation.class_subject_id,
        "class_wise_syllabus",
        draft.sheet_key || "default",
        {
          title: draft.title,
          columns_json: draft.columns_json,
          entries_json: draft.entries_json,
          meta_json: nextMeta,
        },
      );
      setDraft(saved);
      setWorkspace((prev) =>
        prev
          ? {
              ...prev,
              sheets_by_page: { ...prev.sheets_by_page, class_wise_syllabus: saved },
            }
          : prev,
      );
      setDirty(false);
      setNotice(
        nextStatus === "approved"
          ? `Term-${term === 1 ? "I" : "II"} Class Wise Syllabus approved & permanently locked.`
          : nextStatus === "pending"
            ? `Term-${term === 1 ? "I" : "II"} Class Wise Syllabus sent to Admin for approval.`
            : `Term-${term === 1 ? "I" : "II"} sent back to draft for editing.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update syllabus approval.");
    } finally {
      setSaving(false);
    }
  }

  function handleAutofillSyllabusFromErp() {
    if (!workspace || !draft) return;
    const chs = workspace.erp_autofill.syllabus_chapters;
    if (chs.length === 0) {
      setError("No ERP Syllabus chapters configured yet for this Class & Subject.");
      return;
    }
    const sem1 = chs.filter((c) => c.semester === 1);
    const sem2 = chs.filter((c) => c.semester === 2);
    const term1Months = ["April", "May", "July", "August", "September"];
    const term2Months = ["October", "November", "December", "January", "February"];
    const nextEntries: Record<string, string> = {
      ...(draft.entries_json as Record<string, string>),
    };

    const distribute = (list: typeof chs, months: string[]) => {
      if (list.length === 0) return;
      const buckets: Record<string, string[]> = Object.fromEntries(months.map((m) => [m, []]));
      list.forEach((c, idx) => {
        const mIdx = Math.min(months.length - 1, Math.floor((idx * months.length) / list.length));
        buckets[months[mIdx]].push(`${c.unit_code} - ${c.title}`);
      });
      for (const m of months) {
        if (buckets[m].length > 0) {
          nextEntries[m] = buckets[m].join("\n");
        }
      }
    };

    distribute(sem1, term1Months);
    distribute(sem2, term2Months);
    setDraft({ ...draft, entries_json: nextEntries });
    setDirty(true);
    setNotice(`Imported ${chs.length} chapter(s) from ERP Syllabus across monthly boxes.`);
  }

  function handleImportChaptersIntoNbColumns(term: 1 | 2) {
    if (!workspace || !draft) return;
    // Prefer exact chapter titles from saved Class Wise Syllabus; fallback to ERP Syllabus!
    const sylSheet = workspace.sheets_by_page.class_wise_syllabus;
    const months =
      term === 1
        ? ["April", "May", "July", "August", "September"]
        : ["October", "November", "December", "January", "February", "March"];
    const extracted: NbColumnDef[] = [];
    for (const m of months) {
      const raw = String((sylSheet?.entries_json as Record<string, unknown> | undefined)?.[m] ?? "");
      for (const line of raw.split("\n").map((l) => l.trim()).filter(Boolean)) {
        extracted.push({
          id: `ch_${term}_${extracted.length + 1}`,
          chapter: line,
          month: m.slice(0, 4),
        });
      }
    }
    let cols: NbColumnDef[] = extracted;
    if (cols.length === 0) {
      const erpSem = workspace.erp_autofill.syllabus_chapters.filter((c) => c.semester === term);
      cols = erpSem.map((c, idx) => ({
        id: `ch_${term}_${idx + 1}_${c.chapter_number}`,
        chapter: c.title || c.unit_code || `Ch-${c.chapter_number}`,
        month: "",
      }));
    }
    if (cols.length === 0) {
      setError("Add chapters in Class Wise Syllabus (Page 2) or ERP Syllabus first.");
      return;
    }
    setDraft({ ...draft, columns_json: cols });
    setDirty(true);
    setNotice(`Loaded ${cols.length} locked chapter title(s) from Class Wise Syllabus.`);
  }

  function matchAssessmentToResultKey(name: string): string | null {
    const low = name.toLowerCase();
    if (
      low.includes("ut-4") ||
      low.includes("ut 4") ||
      low.includes("ut-iv") ||
      low.includes("ut iv") ||
      low.includes("unit test 4")
    ) {
      return "ut4";
    }
    if (
      low.includes("ut-3") ||
      low.includes("ut 3") ||
      low.includes("ut-iii") ||
      low.includes("ut iii") ||
      low.includes("unit test 3")
    ) {
      return "ut3";
    }
    if (
      low.includes("ut-2") ||
      low.includes("ut 2") ||
      low.includes("ut-ii") ||
      low.includes("ut ii") ||
      low.includes("unit test 2")
    ) {
      return "ut2";
    }
    if (
      low.includes("ut-1") ||
      low.includes("ut 1") ||
      low.includes("ut-i") ||
      low.includes("ut i") ||
      low.includes("unit test 1")
    ) {
      return "ut1";
    }
    if (
      low.includes("term 2") ||
      low.includes("term-2") ||
      low.includes("term-ii") ||
      low.includes("2nd sem") ||
      low.includes("annual") ||
      low.includes("sa-2") ||
      low.includes("sa-ii")
    ) {
      return "term2";
    }
    if (
      low.includes("term 1") ||
      low.includes("term-1") ||
      low.includes("term-i") ||
      low.includes("1st sem") ||
      low.includes("midterm") ||
      low.includes("sa-1") ||
      low.includes("sa-i")
    ) {
      return "term1";
    }
    return null;
  }

  function mergeAssessmentsIntoResultDraft(
    baseDraft: SubjectDiarySheetRecord,
    list: SubjectDiaryWorkspaceResponse["erp_autofill"]["assessments"],
    onlyEmpty: boolean,
  ): SubjectDiarySheetRecord {
    const nextEntries: Record<string, Record<string, string>> = {
      ...(baseDraft.entries_json as Record<string, Record<string, string>>),
    };
    const nextMax: Record<string, string> = {
      ...((baseDraft.meta_json.max_marks as Record<string, string> | undefined) ?? {}),
    };

    for (const a of list) {
      const colKey = matchAssessmentToResultKey(a.name);
      if (!colKey) continue;
      if (!onlyEmpty || !nextMax[colKey]) {
        nextMax[colKey] = a.max_marks;
      }
      for (const [stuId, sc] of Object.entries(a.scores_by_student)) {
        const cur: Record<string, string> = { ...(nextEntries[stuId] ?? {}) };
        if (!onlyEmpty || !String(cur[colKey] ?? "").trim()) {
          cur[colKey] = String(sc);
          nextEntries[stuId] = cur;
        }
      }
    }

    return {
      ...baseDraft,
      entries_json: nextEntries,
      meta_json: { ...baseDraft.meta_json, max_marks: nextMax },
    };
  }

  function handleAutofillResultFromErp() {
    if (!workspace || !draft) return;
    const list = workspace.erp_autofill.assessments;
    if (list.length === 0) {
      setError("No recorded UT / Term marks found yet in Record Register or Exams.");
      return;
    }
    setDraft(mergeAssessmentsIntoResultDraft(draft, list, false));
    setDirty(true);
    setNotice("Synced UT-I, UT-II, Term-I, UT-III, UT-IV & Term-II marks from Record Register & Exams.");
  }

  if (loadingList) {
    return (
      <Card>
        <p className="py-10 text-center text-xs text-slate-500">
          Loading Subject Teacher Diaries...
        </p>
      </Card>
    );
  }

  if (allocations.length === 0 && activeView !== "minutes_of_meeting") {
    return (
      <Card className="py-10 text-center space-y-3">
        <BookOpenCheck className="mx-auto h-7 w-7 text-slate-400" />
        <h3 className="text-sm font-bold text-slate-900">No Subject Teacher Diaries Assigned</h3>
        <p className="mx-auto max-w-md text-xs text-slate-500">
          {isInspector
            ? "Allocate subjects to teachers under Academic Configuration to open Subject Teacher Diaries."
            : "No class subjects are currently allocated to your teacher profile in the active academic session."}
        </p>
        <div className="pt-1">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setActiveView("minutes_of_meeting")}
          >
            <Users className="mr-1.5 h-3.5 w-3.5" />
            <span>Open General Minutes of Meeting</span>
          </Button>
        </div>
      </Card>
    );
  }

  const alloc = workspace?.allocation;

  return (
    <div className="space-y-4">
      {/* Subject Allocation Selector Bar */}
      <Card className="space-y-3 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-extrabold text-slate-900">
                Subject Teacher Diary — Session {sessionName}
              </h2>
              {isMeetingsView ? (
                <Badge tone={canEditMeetings ? "blue" : "neutral"}>
                  {canEditMeetings
                    ? "General Staff Meetings • Admin Input"
                    : "General Staff Meetings • Read-Only"}
                </Badge>
              ) : alloc ? (
                <Badge tone={alloc.can_edit ? "green" : "neutral"}>
                  {alloc.can_edit ? "Editable Subject Diary" : "Read-Only Inspection"}
                </Badge>
              ) : null}
            </div>
            <p className="text-xs text-slate-500">
              Official 8-section Subject Teacher Diary: Timetable, Class Wise Syllabus, Book &amp;
              Notebook Checking (Term-I &amp; II), Class Tests (Term-I &amp; II), Result &amp;
              Minutes of Meeting
            </p>
          </div>

          {activeView !== "index" ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {allocations.length > 0 ? (
                <Button size="sm" variant="secondary" onClick={() => setActiveView("index")}>
                  <ListOrdered className="h-3.5 w-3.5" />
                  <span>Diary Index</span>
                </Button>
              ) : null}
              <Button size="sm" variant="secondary" onClick={() => window.print()}>
                <Printer className="h-3.5 w-3.5" />
                <span>Print Page</span>
              </Button>
              {canEditActivePage ? (
                <Button
                  size="sm"
                  disabled={saving}
                  onClick={() => void handleSaveCurrentPage()}
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{saving ? "Saving..." : dirty ? "Save Changes *" : "Save Page"}</span>
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>

        {isMeetingsView ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50/60 px-3.5 py-2.5 text-xs">
            <div className="flex items-center gap-2 text-slate-800">
              <Users className="h-4 w-4 shrink-0 text-blue-600" />
              <span>
                <strong>General School-Wide Staff Meetings</strong> — Not subject-wise. All
                discussion points entered by the Administrator appear automatically across every
                teacher&apos;s diary. Meeting records are permanent: new meetings keep adding up,
                edits keep the earlier version, and nothing is ever deleted.
              </span>
            </div>
            {!canEditMeetings ? (
              <span className="inline-flex items-center gap-1 rounded bg-white px-2 py-0.5 text-[11px] font-semibold text-slate-600 border border-slate-200">
                <Lock className="h-3 w-3" />
                View-Only for Teachers
              </span>
            ) : null}
          </div>
        ) : isInspector && allocations.length > 6 ? (
          <div className="grid gap-2 sm:grid-cols-3">
            <select
              value={allocClassFilter}
              onChange={(e) => setAllocClassFilter(e.target.value)}
              className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900"
            >
              <option value="all">All Classes ({allocations.length} Diaries)</option>
              {allocClassOptions.map((c) => (
                <option key={c} value={c}>
                  Class {c}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={allocSearch}
              onChange={(e) => setAllocSearch(e.target.value)}
              placeholder="Filter by teacher, subject, or section..."
              className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-900"
            />
            <select
              aria-label="Select Subject Teacher Diary"
              value={selectedCsId}
              onChange={(e) => setSelectedCsId(e.target.value)}
              className="h-9 rounded-lg border border-blue-300 bg-blue-50/40 px-3 text-xs font-semibold text-slate-900"
            >
              {filteredAllocations.map((a) => (
                <option key={a.class_subject_id} value={a.class_subject_id}>
                  {a.section_label} • {a.subject_name} — {a.teacher_name} ({a.completed_pages_count}
                  /8)
                </option>
              ))}
            </select>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {allocations.map((a) => {
              const active = a.class_subject_id === selectedCsId;
              return (
                <button
                  key={a.class_subject_id}
                  type="button"
                  onClick={() => setSelectedCsId(a.class_subject_id)}
                  className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-2 text-left text-xs transition ${
                    active
                      ? "border-blue-600 bg-blue-600 text-white shadow-xs"
                      : "border-slate-200 bg-slate-50 text-slate-800 hover:border-slate-300 hover:bg-white"
                  }`}
                >
                  <div>
                    <div className="font-bold">
                      {a.section_label} • {a.subject_name}
                    </div>
                    <div
                      className={`text-[11px] ${active ? "text-blue-100" : "text-slate-500"}`}
                    >
                      Sub. Teacher: {a.teacher_name} • {a.completed_pages_count}/8 pages
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Compact Section Selector (Minutes of Meeting moved to sidebar -> Meetings) */}
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-2.5">
          <label
            htmlFor="diary-section-selector"
            className="text-xs font-semibold text-slate-600"
          >
            Diary Section:
          </label>
          <select
            id="diary-section-selector"
            value={activeView}
            onChange={(e) => setActiveView(e.target.value as "index" | SubjectDiaryPageId)}
            className="h-9 min-w-[240px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900 shadow-xs focus:border-blue-600 focus:outline-none"
          >
            <option value="index">Index (All 7 Subject Sections)</option>
            {SUBJECT_DIARY_INDEX_PAGES.filter((pg) => pg.id !== "minutes_of_meeting").map((pg) => {
              const isSaved = Boolean(workspace?.sheets_by_page[pg.id]);
              return (
                <option key={pg.id} value={pg.id}>
                  {pg.srNo}. {pg.title}
                  {isSaved ? " ✓" : ""}
                </option>
              );
            })}
          </select>
          {activeView !== "index" ? (
            <button
              type="button"
              onClick={() => setActiveView("index")}
              className="cursor-pointer rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
            >
              ← Back to Index
            </button>
          ) : null}
        </div>
      </Card>

      {error ? <Alert title="Subject Teacher Diary Error">{error}</Alert> : null}
      {notice ? (
        <Alert title="Subject Teacher Diary" tone="success">
          {notice}
        </Alert>
      ) : null}

      {!isMeetingsView && (loadingWs || !workspace || !alloc) ? (
        <Card>
          <p className="py-10 text-center text-xs text-slate-500">
            Opening Subject Teacher Diary pages...
          </p>
        </Card>
      ) : activeView === "index" && workspace && alloc ? (
        /* ==================================================================
         * COVER PAGE: INDEX (Matches Image 2)
         * ================================================================== */
        <Card className="mx-auto max-w-4xl border-2 border-slate-300 bg-white p-6 shadow-sm">
          <div className="mb-5 text-center">
            <p className="text-[11px] font-bold uppercase tracking-widest text-slate-500">
              {schoolDisplayName} • Subject Teacher Diary
            </p>
            <h2 className="mt-1 font-serif text-2xl font-black tracking-wide text-slate-900">
              Index
            </h2>
            <div className="mt-2 flex flex-wrap items-center justify-center gap-4 text-xs text-slate-700">
              <span>
                Class &amp; Section: <strong className="underline">{alloc.section_label}</strong>
              </span>
              <span>
                Subject: <strong className="underline">{alloc.subject_name}</strong>
              </span>
              <span>
                Sub. Teacher: <strong className="underline">{alloc.teacher_name}</strong>
              </span>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-collapse border border-slate-800 text-sm">
              <thead>
                <tr className="bg-slate-100 text-slate-900">
                  <th className="w-20 border border-slate-800 px-3 py-2.5 text-center font-bold">
                    Sr. No.
                  </th>
                  <th className="border border-slate-800 px-4 py-2.5 text-center font-bold">
                    Content
                  </th>
                  <th className="w-28 border border-slate-800 px-3 py-2.5 text-center font-bold">
                    Page No.
                  </th>
                  <th className="w-32 border border-slate-800 px-3 py-2.5 text-center font-bold print:hidden">
                    Status
                  </th>
                </tr>
              </thead>
              <tbody>
                {SUBJECT_DIARY_INDEX_PAGES.filter((pg) => pg.id !== "minutes_of_meeting").map(
                  (pg) => {
                    const saved = Boolean(workspace.sheets_by_page[pg.id]);
                  return (
                    <tr
                      key={pg.id}
                      onClick={() => setActiveView(pg.id)}
                      className="cursor-pointer transition hover:bg-blue-50/60"
                    >
                      <td className="border border-slate-800 px-3 py-3 text-center font-semibold">
                        {pg.srNo}.
                      </td>
                      <td className="border border-slate-800 px-4 py-3 text-center">
                        <div className="font-bold text-slate-900">{pg.title}</div>
                        <div className="text-[11px] text-slate-500 print:hidden">
                          {pg.description}
                        </div>
                      </td>
                      <td className="border border-slate-800 px-3 py-3 text-center font-mono text-xs font-semibold text-slate-700">
                        {pg.pageRange}
                      </td>
                      <td className="border border-slate-800 px-3 py-3 text-center print:hidden">
                        <Badge tone={saved ? "green" : "neutral"}>
                          {saved ? "Saved ✓" : "Open →"}
                        </Badge>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      ) : draft ? (
        /* ==================================================================
         * ACTIVE DIARY SHEET (PAGES 1 TO 8)
         * ================================================================== */
        <Card className="border-2 border-slate-300 bg-white p-4 sm:p-6 shadow-sm space-y-4">
          {/* Paper Sheet Top Navigation & Header */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3 print:hidden">
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={allocations.length === 0}
                onClick={() => stepPage(-1)}
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Prev</span>
              </Button>
              <Badge tone="blue">
                Section {currentPageMeta?.srNo} of 8 • Pages {currentPageMeta?.pageRange}
              </Badge>
              <Button
                size="sm"
                variant="secondary"
                disabled={currentPageMeta?.srNo === 8}
                onClick={() => stepPage(1)}
              >
                <span>Next</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </div>

            {canEditActivePage ? (
              <div className="flex flex-wrap items-center gap-2">
                {activeView === "timetable" ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={handleAutofillTimetableFromErp}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Auto-Fill from ERP Timetable</span>
                  </Button>
                ) : null}
                {activeView === "class_wise_syllabus" ? (
                  <Button size="sm" variant="secondary" onClick={handleAutofillSyllabusFromErp}>
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Import from ERP Syllabus</span>
                  </Button>
                ) : null}
                {activeView === "notebook_book_term1" ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => handleImportChaptersIntoNbColumns(1)}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Load Term-I Chapters</span>
                  </Button>
                ) : null}
                {activeView === "notebook_book_term2" ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => handleImportChaptersIntoNbColumns(2)}
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Load Term-II Chapters</span>
                  </Button>
                ) : null}
                {activeView === "result" ? (
                  <Button size="sm" variant="secondary" onClick={handleAutofillResultFromErp}>
                    <Sparkles className="h-3.5 w-3.5" />
                    <span>Sync UT / Term Marks</span>
                  </Button>
                ) : null}
                <Button size="sm" disabled={saving} onClick={() => void handleSaveCurrentPage()}>
                  <Save className="h-3.5 w-3.5" />
                  <span>
                    {saving
                      ? "Saving..."
                      : isMeetingsView
                        ? "Save Meeting Minutes"
                        : "Save Diary Page"}
                  </span>
                </Button>
              </div>
            ) : null}
          </div>

          {/* Authentic Printed Diary Page Title & Scope Line */}
          <div className="space-y-2 text-center">
            <div className="inline-block border-2 border-slate-800 px-6 py-1.5">
              <h2 className="font-serif text-lg sm:text-xl font-black tracking-wide text-slate-900">
                {currentPageMeta?.title}
              </h2>
            </div>
            {isMeetingsView ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-slate-800 pb-2 pt-1 text-xs sm:text-sm text-slate-900">
                <span>
                  Scope:{" "}
                  <strong className="font-bold underline decoration-dotted underline-offset-4">
                    All Teaching Staff (General Meeting)
                  </strong>
                </span>
                <span>
                  Session:{" "}
                  <strong className="font-bold underline decoration-dotted underline-offset-4">
                    {sessionName || workspace?.active_session.name || "Active Session"}
                  </strong>
                </span>
                <span>
                  Recorded By:{" "}
                  <strong className="font-bold underline decoration-dotted underline-offset-4">
                    School Administration
                  </strong>
                </span>
              </div>
            ) : alloc ? (
              <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-slate-800 pb-2 pt-1 text-xs sm:text-sm text-slate-900">
                <span>
                  Class:{" "}
                  <strong className="font-bold underline decoration-dotted underline-offset-4">
                    {alloc.section_label}
                  </strong>
                </span>
                <span>
                  Subject:{" "}
                  <strong className="font-bold uppercase underline decoration-dotted underline-offset-4">
                    {alloc.subject_name}
                  </strong>
                </span>
                <span>
                  Sub. Teacher:{" "}
                  <strong className="font-bold underline decoration-dotted underline-offset-4">
                    {alloc.teacher_name}
                  </strong>
                </span>
              </div>
            ) : null}
          </div>

          {/* ==============================================================
           * PAGE 1: TIME TABLE (Two 6x7 Grids — Matches Image 5)
           * ============================================================== */}
          {activeView === "timetable" ? (
            <div className="space-y-6">
              {(["grid1", "grid2"] as const).map((gridKey, gIdx) => {
                const labelKey = gIdx === 0 ? "grid1_label" : "grid2_label";
                const gridLabel = String(
                  draft.meta_json[labelKey] ??
                    (gIdx === 0 ? (alloc?.section_label ?? "") : "Subject Teacher Schedule"),
                );
                const gridData =
                  (draft.entries_json[gridKey] as Record<string, Record<string, string>>) ?? {};
                return (
                  <div key={gridKey} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                        {gIdx === 0 ? "Class / Section Time Table" : "Teacher / Second Time Table"}
                      </span>
                      <input
                        type="text"
                        disabled={!canEdit}
                        value={gridLabel}
                        onChange={(e) => {
                          setDraft({
                            ...draft,
                            meta_json: { ...draft.meta_json, [labelKey]: e.target.value },
                          });
                          setDirty(true);
                        }}
                        placeholder="Section / Label (e.g. Uranus)"
                        className="w-56 border-b border-slate-400 bg-transparent px-2 py-0.5 text-right text-xs font-bold text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse border border-slate-800 text-xs">
                        <thead>
                          <tr className="bg-slate-100">
                            <th className="w-28 border border-slate-800 px-2.5 py-2 text-center font-bold">
                              Days/Periods
                            </th>
                            {PERIOD_ROMANS.map((rom) => (
                              <th
                                key={rom}
                                className="border border-slate-800 px-2 py-2 text-center font-serif font-bold"
                              >
                                {rom}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {WEEK_DAYS.map((day) => (
                            <tr key={day.key}>
                              <td className="border border-slate-800 bg-slate-50 px-2.5 py-2 text-center font-semibold text-slate-900">
                                {day.label}
                              </td>
                              {PERIOD_ROMANS.map((rom) => {
                                const val = gridData[day.key]?.[rom] ?? "";
                                return (
                                  <td key={rom} className="border border-slate-800 p-0">
                                    <input
                                      type="text"
                                      disabled={!canEdit}
                                      value={val}
                                      onChange={(e) => {
                                        const nextGrid = {
                                          ...gridData,
                                          [day.key]: {
                                            ...(gridData[day.key] ?? {}),
                                            [rom]: e.target.value,
                                          },
                                        };
                                        setDraft({
                                          ...draft,
                                          entries_json: {
                                            ...draft.entries_json,
                                            [gridKey]: nextGrid,
                                          },
                                        });
                                        setDirty(true);
                                      }}
                                      placeholder="—"
                                      className="h-9 w-full bg-transparent px-2 text-center text-xs font-medium text-slate-900 focus:bg-blue-50/50 focus:outline-none"
                                    />
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}

          {/* ==============================================================
           * PAGE 2: CLASS WISE SYLLABUS (2-Column Month Boxes — Matches Image 1)
           * ============================================================== */}
          {activeView === "class_wise_syllabus" ? (() => {
            const t1Status = String(draft.meta_json.term1_approval_status ?? "draft");
            const t2Status = String(draft.meta_json.term2_approval_status ?? "draft");
            const activeStatus = syllabusTerm === 1 ? t1Status : t2Status;
            const activeApproved = activeStatus === "approved";
            const activePending = activeStatus === "pending";
            const termRoman = syllabusTerm === 1 ? "I" : "II";
            const visibleMonths =
              syllabusTerm === 1
                ? ["April", "May", "July", "August", "September"]
                : ["October", "November", "December", "January", "February"];
            const termLockedMsg = String(
              draft.meta_json[`term${syllabusTerm}_approved_at`] ?? "",
            );
            const termSubmittedMsg = String(
              draft.meta_json[`term${syllabusTerm}_submitted_at`] ?? "",
            );
            const canEditTerm = canEdit && !activeApproved;
            return (
              <div className="space-y-4">
                {/* Term 1 / Term 2 Selector */}
                <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
                  <div className="flex gap-1.5 rounded-lg bg-slate-100 p-1">
                    {([1, 2] as const).map((tm) => {
                      const st = String(
                        draft.meta_json[`term${tm}_approval_status`] ?? "draft",
                      );
                      const isSel = syllabusTerm === tm;
                      return (
                        <button
                          key={tm}
                          type="button"
                          onClick={() => setSyllabusTerm(tm)}
                          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-bold transition ${
                            isSel
                              ? "bg-white text-slate-900 shadow-xs"
                              : "text-slate-600 hover:text-slate-900"
                          }`}
                        >
                          <span>
                            {tm === 1 ? "Term 1 (Apr – Sep)" : "Term 2 (Oct – Feb)"}
                          </span>
                          <Badge
                            tone={
                              st === "approved"
                                ? "green"
                                : st === "pending"
                                  ? "amber"
                                  : "neutral"
                            }
                          >
                            {st === "approved"
                              ? "Locked ✓"
                              : st === "pending"
                                ? "Pending"
                                : "Draft"}
                          </Badge>
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {activeApproved ? (
                      <>
                        <Badge tone="green">
                          Approved &amp; Locked ✓{" "}
                          {termLockedMsg ? `(${termLockedMsg.slice(0, 10)})` : ""}
                        </Badge>
                        {isInspector ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={saving}
                            onClick={() =>
                              void handleSyllabusTermApproval(syllabusTerm, "draft")
                            }
                          >
                            Allow Teacher to Edit
                          </Button>
                        ) : null}
                      </>
                    ) : activePending ? (
                      <>
                        <Badge tone="amber">
                          Pending Admin Approval{" "}
                          {termSubmittedMsg ? `(${termSubmittedMsg.slice(0, 10)})` : ""}
                        </Badge>
                        {isInspector ? (
                          <>
                            <Button
                              size="sm"
                              disabled={saving}
                              onClick={() =>
                                void handleSyllabusTermApproval(syllabusTerm, "approved")
                              }
                            >
                              Approve &amp; Lock Term-{termRoman}
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              disabled={saving}
                              onClick={() =>
                                void handleSyllabusTermApproval(syllabusTerm, "draft")
                              }
                            >
                              Send Back
                            </Button>
                          </>
                        ) : null}
                      </>
                    ) : canEdit ? (
                      <Button
                        size="sm"
                        disabled={saving}
                        onClick={() =>
                          void handleSyllabusTermApproval(syllabusTerm, "pending")
                        }
                      >
                        Send Term-{termRoman} for Admin Approval
                      </Button>
                    ) : null}
                  </div>
                </div>

                {activeApproved ? (
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">
                    Term-{termRoman} Class Wise Syllabus has been approved by Admin and is
                    permanently locked. It cannot be changed again.
                  </div>
                ) : null}

                <div className="grid grid-cols-1 border-2 border-slate-800 md:grid-cols-2">
                  {visibleMonths.map((monthName, idx) => {
                    const rawVal = String(
                      (draft.entries_json as Record<string, string>)[monthName] ?? "",
                    );
                    const parsedRows: Array<{ chNo: string; title: string }> = rawVal
                      .split("\n")
                      .filter((l) => l.length > 0)
                      .map((line, lIdx) => {
                        const m = line.match(/^(Ch-\d+)\s*-\s*(.*)$/i);
                        if (m) {
                          return {
                            chNo: `Ch-${m[1].replace(/^\D+/g, "")}`,
                            title: m[2] ?? "",
                          };
                        }
                        return { chNo: `Ch-${lIdx + 1}`, title: line };
                      });
                    const rowsToShow =
                      parsedRows.length > 0
                        ? parsedRows
                        : [{ chNo: "Ch-1", title: "" }];

                    const commitRows = (nextRows: Array<{ chNo: string; title: string }>) => {
                      const serialized = nextRows
                        .filter((r) => r.title.trim().length > 0)
                        .map((r) => `${r.chNo} - ${r.title.trim()}`)
                        .join("\n");
                      setDraft({
                        ...draft,
                        entries_json: {
                          ...draft.entries_json,
                          [monthName]: serialized,
                        },
                      });
                      setDirty(true);
                    };

                    return (
                      <div
                        key={monthName}
                        className={`border-slate-800 p-3 ${
                          idx % 2 === 0 ? "md:border-r" : ""
                        } ${idx < visibleMonths.length - 1 ? "border-b" : ""}`}
                      >
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <span className="font-serif text-sm font-black text-slate-900">
                            {monthName} &rarr;
                          </span>
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] font-semibold uppercase text-slate-500">
                              {alloc?.subject_name}
                            </span>
                            {canEditTerm ? (
                              <button
                                type="button"
                                onClick={() => {
                                  const usedNums = rowsToShow
                                    .map((r) => Number(r.chNo.replace(/\D/g, "")) || 0);
                                  const nextNum =
                                    usedNums.length > 0 ? Math.max(...usedNums) + 1 : 1;
                                  const nextVal = rawVal.trim()
                                    ? `${rawVal.trim()}\nCh-${nextNum} - `
                                    : `Ch-${nextNum} - `;
                                  setDraft({
                                    ...draft,
                                    entries_json: {
                                      ...draft.entries_json,
                                      [monthName]: nextVal,
                                    },
                                  });
                                  setDirty(true);
                                }}
                                className="inline-flex cursor-pointer items-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[10px] font-bold text-blue-700 hover:bg-blue-100"
                              >
                                <Plus className="h-3 w-3" />
                                Add Chapter
                              </button>
                            ) : null}
                          </div>
                        </div>

                        <div className="space-y-1.5">
                          {rowsToShow.map((row, rIdx) => (
                            <div key={`${monthName}-${rIdx}`} className="flex items-center gap-1.5">
                              <select
                                value={row.chNo}
                                disabled={!canEditTerm}
                                aria-label={`${monthName} chapter number ${rIdx + 1}`}
                                onChange={(e) => {
                                  const next = [...rowsToShow];
                                  next[rIdx] = { ...row, chNo: e.target.value };
                                  const serialized = next
                                    .map((r) => `${r.chNo} - ${r.title}`)
                                    .join("\n");
                                  setDraft({
                                    ...draft,
                                    entries_json: {
                                      ...draft.entries_json,
                                      [monthName]: serialized,
                                    },
                                  });
                                  setDirty(true);
                                }}
                                className="h-8 w-24 shrink-0 rounded border border-slate-300 bg-white px-1.5 text-xs font-bold text-slate-800 focus:border-blue-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-600"
                              >
                                {Array.from({ length: 30 }, (_, n) => `Ch-${n + 1}`).map((ch) => (
                                  <option key={ch} value={ch}>
                                    {ch}
                                  </option>
                                ))}
                              </select>
                              <input
                                type="text"
                                disabled={!canEditTerm}
                                value={row.title}
                                onChange={(e) => {
                                  const next = [...rowsToShow];
                                  next[rIdx] = { ...row, title: e.target.value };
                                  const serialized = next
                                    .map((r) => `${r.chNo} - ${r.title}`)
                                    .join("\n");
                                  setDraft({
                                    ...draft,
                                    entries_json: {
                                      ...draft.entries_json,
                                      [monthName]: serialized,
                                    },
                                  });
                                  setDirty(true);
                                }}
                                placeholder="Enter chapter title..."
                                aria-label={`${monthName} chapter title ${rIdx + 1}`}
                                className="h-8 min-w-0 flex-1 rounded border border-slate-300 bg-white px-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-100 disabled:text-slate-600"
                              />
                              {canEditTerm && rowsToShow.length > 1 ? (
                                <button
                                  type="button"
                                  title="Remove chapter"
                                  onClick={() => {
                                    const next = rowsToShow.filter((_, i) => i !== rIdx);
                                    commitRows(next);
                                  }}
                                  className="h-8 cursor-pointer rounded border border-slate-200 px-2 text-xs font-bold text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                                >
                                  ×
                                </button>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })() : null}

          {/* ==============================================================
           * PAGES 3 & 4: NOTEBOOK & BOOK CHECKING RECORD (B / NB per Chapter — Images 3 & 4)
           * ============================================================== */}
          {activeView === "notebook_book_term1" || activeView === "notebook_book_term2" ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
                <div className="relative w-64">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={studentSearch}
                    onChange={(e) => setStudentSearch(e.target.value)}
                    placeholder="Search student..."
                    className="h-8 w-full rounded-lg border border-slate-300 pl-8 pr-3 text-xs"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                  <span>
                    Tap cell: <strong className="text-emerald-700">✓</strong> Checked •{" "}
                    <strong className="text-rose-700">✗</strong> Not Checked •{" "}
                    <strong className="text-slate-700">—</strong> Incomplete •{" "}
                    <strong className="text-amber-700">Ab</strong> Absent
                  </span>
                  {canEdit ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        handleImportChaptersIntoNbColumns(
                          activeView === "notebook_book_term1" ? 1 : 2,
                        )
                      }
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Sync Chapters from Class Wise Syllabus</span>
                    </Button>
                  ) : null}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse border border-slate-800 text-xs">
                  <thead>
                    <tr className="bg-slate-100">
                      <th
                        rowSpan={2}
                        className="w-10 border border-slate-800 px-1.5 py-2 text-center font-bold"
                      >
                        Sr. No.
                      </th>
                      <th
                        rowSpan={2}
                        className="min-w-44 border border-slate-800 px-2.5 py-2 text-left font-bold"
                      >
                        Student Name
                      </th>
                      {((draft.columns_json as NbColumnDef[]) ?? []).map((col, cIdx) => (
                        <th
                          key={col.id}
                          colSpan={2}
                          className="min-w-24 border border-slate-800 px-1.5 py-1 text-center"
                        >
                          <div
                            title={`${col.chapter} (Locked — synced from Class Wise Syllabus)`}
                            className="flex items-center justify-center px-1 py-0.5 text-center text-xs font-extrabold text-slate-900"
                          >
                            <span className="whitespace-nowrap">
                              {(() => {
                                const m = String(col.chapter || "").match(/^(Ch-\d+)/i);
                                return m ? m[1] : `Ch-${cIdx + 1}`;
                              })()}
                            </span>
                          </div>
                          <input
                            type="text"
                            disabled={!canEdit}
                            value={col.month}
                            onChange={(e) => {
                              const cols = [...(draft.columns_json as NbColumnDef[])];
                              cols[cIdx] = { ...col, month: e.target.value };
                              setDraft({ ...draft, columns_json: cols });
                              setDirty(true);
                            }}
                            placeholder="Month"
                            className="w-full bg-transparent text-center text-[10px] text-slate-500 focus:bg-white focus:outline-none"
                          />
                        </th>
                      ))}
                    </tr>
                    <tr className="bg-slate-50">
                      {((draft.columns_json as NbColumnDef[]) ?? []).map((col) => (
                        <React.Fragment key={`${col.id}_sub`}>
                          {(["b", "nb"] as const).map((subKey) => (
                            <th
                              key={`${col.id}_${subKey}`}
                              className="w-12 border border-slate-800 px-1 py-1 text-center font-bold text-slate-800"
                            >
                              <div>{subKey === "b" ? "B" : "NB"}</div>
                              {canEdit ? (
                                <button
                                  type="button"
                                  title={`Mark all ${subKey.toUpperCase()} as ✓`}
                                  onClick={() => {
                                    const entries = {
                                      ...(draft.entries_json as Record<
                                        string,
                                        Record<string, { b?: string; nb?: string }>
                                      >),
                                    };
                                    for (const st of (workspace?.students ?? [])) {
                                      const curSt = { ...(entries[st.student_id] ?? {}) };
                                      curSt[col.id] = {
                                        ...(curSt[col.id] ?? {}),
                                        [subKey]: "✓",
                                      };
                                      entries[st.student_id] = curSt;
                                    }
                                    setDraft({ ...draft, entries_json: entries });
                                    setDirty(true);
                                  }}
                                  className="mt-0.5 rounded bg-emerald-100 px-1 text-[9px] font-bold text-emerald-800 hover:bg-emerald-200 print:hidden"
                                >
                                  All ✓
                                </button>
                              ) : null}
                            </th>
                          ))}
                        </React.Fragment>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredStudents.map((st) => {
                      const stRow =
                        (
                          draft.entries_json as Record<
                            string,
                            Record<string, { b?: string; nb?: string }>
                          >
                        )[st.student_id] ?? {};
                      return (
                        <tr key={st.student_id} className="hover:bg-blue-50/30">
                          <td className="border border-slate-800 px-1.5 py-1.5 text-center tabular-nums text-slate-700">
                            {st.sr_no}.
                          </td>
                          <td className="border border-slate-800 px-2.5 py-1.5 font-semibold text-slate-900">
                            {st.display_name}
                          </td>
                          {((draft.columns_json as NbColumnDef[]) ?? []).map((col) => {
                            const cell = stRow[col.id] ?? {};
                            return (
                              <React.Fragment key={`${st.student_id}_${col.id}`}>
                                {(["b", "nb"] as const).map((subKey) => {
                                  const sym = cell[subKey] ?? "";
                                  const colorCls =
                                    sym === "✓"
                                      ? "font-extrabold text-emerald-700 bg-emerald-50/40"
                                      : sym === "✗"
                                        ? "font-extrabold text-rose-600 bg-rose-50/50"
                                        : sym === "Ab"
                                          ? "font-bold text-amber-700 bg-amber-50/50"
                                          : sym === "—"
                                            ? "font-bold text-slate-600"
                                            : "text-slate-300";
                                  return (
                                    <td
                                      key={`${st.student_id}_${col.id}_${subKey}`}
                                      onClick={() => {
                                        if (!canEdit) return;
                                        const nextSym = nextCheckSymbol(sym);
                                        const entries = {
                                          ...(draft.entries_json as Record<
                                            string,
                                            Record<string, { b?: string; nb?: string }>
                                          >),
                                        };
                                        const curSt = { ...(entries[st.student_id] ?? {}) };
                                        curSt[col.id] = {
                                          ...(curSt[col.id] ?? {}),
                                          [subKey]: nextSym,
                                        };
                                        entries[st.student_id] = curSt;
                                        setDraft({ ...draft, entries_json: entries });
                                        setDirty(true);
                                      }}
                                      className={`border border-slate-800 px-1 py-1.5 text-center select-none ${
                                        canEdit ? "cursor-pointer hover:bg-blue-50" : ""
                                      } ${colorCls}`}
                                    >
                                      {sym || "·"}
                                    </td>
                                  );
                                })}
                              </React.Fragment>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                  {(() => {
                    const nbCols = (draft.columns_json as NbColumnDef[]) ?? [];
                    const nbEntries = draft.entries_json as Record<
                      string,
                      Record<string, { b?: string; nb?: string }>
                    >;
                    const stats = nbCols.flatMap((col) =>
                      (["b", "nb"] as const).map((subKey) => {
                        let checked = 0;
                        let notChecked = 0;
                        let incomplete = 0;
                        let absent = 0;
                        let total = 0;
                        for (const st of filteredStudents) {
                          const sym = nbEntries[st.student_id]?.[col.id]?.[subKey] ?? "";
                          if (!sym) continue;
                          total += 1;
                          if (sym === "✓") checked += 1;
                          else if (sym === "✗") notChecked += 1;
                          else if (sym === "—") incomplete += 1;
                          else if (sym === "Ab") absent += 1;
                        }
                        const denom = total - absent;
                        return {
                          key: `${col.id}_${subKey}`,
                          checked,
                          notChecked,
                          incomplete,
                          absent,
                          checkedPct: denom > 0 ? Math.round((checked / denom) * 100) : null,
                          notCheckedPct: denom > 0 ? Math.round((notChecked / denom) * 100) : null,
                          incompletePct: denom > 0 ? Math.round((incomplete / denom) * 100) : null,
                        };
                      }),
                    );
                    return (
                      <tfoot>
                        <tr className="border-t-2 border-slate-800 bg-emerald-50/70 text-[10px] font-bold text-emerald-900">
                          <td colSpan={2} className="border border-slate-800 px-2.5 py-1 text-right">
                            Checked (✓)
                          </td>
                          {stats.map((s) => (
                            <td
                              key={`${s.key}-chk`}
                              className="border border-slate-800 px-1 py-1 text-center tabular-nums"
                            >
                              {s.checked}
                              {s.checkedPct !== null ? (
                                <span className="block text-[9px] text-emerald-700">
                                  {s.checkedPct}%
                                </span>
                              ) : null}
                            </td>
                          ))}
                        </tr>
                        <tr className="bg-rose-50/70 text-[10px] font-bold text-rose-900">
                          <td colSpan={2} className="border border-slate-800 px-2.5 py-1 text-right">
                            Not Checked (✗)
                          </td>
                          {stats.map((s) => (
                            <td
                              key={`${s.key}-nchk`}
                              className="border border-slate-800 px-1 py-1 text-center tabular-nums"
                            >
                              {s.notChecked}
                              {s.notCheckedPct !== null ? (
                                <span className="block text-[9px] text-rose-700">
                                  {s.notCheckedPct}%
                                </span>
                              ) : null}
                            </td>
                          ))}
                        </tr>
                        <tr className="bg-slate-100 text-[10px] font-bold text-slate-800">
                          <td colSpan={2} className="border border-slate-800 px-2.5 py-1 text-right">
                            Incomplete (—)
                          </td>
                          {stats.map((s) => (
                            <td
                              key={`${s.key}-inc`}
                              className="border border-slate-800 px-1 py-1 text-center tabular-nums"
                            >
                              {s.incomplete}
                              {s.incompletePct !== null ? (
                                <span className="block text-[9px] text-slate-600">
                                  {s.incompletePct}%
                                </span>
                              ) : null}
                            </td>
                          ))}
                        </tr>
                      </tfoot>
                    );
                  })()}
                </table>
              </div>
            </div>
          ) : null}

          {/* ==============================================================
           * PAGES 5 & 6: CLASS TEST RECORD (Term-I & Term-II — Images 6 & 7)
           * ============================================================== */}
          {activeView === "class_test_term1" || activeView === "class_test_term2" ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
                <div className="relative w-64">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={studentSearch}
                    onChange={(e) => setStudentSearch(e.target.value)}
                    placeholder="Search student..."
                    className="h-8 w-full rounded-lg border border-slate-300 pl-8 pr-3 text-xs"
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                  <span>
                    Enter marks (supports decimals like <code>18.5</code>) or type{" "}
                    <strong className="text-rose-600">Ab</strong> for Absent
                  </span>
                  {canEdit ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        const cols = (draft.columns_json as TestColumnDef[]) ?? [];
                        const nextNum =
                          cols.length + (activeView === "class_test_term1" ? 1 : 11);
                        const nextCol: TestColumnDef = {
                          id: `test_${Date.now()}`,
                          chapter: `Ch-${nextNum}`,
                          date: "",
                          max_marks: activeView === "class_test_term1" ? "15" : "20",
                        };
                        setDraft({ ...draft, columns_json: [...cols, nextCol] });
                        setDirty(true);
                      }}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add Test Column</span>
                    </Button>
                  ) : null}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse border border-slate-800 text-xs">
                  <thead>
                    <tr className="bg-slate-100">
                      <th className="w-10 border border-slate-800 px-1.5 py-2 text-center font-bold">
                        Sr. No.
                      </th>
                      <th className="min-w-44 border border-slate-800 px-2.5 py-2 text-left font-bold">
                        Student Name
                      </th>
                      {((draft.columns_json as TestColumnDef[]) ?? []).map((col, cIdx) => (
                        <th
                          key={col.id}
                          className="min-w-22 border border-slate-800 p-1.5 text-center align-top"
                        >
                          <div className="flex items-center justify-between gap-1">
                            <input
                              type="text"
                              disabled={!canEdit}
                              value={col.chapter}
                              onChange={(e) => {
                                const cols = [...(draft.columns_json as TestColumnDef[])];
                                cols[cIdx] = { ...col, chapter: e.target.value };
                                setDraft({ ...draft, columns_json: cols });
                                setDirty(true);
                              }}
                              placeholder="Ch-1"
                              className="w-full bg-transparent text-center text-xs font-extrabold text-slate-900 focus:bg-white focus:outline-none"
                            />
                            {canEdit && (draft.columns_json as TestColumnDef[]).length > 1 ? (
                              <button
                                type="button"
                                onClick={() => {
                                  const cols = (draft.columns_json as TestColumnDef[]).filter(
                                    (x) => x.id !== col.id,
                                  );
                                  setDraft({ ...draft, columns_json: cols });
                                  setDirty(true);
                                }}
                                className="text-slate-400 hover:text-rose-600 print:hidden"
                              >
                                ×
                              </button>
                            ) : null}
                          </div>
                          <input
                            type="text"
                            disabled={!canEdit}
                            value={col.date}
                            onChange={(e) => {
                              const cols = [...(draft.columns_json as TestColumnDef[])];
                              cols[cIdx] = { ...col, date: e.target.value };
                              setDraft({ ...draft, columns_json: cols });
                              setDirty(true);
                            }}
                            placeholder="DD/MM/YY"
                            className="mt-0.5 w-full bg-transparent text-center text-[10px] text-slate-600 focus:bg-white focus:outline-none"
                          />
                          <div className="mt-0.5 flex items-center justify-center gap-0.5 border-t border-slate-300 pt-0.5 text-[10px] font-bold text-blue-800">
                            <span>Max:</span>
                            <input
                              type="text"
                              disabled={!canEdit}
                              value={col.max_marks}
                              onChange={(e) => {
                                const cols = [...(draft.columns_json as TestColumnDef[])];
                                cols[cIdx] = { ...col, max_marks: e.target.value };
                                setDraft({ ...draft, columns_json: cols });
                                setDirty(true);
                              }}
                              className="w-9 bg-transparent text-center font-bold text-blue-800 focus:bg-white focus:outline-none"
                            />
                          </div>
                        </th>
                      ))}
                      <th className="w-20 border border-slate-800 px-2 py-2 text-center font-bold print:hidden">
                        Avg %
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredStudents.map((st) => {
                      const stScores =
                        (draft.entries_json as Record<string, Record<string, string>>)[
                          st.student_id
                        ] ?? {};
                      let gotSum = 0;
                      let maxSum = 0;
                      for (const col of (draft.columns_json as TestColumnDef[]) ?? []) {
                        const rawVal = stScores[col.id];
                        const got = evaluateSplitMarks(rawVal);
                        const mx = evaluateSplitMarks(col.max_marks);
                        if (got !== null && mx !== null && mx > 0) {
                          gotSum += got;
                          maxSum += mx;
                        }
                      }
                      const pct = maxSum > 0 ? `${Math.round((gotSum / maxSum) * 100)}%` : "—";

                      return (
                        <tr key={st.student_id} className="hover:bg-blue-50/30">
                          <td className="border border-slate-800 px-1.5 py-1 text-center tabular-nums text-slate-700">
                            {st.sr_no}.
                          </td>
                          <td className="border border-slate-800 px-2.5 py-1 font-semibold text-slate-900">
                            {st.display_name}
                          </td>
                          {((draft.columns_json as TestColumnDef[]) ?? []).map((col) => {
                            const val = stScores[col.id] ?? "";
                            const absent = isAbsentMark(val);
                            const maxNum = evaluateSplitMarks(col.max_marks);
                            const gotNum = !absent ? evaluateSplitMarks(val) : null;
                            const isOverMax =
                              !absent &&
                              gotNum !== null &&
                              maxNum !== null &&
                              maxNum > 0 &&
                              gotNum > maxNum;
                            return (
                              <td key={col.id} className="border border-slate-800 p-0">
                                <input
                                  type="text"
                                  disabled={!canEdit}
                                  value={val}
                                  title={
                                    isOverMax
                                      ? `Exceeds max marks (${maxNum})`
                                      : maxNum !== null && maxNum > 0
                                        ? `Max ${maxNum}`
                                        : undefined
                                  }
                                  onChange={(e) => {
                                    const nextVal = e.target.value;
                                    const trimmed = nextVal.trim();
                                    if (trimmed && !isAbsentMark(trimmed)) {
                                      const isPartialAb = "AB".startsWith(trimmed.toUpperCase());
                                      const nextNum = !isPartialAb
                                        ? evaluateSplitMarks(trimmed)
                                        : null;
                                      if (nextNum !== null) {
                                        if (nextNum < 0) {
                                          setError("Marks cannot be negative.");
                                          return;
                                        }
                                        if (maxNum !== null && maxNum > 0 && nextNum > maxNum) {
                                          setError(
                                            `Marks cannot exceed Max ${maxNum} for ${col.chapter || "this test"}.`,
                                          );
                                          return;
                                        }
                                      }
                                    }
                                    setError(null);
                                    const entries = {
                                      ...(draft.entries_json as Record<
                                        string,
                                        Record<string, string>
                                      >),
                                    };
                                    entries[st.student_id] = {
                                      ...(entries[st.student_id] ?? {}),
                                      [col.id]: nextVal,
                                    };
                                    setDraft({ ...draft, entries_json: entries });
                                    setDirty(true);
                                  }}
                                  placeholder="—"
                                  className={`h-8 w-full px-1.5 text-center text-xs tabular-nums focus:bg-blue-50/60 focus:outline-none ${
                                    absent || isOverMax
                                      ? "bg-rose-50/80 font-extrabold text-rose-600"
                                      : "bg-transparent font-medium text-slate-900"
                                  }`}
                                />
                              </td>
                            );
                          })}
                          <td className="border border-slate-800 px-2 py-1 text-center font-bold tabular-nums text-slate-700 print:hidden">
                            {pct}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  {(() => {
                    const cols = (draft.columns_json as TestColumnDef[]) ?? [];
                    const colSums: Record<string, number> = {};
                    const colCnts: Record<string, number> = {};
                    for (const col of cols) {
                      colSums[col.id] = 0;
                      colCnts[col.id] = 0;
                    }
                    let pctSum = 0;
                    let pctCnt = 0;
                    for (const st of filteredStudents) {
                      const stScores =
                        (draft.entries_json as Record<string, Record<string, string>>)[
                          st.student_id
                        ] ?? {};
                      let gotSum = 0;
                      let maxSum = 0;
                      for (const col of cols) {
                        const got = evaluateSplitMarks(stScores[col.id]);
                        const mx = evaluateSplitMarks(col.max_marks);
                        if (got !== null) {
                          colSums[col.id] += got;
                          colCnts[col.id] += 1;
                        }
                        if (got !== null && mx !== null && mx > 0) {
                          gotSum += got;
                          maxSum += mx;
                        }
                      }
                      if (maxSum > 0) {
                        pctSum += (gotSum / maxSum) * 100;
                        pctCnt += 1;
                      }
                    }
                    return (
                      <tfoot>
                        <tr className="bg-slate-100 text-[11px] font-bold text-slate-900">
                          <td
                            colSpan={2}
                            className="border border-slate-800 px-2.5 py-1.5 text-right uppercase"
                          >
                            Class Total
                          </td>
                          {cols.map((col) => (
                            <td
                              key={`${col.id}-tot`}
                              className="border border-slate-800 px-1.5 py-1.5 text-center tabular-nums"
                            >
                              {colCnts[col.id] > 0 ? Number(colSums[col.id].toFixed(2)) : "—"}
                            </td>
                          ))}
                          <td className="border border-slate-800 px-2 py-1.5 text-center text-slate-400 print:hidden">
                            —
                          </td>
                        </tr>
                        <tr className="bg-blue-50/70 text-[11px] font-bold text-blue-950">
                          <td
                            colSpan={2}
                            className="border border-slate-800 px-2.5 py-1.5 text-right uppercase"
                          >
                            Class Average
                          </td>
                          {cols.map((col) => (
                            <td
                              key={`${col.id}-avg`}
                              className="border border-slate-800 px-1.5 py-1.5 text-center tabular-nums"
                            >
                              {colCnts[col.id] > 0 ? (
                                <span>
                                  {(colSums[col.id] / colCnts[col.id]).toFixed(1)}
                                  <span className="ml-0.5 text-[10px] font-normal text-slate-500">
                                    (n={colCnts[col.id]})
                                  </span>
                                </span>
                              ) : (
                                "—"
                              )}
                            </td>
                          ))}
                          <td className="border border-slate-800 bg-blue-100/70 px-2 py-1.5 text-center font-extrabold tabular-nums text-blue-900 print:hidden">
                            {pctCnt > 0 ? `${(pctSum / pctCnt).toFixed(1)}%` : "—"}
                          </td>
                        </tr>
                      </tfoot>
                    );
                  })()}
                </table>
              </div>
            </div>
          ) : null}

          {/* ==============================================================
           * PAGE 7: RESULT (UT-I, UT-II, TERM-I 60+20, UT-III, UT-IV, TERM-II — Image 8)
           * ============================================================== */}
          {activeView === "result" ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
                <div className="relative w-64">
                  <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={studentSearch}
                    onChange={(e) => setStudentSearch(e.target.value)}
                    placeholder="Search student..."
                    className="h-8 w-full rounded-lg border border-slate-300 pl-8 pr-3 text-xs"
                  />
                </div>
                <span className="text-xs text-slate-600">
                  Supports split Theory+Oral marks like <code>58+20</code> (auto-totals{" "}
                  <code>=78</code>), decimals like <code>35.5</code>, or{" "}
                  <strong className="text-rose-600">Ab</strong>
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full border-collapse border border-slate-800 text-xs">
                  <thead>
                    <tr className="bg-slate-100">
                      <th
                        rowSpan={2}
                        className="w-10 border border-slate-800 px-1.5 py-2 text-center font-bold"
                      >
                        Sr. No.
                      </th>
                      <th
                        rowSpan={2}
                        className="min-w-44 border border-slate-800 px-2.5 py-2 text-left font-bold"
                      >
                        Student Name
                      </th>
                      {RESULT_COLUMNS.map((col) => (
                        <th
                          key={col.key}
                          className="w-24 border border-slate-800 px-2 py-1.5 text-center font-extrabold text-slate-900"
                        >
                          {col.label}
                        </th>
                      ))}
                      <th
                        rowSpan={2}
                        className="w-24 border border-slate-800 px-2 py-2 text-center font-bold print:hidden"
                      >
                        Total / %
                      </th>
                    </tr>
                    <tr className="bg-slate-50">
                      {RESULT_COLUMNS.map((col) => {
                        const maxMap =
                          (draft.meta_json.max_marks as Record<string, string> | undefined) ?? {};
                        const maxVal = maxMap[col.key] ?? col.defaultMax;
                        return (
                          <th key={`${col.key}_max`} className="border border-slate-800 p-1">
                            <input
                              type="text"
                              disabled={!canEdit}
                              value={maxVal}
                              onChange={(e) => {
                                const curMax =
                                  (draft.meta_json.max_marks as
                                    | Record<string, string>
                                    | undefined) ?? {};
                                setDraft({
                                  ...draft,
                                  meta_json: {
                                    ...draft.meta_json,
                                    max_marks: { ...curMax, [col.key]: e.target.value },
                                  },
                                });
                                setDirty(true);
                              }}
                              aria-label={`${col.label} max marks`}
                              className="w-full bg-transparent text-center text-xs font-bold text-blue-800 focus:bg-white focus:outline-none"
                            />
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {filteredStudents.map((st) => {
                      const stScores =
                        (draft.entries_json as Record<string, Record<string, string>>)[
                          st.student_id
                        ] ?? {};
                      const maxMap =
                        (draft.meta_json.max_marks as Record<string, string> | undefined) ?? {};
                      let gotTotal = 0;
                      let maxTotal = 0;
                      for (const col of RESULT_COLUMNS) {
                        const rawVal = stScores[col.key];
                        const got = evaluateSplitMarks(rawVal);
                        const mx = evaluateSplitMarks(maxMap[col.key] ?? col.defaultMax);
                        if (got !== null && mx !== null && mx > 0) {
                          gotTotal += got;
                          maxTotal += mx;
                        }
                      }

                      return (
                        <tr key={st.student_id} className="hover:bg-blue-50/30">
                          <td className="border border-slate-800 px-1.5 py-1 text-center tabular-nums text-slate-700">
                            {st.sr_no}.
                          </td>
                          <td className="border border-slate-800 px-2.5 py-1 font-semibold text-slate-900">
                            {st.display_name}
                          </td>
                          {RESULT_COLUMNS.map((col) => {
                            const val = stScores[col.key] ?? "";
                            const absent = isAbsentMark(val);
                            const splitSum =
                              val.includes("+") && !absent ? evaluateSplitMarks(val) : null;
                            const maxNum = evaluateSplitMarks(maxMap[col.key] ?? col.defaultMax);
                            const gotNum = !absent ? evaluateSplitMarks(val) : null;
                            const isOverMax =
                              !absent &&
                              gotNum !== null &&
                              maxNum !== null &&
                              maxNum > 0 &&
                              gotNum > maxNum;
                            return (
                              <td key={col.key} className="border border-slate-800 p-0">
                                <div className="relative flex items-center">
                                  <input
                                    type="text"
                                    disabled={!canEdit}
                                    value={val}
                                    title={
                                      isOverMax
                                        ? `Exceeds max marks (${maxNum})`
                                        : maxNum !== null && maxNum > 0
                                          ? `Max ${maxNum}`
                                          : undefined
                                    }
                                    onChange={(e) => {
                                      const nextVal = e.target.value;
                                      const trimmed = nextVal.trim();
                                      if (trimmed && !isAbsentMark(trimmed)) {
                                        const isPartialAb = "AB".startsWith(trimmed.toUpperCase());
                                        const nextNum = !isPartialAb
                                          ? evaluateSplitMarks(trimmed)
                                          : null;
                                        if (nextNum !== null) {
                                          if (nextNum < 0) {
                                            setError("Marks cannot be negative.");
                                            return;
                                          }
                                          if (maxNum !== null && maxNum > 0 && nextNum > maxNum) {
                                            setError(
                                              `Marks cannot exceed Max ${maxNum} for ${col.label}.`,
                                            );
                                            return;
                                          }
                                        }
                                      }
                                      setError(null);
                                      const entries = {
                                        ...(draft.entries_json as Record<
                                          string,
                                          Record<string, string>
                                        >),
                                      };
                                      entries[st.student_id] = {
                                        ...(entries[st.student_id] ?? {}),
                                        [col.key]: nextVal,
                                      };
                                      setDraft({ ...draft, entries_json: entries });
                                      setDirty(true);
                                    }}
                                    placeholder="—"
                                    className={`h-8 w-full px-1.5 text-center text-xs tabular-nums focus:bg-blue-50/60 focus:outline-none ${
                                      absent || isOverMax
                                        ? "bg-rose-50/80 font-extrabold text-rose-600"
                                        : "bg-transparent font-medium text-slate-900"
                                    }`}
                                  />
                                  {splitSum !== null ? (
                                    <span className="pointer-events-none pr-1 text-[10px] font-bold text-emerald-700">
                                      ={splitSum}
                                    </span>
                                  ) : null}
                                </div>
                              </td>
                            );
                          })}
                          <td className="border border-slate-800 px-2 py-1 text-center font-bold tabular-nums text-slate-800 print:hidden">
                            {maxTotal > 0
                              ? `${gotTotal}/${maxTotal} (${Math.round((gotTotal / maxTotal) * 100)}%)`
                              : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  {(() => {
                    const maxMap =
                      (draft.meta_json.max_marks as Record<string, string> | undefined) ?? {};
                    const colSums: Record<string, number> = {};
                    const colCnts: Record<string, number> = {};
                    for (const col of RESULT_COLUMNS) {
                      colSums[col.key] = 0;
                      colCnts[col.key] = 0;
                    }
                    let grandGotSum = 0;
                    let grandMaxRef = 0;
                    let pctSum = 0;
                    let pctCnt = 0;
                    for (const st of filteredStudents) {
                      const stScores =
                        (draft.entries_json as Record<string, Record<string, string>>)[
                          st.student_id
                        ] ?? {};
                      let gotTotal = 0;
                      let maxTotal = 0;
                      for (const col of RESULT_COLUMNS) {
                        const got = evaluateSplitMarks(stScores[col.key]);
                        const mx = evaluateSplitMarks(maxMap[col.key] ?? col.defaultMax);
                        if (got !== null) {
                          colSums[col.key] += got;
                          colCnts[col.key] += 1;
                        }
                        if (got !== null && mx !== null && mx > 0) {
                          gotTotal += got;
                          maxTotal += mx;
                        }
                      }
                      if (maxTotal > 0) {
                        grandGotSum += gotTotal;
                        grandMaxRef = Math.max(grandMaxRef, maxTotal);
                        pctSum += (gotTotal / maxTotal) * 100;
                        pctCnt += 1;
                      }
                    }
                    return (
                      <tfoot>
                        <tr className="bg-slate-100 text-[11px] font-bold text-slate-900">
                          <td
                            colSpan={2}
                            className="border border-slate-800 px-2.5 py-1.5 text-right uppercase"
                          >
                            Class Total
                          </td>
                          {RESULT_COLUMNS.map((col) => (
                            <td
                              key={`${col.key}-tot`}
                              className="border border-slate-800 px-1.5 py-1.5 text-center tabular-nums"
                            >
                              {colCnts[col.key] > 0 ? Number(colSums[col.key].toFixed(2)) : "—"}
                            </td>
                          ))}
                          <td className="border border-slate-800 px-2 py-1.5 text-center tabular-nums print:hidden">
                            {pctCnt > 0 ? Number(grandGotSum.toFixed(1)) : "—"}
                          </td>
                        </tr>
                        <tr className="bg-blue-50/70 text-[11px] font-bold text-blue-950">
                          <td
                            colSpan={2}
                            className="border border-slate-800 px-2.5 py-1.5 text-right uppercase"
                          >
                            Class Average
                          </td>
                          {RESULT_COLUMNS.map((col) => (
                            <td
                              key={`${col.key}-avg`}
                              className="border border-slate-800 px-1.5 py-1.5 text-center tabular-nums"
                            >
                              {colCnts[col.key] > 0 ? (
                                <span>
                                  {(colSums[col.key] / colCnts[col.key]).toFixed(1)}
                                  <span className="ml-0.5 text-[10px] font-normal text-slate-500">
                                    (n={colCnts[col.key]})
                                  </span>
                                </span>
                              ) : (
                                "—"
                              )}
                            </td>
                          ))}
                          <td className="border border-slate-800 bg-blue-100/70 px-2 py-1.5 text-center font-extrabold tabular-nums text-blue-900 print:hidden">
                            {pctCnt > 0
                              ? `${(grandGotSum / pctCnt).toFixed(1)}${grandMaxRef > 0 ? `/${grandMaxRef}` : ""} (${(pctSum / pctCnt).toFixed(1)}%)`
                              : "—"}
                          </td>
                        </tr>
                      </tfoot>
                    );
                  })()}
                </table>
              </div>
            </div>
          ) : null}

          {/* ==============================================================
           * PAGE 8: GENERAL STAFF MINUTES OF MEETING (Index #8 — Pages 191–248)
           * School-wide (not subject-wise), Admin input only, Read-only for Teachers
           * ============================================================== */}
          {activeView === "minutes_of_meeting" ? (
            <div className="space-y-3">
              {canEditMeetings ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
                    <p className="text-xs text-slate-600">
                      Record general staff meeting agendas and points discussed. Once saved, every
                      teacher can view these minutes in their Subject Teacher Diary.
                    </p>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        const list =
                          (draft.entries_json.meetings as MeetingMinuteEntry[] | undefined) ?? [];
                        const nextItem: MeetingMinuteEntry = {
                          id: `m_${Date.now()}`,
                          date: new Date().toISOString().slice(0, 10),
                          agenda: "",
                          chaired_by: "Principal / School Administration",
                          minutes: "",
                          signature: "School Administration",
                        };
                        setDraft({
                          ...draft,
                          entries_json: { ...draft.entries_json, meetings: [...list, nextItem] },
                        });
                        setDirty(true);
                      }}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add Meeting Record</span>
                    </Button>
                  </div>

                  <div className="space-y-3">
                    {((draft.entries_json.meetings as MeetingMinuteEntry[] | undefined) ?? []).map(
                      (m, mIdx) => (
                        <div
                          key={m.id}
                          className="rounded-lg border-2 border-slate-800 bg-slate-50/30 p-3.5 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-300 pb-2">
                            <div className="flex items-center gap-2">
                              <span className="font-serif text-xs font-black text-slate-900">
                                General Meeting #{mIdx + 1}
                              </span>
                              <Badge tone="blue">All Teaching Staff</Badge>
                            </div>
                            <div className="flex items-center gap-2">
                              <input
                                type="date"
                                aria-label={`Meeting ${mIdx + 1} Date`}
                                value={m.date}
                                onChange={(e) => {
                                  const list = [
                                    ...((draft.entries_json.meetings as MeetingMinuteEntry[]) ??
                                      []),
                                  ];
                                  list[mIdx] = { ...m, date: e.target.value };
                                  setDraft({
                                    ...draft,
                                    entries_json: { ...draft.entries_json, meetings: list },
                                  });
                                  setDirty(true);
                                }}
                                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                              />
                              {!m.created_at ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const list = (
                                      (draft.entries_json.meetings as MeetingMinuteEntry[]) ?? []
                                    ).filter((x) => x.id !== m.id);
                                    setDraft({
                                      ...draft,
                                      entries_json: { ...draft.entries_json, meetings: list },
                                    });
                                    setDirty(true);
                                  }}
                                  className="text-rose-600 hover:text-rose-800 print:hidden"
                                  title="Delete meeting entry"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              ) : null}
                            </div>
                          </div>

                          <div className="grid gap-2.5 sm:grid-cols-3">
                            <div className="sm:col-span-2">
                              <label className="mb-0.5 block text-[11px] font-bold text-slate-700">
                                Meeting Topic / General Agenda
                              </label>
                              <input
                                type="text"
                                aria-label={`Meeting ${mIdx + 1} Agenda`}
                                value={m.agenda}
                                onChange={(e) => {
                                  const list = [
                                    ...((draft.entries_json.meetings as MeetingMinuteEntry[]) ??
                                      []),
                                  ];
                                  list[mIdx] = { ...m, agenda: e.target.value };
                                  setDraft({
                                    ...draft,
                                    entries_json: { ...draft.entries_json, meetings: list },
                                  });
                                  setDirty(true);
                                }}
                                placeholder="e.g. Monthly General Staff Meeting — Discipline, Homework & Exam Guidelines"
                                className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs"
                              />
                            </div>
                            <div>
                              <label className="mb-0.5 block text-[11px] font-bold text-slate-700">
                                Chaired By
                              </label>
                              <input
                                type="text"
                                aria-label={`Meeting ${mIdx + 1} Chaired By`}
                                value={m.chaired_by}
                                onChange={(e) => {
                                  const list = [
                                    ...((draft.entries_json.meetings as MeetingMinuteEntry[]) ??
                                      []),
                                  ];
                                  list[mIdx] = { ...m, chaired_by: e.target.value };
                                  setDraft({
                                    ...draft,
                                    entries_json: { ...draft.entries_json, meetings: list },
                                  });
                                  setDirty(true);
                                }}
                                className="h-8 w-full rounded border border-slate-300 bg-white px-2.5 text-xs"
                              />
                            </div>
                          </div>

                          <div>
                            <label className="mb-0.5 block text-[11px] font-bold text-slate-700">
                              Points Discussed &amp; Action Decisions
                            </label>
                            <textarea
                              rows={4}
                              aria-label={`Meeting ${mIdx + 1} Points Discussed`}
                              value={m.minutes}
                              onChange={(e) => {
                                const list = [
                                  ...((draft.entries_json.meetings as MeetingMinuteEntry[]) ?? []),
                                ];
                                list[mIdx] = { ...m, minutes: e.target.value };
                                setDraft({
                                  ...draft,
                                  entries_json: { ...draft.entries_json, meetings: list },
                                });
                                setDirty(true);
                              }}
                              placeholder="Record all points discussed in the general meeting, policy instructions, and follow-up actions for all teachers..."
                              className="w-full rounded border border-slate-300 bg-white p-2.5 text-xs leading-relaxed"
                            />
                          </div>
                          <MeetingHistory m={m} />
                        </div>
                      ),
                    )}
                  </div>
                </>
              ) : (
                /* Read-Only View for All Teachers */
                (() => {
                  const publishedMeetings = (
                    (draft.entries_json.meetings as MeetingMinuteEntry[] | undefined) ?? []
                  ).filter((m) => (m.agenda || "").trim() || (m.minutes || "").trim());

                  if (publishedMeetings.length === 0) {
                    return (
                      <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/70 py-10 px-4 text-center space-y-1.5">
                        <p className="text-xs font-bold text-slate-800">
                          No General Staff Meeting Minutes Published Yet
                        </p>
                        <p className="mx-auto max-w-md text-xs text-slate-500">
                          General staff meeting agendas and points discussed are entered by the
                          School Administrator and appear here for all teachers to review.
                        </p>
                      </div>
                    );
                  }

                  return (
                    <div className="space-y-3">
                      {publishedMeetings.map((m, mIdx) => (
                        <div
                          key={m.id || `pub-${mIdx}`}
                          className="rounded-lg border-2 border-slate-800 bg-white p-4 space-y-2.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-serif text-xs font-black text-slate-900">
                                General Meeting #{mIdx + 1}
                              </span>
                              <Badge tone="blue">{m.date || "—"}</Badge>
                              <Badge tone="neutral">All Teaching Staff</Badge>
                            </div>
                            <span className="text-xs text-slate-600">
                              Chaired By:{" "}
                              <strong className="font-bold text-slate-900">
                                {m.chaired_by || "School Administration"}
                              </strong>
                            </span>
                          </div>

                          <div>
                            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                              Meeting Agenda / Topic
                            </p>
                            <h4 className="mt-0.5 text-sm font-extrabold text-slate-900">
                              {m.agenda || "General Staff Meeting"}
                            </h4>
                          </div>

                          <div className="rounded-md border border-slate-200 bg-slate-50/80 p-3">
                            <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-slate-500">
                              Points Discussed &amp; Action Decisions
                            </p>
                            <div className="whitespace-pre-wrap text-xs leading-relaxed text-slate-800">
                              {m.minutes || "—"}
                            </div>
                          </div>
                          <MeetingHistory m={m} />
                        </div>
                      ))}
                    </div>
                  );
                })()
              )}

              {minutesArchive.length > 0 ? (
                <div className="space-y-2 border-t border-slate-200 pt-4">
                  <p className="text-xs font-extrabold text-slate-900">
                    Earlier Sessions — Meeting Archive
                  </p>
                  {minutesArchive.map((arc) => (
                    <details
                      key={arc.session_id}
                      className="rounded-lg border border-slate-200 bg-slate-50/50 px-3 py-2"
                    >
                      <summary className="cursor-pointer text-xs font-bold text-slate-800">
                        Session {arc.session_name} • {arc.meetings.length} meeting
                        {arc.meetings.length > 1 ? "s" : ""}
                      </summary>
                      <div className="mt-2 space-y-2">
                        {arc.meetings.map((m, i) => (
                          <div
                            key={m.id || `${arc.session_id}-${i}`}
                            className="rounded-md border border-slate-200 bg-white p-3 text-xs"
                          >
                            <p className="font-bold text-slate-900">
                              {m.date || "—"} — {m.agenda || "General Staff Meeting"}
                            </p>
                            <p className="mt-1 whitespace-pre-wrap text-slate-700">
                              {m.minutes || "—"}
                            </p>
                          </div>
                        ))}
                      </div>
                    </details>
                  ))}
                </div>
              ) : null}
            </div>
          ) : null}
        </Card>
      ) : null}
    </div>
  );
}
