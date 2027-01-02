"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card, Input } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";
import {
  type ClassItem,
  type SubjectItem,
  createSubject,
  deleteSubject,
  listClasses,
  listSubjects,
} from "@/lib/erp-api";
import {
  type AcademicSessionItem,
  type SectionItem,
  type StudentItem,
  getSectionRoster,
  listAcademicSessions,
  listSections,
} from "@/lib/phase3-api";
import {
  type AssessmentItem,
  type ClassExamMatrixResponse,
  type GroupedSectionExam,
  QP_PREFILL_STORAGE_KEY,
  batchDeleteAssessments,
  batchTransitionAssessments,
  computeDayBeforeDate,
  getClassExamMatrix,
  getSectionSubjects,
  getStudentSubjects,
  groupAssessmentsIntoExaminations,
  listAssessmentMarks,
  listAssessments,
  scheduleMultiSubjectExam,
  upsertClassExamMatrix,
  upsertStudentExamDraft,
} from "@/lib/phase4-api";

interface AssessmentTypeItem {
  id: string;
  code: string;
  name: string;
}

interface QpStatusLite {
  exam_name: string;
  class_label: string;
  subject: string;
  status: "pending" | "submitted" | "approved" | "rejected";
  deadline_at?: string;
}

type MarkStatus = "present" | "absent" | "exempted" | "missing";

const EXAM_NAME_PRESETS = [
  "Unit Test 1",
  "Unit Test 2",
  "Weekly Test 1",
  "Weekly Test 2",
  "Term 1 / 1st Semester",
  "Term 2 / Annual Exam",
];

const TEACHER_CLASS_TEST_PRESETS = [
  "Class Test 1",
  "Class Test 2",
  "Class Test 3",
  "Chapter Test",
  "Surprise Test",
];

export function MarksEntryPanel({
  canManageSubjects = false,
  roleMode = "admin",
  onNavigateTab,
}: {
  canManageSubjects?: boolean;
  roleMode?: "admin" | "teacher";
  onNavigateTab?: (tab: string) => void;
}) {
  const isTeacher = roleMode === "teacher";
  const [assessments, setAssessments] = useState<AssessmentItem[]>([]);
  const [sessions, setSessions] = useState<AcademicSessionItem[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [sections, setSections] = useState<SectionItem[]>([]);
  const [allStudents, setAllStudents] = useState<StudentItem[]>([]);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [types, setTypes] = useState<AssessmentTypeItem[]>([]);
  const [qpItems, setQpItems] = useState<QpStatusLite[]>([]);

  // Admin & Super Admin Subject Catalog Controls
  const [showManageSubjects, setShowManageSubjects] = useState(false);
  const [newSubjName, setNewSubjName] = useState("");
  const [newSubjCode, setNewSubjCode] = useState("");
  const [busySubj, setBusySubj] = useState(false);

  // Mode toggle: Schedule Exam Across All Subjects | Student-by-Student Marks Entry
  const [entryTab, setEntryTab] = useState<"schedule_exam" | "student_marks">("schedule_exam");

  // Shared Exam Metadata
  const [name, setName] = useState(isTeacher ? "Class Test 1" : "Unit Test 1");
  const [scope, setScope] = useState<"section" | "class" | "whole_school">("section");
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [studentId, setStudentId] = useState("");
  const [typeId, setTypeId] = useState("");
  const [maxMarks, setMaxMarks] = useState("100");
  const [passingMarks, setPassingMarks] = useState("40");
  const [assessDate, setAssessDate] = useState(() => new Date().toISOString().slice(0, 10));

  // Curriculum Subject selection for Class/Section Exam Scheduling
  const [availableSubjects, setAvailableSubjects] = useState<
    Array<{ id: string; name: string; code: string }>
  >([]);
  const [checkedSubjectIds, setCheckedSubjectIds] = useState<string[]>([]);
  const [scheduling, setScheduling] = useState(false);

  // Student-by-Student Multi-Subject Marks state
  const [studentSubjects, setStudentSubjects] = useState<
    Array<{ id: string; name: string; code: string }>
  >([]);
  const [subjectEntries, setSubjectEntries] = useState<
    Record<string, { status: MarkStatus; marks: string }>
  >({});
  const [savingDraft, setSavingDraft] = useState(false);

  const [categoryFilter, setCategoryFilter] = useState<
    "all" | "class_test" | "unit_test" | "weekly_test" | "session_exam"
  >("all");
  const [examSearch, setExamSearch] = useState("");
  const [examSectionFilter, setExamSectionFilter] = useState("all");
  const [examStatusFilter, setExamStatusFilter] = useState("all");
  const [matrixStudentSearch, setMatrixStudentSearch] = useState("");

  // Multi-Subject Class Marks Matrix (Students x All Subjects)
  const [activeGroup, setActiveGroup] = useState<GroupedSectionExam | null>(null);
  const [matrix, setMatrix] = useState<ClassExamMatrixResponse | null>(null);
  const [matrixCells, setMatrixCells] = useState<
    Record<string, { status: MarkStatus; marks: string }>
  >({});
  const [loadingMatrix, setLoadingMatrix] = useState(false);
  const [savingMatrix, setSavingMatrix] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [a, sess, clsList, sec, stList, sub, t, qpRes] = await Promise.all([
        listAssessments(),
        listAcademicSessions(),
        listClasses().catch(() => [] as ClassItem[]),
        listSections(),
        apiRequest<StudentItem[]>("/academics/students").catch(() => [] as StudentItem[]),
        listSubjects(),
        apiRequest<AssessmentTypeItem[]>("/examinations/assessment-types"),
        apiRequest<{ items: QpStatusLite[] }>("/register/question-papers").catch(() => ({
          items: [] as QpStatusLite[],
        })),
      ]);
      setAssessments(a);
      setSessions(sess);
      setClasses(clsList);
      setSections(sec);
      setAllStudents(stList);
      setSubjects(sub);
      setTypes(t);
      setQpItems(qpRes.items ?? []);
      if (clsList.length) setClassId((prev) => prev || clsList[0].id);
      if (sec.length) setSectionId((prev) => prev || sec[0].id);
      if (t.length) {
        if (isTeacher) {
          const ct = t.find((x) => x.code.toLowerCase() === "class_test");
          if (ct) setTypeId(ct.id);
          else setTypeId((prev) => prev || t[0].id);
        } else {
          setTypeId((prev) => prev || t[0].id);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load examination data.");
    }
  }, [isTeacher]);

  useEffect(() => {
    void loadAll();
    const onChanged = () => {
      void loadAll();
    };
    window.addEventListener("scholaos-assessments-changed", onChanged);
    return () => window.removeEventListener("scholaos-assessments-changed", onChanged);
  }, [loadAll]);

  // Load recommended curriculum subjects whenever sectionId or classId changes
  const previewSectionId = useMemo(() => {
    if (scope === "section") return sectionId;
    if (scope === "class" && classId) {
      const match = sections.find((s) => s.class_id === classId);
      return match?.id ?? sectionId;
    }
    return sectionId;
  }, [scope, sectionId, classId, sections]);

  useEffect(() => {
    if (!previewSectionId) {
      setAvailableSubjects(subjects);
      setCheckedSubjectIds(subjects.map((s) => s.id));
      return;
    }
    let cancelled = false;
    getSectionSubjects(previewSectionId)
      .then((res) => {
        if (cancelled) return;
        const allList = res.all_subjects.length > 0 ? res.all_subjects : subjects;
        const recIds =
          res.subjects.length > 0 ? res.subjects.map((s) => s.id) : allList.map((s) => s.id);
        setAvailableSubjects(allList);
        setCheckedSubjectIds(recIds);
      })
      .catch(() => {
        if (!cancelled) {
          setAvailableSubjects(subjects);
          setCheckedSubjectIds(subjects.map((s) => s.id));
        }
      });
    return () => {
      cancelled = true;
    };
  }, [previewSectionId, subjects]);

  const [sectionRosterStudents, setSectionRosterStudents] = useState<StudentItem[]>([]);

  useEffect(() => {
    if (!sectionId || typeof getSectionRoster !== "function") {
      setSectionRosterStudents([]);
      return;
    }
    let cancelled = false;
    Promise.resolve()
      .then(() => getSectionRoster(sectionId))
      .then((rows) => {
        if (cancelled) return;
        setSectionRosterStudents(
          rows.map((r) => ({
            id: r.student_id,
            user_id: null,
            admission_no: r.admission_no,
            full_name: r.full_name,
            father_name: r.guardian_name || r.father_name || null,
            date_of_birth: null,
            gender: null,
            admission_date: "",
            status: "active",
            section_id: sectionId,
            section_label: null,
            roll_number: r.roll_number,
          })),
        );
      })
      .catch(() => {
        if (!cancelled) setSectionRosterStudents([]);
      });
    return () => {
      cancelled = true;
    };
  }, [sectionId]);

  const selectableStudents = useMemo(() => {
    if (sectionRosterStudents.length > 0) return sectionRosterStudents;
    const active = allStudents.filter((s) => s.status === "active");
    if (!sectionId) return active;
    const inSec = active.filter((s) => s.section_id === sectionId);
    return inSec.length > 0 ? inSec : active;
  }, [allStudents, sectionId, sectionRosterStudents]);

  useEffect(() => {
    if (selectableStudents.length === 0) {
      setStudentId("");
      return;
    }
    if (!selectableStudents.some((s) => s.id === studentId)) {
      setStudentId(selectableStudents[0].id);
    }
  }, [selectableStudents, studentId]);

  useEffect(() => {
    if (entryTab !== "student_marks" || !studentId) {
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await getStudentSubjects(studentId);
        if (cancelled) return;
        const subList = res.subjects.length > 0 ? res.subjects : subjects;
        setStudentSubjects(subList);
        if (res.section_id && res.section_id !== sectionId) {
          setSectionId(res.section_id);
        }

        const init: Record<string, { status: MarkStatus; marks: string }> = {};
        for (const sub of subList) {
          init[sub.id] = { status: "present", marks: "" };
        }

        const trimmedName = name.trim().toLowerCase();
        if (trimmedName) {
          const matchingAssessments = assessments.filter(
            (a) =>
              a.name.trim().toLowerCase() === trimmedName &&
              a.section_id === (res.section_id || sectionId) &&
              (!typeId || a.assessment_type_id === typeId),
          );
          await Promise.all(
            matchingAssessments.map(async (ma) => {
              try {
                const mList = await listAssessmentMarks(ma.id);
                const found = mList.find((m) => m.student_id === studentId);
                if (found) {
                  init[ma.subject_id] = {
                    status: found.status,
                    marks: found.marks_obtained ?? "",
                  };
                }
              } catch {
                // ignore
              }
            }),
          );
        }
        if (!cancelled) {
          setSubjectEntries(init);
        }
      } catch {
        if (!cancelled) {
          setStudentSubjects(subjects);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [entryTab, studentId, subjects, name, typeId, sectionId, assessments]);

  async function ensureTypeId(): Promise<string> {
    if (isTeacher) {
      const ct = types.find((x) => x.code.toLowerCase() === "class_test");
      if (ct) return ct.id;
      const createdType = await apiRequest<AssessmentTypeItem>(
        "/examinations/assessment-types",
        {
          method: "POST",
          body: JSON.stringify({ code: "class_test", name: "Class Test" }),
        },
      );
      setTypeId(createdType.id);
      return createdType.id;
    }
    if (typeId) return typeId;
    const createdType = await apiRequest<AssessmentTypeItem>(
      "/examinations/assessment-types",
      {
        method: "POST",
        body: JSON.stringify({ code: "unit_test", name: "Unit Test" }),
      },
    );
    setTypeId(createdType.id);
    return createdType.id;
  }

  async function handleQuickAddSubject(e: React.FormEvent) {
    e.preventDefault();
    if (!newSubjName.trim()) return;
    setError(null);
    setNotice(null);
    setBusySubj(true);
    try {
      const created = await createSubject({
        name: newSubjName.trim(),
        code: newSubjCode.trim() || null,
      });
      setNewSubjName("");
      setNewSubjCode("");
      setNotice(`Added subject "${created.name}" (${created.code}).`);
      await loadAll();
      setCheckedSubjectIds((prev) =>
        prev.includes(created.id) ? prev : [...prev, created.id],
      );
      window.dispatchEvent(new CustomEvent("scholaos-assessments-changed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add subject.");
    } finally {
      setBusySubj(false);
    }
  }

  async function handleQuickDeleteSubject(sub: { id: string; name: string; code: string }) {
    if (
      !window.confirm(
        `Delete subject "${sub.name}" (${sub.code}) from the school subject catalog?`,
      )
    ) {
      return;
    }
    setError(null);
    setNotice(null);
    setBusySubj(true);
    try {
      await deleteSubject(sub.id);
      setCheckedSubjectIds((prev) => prev.filter((id) => id !== sub.id));
      setNotice(`Deleted subject "${sub.name}" (${sub.code}).`);
      await loadAll();
      window.dispatchEvent(new CustomEvent("scholaos-assessments-changed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete subject.");
    } finally {
      setBusySubj(false);
    }
  }

  async function handleScheduleExam(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const activeSess = sessions.find((s) => s.is_active) ?? sessions[0];
    if (!activeSess) {
      setError("Create an active academic session first.");
      return;
    }
    if (!name.trim()) {
      setError("Enter an examination name (e.g. Unit Test 1, 1st Semester).");
      return;
    }
    const effectiveScope: "section" | "class" | "whole_school" = isTeacher ? "section" : scope;
    if (effectiveScope !== "whole_school" && checkedSubjectIds.length === 0) {
      setError("Select at least one subject for this examination.");
      return;
    }

    setScheduling(true);
    try {
      const useTypeId = await ensureTypeId();
      const res = await scheduleMultiSubjectExam({
        academic_session_id: activeSess.id,
        assessment_type_id: useTypeId,
        name: name.trim(),
        scope: effectiveScope,
        section_id: effectiveScope === "section" ? sectionId : null,
        class_id: effectiveScope === "class" ? classId : null,
        subject_ids: effectiveScope === "whole_school" ? null : checkedSubjectIds,
        max_marks: maxMarks,
        passing_marks: passingMarks,
        assessment_date: assessDate,
      });
      setNotice(
        `Scheduled "${res.exam_name}" across ${res.sections_count} section(s) and ${res.total_assessments_count} subject paper(s). Click "Enter Marks" on any section row below to fill the multi-subject class mark sheet.`,
      );
      await loadAll();
      window.dispatchEvent(new CustomEvent("scholaos-assessments-changed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to schedule examination.");
    } finally {
      setScheduling(false);
    }
  }

  async function handleSaveStudentDraft(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const activeSess = sessions.find((s) => s.is_active) ?? sessions[0];
    if (!activeSess) {
      setError("Create an active academic session first.");
      return;
    }
    if (!studentId || !sectionId) {
      setError("Select a section and student first.");
      return;
    }
    if (studentSubjects.length === 0) {
      setError("Add subjects in Academic Structure first.");
      return;
    }

    setSavingDraft(true);
    try {
      const useTypeId = await ensureTypeId();
      const subjectPayload = studentSubjects.map((sub) => {
        const entry = subjectEntries[sub.id] ?? { status: "missing" as MarkStatus, marks: "" };
        if (entry.status !== "present") {
          return { subject_id: sub.id, status: entry.status, marks_obtained: null };
        }
        if (entry.marks.trim() === "") {
          return { subject_id: sub.id, status: "missing" as MarkStatus, marks_obtained: null };
        }
        return {
          subject_id: sub.id,
          status: "present" as MarkStatus,
          marks_obtained: entry.marks.trim(),
        };
      });

      const res = await upsertStudentExamDraft({
        academic_session_id: activeSess.id,
        assessment_type_id: useTypeId,
        section_id: sectionId,
        student_id: studentId,
        name: name.trim(),
        max_marks: maxMarks,
        passing_marks: passingMarks,
        assessment_date: assessDate,
        subjects: subjectPayload,
      });

      const selectedStudentObj = selectableStudents.find((s) => s.id === studentId);
      setNotice(
        `Saved "${name.trim()}" across all ${res.assessments.length} subjects (${res.saved_marks_count} subject mark(s) recorded for ${selectedStudentObj?.full_name ?? "student"}).`,
      );
      await loadAll();
      window.dispatchEvent(new CustomEvent("scholaos-assessments-changed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save exam draft.");
    } finally {
      setSavingDraft(false);
    }
  }

  async function openGroupMatrix(group: GroupedSectionExam) {
    setError(null);
    setNotice(null);
    setActiveGroup(group);
    setLoadingMatrix(true);
    try {
      const res = await getClassExamMatrix({
        section_id: group.section_id,
        name: group.name,
        assessment_type_id: group.assessment_type_id || undefined,
      });
      setMatrix(res);
      const cells: Record<string, { status: MarkStatus; marks: string }> = {};
      for (const st of res.students) {
        for (const sub of res.subjects) {
          const m = st.marks[sub.assessment_id];
          const cellKey = `${st.student_id}|${sub.assessment_id}`;
          cells[cellKey] = {
            status: m && m.status !== "missing" ? m.status : "present",
            marks: m?.marks_obtained ?? "",
          };
        }
      }
      setMatrixCells(cells);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load multi-subject class sheet.");
    } finally {
      setLoadingMatrix(false);
    }
  }

  async function handleSaveMatrix(submitAfter: boolean) {
    if (!activeGroup || !matrix) return;
    setError(null);
    setNotice(null);
    setSavingMatrix(true);
    try {
      const draftSubjects = matrix.subjects.filter((s) => s.status === "draft");
      const entries: Array<{
        assessment_id: string;
        student_id: string;
        status: MarkStatus;
        marks_obtained: string | null;
      }> = [];

      for (const st of matrix.students) {
        for (const sub of draftSubjects) {
          const cellKey = `${st.student_id}|${sub.assessment_id}`;
          const cell = matrixCells[cellKey] ?? { status: "missing" as MarkStatus, marks: "" };
          if (cell.status !== "present") {
            entries.push({
              assessment_id: sub.assessment_id,
              student_id: st.student_id,
              status: cell.status,
              marks_obtained: null,
            });
          } else if (cell.marks.trim() !== "") {
            entries.push({
              assessment_id: sub.assessment_id,
              student_id: st.student_id,
              status: "present",
              marks_obtained: cell.marks.trim(),
            });
          } else {
            entries.push({
              assessment_id: sub.assessment_id,
              student_id: st.student_id,
              status: "missing",
              marks_obtained: null,
            });
          }
        }
      }

      const res = await upsertClassExamMatrix(entries);
      if (submitAfter && draftSubjects.length > 0) {
        await batchTransitionAssessments(
          draftSubjects.map((s) => s.assessment_id),
          "submit",
        );
        setNotice(
          `Saved ${res.saved_count} mark(s) and submitted "${activeGroup.name}" (${activeGroup.section_label}) across all ${draftSubjects.length} subjects for review.`,
        );
        setActiveGroup(null);
        setMatrix(null);
      } else {
        setNotice(
          `Saved ${res.saved_count} subject mark(s) for "${activeGroup.name}" (${activeGroup.section_label}).`,
        );
      }
      await loadAll();
      window.dispatchEvent(new CustomEvent("scholaos-assessments-changed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save multi-subject marks.");
    } finally {
      setSavingMatrix(false);
    }
  }

  async function handleDeleteGroup(group: GroupedSectionExam) {
    if (
      !window.confirm(
        `Delete draft examination "${group.name}" for ${group.section_label} across all ${group.assessments.length} subject(s)?`,
      )
    ) {
      return;
    }
    setError(null);
    setNotice(null);
    try {
      const res = await batchDeleteAssessments(group.assessments.map((a) => a.id));
      if (activeGroup?.group_key === group.group_key) {
        setActiveGroup(null);
        setMatrix(null);
      }
      setNotice(
        `Deleted "${group.name}" (${group.section_label}, ${res.deleted_count} subject papers).`,
      );
      await loadAll();
      window.dispatchEvent(new CustomEvent("scholaos-assessments-changed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete draft examination.");
    }
  }

  const subjectById = useMemo(() => new Map(subjects.map((s) => [s.id, s.name])), [subjects]);
  const sectionById = useMemo(
    () => new Map(sections.map((s) => [s.id, `${s.class_name} - ${s.name}`])),
    [sections],
  );
  const typeById = useMemo(() => new Map(types.map((t) => [t.id, t])), [types]);

  const groupedExams = useMemo(
    () => groupAssessmentsIntoExaminations(assessments, subjectById, sectionById, typeById),
    [assessments, subjectById, sectionById, typeById],
  );

  const filteredGroups = useMemo(() => {
    const q = examSearch.trim().toLowerCase();
    return groupedExams.filter((g) => {
      if (categoryFilter !== "all") {
        if (categoryFilter === "session_exam") {
          if (g.category_code !== "term_1_exam" && g.category_code !== "term_2_exam") {
            return false;
          }
        } else if (g.category_code !== categoryFilter) {
          return false;
        }
      }
      if (examSectionFilter !== "all" && g.section_id !== examSectionFilter) return false;
      if (examStatusFilter !== "all" && g.overall_status !== examStatusFilter) return false;
      if (!q) return true;
      return (
        g.name.toLowerCase().includes(q) ||
        g.section_label.toLowerCase().includes(q) ||
        g.category_name.toLowerCase().includes(q) ||
        g.subject_names.some((sn) => sn.toLowerCase().includes(q))
      );
    });
  }, [groupedExams, categoryFilter, examSearch, examSectionFilter, examStatusFilter]);

  const findGroupQpStatus = useCallback(
    (g: GroupedSectionExam): QpStatusLite | null => {
      const en = g.name.trim().toLowerCase();
      const cl = g.section_label.trim().toLowerCase();
      const subSet = new Set(g.subject_names.map((sn) => sn.trim().toLowerCase()));
      const matches = qpItems.filter((q) => {
        const qe = (q.exam_name || "").trim().toLowerCase();
        const qc = (q.class_label || "").trim().toLowerCase();
        const examMatch = qe === en || qe.includes(en) || en.includes(qe);
        const classMatch = !qc || qc === cl || qc.includes(cl) || cl.includes(qc);
        return examMatch && classMatch;
      });
      if (matches.length === 0) return null;
      const exactSubj = matches.find((q) => subSet.has((q.subject || "").trim().toLowerCase()));
      if (exactSubj) return exactSubj;
      return (
        matches.find((q) => q.status === "approved") ??
        matches.find((q) => q.status === "submitted") ??
        matches.find((q) => q.status === "rejected") ??
        matches[0]
      );
    },
    [qpItems],
  );

  function openQuestionPaperForGroup(g: GroupedSectionExam) {
    const deadlineDate = computeDayBeforeDate(g.assessment_date);
    try {
      window.sessionStorage.setItem(
        QP_PREFILL_STORAGE_KEY,
        JSON.stringify({
          exam_name: g.name,
          class_label: g.section_label,
          subject: g.subject_names.length === 1 ? g.subject_names[0] : "",
          deadline_at: deadlineDate ? `${deadlineDate}T23:59` : "",
        }),
      );
    } catch {
      // ignore storage errors
    }
    onNavigateTab?.("question_papers");
  }

  const teacherAvailableClasses = useMemo(() => {
    if (!isTeacher) return classes;
    const assignedClassIds = new Set(sections.map((s) => s.class_id));
    const filtered = classes.filter((c) => assignedClassIds.has(c.id));
    return filtered.length > 0 ? filtered : classes;
  }, [isTeacher, classes, sections]);

  useEffect(() => {
    if (
      teacherAvailableClasses.length > 0 &&
      !teacherAvailableClasses.some((c) => c.id === classId)
    ) {
      setClassId(teacherAvailableClasses[0].id);
    }
  }, [teacherAvailableClasses, classId]);

  const todayIso = new Date().toISOString().slice(0, 10);
  const selectedStudentObj = selectableStudents.find((s) => s.id === studentId);

  return (
    <div className="space-y-6">
      {error ? <Alert title="Examination & marks error">{error}</Alert> : null}
      {notice ? (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm text-emerald-900">
          {notice}
        </div>
      ) : null}

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <h3 className="text-base font-bold">
              {isTeacher
                ? "Class Test Setup & Marks Entry"
                : "Multi-Subject Examination Setup & Marks Entry"}
            </h3>
            <p className="text-xs text-slate-500">
              {isTeacher
                ? "Teachers can only schedule Class Test dates. Unit Tests (UT) and Term / SA exams are managed by Admin in the Datesheet above."
                : "Every examination (Unit Test, Weekly Test, Semester / Annual Exam) automatically includes all curriculum subjects of the class."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canManageSubjects ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setShowManageSubjects((v) => !v)}
              >
                {showManageSubjects ? "Close Subject Manager" : "+ Add / Delete Subjects"}
              </Button>
            ) : null}
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-1">
              <button
                type="button"
                onClick={() => setEntryTab("schedule_exam")}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  entryTab === "schedule_exam"
                    ? "bg-blue-600 text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Schedule Exam (All Subjects)
              </button>
              <button
                type="button"
                onClick={() => setEntryTab("student_marks")}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                  entryTab === "student_marks"
                    ? "bg-blue-600 text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                By Student (All Subjects)
              </button>
            </div>
          </div>
        </div>

        {canManageSubjects && showManageSubjects ? (
          <div className="space-y-3 rounded-lg border border-blue-200 bg-slate-50/70 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-bold uppercase tracking-wide text-slate-800">
                  Manage School Subjects
                </h4>
                <p className="text-xs text-slate-500">
                  Add new subjects or delete unused subjects across the school.
                </p>
              </div>
              <Badge tone="blue">{subjects.length} subjects</Badge>
            </div>
            <form
              onSubmit={handleQuickAddSubject}
              className="flex flex-wrap items-end gap-2"
            >
              <div className="min-w-[180px] flex-1">
                <Input
                  label="New Subject Name"
                  value={newSubjName}
                  onChange={(e) => setNewSubjName(e.target.value)}
                  placeholder="e.g. Computer, Punjabi, GK"
                  required
                />
              </div>
              <div className="w-36">
                <Input
                  label="Code (optional)"
                  value={newSubjCode}
                  onChange={(e) => setNewSubjCode(e.target.value)}
                  placeholder="Auto if blank"
                />
              </div>
              <Button type="submit" disabled={busySubj}>
                + Add Subject
              </Button>
            </form>
            {subjects.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {subjects.map((sub) => (
                  <span
                    key={sub.id}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs"
                  >
                    <span className="font-semibold text-slate-900">
                      {sub.name}
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">
                      ({sub.code})
                    </span>
                    <button
                      type="button"
                      disabled={busySubj}
                      onClick={() => void handleQuickDeleteSubject(sub)}
                      title={`Delete ${sub.name}`}
                      className="ml-0.5 rounded px-1 text-xs font-bold text-rose-600 hover:bg-rose-100"
                    >
                      Delete
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Quick Exam Title Presets */}
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="font-medium text-slate-500">Quick Exam Name:</span>
          {(isTeacher ? TEACHER_CLASS_TEST_PRESETS : EXAM_NAME_PRESETS).map((preset) => (
            <button
              key={preset}
              type="button"
              onClick={() => setName(preset)}
              className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
                name === preset
                  ? "border-blue-600 bg-blue-50 text-blue-700"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {preset}
            </button>
          ))}
        </div>

        {entryTab === "schedule_exam" ? (
          <form onSubmit={handleScheduleExam} className="space-y-4">
            <div className="grid gap-3 md:grid-cols-4">
              <Input
                label="Examination Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Unit Test 1, 1st Semester"
                required
              />
              <label className="space-y-1 text-xs font-medium text-slate-700">
                <span>Examination Category</span>
                {isTeacher ? (
                  <div className="flex h-[38px] items-center rounded-md border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700">
                    Class Test (Locked for Teachers)
                  </div>
                ) : (
                  <select
                    aria-label="Examination Category"
                    value={typeId}
                    onChange={(e) => setTypeId(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    {types.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                )}
              </label>
              {isTeacher ? (
                <label className="space-y-1 text-xs font-medium text-slate-700">
                  <span>Class &amp; Section</span>
                  <select
                    aria-label="Section"
                    value={sectionId}
                    onChange={(e) => setSectionId(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    {sections.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.class_name} - {s.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <>
                  <label className="space-y-1 text-xs font-medium text-slate-700">
                    <span>Apply Examination To</span>
                    <select
                      value={scope}
                      onChange={(e) =>
                        setScope(e.target.value as "section" | "class" | "whole_school")
                      }
                      className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    >
                      <option value="section">Single Class Section</option>
                      <option value="class">Entire Class (All Sections)</option>
                      <option value="whole_school">Whole School (All Classes)</option>
                    </select>
                  </label>

                  {scope === "section" ? (
                    <label className="space-y-1 text-xs font-medium text-slate-700">
                      <span>Class &amp; Section</span>
                      <select
                        aria-label="Section"
                        value={sectionId}
                        onChange={(e) => setSectionId(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                      >
                        {sections.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.class_name} - {s.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : scope === "class" ? (
                    <label className="space-y-1 text-xs font-medium text-slate-700">
                      <span>Select Class</span>
                      <select
                        aria-label="Class"
                        value={classId}
                        onChange={(e) => setClassId(e.target.value)}
                        className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                      >
                        {teacherAvailableClasses.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : (
                    <div className="flex flex-col justify-end pb-1 text-xs text-slate-500">
                      <span>All {sections.length} active sections</span>
                      <span className="text-[11px]">Auto-assigns each grade&apos;s subjects</span>
                    </div>
                  )}
                </>
              )}

              <Input
                label="Exam Date"
                type="date"
                value={assessDate}
                onChange={(e) => setAssessDate(e.target.value)}
                required
              />
              <Input
                label="Max Marks (per subject)"
                type="number"
                min={1}
                value={maxMarks}
                onChange={(e) => setMaxMarks(e.target.value)}
                required
              />
              <Input
                label="Passing Marks (per subject)"
                type="number"
                min={0}
                value={passingMarks}
                onChange={(e) => setPassingMarks(e.target.value)}
                required
              />
            </div>

            {scope !== "whole_school" ? (
              <div className="rounded-lg border border-slate-200 p-3">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800">
                    Subjects Included in &ldquo;{name || "Examination"}&rdquo; (
                    {checkedSubjectIds.length} selected)
                  </span>
                  <div className="flex gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() =>
                        setCheckedSubjectIds(availableSubjects.map((s) => s.id))
                      }
                      className="font-medium text-blue-600 hover:underline"
                    >
                      Select All
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {availableSubjects.map((sub) => {
                    const checked = checkedSubjectIds.includes(sub.id);
                    return (
                      <label
                        key={sub.id}
                        className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                          checked
                            ? "border-blue-600 bg-blue-50 text-blue-800"
                            : "border-slate-200 bg-white text-slate-600"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setCheckedSubjectIds((prev) =>
                              checked
                                ? prev.filter((id) => id !== sub.id)
                                : [...prev, sub.id],
                            )
                          }
                          className="h-3.5 w-3.5 rounded"
                        />
                        <span>{sub.name}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div className="flex justify-end">
              <Button type="submit" disabled={scheduling}>
                {scheduling
                  ? "Scheduling Examination..."
                  : "Schedule Examination Across All Subjects"}
              </Button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleSaveStudentDraft} className="space-y-4">
            <div className="grid gap-3 md:grid-cols-4">
              <Input
                label="Examination Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Unit Test 1"
                required
              />
              <label className="space-y-1 text-xs font-medium text-slate-700">
                <span>Examination Category</span>
                {isTeacher ? (
                  <div className="flex h-[38px] items-center rounded-md border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-700">
                    Class Test (Locked for Teachers)
                  </div>
                ) : (
                  <select
                    aria-label="Assessment Category"
                    value={typeId}
                    onChange={(e) => setTypeId(e.target.value)}
                    className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  >
                    {types.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                )}
              </label>
              <label className="space-y-1 text-xs font-medium text-slate-700">
                <span>Class &amp; Section</span>
                <select
                  aria-label="Section"
                  value={sectionId}
                  onChange={(e) => setSectionId(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  {sections.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.class_name} - {s.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-xs font-medium text-slate-700">
                <span>Select Student</span>
                <select
                  aria-label="Select Student"
                  value={studentId}
                  onChange={(e) => setStudentId(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                >
                  {selectableStudents.length === 0 ? (
                    <option value="">No active students</option>
                  ) : (
                    selectableStudents.map((st) => {
                      const guard = (st.father_name || st.mother_name || "").trim();
                      return (
                        <option key={st.id} value={st.id}>
                          {st.full_name} ({guard ? `${guard} • ` : ""}{st.admission_no})
                        </option>
                      );
                    })
                  )}
                </select>
              </label>
              <Input
                label="Exam Date"
                type="date"
                value={assessDate}
                onChange={(e) => setAssessDate(e.target.value)}
                required
              />
              <Input
                label="Max Marks (per subject)"
                type="number"
                min={1}
                value={maxMarks}
                onChange={(e) => setMaxMarks(e.target.value)}
                required
              />
              <Input
                label="Passing Marks"
                type="number"
                min={0}
                value={passingMarks}
                onChange={(e) => setPassingMarks(e.target.value)}
                required
              />
            </div>

            <div className="rounded-lg border border-slate-200 p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold text-slate-900">
                    All Curriculum Subjects for {selectedStudentObj?.full_name ?? "Selected Student"}
                    {selectedStudentObj
                      ? ` (${
                          selectedStudentObj.father_name
                            ? `Guardian: ${selectedStudentObj.father_name} • `
                            : ""
                        }${selectedStudentObj.admission_no})`
                      : ""}
                  </h4>
                  <p className="text-xs text-slate-500">
                    Enter marks across all subjects of the student&apos;s class in one place.
                  </p>
                </div>
                <Badge tone="blue">{studentSubjects.length} subjects</Badge>
              </div>

              {studentSubjects.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No subjects configured yet. Add subjects under Academics → Subjects first.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 uppercase text-slate-500">
                        <th className="py-2 pr-3">Subject</th>
                        <th className="py-2 pr-3">Code</th>
                        <th className="py-2 pr-3">Attendance / Status</th>
                        <th className="py-2">Marks Obtained (Max {maxMarks || "100"})</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {studentSubjects.map((sub) => {
                        const row = subjectEntries[sub.id] ?? {
                          status: "present" as MarkStatus,
                          marks: "",
                        };
                        return (
                          <tr key={sub.id}>
                            <td className="py-2 pr-3 font-semibold text-slate-900">
                              {sub.name}
                            </td>
                            <td className="py-2 pr-3 font-mono text-slate-500">{sub.code}</td>
                            <td className="py-2 pr-3">
                              <select
                                value={row.status}
                                onChange={(e) =>
                                  setSubjectEntries((prev) => ({
                                    ...prev,
                                    [sub.id]: {
                                      ...row,
                                      status: e.target.value as MarkStatus,
                                    },
                                  }))
                                }
                                className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900"
                              >
                                <option value="present">Present</option>
                                <option value="absent">Absent</option>
                                <option value="exempted">Exempted</option>
                                <option value="missing">Not Graded Yet</option>
                              </select>
                            </td>
                            <td className="py-2">
                              <input
                                type="number"
                                min={0}
                                max={Number(maxMarks || 100)}
                                step="0.01"
                                disabled={row.status !== "present"}
                                value={row.status === "present" ? row.marks : ""}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  const maxAllowed = Number(maxMarks || 100);
                                  if (raw.trim() !== "") {
                                    const num = Number(raw);
                                    if (!Number.isNaN(num) && (num < 0 || (maxAllowed > 0 && num > maxAllowed))) {
                                      setError(
                                        `Marks for ${sub.name} must be between 0 and Max ${maxAllowed}.`,
                                      );
                                      return;
                                    }
                                  }
                                  setError(null);
                                  setSubjectEntries((prev) => ({
                                    ...prev,
                                    [sub.id]: { ...row, marks: raw },
                                  }));
                                }}
                                placeholder={
                                  row.status === "present"
                                    ? `0 - ${maxMarks || 100} (optional)`
                                    : row.status
                                }
                                className="w-36 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900 disabled:opacity-50"
                              />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <Button type="submit" disabled={savingDraft || !studentId}>
                {savingDraft ? "Saving..." : "Save Exam & Student Marks Across All Subjects"}
              </Button>
            </div>
          </form>
        )}
      </Card>

      {/* Grouped Multi-Subject Scheduled & Drafted Examinations */}
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold">Scheduled &amp; Drafted Examinations</h3>
            <p className="text-xs text-slate-500">
              Grouped per examination and class section across all included subjects.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "all", label: "All" },
                { id: "class_test", label: "Class Tests" },
                { id: "unit_test", label: "Unit Tests" },
                { id: "weekly_test", label: "Weekly Tests" },
                { id: "session_exam", label: "Session Exams (2x/yr)" },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategoryFilter(tab.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  categoryFilter === tab.id
                    ? "bg-blue-600 text-white"
                    : "border border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {tab.label}
              </button>
            ))}
            <Badge>{filteredGroups.length} exam(s)</Badge>
          </div>
        </div>

        <div className="grid gap-2 sm:grid-cols-3">
          <input
            type="text"
            value={examSearch}
            onChange={(e) => setExamSearch(e.target.value)}
            placeholder="Search exam name, class/section, or subject..."
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
          />
          <select
            value={examSectionFilter}
            onChange={(e) => setExamSectionFilter(e.target.value)}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
          >
            <option value="all">All Classes &amp; Sections</option>
            {sections.map((sec) => (
              <option key={sec.id} value={sec.id}>
                {sec.class_name} - {sec.name}
              </option>
            ))}
          </select>
          <select
            value={examStatusFilter}
            onChange={(e) => setExamStatusFilter(e.target.value)}
            className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
          >
            <option value="all">All Statuses</option>
            <option value="draft">Draft</option>
            <option value="submitted">Submitted</option>
            <option value="reviewed">Reviewed</option>
            <option value="approved">Approved</option>
            <option value="published">Published</option>
          </select>
        </div>

        {filteredGroups.length === 0 ? (
          <p className="text-sm text-slate-500">
            No examinations scheduled in this category yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 uppercase text-slate-500">
                  <th className="py-2 pr-3">Examination</th>
                  <th className="py-2 pr-3">Class / Section</th>
                  {!isTeacher ? <th className="py-2 pr-3">Subjects Covered</th> : null}
                  {!isTeacher ? <th className="py-2 pr-3">Category</th> : null}
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">MM</th>
                  <th className="py-2 pr-3">Deadline</th>
                  <th className="py-2 pr-3">Note</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredGroups.map((g) => {
                  const deadlineDate = computeDayBeforeDate(g.assessment_date);
                  const qp = findGroupQpStatus(g);
                  const qpSubmitted =
                    qp && (qp.status === "submitted" || qp.status === "approved");
                  const isOverdue =
                    !qpSubmitted && deadlineDate && todayIso > deadlineDate;
                  const qpLabel =
                    qp?.status === "approved"
                      ? "Approved"
                      : qp?.status === "submitted"
                        ? "Submitted"
                        : qp?.status === "rejected"
                          ? "Rejected"
                          : "Not Submitted";
                  const qpTone =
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
                    <tr key={g.group_key}>
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-slate-900">{g.name}</div>
                        {isTeacher ? (
                          <div className="text-[10px] text-slate-500">{g.category_name}</div>
                        ) : null}
                      </td>
                      <td className="py-2.5 pr-3 font-medium">{g.section_label}</td>
                      {!isTeacher ? (
                        <td className="py-2.5 pr-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge tone="blue">{g.assessments.length} Subjects</Badge>
                            <span
                              className="max-w-xs truncate text-slate-600"
                              title={g.subject_names.join(", ")}
                            >
                              {g.subject_names.join(", ")}
                            </span>
                          </div>
                        </td>
                      ) : null}
                      {!isTeacher ? (
                        <td className="py-2.5 pr-3 text-slate-500">{g.category_name}</td>
                      ) : null}
                      <td className="py-2.5 pr-3 tabular-nums">{g.assessment_date}</td>
                      <td className="py-2.5 pr-3 tabular-nums">{g.max_marks}</td>
                      <td className="py-2.5 pr-3 tabular-nums">
                        <span
                          className={
                            isOverdue ? "font-semibold text-rose-600" : "text-slate-700"
                          }
                        >
                          {deadlineDate || "—"}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3 text-slate-600">{noteText}</td>
                      <td className="py-2.5 pr-3">
                        <div className="flex flex-col items-start gap-1">
                          <Badge tone={qpTone}>{qpLabel}</Badge>
                          <span className="text-[10px] uppercase tracking-wide text-slate-400">
                            Marks: {g.overall_status}
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {onNavigateTab ? (
                            <Button
                              variant={qpSubmitted ? "secondary" : "primary"}
                              size="sm"
                              onClick={() => openQuestionPaperForGroup(g)}
                            >
                              {qp?.status === "rejected"
                                ? "Re-submit Paper"
                                : qpSubmitted
                                  ? "View Paper"
                                  : "Submit Question Paper"}
                            </Button>
                          ) : null}
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void openGroupMatrix(g)}
                          >
                            {g.overall_status === "published" ? "View Sheet" : "Enter Marks"}
                          </Button>
                          {!g.assessments.some((a) => a.status === "published") ? (
                            <Button
                              variant="danger"
                              size="sm"
                              onClick={() => void handleDeleteGroup(g)}
                            >
                              Delete Draft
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

      {/* Full-Class Multi-Subject Marks Matrix (Students x All Subjects) */}
      {activeGroup ? (
        <Card className="space-y-4 border-blue-200">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold">
                Multi-Subject Class Sheet: {activeGroup.name} — {activeGroup.section_label}
              </h3>
              <p className="text-xs text-slate-500">
                Enter marks across all {matrix?.subjects.length ?? activeGroup.assessments.length} subjects in one grid. Leave ungraded cells blank or toggle AB for Absent.
              </p>
            </div>
            <div className="flex gap-2">
              {!activeGroup.assessments.some((a) => a.status === "published") ? (
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => void handleDeleteGroup(activeGroup)}
                >
                  Delete Draft Exam
                </Button>
              ) : null}
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setActiveGroup(null);
                  setMatrix(null);
                }}
              >
                Close Sheet
              </Button>
            </div>
          </div>

          {loadingMatrix ? (
            <p className="py-6 text-sm text-slate-500">
              Loading multi-subject class mark sheet...
            </p>
          ) : !matrix || matrix.students.length === 0 ? (
            <p className="py-4 text-sm text-slate-500">
              No active students enrolled in {activeGroup.section_label}.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <input
                  type="text"
                  value={matrixStudentSearch}
                  onChange={(e) => setMatrixStudentSearch(e.target.value)}
                  placeholder="Search student, guardian name, or admission no..."
                  className="w-80 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
                <Badge tone="neutral">{matrix.students.length} enrolled students</Badge>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 uppercase text-slate-500">
                      <th className="py-2 pr-2">Adm #</th>
                      <th className="py-2 pr-3">Student</th>
                      <th className="py-2 pr-3">Guardian Name</th>
                      {matrix.subjects.map((sub) => (
                        <th key={sub.assessment_id} className="min-w-[120px] py-2 pr-3">
                          <div className="font-semibold text-slate-800">
                            {sub.subject_name}
                          </div>
                          <div className="text-[10px] font-normal text-slate-500">
                            Max {sub.max_marks} ({sub.status})
                          </div>
                        </th>
                      ))}
                      <th className="min-w-[85px] border-l border-slate-200 bg-slate-100/70 px-2.5 py-2 text-center font-semibold text-slate-800">
                        Total (
                        {matrix.subjects.reduce((acc, s) => acc + (Number(s.max_marks) || 0), 0)})
                      </th>
                      <th className="min-w-[70px] bg-blue-50/70 px-2.5 py-2 text-center font-semibold text-blue-900">
                        %
                      </th>
                    </tr>
                  </thead>
                  {(() => {
                    const visibleStudents = matrix.students.filter((st) => {
                      const q = matrixStudentSearch.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        st.full_name.toLowerCase().includes(q) ||
                        (st.guardian_name ?? st.father_name ?? "").toLowerCase().includes(q) ||
                        st.admission_no.toLowerCase().includes(q)
                      );
                    });
                    const maxTotal = matrix.subjects.reduce(
                      (acc, s) => acc + (Number(s.max_marks) || 0),
                      0,
                    );
                    const colSums: Record<string, number> = {};
                    const colCnts: Record<string, number> = {};
                    for (const sub of matrix.subjects) {
                      colSums[sub.assessment_id] = 0;
                      colCnts[sub.assessment_id] = 0;
                    }
                    let grandSum = 0;
                    let grandCnt = 0;
                    let pctSum = 0;
                    let pctCnt = 0;

                    const bodyRows = visibleStudents.map((st) => {
                      let stSum = 0;
                      let stHas = false;
                      for (const sub of matrix.subjects) {
                        const cellKey = `${st.student_id}|${sub.assessment_id}`;
                        const cell = matrixCells[cellKey] ?? {
                          status: "present" as MarkStatus,
                          marks: "",
                        };
                        if (cell.status === "present" && cell.marks.trim() !== "") {
                          const n = Number(cell.marks);
                          if (!Number.isNaN(n)) {
                            colSums[sub.assessment_id] += n;
                            colCnts[sub.assessment_id] += 1;
                            stSum += n;
                            stHas = true;
                          }
                        }
                      }
                      const stPct = stHas && maxTotal > 0 ? (stSum / maxTotal) * 100 : null;
                      if (stHas) {
                        grandSum += stSum;
                        grandCnt += 1;
                      }
                      if (stPct !== null) {
                        pctSum += stPct;
                        pctCnt += 1;
                      }

                      return (
                        <tr key={st.student_id}>
                          <td className="py-2 pr-2 font-mono text-slate-500">{st.admission_no}</td>
                          <td className="py-2 pr-3 font-semibold text-slate-900">
                            {st.full_name}
                          </td>
                          <td className="py-2 pr-3 text-slate-600">
                            {st.guardian_name || st.father_name || "—"}
                          </td>
                          {matrix.subjects.map((sub) => {
                            const cellKey = `${st.student_id}|${sub.assessment_id}`;
                            const cell = matrixCells[cellKey] ?? {
                              status: "present" as MarkStatus,
                              marks: "",
                            };
                            const isLocked = sub.status !== "draft";
                            return (
                              <td key={sub.assessment_id} className="py-2 pr-3">
                                <div className="flex items-center gap-1">
                                  <input
                                    type="number"
                                    min={0}
                                    max={Number(sub.max_marks)}
                                    step="0.01"
                                    disabled={isLocked || cell.status !== "present"}
                                    value={cell.status === "present" ? cell.marks : ""}
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      const maxAllowed = Number(sub.max_marks);
                                      if (raw.trim() !== "") {
                                        const num = Number(raw);
                                        if (
                                          !Number.isNaN(num) &&
                                          (num < 0 || (maxAllowed > 0 && num > maxAllowed))
                                        ) {
                                          setError(
                                            `Marks for ${st.full_name} (${sub.subject_name}) must be between 0 and Max ${maxAllowed}.`,
                                          );
                                          return;
                                        }
                                      }
                                      setError(null);
                                      setMatrixCells((prev) => ({
                                        ...prev,
                                        [cellKey]: { ...cell, marks: raw },
                                      }));
                                    }}
                                    placeholder={
                                      cell.status === "present" ? "—" : cell.status.toUpperCase()
                                    }
                                    className="w-20 rounded border border-slate-300 bg-white px-2 py-1 text-xs disabled:opacity-50"
                                  />
                                  {!isLocked ? (
                                    <button
                                      type="button"
                                      title="Toggle Present / Absent"
                                      onClick={() =>
                                        setMatrixCells((prev) => ({
                                          ...prev,
                                          [cellKey]: {
                                            status:
                                              cell.status === "absent" ? "present" : "absent",
                                            marks: cell.status === "absent" ? cell.marks : "",
                                          },
                                        }))
                                      }
                                      className={`rounded px-1.5 py-1 text-[10px] font-bold ${
                                        cell.status === "absent"
                                          ? "bg-rose-600 text-white"
                                          : "border border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100"
                                      }`}
                                    >
                                      AB
                                    </button>
                                  ) : null}
                                </div>
                              </td>
                            );
                          })}
                          <td className="border-l border-slate-200 bg-slate-50/70 px-2.5 py-2 text-center font-bold tabular-nums text-slate-900">
                            {stHas ? Number(stSum.toFixed(2)) : "—"}
                          </td>
                          <td className="bg-blue-50/40 px-2.5 py-2 text-center font-bold tabular-nums text-blue-800">
                            {stPct !== null ? `${stPct.toFixed(1)}%` : "—"}
                          </td>
                        </tr>
                      );
                    });

                    return (
                      <>
                        <tbody className="divide-y divide-slate-100">{bodyRows}</tbody>
                        <tfoot>
                          <tr className="border-t-2 border-slate-300 bg-slate-100 text-[11px] font-bold text-slate-900">
                            <td colSpan={3} className="px-3 py-2 text-right uppercase tracking-wide text-slate-700">
                              Class Total
                            </td>
                            {matrix.subjects.map((sub) => (
                              <td key={`${sub.assessment_id}-tot`} className="py-2 pr-3 tabular-nums">
                                {colCnts[sub.assessment_id] > 0
                                  ? Number(colSums[sub.assessment_id].toFixed(2))
                                  : "—"}
                              </td>
                            ))}
                            <td className="border-l border-slate-200 bg-slate-200/70 px-2.5 py-2 text-center font-extrabold tabular-nums">
                              {grandCnt > 0 ? Number(grandSum.toFixed(2)) : "—"}
                            </td>
                            <td className="bg-blue-50/70 px-2.5 py-2 text-center text-slate-400">—</td>
                          </tr>
                          <tr className="border-t border-slate-200 bg-blue-50/60 text-[11px] font-bold text-blue-950">
                            <td colSpan={3} className="px-3 py-2 text-right uppercase tracking-wide text-blue-900">
                              Class Average
                            </td>
                            {matrix.subjects.map((sub) => (
                              <td key={`${sub.assessment_id}-avg`} className="py-2 pr-3 tabular-nums">
                                {colCnts[sub.assessment_id] > 0 ? (
                                  <span>
                                    {(colSums[sub.assessment_id] / colCnts[sub.assessment_id]).toFixed(1)}
                                    <span className="ml-1 text-[10px] font-normal text-slate-500">
                                      (n={colCnts[sub.assessment_id]})
                                    </span>
                                  </span>
                                ) : (
                                  "—"
                                )}
                              </td>
                            ))}
                            <td className="border-l border-slate-200 bg-blue-100/70 px-2.5 py-2 text-center font-extrabold tabular-nums">
                              {grandCnt > 0 ? (grandSum / grandCnt).toFixed(1) : "—"}
                            </td>
                            <td className="bg-blue-100 px-2.5 py-2 text-center font-extrabold text-blue-900 tabular-nums">
                              {pctCnt > 0 ? `${(pctSum / pctCnt).toFixed(1)}%` : "—"}
                            </td>
                          </tr>
                        </tfoot>
                      </>
                    );
                  })()}
                </table>
              </div>

              {matrix.subjects.some((s) => s.status === "draft") ? (
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="secondary"
                    disabled={savingMatrix}
                    onClick={() => void handleSaveMatrix(false)}
                  >
                    {savingMatrix ? "Saving..." : "Save Draft Marks (All Subjects)"}
                  </Button>
                  <Button
                    disabled={savingMatrix}
                    onClick={() => void handleSaveMatrix(true)}
                  >
                    {savingMatrix
                      ? "Submitting..."
                      : "Save & Submit All Subjects for Approval"}
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </Card>
      ) : null}
    </div>
  );
}
