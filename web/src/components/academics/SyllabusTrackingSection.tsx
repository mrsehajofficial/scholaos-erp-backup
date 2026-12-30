"use client";

import {
  BookOpen,
  Calendar,
  Check,
  Layers,
  Plus,
  Search,
  Settings2,
  SlidersHorizontal,
  UserCheck,
} from "lucide-react";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Badge,
  Button,
  Card,
  Input,
  PageHeader,
  Select,
  StatCard,
} from "@/components/ui/primitives";
import { listAcademicSessions, type AcademicSessionItem } from "@/lib/phase3-api";
import { SyllabusApprovalPanel } from "@/components/academics/SyllabusApprovalPanel";
import { SyllabusCheckpointPanel } from "@/components/academics/SyllabusCheckpointPanel";
import {
  assignSyllabusSubjectTeacher,
  bulkCreateSyllabusChapters,
  createSchoolSubjectForSyllabus,
  createSyllabusChapter,
  deleteSchoolSubjectFromSyllabus,
  deleteSyllabusChapter,
  getSyllabusMarkSettings,
  getSyllabusOverview,
  listSyllabusMarkRequests,
  resetSyllabusSemesterSchedule,
  type SyllabusChapterDetail,
  type SyllabusClassSubjectProgress,
  type SyllabusOverviewResponse,
  type SyllabusSectionSubjectProgress,
  type SyllabusSemesterSchedule,
  updateSyllabusChapter,
  upsertClassCurriculumSubjects,
  upsertSyllabusSemesterSchedule,
} from "@/lib/syllabus-api";

function calcDaysInclusive(startIso: string, endIso: string): number | null {
  if (!startIso || !endIso) return null;
  const s = new Date(`${startIso}T00:00:00Z`).getTime();
  const e = new Date(`${endIso}T00:00:00Z`).getTime();
  if (Number.isNaN(s) || Number.isNaN(e) || e < s) return null;
  return Math.round((e - s) / 86_400_000) + 1;
}

function pluralize(count: number, singular: string, plural?: string): string {
  return `${count} ${count === 1 ? singular : (plural ?? `${singular}s`)}`;
}

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function formatDateLabel(iso: string | null | undefined): string {
  if (!iso) return "—";
  const parts = iso.split("-");
  if (parts.length !== 3) return iso;
  const year = parts[0];
  const monthIdx = Number(parts[1]) - 1;
  const day = parts[2];
  if (monthIdx < 0 || monthIdx > 11) return iso;
  return `${day} ${SHORT_MONTHS[monthIdx]} ${year}`;
}

function formatFacultyName(raw: string | null | undefined): string {
  if (!raw) return "Unassigned";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toLowerCase() === "not assigned") return "Unassigned";
  return trimmed
    .split(",")
    .map((segment) => {
      const cleaned = segment
        .replace(/\s+\.+$/g, "")
        .replace(/^\.+\s+/g, "")
        .replace(/\s{2,}/g, " ")
        .trim();
      if (!cleaned) return "";
      return cleaned
        .split(" ")
        .map((word) =>
          word.length > 0 && word[0] === word[0].toLowerCase()
            ? word[0].toUpperCase() + word.slice(1)
            : word,
        )
        .join(" ");
    })
    .filter(Boolean)
    .join(", ") || "Unassigned";
}

export function SyllabusTrackingSection({
  roleMode = "admin",
  canApproveMarks = false,
}: {
  roleMode?: "admin" | "teacher" | "student";
  canApproveMarks?: boolean;
}) {
  const [sessions, setSessions] = useState<AcademicSessionItem[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState("");
  const [overview, setOverview] = useState<SyllabusOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);

  // Primary View & Scope Selection
  const [viewScope, setViewScope] = useState<"class_wise" | "all_classes_matrix">("class_wise");
  const [selectedClassId, setSelectedClassId] = useState("");
  const [selectedSectionId, setSelectedSectionId] = useState("");
  const [selectedSubjectId, setSelectedSubjectId] = useState("");

  // Admin Control #1: Per-Class Curriculum & Subject Catalog Manager
  const [showClassSubjectsEditor, setShowClassSubjectsEditor] = useState(false);
  const [checkedSubjectIds, setCheckedSubjectIds] = useState<Set<string>>(new Set());
  const [applyOtherClassIds, setApplyOtherClassIds] = useState<Set<string>>(new Set());
  const [newSubjectName, setNewSubjectName] = useState("");
  const [newSubjectCode, setNewSubjectCode] = useState("");
  const [savingClassSubjects, setSavingClassSubjects] = useState(false);

  // Admin Control #2: Semester Schedule Editor (School / Class / Class+Subject)
  const [showScheduleEditor, setShowScheduleEditor] = useState(false);
  const [timingScopeTarget, setTimingScopeTarget] = useState<
    "school" | "class" | "class_subject"
  >("school");
  const [sem1Start, setSem1Start] = useState("");
  const [sem1End, setSem1End] = useState("");
  const [sem2Start, setSem2Start] = useState("");
  const [sem2End, setSem2End] = useState("");
  const [savingSchedule, setSavingSchedule] = useState(false);

  // Admin Control #3: Inline Faculty Assignment
  const [showAssignTeacher, setShowAssignTeacher] = useState(false);
  const [assignTeacherId, setAssignTeacherId] = useState("");
  const [assignSectionId, setAssignSectionId] = useState("all");
  const [savingTeacher, setSavingTeacher] = useState(false);

  // Admin Control #4: Per-Chapter Schedule & Weight Modal
  const [editingChapter, setEditingChapter] = useState<SyllabusChapterDetail | null>(null);
  const [editChTitle, setEditChTitle] = useState("");
  const [editChCode, setEditChCode] = useState("");
  const [editChNumber, setEditChNumber] = useState("1");
  const [editChSemester, setEditChSemester] = useState<1 | 2>(1);
  const [editChWeight, setEditChWeight] = useState("4");
  const [editChCustomStart, setEditChCustomStart] = useState("");
  const [editChCustomEnd, setEditChCustomEnd] = useState("");
  const [savingChapterEdit, setSavingChapterEdit] = useState(false);

  // Add Chapter / Bulk Add Drawer
  const [showAddChapterPanel, setShowAddChapterPanel] = useState(false);
  const [addMode, setAddMode] = useState<"single" | "bulk">("single");
  const [formSemester, setFormSemester] = useState<1 | 2>(1);
  const [formTitle, setFormTitle] = useState("");
  const [formUnitCode, setFormUnitCode] = useState("");
  const [formHours, setFormHours] = useState("10");
  const [formCustomStart, setFormCustomStart] = useState("");
  const [formCustomEnd, setFormCustomEnd] = useState("");
  const [bulkText, setBulkText] = useState("");
  const [savingChapter, setSavingChapter] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState("");
  const [semesterFilter, setSemesterFilter] = useState<"all" | "1" | "2">("all");
  const [statusFilter, setStatusFilter] = useState<"all" | "completed" | "pending" | "overdue">(
    "all",
  );
  const [subjectStatusFilter, setSubjectStatusFilter] = useState<
    "all" | "pending_subjects" | "pending_chapters" | "overdue" | "unconfigured" | "completed"
  >("all");
  const [subjectSearch, setSubjectSearch] = useState("");
  const [matrixClassFilter, setMatrixClassFilter] = useState("all");
  const [matrixSectionFilter, setMatrixSectionFilter] = useState("all");
  const [matrixSubjectFilter, setMatrixSubjectFilter] = useState("all");
  const [matrixStatusFilter, setMatrixStatusFilter] = useState<
    "all" | "pending_subjects" | "pending_chapters" | "overdue" | "unconfigured" | "completed"
  >("all");

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [requiresApproval, setRequiresApproval] = useState(false);
  const [myPending, setMyPending] = useState<Set<string>>(new Set());

  const loadMyPending = useCallback(async () => {
    if (roleMode !== "teacher") return;
    try {
      const [s, list] = await Promise.all([
        getSyllabusMarkSettings(),
        listSyllabusMarkRequests("pending"),
      ]);
      setRequiresApproval(s.requires_approval);
      setMyPending(new Set(list.map((r) => `${r.topic_id}:${r.section_id}:${r.milestone}`)));
    } catch {
      setMyPending(new Set());
    }
  }, [roleMode]);

  useEffect(() => {
    void loadMyPending();
  }, [loadMyPending]);

  const loadSessions = useCallback(async () => {
    try {
      const sess = await listAcademicSessions();
      setSessions(sess);
      if (sess.length > 0 && !selectedSessionId) {
        const active = sess.find((s) => s.is_active) ?? sess[0];
        setSelectedSessionId(active.id);
      }
    } catch {
      // Student/parent roles resolve active session directly via overview
    }
  }, [selectedSessionId]);

  const loadOverview = useCallback(async (sessionId?: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await getSyllabusOverview({
        academic_session_id: sessionId || undefined,
      });
      setOverview(res);

      setSelectedClassId((prev) => {
        if (prev && res.available_classes.some((c) => c.id === prev)) return prev;
        return res.available_classes[0]?.id ?? "";
      });
      setAssignTeacherId((prev) => {
        if (prev && res.all_teachers.some((t) => t.id === prev)) return prev;
        return res.all_teachers[0]?.id ?? "";
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load syllabus tracking.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  useEffect(() => {
    void loadOverview(selectedSessionId || undefined);
  }, [selectedSessionId, loadOverview]);

  const selectedClass = useMemo(
    () => overview?.available_classes.find((c) => c.id === selectedClassId) ?? null,
    [overview, selectedClassId],
  );

  const sectionsForSelectedClass = useMemo(() => {
    if (!overview || !selectedClassId) return [];
    const rawSecs = overview.class_sections_map?.[selectedClassId] ?? [];
    if (overview.is_teacher_scoped) {
      const allowedSecIds = new Set(
        (overview.allowed_section_triples ?? [])
          .filter((t) => t.class_id === selectedClassId)
          .map((t) => t.section_id),
      );
      return rawSecs.filter((s) => allowedSecIds.has(s.id));
    }
    return rawSecs;
  }, [overview, selectedClassId]);

  useEffect(() => {
    if (sectionsForSelectedClass.length === 0) {
      setSelectedSectionId("");
      return;
    }
    if (selectedSectionId === "all_sections" && sectionsForSelectedClass.length > 1) {
      return;
    }
    if (!sectionsForSelectedClass.some((s) => s.id === selectedSectionId)) {
      setSelectedSectionId(sectionsForSelectedClass[0].id);
    }
  }, [sectionsForSelectedClass, selectedSectionId]);

  const selectedSection = useMemo(
    () =>
      selectedSectionId && selectedSectionId !== "all_sections"
        ? sectionsForSelectedClass.find((s) => s.id === selectedSectionId) ?? null
        : null,
    [sectionsForSelectedClass, selectedSectionId],
  );

  const isComparingAllSections =
    selectedSectionId === "all_sections" && sectionsForSelectedClass.length > 1;

  const pairProgressMap = useMemo(() => {
    const map: Record<string, SyllabusClassSubjectProgress> = {};
    for (const row of overview?.subject_progress ?? []) {
      map[`${row.class_id}:${row.subject_id}`] = row;
    }
    return map;
  }, [overview]);

  const sectionProgressMap = useMemo(() => {
    const map: Record<string, SyllabusSectionSubjectProgress> = {};
    for (const row of overview?.section_subject_progress ?? []) {
      map[`${row.class_id}:${row.section_id}:${row.subject_id}`] = row;
    }
    return map;
  }, [overview]);

  const subjectsForSelectedClass = useMemo(() => {
    if (!overview || !selectedClassId) return [];
    if (overview.is_teacher_scoped) {
      const allowedSids = new Set(
        selectedSection && overview.allowed_section_triples?.length > 0
          ? overview.allowed_section_triples
              .filter(
                (t) => t.class_id === selectedClassId && t.section_id === selectedSection.id,
              )
              .map((t) => t.subject_id)
          : overview.allowed_pairs
              .filter((p) => p.class_id === selectedClassId)
              .map((p) => p.subject_id),
      );
      return overview.available_subjects.filter((s) => allowedSids.has(s.id));
    }
    const mappedIds = overview.class_subjects_map?.[selectedClassId];
    if (!mappedIds) {
      return overview.available_subjects;
    }
    const idSet = new Set(mappedIds);
    return overview.available_subjects.filter((s) => idSet.has(s.id));
  }, [overview, selectedClassId, selectedSection]);

  useEffect(() => {
    if (subjectsForSelectedClass.length === 0) {
      setSelectedSubjectId("");
      return;
    }
    if (selectedSubjectId === "all_class_subjects") return;
    if (!subjectsForSelectedClass.some((s) => s.id === selectedSubjectId)) {
      setSelectedSubjectId(subjectsForSelectedClass[0].id);
    }
  }, [subjectsForSelectedClass, selectedSubjectId]);

  useEffect(() => {
    if (!overview || !selectedClassId) return;
    const mapped = overview.class_subjects_map?.[selectedClassId] ?? [];
    setCheckedSubjectIds(new Set(mapped));
    setApplyOtherClassIds(new Set());
  }, [overview, selectedClassId]);

  useEffect(() => {
    setAssignSectionId(selectedSection ? selectedSection.id : "all");
  }, [selectedClassId, selectedSection, selectedSubjectId]);

  const selectedSubject = useMemo(
    () =>
      selectedSubjectId === "all_class_subjects"
        ? null
        : subjectsForSelectedClass.find((s) => s.id === selectedSubjectId) ?? null,
    [subjectsForSelectedClass, selectedSubjectId],
  );

  const resolveEffectiveSchedule = useCallback(
    (cid: string | null, sid: string | null): SyllabusSemesterSchedule | null => {
      if (!overview) return null;
      if (cid && sid) {
        const exactPair = overview.scoped_schedules.find(
          (s) => s.class_id === cid && s.subject_id === sid,
        );
        if (exactPair) return exactPair;
      }
      if (cid) {
        const exactCls = overview.scoped_schedules.find(
          (s) => s.class_id === cid && !s.subject_id,
        );
        if (exactCls) return exactCls;
      }
      return overview.schedule;
    },
    [overview],
  );

  const activeEffectiveSchedule = useMemo(
    () => resolveEffectiveSchedule(selectedClassId || null, selectedSubject?.id ?? null),
    [resolveEffectiveSchedule, selectedClassId, selectedSubject],
  );

  useEffect(() => {
    if (!overview) return;
    let targetSched: SyllabusSemesterSchedule | null = null;
    if (timingScopeTarget === "class_subject" && selectedClassId && selectedSubject) {
      targetSched = resolveEffectiveSchedule(selectedClassId, selectedSubject.id);
    } else if (timingScopeTarget === "class" && selectedClassId) {
      targetSched = resolveEffectiveSchedule(selectedClassId, null);
    } else {
      targetSched = overview.schedule;
    }
    if (targetSched) {
      setSem1Start(targetSched.sem1_start_date);
      setSem1End(targetSched.sem1_end_date);
      setSem2Start(targetSched.sem2_start_date);
      setSem2End(targetSched.sem2_end_date);
    }
  }, [overview, timingScopeTarget, selectedClassId, selectedSubject, resolveEffectiveSchedule]);

  const hasExactScopeOverride = useMemo(() => {
    if (!overview) return false;
    if (timingScopeTarget === "class_subject" && selectedClassId && selectedSubject) {
      return overview.scoped_schedules.some(
        (s) => s.class_id === selectedClassId && s.subject_id === selectedSubject.id,
      );
    }
    if (timingScopeTarget === "class" && selectedClassId) {
      return overview.scoped_schedules.some(
        (s) => s.class_id === selectedClassId && !s.subject_id,
      );
    }
    return false;
  }, [overview, timingScopeTarget, selectedClassId, selectedSubject]);

  const selectedPairProgress = useMemo(() => {
    if (!selectedClassId || !selectedSubject) return null;
    return pairProgressMap[`${selectedClassId}:${selectedSubject.id}`] ?? null;
  }, [pairProgressMap, selectedClassId, selectedSubject]);

  const selectedSectionProgress = useMemo(() => {
    if (!selectedClassId || !selectedSection || !selectedSubject) return null;
    return (
      sectionProgressMap[`${selectedClassId}:${selectedSection.id}:${selectedSubject.id}`] ?? null
    );
  }, [sectionProgressMap, selectedClassId, selectedSection, selectedSubject]);

  const activeTeachersList = useMemo(() => {
    if (selectedSectionProgress) return selectedSectionProgress.teachers;
    if (selectedPairProgress) return selectedPairProgress.teachers;
    return [];
  }, [selectedSectionProgress, selectedPairProgress]);

  const activeTeacherSummary = useMemo(() => {
    if (!selectedClassId) return "Unassigned";
    if (selectedSubject) {
      if (selectedSection && selectedSectionProgress) {
        return formatFacultyName(selectedSectionProgress.teacher_display);
      }
      return formatFacultyName(selectedPairProgress?.teacher_display);
    }
    const names = new Set<string>();
    for (const s of subjectsForSelectedClass) {
      if (selectedSection) {
        const sp = sectionProgressMap[`${selectedClassId}:${selectedSection.id}:${s.id}`];
        for (const t of sp?.teachers ?? []) {
          names.add(formatFacultyName(t.teacher_name));
        }
      } else {
        const p = pairProgressMap[`${selectedClassId}:${s.id}`];
        for (const t of p?.teachers ?? []) {
          names.add(formatFacultyName(t.teacher_name));
        }
      }
    }
    return names.size > 0 ? Array.from(names).join(", ") : "Unassigned";
  }, [
    selectedClassId,
    selectedSection,
    selectedSubject,
    selectedSectionProgress,
    selectedPairProgress,
    subjectsForSelectedClass,
    sectionProgressMap,
    pairProgressMap,
  ]);

  const classRollups = useMemo(() => {
    const map: Record<
      string,
      { total: number; completed: number; pct: number; subjCount: number; secCount: number }
    > = {};
    for (const c of overview?.available_classes ?? []) {
      const sCount = overview?.class_subjects_map?.[c.id]?.length ?? 0;
      const secCount = overview?.class_sections_map?.[c.id]?.length ?? 0;
      map[c.id] = { total: 0, completed: 0, pct: 0, subjCount: sCount, secCount };
    }
    const secRows = overview?.section_subject_progress ?? [];
    if (secRows.length > 0) {
      for (const sr of secRows) {
        const r = map[sr.class_id];
        if (!r) continue;
        r.total += sr.total_chapters;
        r.completed += sr.completed_chapters;
      }
    } else {
      for (const ch of overview?.chapters ?? []) {
        const r = map[ch.class_id];
        if (!r) continue;
        r.total += 1;
        if (ch.is_completed) r.completed += 1;
      }
    }
    for (const cid of Object.keys(map)) {
      const r = map[cid];
      r.pct = r.total > 0 ? Math.round((r.completed / r.total) * 100) : 0;
    }
    return map;
  }, [overview]);

  const sectionComparisonCards = useMemo(() => {
    if (!overview || !selectedClassId) return [];
    return sectionsForSelectedClass.map((sec) => {
      if (selectedSubject) {
        const sp = sectionProgressMap[`${selectedClassId}:${sec.id}:${selectedSubject.id}`];
        return {
          section: sec,
          teacherDisplay: formatFacultyName(sp?.teacher_display),
          total: sp?.total_chapters ?? 0,
          completed: sp?.completed_chapters ?? 0,
          pending: sp?.pending_chapters ?? 0,
          overdue: sp?.overdue_chapters ?? 0,
          overallPct: sp?.overall_completion_pct ?? 0,
          sem1Total: sp?.sem1_total ?? 0,
          sem1Completed: sp?.sem1_completed ?? 0,
          sem1Pct: sp?.sem1_completion_pct ?? 0,
          sem2Total: sp?.sem2_total ?? 0,
          sem2Completed: sp?.sem2_completed ?? 0,
          sem2Pct: sp?.sem2_completion_pct ?? 0,
        };
      }
      let total = 0;
      let completed = 0;
      let overdue = 0;
      let sem1Total = 0;
      let sem1Completed = 0;
      let sem2Total = 0;
      let sem2Completed = 0;
      const tNames = new Set<string>();
      for (const s of subjectsForSelectedClass) {
        const sp = sectionProgressMap[`${selectedClassId}:${sec.id}:${s.id}`];
        if (!sp) continue;
        total += sp.total_chapters;
        completed += sp.completed_chapters;
        overdue += sp.overdue_chapters;
        sem1Total += sp.sem1_total;
        sem1Completed += sp.sem1_completed;
        sem2Total += sp.sem2_total;
        sem2Completed += sp.sem2_completed;
        for (const t of sp.teachers) tNames.add(formatFacultyName(t.teacher_name));
      }
      return {
        section: sec,
        teacherDisplay: tNames.size > 0 ? Array.from(tNames).join(", ") : "Unassigned",
        total,
        completed,
        pending: total - completed,
        overdue,
        overallPct: total > 0 ? Math.round((completed / total) * 1000) / 10 : 0,
        sem1Total,
        sem1Completed,
        sem1Pct: sem1Total > 0 ? Math.round((sem1Completed / sem1Total) * 1000) / 10 : 0,
        sem2Total,
        sem2Completed,
        sem2Pct: sem2Total > 0 ? Math.round((sem2Completed / sem2Total) * 1000) / 10 : 0,
      };
    });
  }, [
    overview,
    selectedClassId,
    sectionsForSelectedClass,
    selectedSubject,
    subjectsForSelectedClass,
    sectionProgressMap,
  ]);

  const scopedChapters = useMemo(() => {
    if (!overview || !selectedClassId) return [];
    return overview.chapters
      .filter((ch) => {
        if (ch.class_id !== selectedClassId) return false;
        if (
          selectedSubjectId &&
          selectedSubjectId !== "all_class_subjects" &&
          ch.subject_id !== selectedSubjectId
        ) {
          return false;
        }
        return true;
      })
      .map((ch) => {
        if (selectedSection && ch.section_progress?.[selectedSection.id]) {
          const sp = ch.section_progress[selectedSection.id];
          return {
            ...ch,
            section_id: sp.section_id,
            teacher_display: sp.teacher_display,
            reading_completed: sp.reading_completed,
            notebook_completed: sp.notebook_completed,
            test_completed: sp.test_completed,
            unit_test_completed: sp.unit_test_completed,
            status_label: sp.status_label,
            is_completed: sp.is_completed,
            missing_milestones: sp.missing_milestones,
            completed_milestones_count: sp.completed_milestones_count,
            chapter_completion_pct: sp.chapter_completion_pct,
            completion_status: sp.completion_status,
            completed_at: sp.completed_at,
            updated_by_name: sp.updated_by_name,
            updated_at: sp.updated_at,
            is_overdue: sp.is_overdue,
          };
        }
        return ch;
      });
  }, [overview, selectedClassId, selectedSubjectId, selectedSection]);

  const scopedStats = useMemo(() => {
    const s1Days = activeEffectiveSchedule?.sem1_total_days ?? 0;
    const s2Days = activeEffectiveSchedule?.sem2_total_days ?? 0;
    const sem1 = scopedChapters.filter((c) => c.semester === 1);
    const sem2 = scopedChapters.filter((c) => c.semester === 2);

    if (isComparingAllSections && sectionComparisonCards.length > 0) {
      const secSem1Total = sectionComparisonCards.reduce((acc, s) => acc + s.sem1Total, 0);
      const secSem1Comp = sectionComparisonCards.reduce((acc, s) => acc + s.sem1Completed, 0);
      const secSem2Total = sectionComparisonCards.reduce((acc, s) => acc + s.sem2Total, 0);
      const secSem2Comp = sectionComparisonCards.reduce((acc, s) => acc + s.sem2Completed, 0);
      const secTotal = secSem1Total + secSem2Total;
      const secComp = secSem1Comp + secSem2Comp;
      const secOverdue = sectionComparisonCards.reduce((acc, s) => acc + s.overdue, 0);
      const avgMsPct =
        scopedChapters.length > 0
          ? Math.round(
              (scopedChapters.reduce((acc, c) => acc + (c.chapter_completion_pct ?? 0), 0) /
                scopedChapters.length) *
                10,
            ) / 10
          : 0;
      const sem1MsPct =
        sem1.length > 0
          ? Math.round(
              (sem1.reduce((acc, c) => acc + (c.chapter_completion_pct ?? 0), 0) / sem1.length) *
                10,
            ) / 10
          : 0;
      const sem2MsPct =
        sem2.length > 0
          ? Math.round(
              (sem2.reduce((acc, c) => acc + (c.chapter_completion_pct ?? 0), 0) / sem2.length) *
                10,
            ) / 10
          : 0;
      return {
        total: secTotal,
        completed: secComp,
        pending: secTotal - secComp,
        overdue: secOverdue,
        overallPct: secTotal > 0 ? Math.round((secComp / secTotal) * 1000) / 10 : 0,
        milestonePct: avgMsPct,
        sem1Total: secSem1Total,
        sem1Completed: secSem1Comp,
        sem1Pending: secSem1Total - secSem1Comp,
        sem1Pct: secSem1Total > 0 ? Math.round((secSem1Comp / secSem1Total) * 1000) / 10 : 0,
        sem1MilestonePct: sem1MsPct,
        sem1DaysPerChapter:
          sem1.length > 0 && selectedSubject ? Math.round((s1Days / sem1.length) * 10) / 10 : null,
        sem2Total: secSem2Total,
        sem2Completed: secSem2Comp,
        sem2Pending: secSem2Total - secSem2Comp,
        sem2Pct: secSem2Total > 0 ? Math.round((secSem2Comp / secSem2Total) * 1000) / 10 : 0,
        sem2MilestonePct: sem2MsPct,
        sem2DaysPerChapter:
          sem2.length > 0 && selectedSubject ? Math.round((s2Days / sem2.length) * 10) / 10 : null,
      };
    }

    const sem1Comp = sem1.filter((c) => c.is_completed).length;
    const sem2Comp = sem2.filter((c) => c.is_completed).length;
    const total = scopedChapters.length;
    const completed = sem1Comp + sem2Comp;
    const overdue = scopedChapters.filter((c) => c.is_overdue).length;
    const sem1MsDone = sem1.reduce((acc, c) => acc + c.completed_milestones_count, 0);
    const sem2MsDone = sem2.reduce((acc, c) => acc + c.completed_milestones_count, 0);
    const totMsDone = sem1MsDone + sem2MsDone;

    return {
      total,
      completed,
      pending: total - completed,
      overdue,
      overallPct: total > 0 ? Math.round((completed / total) * 1000) / 10 : 0,
      milestonePct: total > 0 ? Math.round((totMsDone / (total * 4)) * 1000) / 10 : 0,
      sem1Total: sem1.length,
      sem1Completed: sem1Comp,
      sem1Pending: sem1.length - sem1Comp,
      sem1Pct: sem1.length > 0 ? Math.round((sem1Comp / sem1.length) * 1000) / 10 : 0,
      sem1MilestonePct:
        sem1.length > 0 ? Math.round((sem1MsDone / (sem1.length * 4)) * 1000) / 10 : 0,
      sem1DaysPerChapter:
        sem1.length > 0 && selectedSubject ? Math.round((s1Days / sem1.length) * 10) / 10 : null,
      sem2Total: sem2.length,
      sem2Completed: sem2Comp,
      sem2Pending: sem2.length - sem2Comp,
      sem2Pct: sem2.length > 0 ? Math.round((sem2Comp / sem2.length) * 1000) / 10 : 0,
      sem2MilestonePct:
        sem2.length > 0 ? Math.round((sem2MsDone / (sem2.length * 4)) * 1000) / 10 : 0,
      sem2DaysPerChapter:
        sem2.length > 0 && selectedSubject ? Math.round((s2Days / sem2.length) * 10) / 10 : null,
    };
  }, [
    scopedChapters,
    activeEffectiveSchedule,
    selectedSubject,
    isComparingAllSections,
    sectionComparisonCards,
  ]);

  const filteredChapters = useMemo(() => {
    const q = search.trim().toLowerCase();
    return scopedChapters.filter((ch) => {
      if (semesterFilter !== "all" && String(ch.semester) !== semesterFilter) return false;
      if (statusFilter === "completed" && !ch.is_completed) return false;
      if (statusFilter === "pending" && ch.is_completed) return false;
      if (statusFilter === "overdue" && !ch.is_overdue) return false;
      if (!q) return true;
      return (
        ch.title.toLowerCase().includes(q) ||
        ch.unit_code.toLowerCase().includes(q) ||
        ch.subject_name.toLowerCase().includes(q) ||
        ch.teacher_display.toLowerCase().includes(q) ||
        ch.description.toLowerCase().includes(q)
      );
    });
  }, [scopedChapters, semesterFilter, statusFilter, search]);

  const distinctSectionNames = useMemo(() => {
    const names = new Set<string>();
    for (const row of overview?.section_subject_progress ?? []) {
      if (row.section_name) names.add(row.section_name);
    }
    return Array.from(names).sort();
  }, [overview]);

  const allSectionMatrixRows = useMemo(() => {
    if (!overview) return [];
    const classesWithSecs = new Set(
      overview.section_subject_progress.map((r) => r.class_id),
    );
    const fallbackRows: SyllabusSectionSubjectProgress[] = overview.subject_progress
      .filter((r) => !classesWithSecs.has(r.class_id))
      .map((r) => ({
        ...r,
        section_id: "",
        section_name: "Default",
      }));
    return [...overview.section_subject_progress, ...fallbackRows];
  }, [overview]);

  const matchesSubjectStatus = useCallback(
    (
      tot: number,
      pending: number,
      overdue: number,
      filterMode:
        | "all"
        | "pending_subjects"
        | "pending_chapters"
        | "overdue"
        | "unconfigured"
        | "completed",
    ) => {
      const isCompletedSubj = tot > 0 && pending === 0;
      if (filterMode === "pending_subjects") return !isCompletedSubj;
      if (filterMode === "pending_chapters") return tot > 0 && pending > 0;
      if (filterMode === "overdue") return overdue > 0;
      if (filterMode === "unconfigured") return tot === 0;
      if (filterMode === "completed") return isCompletedSubj;
      return true;
    },
    [],
  );

  const step3SubjectCounts = useMemo(() => {
    let pendingSubjects = 0;
    let pendingChapters = 0;
    let overdue = 0;
    let unconfigured = 0;
    let completed = 0;
    for (const subj of subjectsForSelectedClass) {
      const sp =
        selectedClass && selectedSection
          ? sectionProgressMap[`${selectedClass.id}:${selectedSection.id}:${subj.id}`]
          : null;
      const p = sp ?? (selectedClass ? pairProgressMap[`${selectedClass.id}:${subj.id}`] : null);
      const tot = p?.total_chapters ?? 0;
      const pend = p?.pending_chapters ?? 0;
      const ovd = p?.overdue_chapters ?? 0;
      const isComp = tot > 0 && pend === 0;
      if (!isComp) pendingSubjects += 1;
      if (tot > 0 && pend > 0) pendingChapters += 1;
      if (ovd > 0) overdue += 1;
      if (tot === 0) unconfigured += 1;
      if (isComp) completed += 1;
    }
    return {
      all: subjectsForSelectedClass.length,
      pendingSubjects,
      pendingChapters,
      overdue,
      unconfigured,
      completed,
    };
  }, [
    subjectsForSelectedClass,
    selectedClass,
    selectedSection,
    sectionProgressMap,
    pairProgressMap,
  ]);

  const filteredStep3Subjects = useMemo(() => {
    const q = subjectSearch.trim().toLowerCase();
    return subjectsForSelectedClass.filter((subj) => {
      const sp =
        selectedClass && selectedSection
          ? sectionProgressMap[`${selectedClass.id}:${selectedSection.id}:${subj.id}`]
          : null;
      const p = sp ?? (selectedClass ? pairProgressMap[`${selectedClass.id}:${subj.id}`] : null);
      const tot = p?.total_chapters ?? 0;
      const pend = p?.pending_chapters ?? 0;
      const ovd = p?.overdue_chapters ?? 0;
      if (!matchesSubjectStatus(tot, pend, ovd, subjectStatusFilter)) return false;
      if (!q) return true;
      const tDisp = (p?.teacher_display || "").toLowerCase();
      return (
        subj.name.toLowerCase().includes(q) ||
        subj.code.toLowerCase().includes(q) ||
        tDisp.includes(q)
      );
    });
  }, [
    subjectsForSelectedClass,
    selectedClass,
    selectedSection,
    sectionProgressMap,
    pairProgressMap,
    subjectStatusFilter,
    subjectSearch,
    matchesSubjectStatus,
  ]);

  useEffect(() => {
    if (subjectStatusFilter === "all" && !subjectSearch.trim()) return;
    if (selectedSubjectId === "all_class_subjects") return;
    if (
      filteredStep3Subjects.length > 0 &&
      !filteredStep3Subjects.some((s) => s.id === selectedSubjectId)
    ) {
      setSelectedSubjectId(filteredStep3Subjects[0].id);
    }
  }, [filteredStep3Subjects, selectedSubjectId, subjectStatusFilter, subjectSearch]);

  const matrixStatusCounts = useMemo(() => {
    let pendingSubjects = 0;
    let pendingChapters = 0;
    let overdue = 0;
    let unconfigured = 0;
    let completed = 0;
    for (const row of allSectionMatrixRows) {
      const isComp = row.total_chapters > 0 && row.pending_chapters === 0;
      if (!isComp) pendingSubjects += 1;
      if (row.total_chapters > 0 && row.pending_chapters > 0) pendingChapters += 1;
      if (row.overdue_chapters > 0) overdue += 1;
      if (row.total_chapters === 0) unconfigured += 1;
      if (isComp) completed += 1;
    }
    return {
      all: allSectionMatrixRows.length,
      pendingSubjects,
      pendingChapters,
      overdue,
      unconfigured,
      completed,
    };
  }, [allSectionMatrixRows]);

  const filteredMatrix = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allSectionMatrixRows.filter((row) => {
      if (matrixClassFilter !== "all" && row.class_id !== matrixClassFilter) return false;
      if (matrixSectionFilter !== "all" && row.section_name !== matrixSectionFilter) return false;
      if (matrixSubjectFilter !== "all" && row.subject_id !== matrixSubjectFilter) return false;
      if (
        !matchesSubjectStatus(
          row.total_chapters,
          row.pending_chapters,
          row.overdue_chapters,
          matrixStatusFilter,
        )
      ) {
        return false;
      }
      if (!q) return true;
      return (
        row.class_name.toLowerCase().includes(q) ||
        row.section_name.toLowerCase().includes(q) ||
        row.subject_name.toLowerCase().includes(q) ||
        row.subject_code.toLowerCase().includes(q) ||
        row.teacher_display.toLowerCase().includes(q)
      );
    });
  }, [
    allSectionMatrixRows,
    matrixClassFilter,
    matrixSectionFilter,
    matrixSubjectFilter,
    matrixStatusFilter,
    matchesSubjectStatus,
    search,
  ]);

  const handleSaveClassSubjects = async (resetToDefault = false) => {
    if (!overview || !selectedClassId) return;
    setSavingClassSubjects(true);
    setError(null);
    setNotice(null);
    try {
      const res = await upsertClassCurriculumSubjects({
        class_id: selectedClassId,
        subject_ids: Array.from(checkedSubjectIds),
        also_apply_to_class_ids: Array.from(applyOtherClassIds),
        reset_to_default: resetToDefault,
      });
      setShowClassSubjectsEditor(false);
      setNotice(
        resetToDefault
          ? `Reset Class ${selectedClass?.name ?? ""} curriculum back to the default catalog.`
          : `Saved ${pluralize(res.subject_count, "subject")} across ${pluralize(res.updated_classes, "class", "classes")}.`,
      );
      await loadOverview(overview.schedule.academic_session_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save class subjects.");
    } finally {
      setSavingClassSubjects(false);
    }
  };

  const handleCreateNewSubject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overview || !newSubjectName.trim()) return;
    setSavingClassSubjects(true);
    setError(null);
    setNotice(null);
    try {
      const created = await createSchoolSubjectForSyllabus({
        name: newSubjectName.trim(),
        code: newSubjectCode.trim() || undefined,
      });
      const nextChecked = new Set(checkedSubjectIds);
      nextChecked.add(created.id);
      if (selectedClassId) {
        await upsertClassCurriculumSubjects({
          class_id: selectedClassId,
          subject_ids: Array.from(nextChecked),
        });
      }
      setNewSubjectName("");
      setNewSubjectCode("");
      setNotice(
        `Added "${created.name} (${created.code})" and assigned it to Class ${selectedClass?.name ?? ""}.`,
      );
      await loadOverview(overview.schedule.academic_session_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create subject.");
    } finally {
      setSavingClassSubjects(false);
    }
  };

  const handleDeleteSchoolSubject = async (subjId: string, subjName: string) => {
    if (!overview) return;
    if (
      !window.confirm(
        `Permanently delete subject "${subjName}" from the school catalog?`,
      )
    ) {
      return;
    }
    setSavingClassSubjects(true);
    setError(null);
    setNotice(null);
    try {
      await deleteSchoolSubjectFromSyllabus(subjId);
      setNotice(`Removed "${subjName}" from the school subject catalog.`);
      await loadOverview(overview.schedule.academic_session_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete subject.");
    } finally {
      setSavingClassSubjects(false);
    }
  };

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overview) return;
    setSavingSchedule(true);
    setError(null);
    setNotice(null);
    const scopeCid =
      timingScopeTarget === "class" || timingScopeTarget === "class_subject"
        ? selectedClassId || null
        : null;
    const scopeSid =
      timingScopeTarget === "class_subject" ? selectedSubject?.id ?? null : null;
    try {
      await upsertSyllabusSemesterSchedule({
        academic_session_id: overview.schedule.academic_session_id,
        class_id: scopeCid,
        subject_id: scopeSid,
        sem1_start_date: sem1Start,
        sem1_end_date: sem1End,
        sem2_start_date: sem2Start,
        sem2_end_date: sem2End,
      });
      setShowScheduleEditor(false);
      setNotice(
        timingScopeTarget === "class_subject"
          ? `Saved custom semester schedule for Class ${selectedClass?.name} — ${selectedSubject?.name}.`
          : timingScopeTarget === "class"
            ? `Saved custom semester schedule for Class ${selectedClass?.name}.`
            : "Saved school-wide Semester 1 and Semester 2 schedule.",
      );
      await loadOverview(overview.schedule.academic_session_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save semester schedule.");
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleResetScopedSchedule = async () => {
    if (!overview) return;
    const scopeCid =
      timingScopeTarget === "class" || timingScopeTarget === "class_subject"
        ? selectedClassId || null
        : null;
    const scopeSid =
      timingScopeTarget === "class_subject" ? selectedSubject?.id ?? null : null;
    if (!scopeCid) return;
    setSavingSchedule(true);
    setError(null);
    setNotice(null);
    try {
      await resetSyllabusSemesterSchedule({
        academic_session_id: overview.schedule.academic_session_id,
        class_id: scopeCid,
        subject_id: scopeSid,
      });
      setNotice("Reverted custom schedule override back to the school schedule.");
      await loadOverview(overview.schedule.academic_session_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reset custom schedule.");
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleAssignSubjectTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overview || !selectedClassId || !selectedSubject || !assignTeacherId) return;
    setSavingTeacher(true);
    setError(null);
    setNotice(null);
    try {
      const res = await assignSyllabusSubjectTeacher({
        academic_session_id: overview.schedule.academic_session_id,
        class_id: selectedClassId,
        subject_id: selectedSubject.id,
        teacher_id: assignTeacherId,
        section_id: assignSectionId === "all" ? null : assignSectionId,
      });
      setShowAssignTeacher(false);
      setNotice(
        `Assigned ${formatFacultyName(res.teacher_name)} to ${selectedSubject.name} in Class ${selectedClass?.name ?? ""} (${pluralize(res.sections_updated, "section")}).`,
      );
      await loadOverview(overview.schedule.academic_session_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to assign subject faculty.");
    } finally {
      setSavingTeacher(false);
    }
  };

  const handleAddSingleChapter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overview || !selectedClassId || !selectedSubject || !formTitle.trim()) return;
    if ((formCustomStart && !formCustomEnd) || (!formCustomStart && formCustomEnd)) {
      setError(
        "Provide both a custom start date and custom end date, or leave both blank for automatic schedule allocation.",
      );
      return;
    }
    setSavingChapter(true);
    setError(null);
    setNotice(null);
    try {
      await createSyllabusChapter({
        academic_session_id: overview.schedule.academic_session_id,
        class_id: selectedClassId,
        subject_id: selectedSubject.id,
        semester: formSemester,
        unit_code: formUnitCode.trim(),
        title: formTitle.trim(),
        planned_hours: Number(formHours) || 10,
        custom_start_date: formCustomStart || null,
        custom_end_date: formCustomEnd || null,
      });
      setFormTitle("");
      setFormUnitCode("");
      setFormCustomStart("");
      setFormCustomEnd("");
      setNotice(
        `Added chapter to Class ${selectedClass?.name ?? ""} — ${selectedSubject.name} (Semester ${formSemester}).`,
      );
      await loadOverview(overview.schedule.academic_session_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add chapter.");
    } finally {
      setSavingChapter(false);
    }
  };

  const handleBulkAddChapters = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overview || !selectedClassId || !selectedSubject) return;
    const lines = bulkText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length >= 2);
    if (lines.length === 0) {
      setError("Enter at least one chapter title (one chapter per line).");
      return;
    }
    setSavingChapter(true);
    setError(null);
    setNotice(null);
    try {
      await bulkCreateSyllabusChapters({
        academic_session_id: overview.schedule.academic_session_id,
        class_id: selectedClassId,
        subject_id: selectedSubject.id,
        semester: formSemester,
        chapters: lines.map((line) => ({
          title: line,
          planned_hours: Number(formHours) || 10,
        })),
      });
      setBulkText("");
      setNotice(
        `Added ${pluralize(lines.length, "chapter")} to Class ${selectedClass?.name ?? ""} — ${selectedSubject.name} (Semester ${formSemester}).`,
      );
      await loadOverview(overview.schedule.academic_session_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to import chapters.");
    } finally {
      setSavingChapter(false);
    }
  };

  const openChapterTimingModal = (ch: SyllabusChapterDetail) => {
    setEditingChapter(ch);
    setEditChTitle(ch.title);
    setEditChCode(ch.unit_code);
    setEditChNumber(String(ch.chapter_number));
    setEditChSemester(ch.semester);
    setEditChWeight(String(ch.planned_hours));
    setEditChCustomStart(ch.custom_start_date ?? "");
    setEditChCustomEnd(ch.custom_end_date ?? "");
  };

  const handleSaveChapterTimingEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!overview || !editingChapter) return;
    if ((editChCustomStart && !editChCustomEnd) || (!editChCustomStart && editChCustomEnd)) {
      setError("Set both custom start and end dates, or clear both for automatic allocation.");
      return;
    }
    setSavingChapterEdit(true);
    setError(null);
    setNotice(null);
    const clearingDates = !editChCustomStart && !editChCustomEnd;
    try {
      await updateSyllabusChapter(
        editingChapter.id,
        overview.is_teacher_scoped
          ? {
              planned_hours: Number(editChWeight) || 10,
              clear_custom_dates: clearingDates,
              custom_start_date: clearingDates ? undefined : editChCustomStart,
              custom_end_date: clearingDates ? undefined : editChCustomEnd,
            }
          : {
              title: editingChapter.title,
              unit_code: editChCode.trim(),
              chapter_number: Number(editChNumber) || 1,
              semester: editChSemester,
              planned_hours: Number(editChWeight) || 10,
              clear_custom_dates: clearingDates,
              custom_start_date: clearingDates ? undefined : editChCustomStart,
              custom_end_date: clearingDates ? undefined : editChCustomEnd,
            },
      );
      setEditingChapter(null);
      setNotice(`Updated schedule and details for "${editChTitle.trim()}".`);
      await loadOverview(overview.schedule.academic_session_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update chapter.");
    } finally {
      setSavingChapterEdit(false);
    }
  };

  const handleToggleMilestone = async (
    ch: SyllabusChapterDetail,
    field:
      | "reading_completed"
      | "notebook_completed"
      | "test_completed"
      | "unit_test_completed",
  ) => {
    if (!overview?.can_edit_chapters) return;
    const isTeacherMark = Boolean(overview.is_teacher_scoped);
    if (isTeacherMark) {
      if (!selectedSection) {
        setError("Select your section before marking syllabus progress.");
        return;
      }
      if (ch[field]) {
        setError("A marked milestone can only be undone by an Administrator.");
        return;
      }
    }
    setUpdatingId(ch.id);
    setError(null);
    setNotice(null);
    try {
      const res = await updateSyllabusChapter(ch.id, {
        section_id: selectedSection ? selectedSection.id : null,
        [field]: isTeacherMark ? true : !ch[field],
      });
      if (res.approval_message) setNotice(res.approval_message);
      await loadOverview(overview.schedule.academic_session_id);
      if (isTeacherMark) await loadMyPending();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update chapter milestone.");
    } finally {
      setUpdatingId(null);
    }
  };

  const handleMarkAllMilestones = async (ch: SyllabusChapterDetail, completeAll: boolean) => {
    if (!overview?.can_edit_chapters) return;
    setUpdatingId(ch.id);
    setError(null);
    try {
      await updateSyllabusChapter(ch.id, {
        section_id: selectedSection ? selectedSection.id : null,
        reading_completed: completeAll,
        notebook_completed: completeAll,
        test_completed: completeAll,
        unit_test_completed: completeAll,
      });
      await loadOverview(overview.schedule.academic_session_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update chapter status.");
    } finally {
      setUpdatingId(null);
    }
  };

  const handleDeleteChapter = async (ch: SyllabusChapterDetail) => {
    if (!overview?.can_edit_chapters) return;
    setUpdatingId(ch.id);
    setError(null);
    try {
      await deleteSyllabusChapter(ch.id);
      setNotice(`Removed chapter "${ch.title}" and recalculated remaining schedule dates.`);
      await loadOverview(overview.schedule.academic_session_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete chapter.");
    } finally {
      setUpdatingId(null);
    }
  };

  const sched = activeEffectiveSchedule;
  const activeClassRollup = selectedClass ? classRollups[selectedClass.id] : null;
  const classSectionLabel = selectedClass
    ? selectedSection
      ? `Class ${selectedClass.name} — Section ${selectedSection.name}`
      : isComparingAllSections
        ? `Class ${selectedClass.name} (All Sections)`
        : `Class ${selectedClass.name}`
    : "Selected Class";
  const scopeLabel = selectedClass
    ? `${classSectionLabel} • ${selectedSubject ? selectedSubject.name : "All Configured Subjects"}`
    : "Selected Course";
  const previewSem1Days = calcDaysInclusive(sem1Start, sem1End);
  const previewSem2Days = calcDaysInclusive(sem2Start, sem2End);
  const isClassCustomCurriculum = Boolean(
    selectedClassId && overview?.class_custom_curriculum_map?.[selectedClassId],
  );
  const isAddFormExpanded = showAddChapterPanel || scopedChapters.length === 0;

  return (
    <div className="space-y-5">
      <PageHeader
        title={
          roleMode === "teacher"
            ? "Syllabus Milestone Tracking"
            : roleMode === "student"
              ? "Course Syllabus & Academic Schedule"
              : "Academic Syllabus Management"
        }
        subtitle={
          roleMode === "teacher"
            ? "Record structured chapter milestones across your assigned sections (Reading, Notes, Chapter Test, and Unit Test)"
            : roleMode === "student"
              ? "Review semester timelines, assigned subject faculty, and verified chapter progress"
              : "Manage curriculum subjects, semester timelines, and section-level syllabus completion across all grades"
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {sessions.length > 1 ? (
              <select
                aria-label="Academic session"
                value={selectedSessionId}
                onChange={(e) => setSelectedSessionId(e.target.value)}
                className="h-8 rounded-md border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700"
              >
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    Academic Session {s.name}
                  </option>
                ))}
              </select>
            ) : sched ? (
              <Badge tone="blue">Academic Session {sched.session_name}</Badge>
            ) : null}

            {(overview?.available_classes.length ?? 0) > 1 ? (
              <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                <button
                  type="button"
                  onClick={() => setViewScope("class_wise")}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    viewScope === "class_wise"
                      ? "bg-blue-600 text-white"
                      : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                  }`}
                >
                  Curriculum Workspace
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMatrixStatusFilter("all");
                    setViewScope("all_classes_matrix");
                  }}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    viewScope === "all_classes_matrix" && matrixStatusFilter !== "pending_subjects"
                      ? "bg-blue-600 text-white"
                      : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                  }`}
                >
                  School-Wide Overview
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMatrixStatusFilter("pending_subjects");
                    setViewScope("all_classes_matrix");
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                    viewScope === "all_classes_matrix" && matrixStatusFilter === "pending_subjects"
                      ? "bg-blue-600 text-white"
                      : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                  }`}
                >
                  <span>Pending Subjects</span>
                  <span
                    className={`rounded-full px-1.5 py-0.2 text-[10px] font-semibold tabular-nums ${
                      viewScope === "all_classes_matrix" &&
                      matrixStatusFilter === "pending_subjects"
                        ? "bg-blue-700 text-white"
                        : "bg-slate-100 text-slate-700"
                    }`}
                  >
                    {matrixStatusCounts.pendingSubjects}
                  </span>
                </button>
              </div>
            ) : null}

            {overview?.can_manage_schedule ? (
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant={showClassSubjectsEditor ? "primary" : "secondary"}
                  onClick={() => setShowClassSubjectsEditor((v) => !v)}
                >
                  <BookOpen className="mr-1.5 h-3.5 w-3.5" />
                  {showClassSubjectsEditor ? "Close Curriculum" : "Manage Subjects"}
                </Button>
                <Button
                  size="sm"
                  variant={showScheduleEditor ? "primary" : "secondary"}
                  onClick={() => setShowScheduleEditor((v) => !v)}
                >
                  <Calendar className="mr-1.5 h-3.5 w-3.5" />
                  {showScheduleEditor ? "Close Schedule" : "Semester Schedule"}
                </Button>
              </div>
            ) : null}
          </div>
        }
      />

      {error ? <Alert title="Syllabus Action Required">{error}</Alert> : null}
      {notice ? (
        <Alert title="Syllabus Updated" tone="success">
          {notice}
        </Alert>
      ) : null}

      {roleMode === "admin" && canApproveMarks ? (
        <SyllabusApprovalPanel
          onChanged={() => {
            if (overview) void loadOverview(overview.schedule.academic_session_id);
          }}
        />
      ) : null}

      {roleMode === "teacher" && requiresApproval ? (
        <Alert title="Approval required">
          Milestones you mark are sent to the Administrator and count only after approval.
        </Alert>
      ) : null}

      {/* ADMIN DRAWER 1: CURRICULUM SUBJECT CONFIGURATION */}
      {showClassSubjectsEditor && overview?.can_manage_schedule && selectedClass ? (
        <Card className="space-y-4 border-blue-200">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  Curriculum Subjects — Class {selectedClass.name}
                </h3>
                <Badge tone="blue">{pluralize(checkedSubjectIds.size, "Subject")} Assigned</Badge>
                {isClassCustomCurriculum ? (
                  <Badge tone="green">Custom Class Curriculum</Badge>
                ) : (
                  <Badge tone="neutral">Default Catalog</Badge>
                )}
              </div>
              <p className="mt-0.5 text-xs text-slate-500">
                Select the subjects taught in <strong>Class {selectedClass.name}</strong> or add new
                subjects to the school catalog.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              <Button
                size="sm"
                variant="secondary"
                type="button"
                onClick={() =>
                  setCheckedSubjectIds(new Set(overview.available_subjects.map((s) => s.id)))
                }
              >
                Select All ({overview.available_subjects.length})
              </Button>
              <Button
                size="sm"
                variant="secondary"
                type="button"
                onClick={() => setCheckedSubjectIds(new Set())}
              >
                Clear Selection
              </Button>
            </div>
          </div>

          <form
            onSubmit={handleCreateNewSubject}
            className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 sm:grid-cols-3"
          >
            <Input
              label={`New Subject Name (Assigns to Class ${selectedClass.name})`}
              value={newSubjectName}
              onChange={(e) => setNewSubjectName(e.target.value)}
              placeholder="e.g. Mathematics, Science, Social Studies"
              required
            />
            <Input
              label="Subject Code (Optional)"
              value={newSubjectCode}
              onChange={(e) => setNewSubjectCode(e.target.value)}
              placeholder="Auto-generated (e.g. MATH)"
            />
            <div className="flex items-end">
              <Button type="submit" disabled={savingClassSubjects} className="w-full">
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                {savingClassSubjects ? "Saving..." : "Create & Assign Subject"}
              </Button>
            </div>
          </form>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-700">
              School Subject Catalog ({checkedSubjectIds.size} of{" "}
              {overview.available_subjects.length} enabled for Class {selectedClass.name})
            </p>
            {overview.available_subjects.length === 0 ? (
              <p className="text-xs text-slate-500">
                No subjects exist in the school catalog yet. Use the form above to add one.
              </p>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {overview.available_subjects.map((subj) => {
                  const checked = checkedSubjectIds.has(subj.id);
                  return (
                    <div
                      key={subj.id}
                      className={`flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs transition-colors ${
                        checked
                          ? "border-blue-600 bg-blue-50/60"
                          : "border-slate-200 bg-white hover:border-slate-300"
                      }`}
                    >
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            setCheckedSubjectIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(subj.id)) next.delete(subj.id);
                              else next.add(subj.id);
                              return next;
                            });
                          }}
                          className="h-3.5 w-3.5 rounded border-slate-300"
                        />
                        <span className="truncate font-medium text-slate-900">
                          {subj.name}{" "}
                          <span className="font-normal text-slate-500">({subj.code})</span>
                        </span>
                      </label>
                      <button
                        type="button"
                        title={`Remove ${subj.name} from catalog`}
                        disabled={savingClassSubjects}
                        onClick={() => void handleDeleteSchoolSubject(subj.id, subj.name)}
                        className="rounded px-1.5 py-0.5 text-[11px] font-medium text-rose-600 hover:bg-rose-50"
                      >
                        Remove
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {overview.available_classes.length > 1 ? (
            <div className="space-y-2 border-t border-slate-200 pt-3">
              <p className="text-xs font-medium text-slate-600">
                Apply this curriculum ({pluralize(checkedSubjectIds.size, "subject")}) to additional
                classes:
              </p>
              <div className="flex flex-wrap gap-1.5">
                {overview.available_classes
                  .filter((c) => c.id !== selectedClass.id)
                  .map((cls) => {
                    const picked = applyOtherClassIds.has(cls.id);
                    return (
                      <button
                        key={cls.id}
                        type="button"
                        onClick={() =>
                          setApplyOtherClassIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(cls.id)) next.delete(cls.id);
                            else next.add(cls.id);
                            return next;
                          })
                        }
                        className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                          picked
                            ? "border-blue-600 bg-blue-600 text-white"
                            : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        {picked ? "✓ " : "+ "}
                        {cls.name}
                      </button>
                    );
                  })}
              </div>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
            {isClassCustomCurriculum ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={savingClassSubjects}
                onClick={() => void handleSaveClassSubjects(true)}
              >
                Revert to Default Catalog
              </Button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setShowClassSubjectsEditor(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={savingClassSubjects}
                onClick={() => void handleSaveClassSubjects(false)}
              >
                {savingClassSubjects
                  ? "Saving..."
                  : `Save Curriculum for Class ${selectedClass.name}${
                      applyOtherClassIds.size > 0
                        ? ` (+${pluralize(applyOtherClassIds.size, "Class", "Classes")})`
                        : ""
                    }`}
              </Button>
            </div>
          </div>
        </Card>
      ) : null}

      {/* ADMIN DRAWER 2: SEMESTER SCHEDULE CONFIGURATION */}
      {showScheduleEditor && overview?.can_manage_schedule ? (
        <Card className="space-y-3.5 border-blue-200">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Semester Schedule &amp; Cutoff Dates
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Configure school-wide semester dates, or define custom timelines for an individual
                class or subject.
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={() => setTimingScopeTarget("school")}
                className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                  timingScopeTarget === "school"
                    ? "bg-blue-600 text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                School Default
              </button>
              {selectedClass ? (
                <button
                  type="button"
                  onClick={() => setTimingScopeTarget("class")}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                    timingScopeTarget === "class"
                      ? "bg-blue-600 text-white"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  Class {selectedClass.name}
                </button>
              ) : null}
              {selectedClass && selectedSubject ? (
                <button
                  type="button"
                  onClick={() => setTimingScopeTarget("class_subject")}
                  className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                    timingScopeTarget === "class_subject"
                      ? "bg-blue-600 text-white"
                      : "text-slate-600 hover:text-slate-900"
                  }`}
                >
                  {selectedClass.name} • {selectedSubject.name}
                </button>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge tone="blue">
              Scope:{" "}
              {timingScopeTarget === "class_subject" && selectedClass && selectedSubject
                ? `Class ${selectedClass.name} — ${selectedSubject.name}`
                : timingScopeTarget === "class" && selectedClass
                  ? `Class ${selectedClass.name} (All Subjects)`
                  : "School-Wide Default"}
            </Badge>
            {previewSem1Days != null ? (
              <Badge tone="neutral">Semester 1: {pluralize(previewSem1Days, "Day")}</Badge>
            ) : null}
            {previewSem2Days != null ? (
              <Badge tone="neutral">Semester 2: {pluralize(previewSem2Days, "Day")}</Badge>
            ) : null}
          </div>

          <form onSubmit={handleSaveSchedule} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Input
              label="Semester 1 Start Date"
              type="date"
              value={sem1Start}
              onChange={(e) => setSem1Start(e.target.value)}
              required
            />
            <Input
              label="Semester 1 End (Cutoff)"
              type="date"
              value={sem1End}
              onChange={(e) => setSem1End(e.target.value)}
              required
            />
            <Input
              label="Semester 2 Start Date"
              type="date"
              value={sem2Start}
              onChange={(e) => setSem2Start(e.target.value)}
              required
            />
            <Input
              label="Semester 2 End Date"
              type="date"
              value={sem2End}
              onChange={(e) => setSem2End(e.target.value)}
              required
            />
            <div className="flex items-end gap-1.5">
              <Button type="submit" disabled={savingSchedule} className="w-full">
                {savingSchedule ? "Saving..." : "Save Schedule"}
              </Button>
              {hasExactScopeOverride ? (
                <Button
                  type="button"
                  variant="secondary"
                  disabled={savingSchedule}
                  onClick={() => void handleResetScopedSchedule()}
                >
                  Revert
                </Button>
              ) : null}
            </div>
          </form>
        </Card>
      ) : null}

      {viewScope === "class_wise" ? (
        <>
          {/* ACADEMIC SCOPE NAVIGATION: CLASS -> SECTION -> SUBJECT */}
          <Card className="space-y-4">
            {/* Grade / Class Selector Bar */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Layers className="h-4 w-4 text-blue-600" />
                  <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                    Grade / Class
                  </h2>
                </div>
                {selectedClass && activeClassRollup ? (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-medium text-slate-700">Class {selectedClass.name}</span>
                    <span>•</span>
                    <span>{pluralize(activeClassRollup.secCount, "Section")}</span>
                    <span>•</span>
                    <span>{pluralize(activeClassRollup.subjCount, "Subject")} Configured</span>
                    {activeClassRollup.total > 0 ? (
                      <>
                        <span>•</span>
                        <span className="font-semibold text-blue-600">
                          {activeClassRollup.pct}% Completed
                        </span>
                      </>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {(overview?.available_classes.length ?? 0) === 0 ? (
                <p className="text-xs text-slate-500">No academic classes configured yet.</p>
              ) : (
                <div className="flex flex-wrap gap-1.5">
                  {(overview?.available_classes ?? []).map((cls) => {
                    const active = cls.id === selectedClassId;
                    const r = classRollups[cls.id];
                    return (
                      <button
                        key={cls.id}
                        type="button"
                        onClick={() => setSelectedClassId(cls.id)}
                        className={`inline-flex items-center gap-2 rounded-md border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
                          active
                            ? "border-blue-600 bg-blue-600 text-white shadow-xs"
                            : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"
                        }`}
                      >
                        <span>{cls.name}</span>
                        {r && r.total > 0 ? (
                          <span
                            className={`rounded-full px-1.5 py-0.2 text-[10px] font-semibold tabular-nums ${
                              active
                                ? "bg-blue-700 text-white"
                                : r.pct === 100
                                  ? "bg-emerald-50 text-emerald-700"
                                  : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            {r.pct}%
                          </span>
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Section & Subject Two-Column Selector */}
            {selectedClass ? (
              <div className="grid gap-4 border-t border-slate-200 pt-4 lg:grid-cols-12">
                {/* Sections Column */}
                {sectionsForSelectedClass.length > 0 ? (
                  <div className="space-y-2.5 lg:col-span-5 lg:border-r lg:border-slate-200 lg:pr-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                          Sections
                        </h3>
                        <span className="text-xs text-slate-400">
                          ({pluralize(sectionsForSelectedClass.length, "Section")})
                        </span>
                      </div>
                      {sectionsForSelectedClass.length > 1 ? (
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedSectionId(
                              isComparingAllSections
                                ? (sectionsForSelectedClass[0]?.id ?? "")
                                : "all_sections",
                            )
                          }
                          className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                            isComparingAllSections
                              ? "border-blue-600 bg-blue-50 text-blue-700"
                              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                          }`}
                        >
                          {isComparingAllSections ? "Viewing All Sections" : "Compare Sections"}
                        </button>
                      ) : null}
                    </div>

                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
                      {sectionComparisonCards.map((sc) => {
                        const active = sc.section.id === selectedSectionId;
                        const allDone = sc.total > 0 && sc.completed === sc.total;
                        return (
                          <button
                            key={sc.section.id}
                            type="button"
                            onClick={() => setSelectedSectionId(sc.section.id)}
                            className={`flex flex-col gap-2 rounded-lg border p-3 text-left transition-colors ${
                              active
                                ? "border-blue-600 bg-blue-50/50"
                                : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                            }`}
                          >
                            <div className="flex w-full items-center justify-between gap-2">
                              <div>
                                <span className="text-xs font-semibold text-slate-900">
                                  Section {sc.section.name}
                                </span>
                                <p className="mt-0.5 truncate text-[11px] text-slate-500">
                                  Faculty:{" "}
                                  <span
                                    className={
                                      sc.teacherDisplay === "Unassigned"
                                        ? "text-amber-700"
                                        : "font-medium text-slate-700"
                                    }
                                  >
                                    {sc.teacherDisplay}
                                  </span>
                                </p>
                              </div>
                              <Badge tone={allDone ? "green" : active ? "blue" : "neutral"}>
                                {sc.total > 0
                                  ? `${sc.overallPct}% (${sc.completed}/${sc.total})`
                                  : "0 Chapters"}
                              </Badge>
                            </div>

                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                              <div
                                className={`h-full transition-all ${
                                  allDone ? "bg-emerald-600" : "bg-blue-600"
                                }`}
                                style={{ width: `${Math.min(100, sc.overallPct)}%` }}
                              />
                            </div>

                            <div className="flex items-center justify-between text-[11px] tabular-nums text-slate-500">
                              <span>
                                Semester 1: {sc.sem1Completed}/{sc.sem1Total}
                              </span>
                              <span>
                                Semester 2: {sc.sem2Completed}/{sc.sem2Total}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {/* Subjects Column */}
                <div
                  className={`space-y-2.5 ${
                    sectionsForSelectedClass.length > 0 ? "lg:col-span-7" : "lg:col-span-12"
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                        Curriculum Subjects
                      </h3>
                      <span className="text-xs text-slate-400">
                        ({pluralize(subjectsForSelectedClass.length, "Subject")})
                      </span>
                      {isClassCustomCurriculum ? (
                        <Badge tone="green">Custom Curriculum</Badge>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {subjectsForSelectedClass.length > 1 ? (
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedSubjectId(
                              selectedSubjectId === "all_class_subjects"
                                ? (subjectsForSelectedClass[0]?.id ?? "")
                                : "all_class_subjects",
                            )
                          }
                          className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                            selectedSubjectId === "all_class_subjects"
                              ? "border-blue-600 bg-blue-50 text-blue-700"
                              : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                          }`}
                        >
                          {selectedSubjectId === "all_class_subjects"
                            ? "Viewing All Subjects"
                            : "All Subjects Summary"}
                        </button>
                      ) : null}

                      {overview?.can_manage_schedule ? (
                        <button
                          type="button"
                          onClick={() => setShowClassSubjectsEditor((v) => !v)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700"
                        >
                          <Settings2 className="h-3.5 w-3.5" />
                          <span>
                            {showClassSubjectsEditor
                              ? "Hide Subject Manager"
                              : `Edit ${selectedClass.name} Subjects`}
                          </span>
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {/* Show Subject Filter Bar when multiple subjects exist or a filter is active */}
                  {subjectsForSelectedClass.length > 1 ||
                  subjectStatusFilter !== "all" ||
                  subjectSearch.trim().length > 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2">
                      <div className="flex flex-wrap items-center gap-1">
                        {(
                          [
                            { id: "all", label: `All (${step3SubjectCounts.all})` },
                            {
                              id: "pending_subjects",
                              label: `Pending (${step3SubjectCounts.pendingSubjects})`,
                            },
                            {
                              id: "pending_chapters",
                              label: `In Progress (${step3SubjectCounts.pendingChapters})`,
                            },
                            {
                              id: "overdue",
                              label: `Behind Schedule (${step3SubjectCounts.overdue})`,
                            },
                            {
                              id: "unconfigured",
                              label: `Unconfigured (${step3SubjectCounts.unconfigured})`,
                            },
                            {
                              id: "completed",
                              label: `Completed (${step3SubjectCounts.completed})`,
                            },
                          ] as const
                        ).map((pill) => {
                          const active = subjectStatusFilter === pill.id;
                          return (
                            <button
                              key={pill.id}
                              type="button"
                              onClick={() => setSubjectStatusFilter(pill.id)}
                              className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                                active
                                  ? "bg-blue-600 text-white"
                                  : "text-slate-600 hover:bg-white hover:text-slate-900"
                              }`}
                            >
                              {pill.label}
                            </button>
                          );
                        })}
                      </div>
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                        <input
                          type="text"
                          aria-label="Filter subjects in class"
                          value={subjectSearch}
                          onChange={(e) => setSubjectSearch(e.target.value)}
                          placeholder="Search subject or faculty..."
                          className="w-44 rounded-md border border-slate-300 bg-white py-1 pl-8 pr-2.5 text-xs"
                        />
                      </div>
                    </div>
                  ) : null}

                  {subjectsForSelectedClass.length === 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs">
                      <span className="text-slate-600">
                        No curriculum subjects are assigned to Class {selectedClass.name} yet.
                      </span>
                      {overview?.can_manage_schedule ? (
                        <Button size="sm" onClick={() => setShowClassSubjectsEditor(true)}>
                          Assign Subjects
                        </Button>
                      ) : null}
                    </div>
                  ) : filteredStep3Subjects.length === 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs">
                      <span className="text-slate-600">
                        No subjects in {classSectionLabel} match the selected filter.
                      </span>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setSubjectStatusFilter("all");
                          setSubjectSearch("");
                        }}
                      >
                        Reset Subject Filter
                      </Button>
                    </div>
                  ) : (
                    <div className="grid gap-2 sm:grid-cols-2">
                      {filteredStep3Subjects.map((subj) => {
                        const active = subj.id === selectedSubjectId;
                        const sp = selectedSection
                          ? sectionProgressMap[
                              `${selectedClass.id}:${selectedSection.id}:${subj.id}`
                            ]
                          : null;
                        const p = sp ?? pairProgressMap[`${selectedClass.id}:${subj.id}`];
                        const tDisp = formatFacultyName(p?.teacher_display);
                        const tot = p?.total_chapters ?? 0;
                        const comp = p?.completed_chapters ?? 0;
                        const pend = p?.pending_chapters ?? 0;
                        const ovd = p?.overdue_chapters ?? 0;
                        const pct = p?.overall_completion_pct ?? 0;
                        const allDone = tot > 0 && comp === tot;

                        return (
                          <button
                            key={subj.id}
                            type="button"
                            onClick={() => setSelectedSubjectId(subj.id)}
                            className={`flex flex-col justify-between gap-2 rounded-lg border p-3 text-left transition-colors ${
                              active
                                ? "border-blue-600 bg-blue-50/50"
                                : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
                            }`}
                          >
                            <div className="flex w-full items-start justify-between gap-2">
                              <div className="min-w-0">
                                <p className="truncate text-xs font-semibold text-slate-900">
                                  {subj.name}
                                </p>
                                <p className="text-[11px] text-slate-500">Code: {subj.code}</p>
                              </div>
                              <Badge
                                tone={
                                  allDone
                                    ? "green"
                                    : ovd > 0
                                      ? "red"
                                      : pend > 0
                                        ? "amber"
                                        : active
                                          ? "blue"
                                          : "neutral"
                                }
                              >
                                {allDone
                                  ? `Completed (${comp}/${tot})`
                                  : tot > 0
                                    ? `${pend} Pending • ${pct}%`
                                    : "Not Configured"}
                              </Badge>
                            </div>
                            <div className="flex items-center justify-between border-t border-slate-100 pt-1.5 text-[11px] text-slate-500">
                              <span className="truncate">
                                Faculty:{" "}
                                <span
                                  className={
                                    tDisp === "Unassigned"
                                      ? "text-amber-700"
                                      : "font-medium text-slate-700"
                                  }
                                >
                                  {tDisp}
                                </span>
                              </span>
                              <span className="shrink-0 tabular-nums text-slate-400">
                                {pluralize(tot, "Chapter")}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </Card>

          {/* ACTIVE COURSE SUMMARY, KPIS, SEMESTER PROGRESS & CHAPTER TABLE */}
          {selectedClass ? (
            <>
              {/* Course Header Banner */}
              <Card className="space-y-3.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-medium text-slate-700">Class {selectedClass.name}</span>
                      <span>/</span>
                      <span>
                        {selectedSection
                          ? `Section ${selectedSection.name}`
                          : isComparingAllSections
                            ? "All Sections Comparison"
                            : "Default Section"}
                      </span>
                      {sched ? (
                        <>
                          <span>/</span>
                          <span>Session {sched.session_name}</span>
                        </>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2.5">
                      <h3 className="text-base font-bold text-slate-900">
                        {selectedSubject
                          ? `${selectedSubject.name} (${selectedSubject.code})`
                          : `All Subjects in ${classSectionLabel}`}
                      </h3>
                      <Badge
                        tone={
                          scopedStats.pending === 0 && scopedStats.total > 0 ? "green" : "blue"
                        }
                      >
                        {scopedStats.overallPct}% Completed ({scopedStats.completed} of{" "}
                        {pluralize(scopedStats.total, "Chapter")})
                      </Badge>
                      {sched?.scope_level === "class_subject" ? (
                        <Badge tone="amber">Custom Subject Schedule</Badge>
                      ) : sched?.scope_level === "class" ? (
                        <Badge tone="amber">Custom Class Schedule</Badge>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-0.5 text-xs text-slate-600">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-slate-500">Subject Faculty:</span>
                        {selectedSubject && activeTeachersList.length > 0 ? (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {activeTeachersList.map((t, idx) => (
                              <span
                                key={`${t.teacher_id}-${t.section_id ?? idx}`}
                                className="inline-flex items-center gap-1 font-semibold text-slate-800"
                              >
                                {formatFacultyName(t.teacher_name)}
                                {t.designation ? (
                                  <span className="font-normal text-slate-500">
                                    ({t.designation})
                                  </span>
                                ) : null}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span
                            className={
                              activeTeacherSummary === "Unassigned"
                                ? "font-medium text-amber-700"
                                : "font-semibold text-slate-800"
                            }
                          >
                            {activeTeacherSummary}
                          </span>
                        )}
                      </div>
                      {sched ? (
                        <div className="flex items-center gap-1.5 text-slate-500">
                          <span>Academic Year Window:</span>
                          <span className="font-medium text-slate-700">
                            {formatDateLabel(sched.sem1_start_date)} –{" "}
                            {formatDateLabel(sched.sem2_end_date)}
                          </span>
                        </div>
                      ) : null}
                    </div>
                  </div>

                  {overview?.can_manage_schedule ? (
                    <div className="flex flex-wrap items-center gap-2">
                      {selectedSubject && overview.all_teachers.length > 0 ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setShowAssignTeacher((v) => !v)}
                        >
                          <UserCheck className="mr-1.5 h-3.5 w-3.5" />
                          {showAssignTeacher
                            ? "Close Faculty Form"
                            : activeTeacherSummary === "Unassigned"
                              ? "Assign Faculty"
                              : "Change Faculty"}
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setTimingScopeTarget(selectedSubject ? "class_subject" : "class");
                          setShowScheduleEditor(true);
                        }}
                      >
                        <SlidersHorizontal className="mr-1.5 h-3.5 w-3.5" />
                        Adjust Schedule
                      </Button>
                    </div>
                  ) : null}
                  {roleMode === "teacher" &&
                  overview?.can_edit_chapters &&
                  selectedSubject &&
                  scopedChapters.length > 0 ? (
                    <Button
                      size="sm"
                      variant={showAddChapterPanel ? "secondary" : "primary"}
                      onClick={() => setShowAddChapterPanel((v) => !v)}
                    >
                      <Plus className="mr-1.5 h-3.5 w-3.5" />
                      {showAddChapterPanel ? "Hide Chapter Form" : "Add Chapters"}
                    </Button>
                  ) : null}
                </div>

                {showAssignTeacher &&
                overview?.can_manage_schedule &&
                selectedSubject &&
                overview.all_teachers.length > 0 ? (
                  <form
                    onSubmit={handleAssignSubjectTeacher}
                    className="grid gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3.5 sm:grid-cols-3"
                  >
                    <Select
                      label={`Faculty Member for ${selectedSubject.name}`}
                      value={assignTeacherId}
                      onChange={(e) => setAssignTeacherId(e.target.value)}
                    >
                      {overview.all_teachers.map((t) => (
                        <option key={t.id} value={t.id}>
                          {formatFacultyName(t.full_name)} ({t.designation}
                          {t.specialization ? ` — ${t.specialization}` : ""})
                        </option>
                      ))}
                    </Select>
                    <Select
                      label="Target Section Scope"
                      value={assignSectionId}
                      onChange={(e) => setAssignSectionId(e.target.value)}
                    >
                      <option value="all">All Sections of Class {selectedClass.name}</option>
                      {sectionsForSelectedClass.map((sec) => (
                        <option key={sec.id} value={sec.id}>
                          Section {sec.name} Only
                        </option>
                      ))}
                    </Select>
                    <div className="flex items-end">
                      <Button type="submit" disabled={savingTeacher} className="w-full">
                        {savingTeacher ? "Assigning..." : "Save Faculty Assignment"}
                      </Button>
                    </div>
                  </form>
                ) : null}
              </Card>

              {selectedSubject ? (
                <SyllabusCheckpointPanel
                  classId={selectedClass.id}
                  subjectId={selectedSubject.id}
                  subjectLabel={`Class ${selectedClass.name} • ${selectedSubject.name}`}
                />
              ) : null}

              {/* Add Chapters Panel (Subject Teacher Only; Admin approval required to change/delete) */}
              {roleMode === "teacher" && overview?.can_edit_chapters ? (
                selectedSubject ? (
                  isAddFormExpanded ? (
                    <Card className="space-y-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
                        <div>
                          <h4 className="text-sm font-semibold text-slate-900">
                            Add Syllabus Chapters — Class {selectedClass.name} •{" "}
                            {selectedSubject.name}
                          </h4>
                          <p className="text-xs text-slate-500">
                            Only the subject teacher can add chapters. Once created, changing
                            chapter details, timing, or deleting requires Admin permission.
                          </p>
                        </div>
                        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                          <button
                            type="button"
                            onClick={() => setAddMode("single")}
                            className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                              addMode === "single"
                                ? "bg-blue-600 text-white"
                                : "text-slate-600 hover:text-slate-900"
                            }`}
                          >
                            Single Chapter
                          </button>
                          <button
                            type="button"
                            onClick={() => setAddMode("bulk")}
                            className={`rounded-md px-3 py-1 text-xs font-medium transition-colors ${
                              addMode === "bulk"
                                ? "bg-blue-600 text-white"
                                : "text-slate-600 hover:text-slate-900"
                            }`}
                          >
                            Bulk Import
                          </button>
                        </div>
                      </div>

                      {addMode === "single" ? (
                        <form
                          onSubmit={handleAddSingleChapter}
                          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6"
                        >
                          <Select
                            label="Semester Term"
                            value={String(formSemester)}
                            onChange={(e) => setFormSemester(Number(e.target.value) === 2 ? 2 : 1)}
                          >
                            <option value="1">Semester 1 (First Term)</option>
                            <option value="2">Semester 2 (Second Term)</option>
                          </Select>
                          <Input
                            label="Chapter Title"
                            value={formTitle}
                            onChange={(e) => setFormTitle(e.target.value)}
                            placeholder="e.g. Real Numbers"
                            required
                          />
                          <Input
                            label="Planned Days (Weight)"
                            type="number"
                            min="1"
                            max="365"
                            value={formHours}
                            onChange={(e) => setFormHours(e.target.value)}
                          />
                          <Input
                            label="Override Start (Optional)"
                            type="date"
                            value={formCustomStart}
                            onChange={(e) => setFormCustomStart(e.target.value)}
                          />
                          <Input
                            label="Override End (Optional)"
                            type="date"
                            value={formCustomEnd}
                            onChange={(e) => setFormCustomEnd(e.target.value)}
                          />
                          <div className="flex items-end">
                            <Button type="submit" disabled={savingChapter} className="w-full">
                              <Plus className="mr-1.5 h-3.5 w-3.5" />
                              {savingChapter ? "Adding..." : "Add Chapter"}
                            </Button>
                          </div>
                        </form>
                      ) : (
                        <form onSubmit={handleBulkAddChapters} className="space-y-3">
                          <div className="grid gap-3 sm:grid-cols-2">
                            <Select
                              label="Semester Term"
                              value={String(formSemester)}
                              onChange={(e) =>
                                setFormSemester(Number(e.target.value) === 2 ? 2 : 1)
                              }
                            >
                              <option value="1">Semester 1 (First Term)</option>
                              <option value="2">Semester 2 (Second Term)</option>
                            </Select>
                            <Input
                              label="Planned Days per Chapter (Weight)"
                              type="number"
                              min="1"
                              max="365"
                              value={formHours}
                              onChange={(e) => setFormHours(e.target.value)}
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="block text-xs font-medium text-slate-700">
                              Chapter Titles (Enter one chapter per line)
                            </label>
                            <textarea
                              rows={4}
                              value={bulkText}
                              onChange={(e) => setBulkText(e.target.value)}
                              placeholder={
                                "Chapter 1: Real Numbers\nChapter 2: Polynomials\nChapter 3: Linear Equations"
                              }
                              className="w-full rounded-md border border-slate-300 bg-white p-2.5 text-xs"
                            />
                          </div>
                          <div className="flex justify-end">
                            <Button type="submit" disabled={savingChapter}>
                              {savingChapter ? "Importing..." : "Import Chapters"}
                            </Button>
                          </div>
                        </form>
                      )}
                    </Card>
                  ) : null
                ) : (
                  <Alert title="Select an individual subject to add chapters">
                    Choose a specific subject card above to add new chapters or configure
                    subject-specific timelines.
                  </Alert>
                )
              ) : null}

              {/* Scoped KPI Summary Strip */}
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard
                  label="Milestone Completion"
                  value={`${scopedStats.milestonePct}%`}
                  hint={`${pluralize(scopedStats.total, "chapter")} • 4 milestones per chapter`}
                />
                <StatCard
                  label="Completed Chapters"
                  value={`${scopedStats.completed} / ${scopedStats.total}`}
                  hint="Reading, notes, chapter test, and unit test verified"
                />
                <StatCard
                  label="In Progress / Pending"
                  value={scopedStats.pending}
                  hint="Chapters awaiting one or more milestones"
                />
                <StatCard
                  label="Behind Schedule"
                  value={scopedStats.overdue}
                  hint="Pending past scheduled end date"
                />
              </div>

              {/* Semester 1 & Semester 2 Cards */}
              {sched ? (
                <div className="grid gap-4 lg:grid-cols-2">
                  <Card className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-sm font-semibold text-slate-900">
                            Semester 1 — First Term
                          </h4>
                          {sched.current_semester === 1 ? (
                            <Badge tone="blue">Current Term</Badge>
                          ) : (
                            <Badge tone="neutral">Term Concluded</Badge>
                          )}
                        </div>
                        <p className="text-xs text-slate-500">
                          {formatDateLabel(sched.sem1_start_date)} –{" "}
                          {formatDateLabel(sched.sem1_end_date)} •{" "}
                          <span className="font-medium text-slate-700">
                            {pluralize(sched.sem1_total_days, "Day")}
                          </span>
                          {scopedStats.sem1DaysPerChapter != null
                            ? ` (~${scopedStats.sem1DaysPerChapter} days per chapter)`
                            : ""}
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="text-lg font-bold tabular-nums text-slate-900">
                          {scopedStats.sem1MilestonePct}%
                        </span>
                        <p className="text-[11px] text-slate-500">Milestone Progress</p>
                      </div>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="h-full bg-blue-600 transition-all"
                        style={{ width: `${Math.min(100, scopedStats.sem1MilestonePct)}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <span>
                        Completed:{" "}
                        <strong className="text-slate-700">
                          {scopedStats.sem1Completed} of {scopedStats.sem1Total}
                        </strong>
                      </span>
                      <span>
                        Pending:{" "}
                        <strong className="text-slate-700">{scopedStats.sem1Pending}</strong>
                      </span>
                    </div>
                  </Card>

                  <Card className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h4 className="text-sm font-semibold text-slate-900">
                            Semester 2 — Second Term
                          </h4>
                          {sched.current_semester === 2 ? (
                            <Badge tone="blue">Current Term</Badge>
                          ) : (
                            <Badge tone="neutral">Upcoming Term</Badge>
                          )}
                        </div>
                        <p className="text-xs text-slate-500">
                          {formatDateLabel(sched.sem2_start_date)} –{" "}
                          {formatDateLabel(sched.sem2_end_date)} •{" "}
                          <span className="font-medium text-slate-700">
                            {pluralize(sched.sem2_total_days, "Day")}
                          </span>
                          {scopedStats.sem2DaysPerChapter != null
                            ? ` (~${scopedStats.sem2DaysPerChapter} days per chapter)`
                            : ""}
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="text-lg font-bold tabular-nums text-slate-900">
                          {scopedStats.sem2MilestonePct}%
                        </span>
                        <p className="text-[11px] text-slate-500">Milestone Progress</p>
                      </div>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="h-full bg-emerald-600 transition-all"
                        style={{ width: `${Math.min(100, scopedStats.sem2MilestonePct)}%` }}
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                      <span>
                        Completed:{" "}
                        <strong className="text-slate-700">
                          {scopedStats.sem2Completed} of {scopedStats.sem2Total}
                        </strong>
                      </span>
                      <span>
                        Pending:{" "}
                        <strong className="text-slate-700">{scopedStats.sem2Pending}</strong>
                      </span>
                    </div>
                  </Card>
                </div>
              ) : null}

              {/* Teacher Milestone Guidance */}
              {roleMode === "teacher" && overview?.can_edit_chapters ? (
                <Card className="border-blue-200 bg-blue-50/40">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <h4 className="text-xs font-semibold text-slate-900">
                        Structured Chapter Milestone Verification ({classSectionLabel})
                      </h4>
                      <p className="text-xs text-slate-600">
                        Toggle <strong>Reading</strong>, <strong>Notes &amp; Bookwork</strong>,{" "}
                        <strong>Chapter Test</strong>, and <strong>Unit Test</strong> as each
                        activity is completed (25% weight per milestone).
                      </p>
                    </div>
                    {selectedSection ? (
                      <Badge tone="blue">Section {selectedSection.name}</Badge>
                    ) : null}
                  </div>
                </Card>
              ) : null}

              {/* Curriculum Chapters & Milestone Verification Table (Admin view only) */}
              {roleMode === "admin" ? (
              <Card className="space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-semibold text-slate-900">
                      Curriculum Chapters &amp; Milestone Verification
                    </h4>
                    <p className="text-xs text-slate-500">
                      {pluralize(filteredChapters.length, "Chapter")} listed • Assigned Faculty:{" "}
                      <strong className="text-slate-700">{activeTeacherSummary}</strong>
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                      <input
                        type="text"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Search chapter or code..."
                        className="w-52 rounded-md border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs"
                      />
                    </div>
                    <select
                      aria-label="Filter syllabus by semester"
                      value={semesterFilter}
                      onChange={(e) => setSemesterFilter(e.target.value as "all" | "1" | "2")}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="all">All Semesters</option>
                      <option value="1">Semester 1 (First Term)</option>
                      <option value="2">Semester 2 (Second Term)</option>
                    </select>
                    <select
                      aria-label="Filter syllabus by completion status"
                      value={statusFilter}
                      onChange={(e) =>
                        setStatusFilter(
                          e.target.value as "all" | "completed" | "pending" | "overdue",
                        )
                      }
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                    >
                      <option value="all">All Statuses</option>
                      <option value="pending">In Progress / Pending</option>
                      <option value="completed">Completed (100%)</option>
                      <option value="overdue">Behind Schedule</option>
                    </select>
                  </div>
                </div>

                {loading ? (
                  <p className="py-8 text-center text-xs text-slate-500">
                    Loading curriculum chapters...
                  </p>
                ) : filteredChapters.length === 0 ? (
                  <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/60 py-8 text-center">
                    <p className="text-xs font-medium text-slate-700">
                      {scopedChapters.length === 0
                        ? `No chapters have been added for ${selectedSubject ? selectedSubject.name : classSectionLabel} yet.`
                        : "No chapters match your active search or filter criteria."}
                    </p>
                    <p className="mt-1 text-[11px] text-slate-500">
                      {scopedChapters.length === 0
                        ? overview?.can_manage_schedule
                          ? "Use the Add Syllabus Chapters form above to define Semester 1 and Semester 2 chapters."
                          : "Chapters will appear here once configured by the Academic Administrator."
                        : "Adjust the semester or status filters above to view all chapters."}
                    </p>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                          {!selectedSubject ? (
                            <th className="px-3 py-2.5 font-semibold">Subject &amp; Faculty</th>
                          ) : null}
                          <th className="px-3 py-2.5 font-semibold">Term</th>
                          <th className="px-3 py-2.5 font-semibold">Chapter</th>
                          <th className="px-3 py-2.5 font-semibold">Scheduled Window</th>
                          <th className="px-3 py-2.5 font-semibold">
                            {isComparingAllSections
                              ? "Section Comparison"
                              : `Required Milestones${selectedSection ? ` (Section ${selectedSection.name})` : ""}`}
                          </th>
                          <th className="px-3 py-2.5 font-semibold">Progress</th>
                          {overview?.can_edit_chapters ? (
                            <th className="px-3 py-2.5 text-right font-semibold">Actions</th>
                          ) : null}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {filteredChapters.map((ch) => {
                          const busy = updatingId === ch.id;
                          const canMark = Boolean(overview?.can_edit_chapters);
                          const canManageStructure = Boolean(overview?.can_manage_schedule);
                          const chPct =
                            ch.chapter_completion_pct ??
                            Math.round((ch.completed_milestones_count / 4) * 100);
                          const milestones: Array<{
                            key:
                              | "reading_completed"
                              | "notebook_completed"
                              | "test_completed"
                              | "unit_test_completed";
                            label: string;
                            done: boolean;
                          }> = [
                            {
                              key: "reading_completed",
                              label: "Reading",
                              done: ch.reading_completed,
                            },
                            {
                              key: "notebook_completed",
                              label: "Notes & Bookwork",
                              done: ch.notebook_completed,
                            },
                            {
                              key: "test_completed",
                              label: "Chapter Test",
                              done: ch.test_completed,
                            },
                            {
                              key: "unit_test_completed",
                              label: "Unit Test",
                              done: ch.unit_test_completed,
                            },
                          ];

                          return (
                            <tr key={ch.id} className="hover:bg-slate-50/60">
                              {!selectedSubject ? (
                                <td className="px-3 py-3">
                                  <div className="font-semibold text-slate-900">
                                    {ch.subject_name}{" "}
                                    <span className="font-normal text-slate-500">
                                      ({ch.subject_code})
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    Faculty: {formatFacultyName(ch.teacher_display)}
                                  </div>
                                </td>
                              ) : null}
                              <td className="px-3 py-3 whitespace-nowrap">
                                <Badge tone={ch.semester === 1 ? "blue" : "neutral"}>
                                  Semester {ch.semester}
                                </Badge>
                              </td>
                              <td className="px-3 py-3">
                                <div className="font-semibold text-slate-900">{ch.title}</div>
                                <div className="text-[11px] text-slate-500">
                                  Chapter {ch.chapter_number} • Code: {ch.unit_code}
                                </div>
                              </td>
                              <td className="px-3 py-3 whitespace-nowrap tabular-nums">
                                <div className="font-medium text-slate-800">
                                  {formatDateLabel(ch.allocated_start_date)} –{" "}
                                  {formatDateLabel(ch.allocated_end_date)}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                                  <span>
                                    {pluralize(ch.allocated_days, "Day")} (Weight:{" "}
                                    {pluralize(ch.planned_hours, "Day")})
                                  </span>
                                  {ch.is_custom_timing ? (
                                    <Badge tone="blue">Custom Schedule</Badge>
                                  ) : null}
                                  {ch.is_overdue ? (
                                    <Badge tone="red">Behind Schedule</Badge>
                                  ) : null}
                                </div>
                              </td>
                              <td className="px-3 py-3">
                                {isComparingAllSections ? (
                                  <div className="flex flex-wrap gap-1.5">
                                    {sectionsForSelectedClass.map((sec) => {
                                      const sp = ch.section_progress?.[sec.id];
                                      const secDone = sp?.is_completed ?? false;
                                      const secCount = sp?.completed_milestones_count ?? 0;
                                      const secPct =
                                        sp?.chapter_completion_pct ??
                                        Math.round((secCount / 4) * 100);
                                      return (
                                        <button
                                          key={sec.id}
                                          type="button"
                                          onClick={() => setSelectedSectionId(sec.id)}
                                          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                                            secDone
                                              ? "border-emerald-600 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                                              : "border-amber-400 bg-amber-50 text-amber-800 hover:bg-amber-100"
                                          }`}
                                        >
                                          <span>Section {sec.name}:</span>
                                          <span>
                                            {secDone
                                              ? "Completed"
                                              : `${secPct}% (${secCount} of 4)`}
                                          </span>
                                        </button>
                                      );
                                    })}
                                  </div>
                                ) : (
                                  <div className="flex flex-wrap gap-1.5">
                                    {milestones.map((m, mIdx) => {
                                      const isTeacherView = Boolean(overview?.is_teacher_scoped);
                                      const mKey = m.key.replace("_completed", "");
                                      const isPending =
                                        isTeacherView &&
                                        !!selectedSection &&
                                        myPending.has(`${ch.id}:${selectedSection.id}:${mKey}`);
                                      const prevOk = milestones.slice(0, mIdx).every(
                                        (p) =>
                                          p.done ||
                                          (!!selectedSection &&
                                            myPending.has(
                                              `${ch.id}:${selectedSection.id}:${p.key.replace("_completed", "")}`,
                                            )),
                                      );
                                      const teacherLocked =
                                        isTeacherView &&
                                        (m.done || isPending || !prevOk || !selectedSection);
                                      const lockReason = !isTeacherView
                                        ? ""
                                        : m.done
                                          ? "Completed — only an Administrator can undo"
                                          : isPending
                                            ? "Waiting for Administrator approval"
                                            : !selectedSection
                                              ? "Select your section first"
                                              : !prevOk
                                                ? `Complete ${milestones[mIdx - 1]?.label} first`
                                                : "";
                                      return canMark ? (
                                        <button
                                          key={m.key}
                                          type="button"
                                          disabled={busy || teacherLocked}
                                          title={lockReason || `Mark ${m.label}`}
                                          aria-label={`${isTeacherView ? "Mark" : "Toggle"} ${m.label} for ${ch.title}`}
                                          onClick={() => void handleToggleMilestone(ch, m.key)}
                                          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors disabled:cursor-not-allowed ${
                                            m.done
                                              ? "border-emerald-600 bg-emerald-50 text-emerald-800"
                                              : isPending
                                                ? "border-amber-400 bg-amber-50 text-amber-800"
                                                : teacherLocked
                                                  ? "border-slate-200 bg-slate-50 text-slate-400"
                                                  : "border-slate-300 bg-white text-slate-700 hover:border-blue-400 hover:bg-blue-50/40"
                                          }`}
                                        >
                                          {m.done ? (
                                            <Check className="h-3 w-3 text-emerald-700" />
                                          ) : (
                                            <span
                                              className={`inline-block h-2.5 w-2.5 rounded-full border ${
                                                isPending ? "border-amber-500 bg-amber-200" : "border-slate-400"
                                              }`}
                                            />
                                          )}
                                          <span>{m.label}</span>
                                          {isPending ? (
                                            <span className="text-[10px] font-semibold">· Awaiting</span>
                                          ) : null}
                                        </button>
                                      ) : (
                                        <span
                                          key={m.key}
                                          className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium ${
                                            m.done
                                              ? "border-emerald-600 bg-emerald-50 text-emerald-800"
                                              : "border-slate-200 bg-slate-50 text-slate-500"
                                          }`}
                                        >
                                          {m.done ? (
                                            <Check className="h-3 w-3 text-emerald-700" />
                                          ) : (
                                            <span className="inline-block h-2.5 w-2.5 rounded-full border border-slate-300" />
                                          )}
                                          <span>{m.label}</span>
                                        </span>
                                      );
                                    })}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-3">
                                <div className="min-w-[140px] space-y-1">
                                  <div className="flex items-center justify-between gap-2">
                                    {ch.is_completed ? (
                                      <Badge tone="green">
                                        {isComparingAllSections
                                          ? "Completed (All Sections)"
                                          : "Completed (100%)"}
                                      </Badge>
                                    ) : (
                                      <Badge tone={chPct > 0 ? "blue" : "amber"}>
                                        {isComparingAllSections
                                          ? `${chPct}% Average`
                                          : `${chPct}% (${ch.completed_milestones_count} of 4)`}
                                      </Badge>
                                    )}
                                  </div>
                                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                                    <div
                                      className={`h-full transition-all ${
                                        ch.is_completed ? "bg-emerald-600" : "bg-blue-600"
                                      }`}
                                      style={{ width: `${Math.min(100, chPct)}%` }}
                                    />
                                  </div>
                                  {!ch.is_completed && !isComparingAllSections ? (
                                    <div className="text-[10px] text-slate-500">
                                      Remaining: {ch.missing_milestones.join(", ")}
                                    </div>
                                  ) : null}
                                  {ch.updated_by_name && !isComparingAllSections ? (
                                    <div className="text-[10px] text-slate-400">
                                      Updated by {formatFacultyName(ch.updated_by_name)}
                                    </div>
                                  ) : null}
                                </div>
                              </td>
                              {canMark ? (
                                <td className="px-3 py-3 text-right whitespace-nowrap">
                                  <div className="inline-flex items-center gap-1.5">
                                    {canManageStructure || canMark ? (
                                      <Button
                                        size="sm"
                                        variant="secondary"
                                        disabled={busy}
                                        onClick={() => openChapterTimingModal(ch)}
                                      >
                                        Schedule
                                      </Button>
                                    ) : null}
                                    {!isComparingAllSections && !overview?.is_teacher_scoped ? (
                                      <Button
                                        size="sm"
                                        variant={ch.is_completed ? "secondary" : "primary"}
                                        disabled={busy}
                                        onClick={() =>
                                          void handleMarkAllMilestones(ch, !ch.is_completed)
                                        }
                                      >
                                        {ch.is_completed ? "Reset" : "Complete All"}
                                      </Button>
                                    ) : null}
                                    {canManageStructure ? (
                                      <Button
                                        size="sm"
                                        variant="danger"
                                        disabled={busy}
                                        onClick={() => void handleDeleteChapter(ch)}
                                      >
                                        Delete
                                      </Button>
                                    ) : null}
                                  </div>
                                </td>
                              ) : null}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
              ) : null}
            </>
          ) : null}
        </>
      ) : (
        /* SCHOOL-WIDE PROGRESS OVERVIEW MATRIX */
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                School-Wide Syllabus Progress Overview ({pluralize(filteredMatrix.length, "Course")})
              </h3>
              <p className="text-xs text-slate-500">
                Section-level syllabus completion, assigned subject faculty, and Semester 1 &amp;
                Semester 2 progress across all classes.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search class, section, subject, faculty..."
                  className="w-56 rounded-md border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs"
                />
              </div>
              <select
                aria-label="Filter matrix by class"
                value={matrixClassFilter}
                onChange={(e) => setMatrixClassFilter(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="all">All Classes</option>
                {(overview?.available_classes ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    Class {c.name} (
                    {pluralize(overview?.class_subjects_map?.[c.id]?.length ?? 0, "Subject")})
                  </option>
                ))}
              </select>
              {distinctSectionNames.length > 0 ? (
                <select
                  aria-label="Filter matrix by section"
                  value={matrixSectionFilter}
                  onChange={(e) => setMatrixSectionFilter(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="all">All Sections</option>
                  {distinctSectionNames.map((secName) => (
                    <option key={secName} value={secName}>
                      Section {secName}
                    </option>
                  ))}
                </select>
              ) : null}
              <select
                aria-label="Filter matrix by subject"
                value={matrixSubjectFilter}
                onChange={(e) => setMatrixSubjectFilter(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="all">All Subjects</option>
                {(overview?.available_subjects ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.code})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-3">
            {(
              [
                { id: "all", label: `All Courses (${matrixStatusCounts.all})` },
                {
                  id: "pending_subjects",
                  label: `Pending Subjects (${matrixStatusCounts.pendingSubjects})`,
                },
                {
                  id: "pending_chapters",
                  label: `In Progress (${matrixStatusCounts.pendingChapters})`,
                },
                {
                  id: "overdue",
                  label: `Behind Schedule (${matrixStatusCounts.overdue})`,
                },
                {
                  id: "unconfigured",
                  label: `Not Configured (${matrixStatusCounts.unconfigured})`,
                },
                {
                  id: "completed",
                  label: `Completed (${matrixStatusCounts.completed})`,
                },
              ] as const
            ).map((pill) => {
              const active = matrixStatusFilter === pill.id;
              return (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setMatrixStatusFilter(pill.id)}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                    active
                      ? "border-blue-600 bg-blue-600 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="px-3 py-2.5 font-semibold">Class</th>
                  <th className="px-3 py-2.5 font-semibold">Section</th>
                  <th className="px-3 py-2.5 font-semibold">Subject</th>
                  <th className="px-3 py-2.5 font-semibold">Assigned Faculty</th>
                  <th className="px-3 py-2.5 font-semibold">Semester 1</th>
                  <th className="px-3 py-2.5 font-semibold">Semester 2</th>
                  <th className="px-3 py-2.5 font-semibold">Completion</th>
                  <th className="px-3 py-2.5 font-semibold">Status</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredMatrix.map((row) => {
                  const faculty = formatFacultyName(row.teacher_display);
                  return (
                    <tr
                      key={`${row.class_id}-${row.section_id || "default"}-${row.subject_id}`}
                      className="hover:bg-slate-50/60"
                    >
                      <td className="px-3 py-2.5 font-semibold text-slate-900">
                        Class {row.class_name}
                      </td>
                      <td className="px-3 py-2.5">
                        <Badge tone="blue">Section {row.section_name}</Badge>
                      </td>
                      <td className="px-3 py-2.5 font-medium text-slate-900">
                        {row.subject_name}{" "}
                        <span className="font-normal text-slate-500">({row.subject_code})</span>
                      </td>
                      <td className="px-3 py-2.5">
                        <span
                          className={
                            faculty === "Unassigned"
                              ? "text-amber-700"
                              : "font-medium text-slate-800"
                          }
                        >
                          {faculty}
                        </span>
                      </td>
                      <td className="px-3 py-2.5 tabular-nums">
                        <div className="font-medium text-slate-800">
                          {row.sem1_completed} / {row.sem1_total} ({row.sem1_completion_pct}%)
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {pluralize(row.sem1_total_days, "Day")}
                          {row.sem1_days_per_chapter != null
                            ? ` • ~${row.sem1_days_per_chapter} days/chapter`
                            : ""}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 tabular-nums">
                        <div className="font-medium text-slate-800">
                          {row.sem2_completed} / {row.sem2_total} ({row.sem2_completion_pct}%)
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {pluralize(row.sem2_total_days, "Day")}
                          {row.sem2_days_per_chapter != null
                            ? ` • ~${row.sem2_days_per_chapter} days/chapter`
                            : ""}
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <div className="h-2 w-20 overflow-hidden rounded-full bg-slate-200">
                            <div
                              className="h-full bg-blue-600"
                              style={{ width: `${Math.min(100, row.overall_completion_pct)}%` }}
                            />
                          </div>
                          <span className="font-semibold tabular-nums text-slate-800">
                            {row.overall_completion_pct}%
                          </span>
                        </div>
                      </td>
                      <td className="px-3 py-2.5">
                        {row.total_chapters === 0 ? (
                          <Badge tone="neutral">Not Configured</Badge>
                        ) : row.pending_chapters === 0 ? (
                          <Badge tone="green">Completed</Badge>
                        ) : (
                          <div className="flex flex-wrap gap-1">
                            <Badge tone="amber">{row.pending_chapters} Pending</Badge>
                            {row.overdue_chapters > 0 ? (
                              <Badge tone="red">{row.overdue_chapters} Behind Schedule</Badge>
                            ) : null}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2.5 text-right">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setSelectedClassId(row.class_id);
                            setSelectedSectionId(row.section_id || "");
                            setSelectedSubjectId(row.subject_id);
                            setViewScope("class_wise");
                          }}
                        >
                          View Course
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* CHAPTER SCHEDULE & DETAILS MODAL */}
      {editingChapter ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit Chapter Schedule and Details"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditingChapter(null);
          }}
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Edit Chapter Schedule &amp; Details
                </h3>
                <p className="text-xs text-slate-500">
                  Class {editingChapter.class_name} • {editingChapter.subject_name}
                </p>
              </div>
              <Button size="sm" variant="secondary" onClick={() => setEditingChapter(null)}>
                Close
              </Button>
            </div>

            <form onSubmit={handleSaveChapterTimingEdit} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label="Chapter Title (Locked)"
                  value={editChTitle}
                  disabled
                  readOnly
                />
                <Input
                  label="Chapter Code"
                  value={editChCode}
                  disabled={Boolean(overview?.is_teacher_scoped)}
                  onChange={(e) => setEditChCode(e.target.value)}
                />
                <Input
                  label="Chapter Number"
                  type="number"
                  min="1"
                  max="200"
                  value={editChNumber}
                  disabled={Boolean(overview?.is_teacher_scoped)}
                  onChange={(e) => setEditChNumber(e.target.value)}
                  required
                />
                <Select
                  label="Semester Term"
                  value={String(editChSemester)}
                  disabled={Boolean(overview?.is_teacher_scoped)}
                  onChange={(e) => setEditChSemester(Number(e.target.value) === 2 ? 2 : 1)}
                >
                  <option value="1">Semester 1 (First Term)</option>
                  <option value="2">Semester 2 (Second Term)</option>
                </Select>
                <Input
                  label="Planned Weight (Days)"
                  type="number"
                  min="1"
                  max="365"
                  value={editChWeight}
                  onChange={(e) => setEditChWeight(e.target.value)}
                  required
                />
              </div>

              <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-semibold text-slate-700">
                    Custom Schedule Dates (Optional)
                  </p>
                  {editChCustomStart || editChCustomEnd ? (
                    <button
                      type="button"
                      onClick={() => {
                        setEditChCustomStart("");
                        setEditChCustomEnd("");
                      }}
                      className="text-[11px] font-semibold text-blue-600 hover:underline"
                    >
                      Clear &amp; Use Automatic Allocation
                    </button>
                  ) : null}
                </div>
                <p className="text-[11px] text-slate-500">
                  Leave blank to divide semester days proportionally by chapter weight, or specify
                  exact start and end dates for this chapter.
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Input
                    label="Custom Start Date"
                    type="date"
                    value={editChCustomStart}
                    onChange={(e) => setEditChCustomStart(e.target.value)}
                  />
                  <Input
                    label="Custom End Date"
                    type="date"
                    value={editChCustomEnd}
                    onChange={(e) => setEditChCustomEnd(e.target.value)}
                  />
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setEditingChapter(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={savingChapterEdit}>
                  {savingChapterEdit ? "Saving..." : "Save Chapter"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
