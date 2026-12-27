"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { MarksEntryPanel } from "@/components/examinations/marks-entry-panel";
import { Alert, Badge, Button, Card } from "@/components/ui/primitives";
import {
  type AcademicSessionItem,
  type AllocationItem,
  type HomeworkItem,
  type RosterStudentItem,
  type SectionItem,
  type StaffAttendanceItem,
  getAttendanceToday,
  getClassAttendance,
  getSectionRoster,
  getStudentAttendanceDraft,
  listAcademicSessions,
  listAllocations,
  listHomework,
  listMyOrSchoolStaffAttendance,
  listSections,
  markStudentAttendance,
  saveStudentAttendanceDraft,
} from "@/lib/phase3-api";

function getLocalKolkataDateIso(): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function parseAttendanceRemarks(raw: string | null | undefined): {
  homework_remark: string;
  book_remark: string;
} {
  let homework_remark = "";
  let book_remark = "";
  if (!raw) return { homework_remark, book_remark };
  for (const part of raw.split("|")) {
    const trimmed = part.trim();
    const lower = trimmed.toLowerCase();
    if (lower.startsWith("hw:")) {
      homework_remark = trimmed.slice(3).trim();
    } else if (lower.startsWith("homework:")) {
      homework_remark = trimmed.slice(9).trim();
    } else if (lower.startsWith("book:")) {
      book_remark = trimmed.slice(5).trim();
    } else if (lower.startsWith("notebook:")) {
      book_remark = trimmed.slice(9).trim();
    }
  }
  return { homework_remark, book_remark };
}

type AttendanceCheckState = {
  homework_completed: boolean;
  homework_remark: string;
  book_completed: boolean;
  book_remark: string;
  uniform_proper: boolean;
  uniform_remark: string;
};

const DEFAULT_CHECK_STATE: AttendanceCheckState = {
  homework_completed: true,
  homework_remark: "",
  book_completed: true,
  book_remark: "",
  uniform_proper: true,
  uniform_remark: "",
};

export function TeacherWorkspace() {
  const [sessions, setSessions] = useState<AcademicSessionItem[]>([]);
  const [sections, setSections] = useState<SectionItem[]>([]);
  const [allocations, setAllocations] = useState<AllocationItem[]>([]);
  const [homework, setHomework] = useState<HomeworkItem[]>([]);
  const [staffAttendance, setStaffAttendance] = useState<StaffAttendanceItem[]>([]);
  const [classFilter, setClassFilter] = useState("all");
  const [selectedSectionId, setSelectedSectionId] = useState("");
  const [todayDate, setTodayDate] = useState<string>(() => getLocalKolkataDateIso());
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [roster, setRoster] = useState<RosterStudentItem[]>([]);
  const [statuses, setStatuses] = useState<Record<string, string>>({});
  const [checks, setChecks] = useState<Record<string, AttendanceCheckState>>({});

  // Student Attendance Register Search & Filters
  const [rosterSearch, setRosterSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [checkFilter, setCheckFilter] = useState<
    "all" | "homework_incomplete" | "book_incomplete" | "uniform_improper"
  >("all");

  // Homework Search & Filter
  const [hwSearch, setHwSearch] = useState("");
  const [hwSectionFilter, setHwSectionFilter] = useState("all");

  const [saving, setSaving] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [draftMeta, setDraftMeta] = useState<{ savedAt: string; savedBy: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadBase = useCallback(async () => {
    setError(null);
    try {
      const [sess, secs, allocs, hws, stAtt, todayInfo] = await Promise.all([
        listAcademicSessions(),
        listSections(),
        listAllocations(),
        listHomework(),
        listMyOrSchoolStaffAttendance(),
        getAttendanceToday().catch(() => null),
      ]);
      setSessions(sess);
      setSections(secs);
      setAllocations(allocs);
      setHomework(hws);
      setStaffAttendance(stAtt);
      if (todayInfo?.today) {
        setTodayDate(todayInfo.today);
      }
      if (secs.length > 0 && !selectedSectionId) {
        setSelectedSectionId(secs[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load teacher workspace.");
    }
  }, [selectedSectionId]);

  useEffect(() => {
    void loadBase();
  }, [loadBase]);

  const distinctClasses = useMemo(
    () => Array.from(new Set(sections.map((s) => s.class_name).filter(Boolean))),
    [sections],
  );

  const visibleSections = useMemo(() => {
    if (classFilter === "all") return sections;
    return sections.filter((s) => s.class_name === classFilter);
  }, [sections, classFilter]);

  useEffect(() => {
    if (
      visibleSections.length > 0 &&
      !visibleSections.some((s) => s.id === selectedSectionId)
    ) {
      setSelectedSectionId(visibleSections[0].id);
    }
  }, [visibleSections, selectedSectionId]);

  useEffect(() => {
    if (!selectedSectionId) return;
    setDraftMeta(null);
    Promise.all([
      getSectionRoster(selectedSectionId),
      getClassAttendance(selectedSectionId, todayDate),
      getStudentAttendanceDraft(selectedSectionId).catch(() => null),
    ])
      .then(([rosterList, existing, draft]) => {
        const done = existing.length > 0;
        setRoster(rosterList);
        setIsSubmitted(done);
        const map: Record<string, string> = {};
        const checkMap: Record<string, AttendanceCheckState> = {};
        for (const r of rosterList) {
          map[r.student_id] = "present";
          checkMap[r.student_id] = { ...DEFAULT_CHECK_STATE };
        }
        if (done) {
          for (const rec of existing) {
            const parsed = parseAttendanceRemarks(rec.remarks);
            map[rec.student_id] = rec.status;
            checkMap[rec.student_id] = {
              homework_completed: rec.homework_completed ?? true,
              homework_remark: parsed.homework_remark,
              book_completed: rec.book_completed ?? true,
              book_remark: parsed.book_remark,
              uniform_proper: rec.uniform_proper ?? true,
              uniform_remark: rec.uniform_remark ?? "",
            };
          }
          setDraftMeta(null);
        } else if (draft && draft.entries.length > 0) {
          for (const rec of draft.entries) {
            const parsed = parseAttendanceRemarks(rec.remarks);
            map[rec.student_id] = rec.status;
            checkMap[rec.student_id] = {
              homework_completed: rec.homework_completed ?? true,
              homework_remark: parsed.homework_remark,
              book_completed: rec.book_completed ?? true,
              book_remark: parsed.book_remark,
              uniform_proper: rec.uniform_proper ?? true,
              uniform_remark: rec.uniform_remark ?? "",
            };
          }
          if (draft.saved_at) {
            setDraftMeta({
              savedAt: draft.saved_at,
              savedBy: draft.saved_by_name || "",
            });
          }
        }
        setStatuses(map);
        setChecks(checkMap);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Unable to load section roster.");
      });
  }, [selectedSectionId, todayDate]);

  const filteredRoster = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    return roster.filter((st) => {
      const stStatus = statuses[st.student_id] ?? "present";
      const chk = checks[st.student_id] ?? DEFAULT_CHECK_STATE;
      if (statusFilter !== "all" && stStatus !== statusFilter) return false;
      if (checkFilter === "homework_incomplete" && chk.homework_completed) return false;
      if (checkFilter === "book_incomplete" && chk.book_completed) return false;
      if (checkFilter === "uniform_improper" && chk.uniform_proper) return false;
      if (!q) return true;
      return (
        st.full_name.toLowerCase().includes(q) ||
        (st.guardian_name ?? st.father_name ?? "").toLowerCase().includes(q) ||
        st.admission_no.toLowerCase().includes(q) ||
        String(st.roll_number ?? "").includes(q)
      );
    });
  }, [roster, statuses, checks, rosterSearch, statusFilter, checkFilter]);

  const tallies = useMemo(() => {
    let present = 0;
    let absent = 0;
    let other = 0;
    let hwIncomplete = 0;
    let uniformImproper = 0;
    for (const r of roster) {
      const s = statuses[r.student_id] ?? "present";
      if (s === "present") present += 1;
      else if (s === "absent") absent += 1;
      else other += 1;
      const c = checks[r.student_id];
      if (c && !c.homework_completed) hwIncomplete += 1;
      if (c && !c.uniform_proper) uniformImproper += 1;
    }
    return { present, absent, other, hwIncomplete, uniformImproper };
  }, [roster, statuses, checks]);

  const filteredHomework = useMemo(() => {
    const q = hwSearch.trim().toLowerCase();
    return homework.filter((hw) => {
      if (hwSectionFilter !== "all" && hw.section_label !== hwSectionFilter) return false;
      if (!q) return true;
      return (
        hw.title.toLowerCase().includes(q) ||
        hw.subject_name.toLowerCase().includes(q) ||
        hw.section_label.toLowerCase().includes(q)
      );
    });
  }, [homework, hwSearch, hwSectionFilter]);

  const homeworkSections = useMemo(
    () => Array.from(new Set(homework.map((h) => h.section_label).filter(Boolean))),
    [homework],
  );

  const buildAttendanceEntries = () =>
    roster.map((r) => {
      const st = statuses[r.student_id] ?? "present";
      const isAbsent = st === "absent";
      const c = checks[r.student_id];
      const hwOk = isAbsent ? false : (c?.homework_completed ?? true);
      const bookOk = isAbsent ? false : (c?.book_completed ?? true);
      const uniformOk = isAbsent ? false : (c?.uniform_proper ?? true);
      const remarkParts: string[] = [];
      if (!isAbsent && !hwOk && c?.homework_remark.trim()) {
        remarkParts.push(`HW: ${c.homework_remark.trim()}`);
      }
      if (!isAbsent && !bookOk && c?.book_remark.trim()) {
        remarkParts.push(`Book: ${c.book_remark.trim()}`);
      }
      return {
        student_id: r.student_id,
        status: st,
        homework_completed: hwOk,
        book_completed: bookOk,
        uniform_proper: uniformOk,
        uniform_remark: isAbsent
          ? c?.uniform_remark.trim() || "Absent"
          : !uniformOk && c?.uniform_remark.trim()
            ? c.uniform_remark.trim()
            : null,
        remarks: remarkParts.length > 0 ? remarkParts.join(" | ") : null,
      };
    });

  const handleSaveDraft = async () => {
    const activeSession = sessions.find((s) => s.is_active) ?? sessions[0];
    if (!activeSession || !selectedSectionId || roster.length === 0 || isSubmitted) return;

    setSavingDraft(true);
    setError(null);
    setNotice(null);
    try {
      const res = await saveStudentAttendanceDraft({
        academic_session_id: activeSession.id,
        section_id: selectedSectionId,
        attendance_date: todayDate,
        entries: buildAttendanceEntries(),
      });
      if (res.saved_at) {
        setDraftMeta({ savedAt: res.saved_at, savedBy: res.saved_by_name || "" });
      }
      setNotice(
        `Draft saved for ${roster.length} students. You can keep editing or close the app — WhatsApp alerts are NOT sent until Final Submit & Lock.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save draft.");
    } finally {
      setSavingDraft(false);
    }
  };

  const handleSaveAttendance = async () => {
    const activeSession = sessions.find((s) => s.is_active) ?? sessions[0];
    if (!activeSession || !selectedSectionId || roster.length === 0 || isSubmitted) return;

    // Enforce mandatory remarks for any incomplete / improper item on non-absent students
    const missingDetails: string[] = [];
    for (const r of roster) {
      const st = statuses[r.student_id] ?? "present";
      if (st === "absent") continue;
      const c = checks[r.student_id] ?? DEFAULT_CHECK_STATE;
      if (!c.homework_completed && !c.homework_remark.trim()) {
        missingDetails.push(`${r.full_name} (Homework)`);
      }
      if (!c.book_completed && !c.book_remark.trim()) {
        missingDetails.push(`${r.full_name} (Book)`);
      }
      if (!c.uniform_proper && !c.uniform_remark.trim()) {
        missingDetails.push(`${r.full_name} (Uniform & Hygiene)`);
      }
    }
    if (missingDetails.length > 0) {
      setNotice(null);
      setError(
        `Please enter the mandatory reason for incomplete/improper items before Final Submit: ${missingDetails.join(", ")}.`,
      );
      return;
    }

    const ok = window.confirm(
      "Final Submit will permanently LOCK today's attendance and send WhatsApp alerts to parents. Continue?",
    );
    if (!ok) return;

    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await markStudentAttendance({
        academic_session_id: activeSession.id,
        section_id: selectedSectionId,
        attendance_date: todayDate,
        entries: buildAttendanceEntries(),
      });
      setDraftMeta(null);
      setIsSubmitted(true);
      setNotice(
        `Submitted and locked attendance for ${roster.length} students on ${todayDate}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save attendance.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      {error ? <Alert title="Workspace notice">{error}</Alert> : null}
      {notice ? (
        <Alert title="Attendance saved" tone="success">
          {notice}
        </Alert>
      ) : null}

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="space-y-1">
          <p className="text-xs font-medium uppercase text-slate-500">Assigned Sections</p>
          <p className="text-2xl font-bold tabular-nums">{sections.length}</p>
          <p className="text-xs text-slate-500">Unassigned classes are strictly blocked</p>
        </Card>
        <Card className="space-y-1">
          <p className="text-xs font-medium uppercase text-slate-500">Subject Allocations</p>
          <p className="text-2xl font-bold tabular-nums">{allocations.length}</p>
          <p className="text-xs text-slate-500">
            {allocations.map((a) => `${a.subject_name} (${a.section_label})`).join(", ") || "None"}
          </p>
        </Card>
        <Card className="space-y-1">
          <p className="text-xs font-medium uppercase text-slate-500">My Staff Attendance</p>
          <p className="text-2xl font-bold tabular-nums">{staffAttendance.length}</p>
          <p className="text-xs text-slate-500">
            Latest: {staffAttendance[0]?.status ?? "No records yet"}
          </p>
        </Card>
      </div>

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold">Student Attendance Register</h2>
            <p className="text-xs text-slate-500">
              Filter by class/section, search students, and mark daily attendance, homework, book, and uniform checks.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {distinctClasses.length > 1 ? (
              <select
                aria-label="Filter class"
                value={classFilter}
                onChange={(e) => setClassFilter(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="all">All Classes</option>
                {distinctClasses.map((cn) => (
                  <option key={cn} value={cn}>
                    Class: {cn}
                  </option>
                ))}
              </select>
            ) : null}
            <select
              aria-label="Select assigned section"
              value={selectedSectionId}
              onChange={(e) => setSelectedSectionId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {visibleSections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.class_name} - {s.name}
                </option>
              ))}
            </select>
            <span
              aria-label="Current attendance date"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700"
            >
              Today: {todayDate} (Locked)
            </span>
            {!isSubmitted ? (
              <Button
                type="button"
                variant="secondary"
                onClick={handleSaveDraft}
                disabled={savingDraft || saving || roster.length === 0}
              >
                {savingDraft ? "Saving Draft..." : "Save Draft"}
              </Button>
            ) : null}
            <Button
              onClick={handleSaveAttendance}
              disabled={saving || savingDraft || isSubmitted || roster.length === 0}
            >
              {isSubmitted
                ? "Submitted & Locked"
                : saving
                  ? "Submitting..."
                  : "Final Submit & Lock"}
            </Button>
          </div>
        </div>

        {!isSubmitted && draftMeta ? (
          <Alert title="Editable Draft Loaded" tone="info">
            Saved progress restored
            {draftMeta.savedBy ? ` (last saved by ${draftMeta.savedBy})` : ""}. Keep updating as
            students arrive, then tap <strong>Final Submit &amp; Lock</strong> when complete.
          </Alert>
        ) : null}

        {isSubmitted ? (
          <Alert title={`Attendance Submitted & Locked (${todayDate})`} tone="success">
            Today&apos;s attendance for this section has already been submitted and permanently
            locked. Submitted records cannot be modified.
          </Alert>
        ) : null}

        {/* Search, Filtration & Live Tally Bar */}
        {roster.length > 0 ? (
          <div className="space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone="neutral">Total: {roster.length}</Badge>
                <Badge tone="green">Present: {tallies.present}</Badge>
                <Badge tone="red">Absent: {tallies.absent}</Badge>
                {tallies.other > 0 ? <Badge tone="amber">Late/Leave: {tallies.other}</Badge> : null}
                {tallies.hwIncomplete > 0 ? (
                  <Badge tone="amber">HW Incomplete: {tallies.hwIncomplete}</Badge>
                ) : null}
                {tallies.uniformImproper > 0 ? (
                  <Badge tone="red">Improper Uniform &amp; Hygiene: {tallies.uniformImproper}</Badge>
                ) : null}
                {isSubmitted ? <Badge tone="blue">Locked</Badge> : null}
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={isSubmitted}
                onClick={() => {
                  const next = { ...statuses };
                  for (const st of filteredRoster) {
                    next[st.student_id] = "present";
                  }
                  setStatuses(next);
                }}
              >
                Mark Shown Present
              </Button>
            </div>

            <div className="grid gap-2 sm:grid-cols-3">
              <input
                type="text"
                value={rosterSearch}
                onChange={(e) => setRosterSearch(e.target.value)}
                placeholder="Search student, guardian name, admission no, or roll #..."
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
              <select
                aria-label="Filter attendance status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              >
                <option value="all">All Attendance Statuses</option>
                <option value="present">Present</option>
                <option value="absent">Absent</option>
                <option value="late">Late</option>
                <option value="excused">Excused</option>
                <option value="half_day">Half Day</option>
              </select>
              <select
                aria-label="Filter classroom checks"
                value={checkFilter}
                onChange={(e) =>
                  setCheckFilter(
                    e.target.value as
                      | "all"
                      | "homework_incomplete"
                      | "book_incomplete"
                      | "uniform_improper",
                  )
                }
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              >
                <option value="all">All Classroom Checks</option>
                <option value="homework_incomplete">Homework Incomplete</option>
                <option value="book_incomplete">Book Incomplete</option>
                <option value="uniform_improper">Improper Uniform &amp; Hygiene</option>
              </select>
            </div>
          </div>
        ) : null}

        {roster.length === 0 ? (
          <p className="text-sm text-slate-500">No students enrolled in this section yet.</p>
        ) : filteredRoster.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-500">
            No students in this section match the active search or status filter.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <th className="py-2 pr-3">Roll</th>
                  <th className="py-2 pr-3">Admission No</th>
                  <th className="py-2 pr-3">Student</th>
                  <th className="py-2 pr-3">Guardian Name</th>
                  <th className="py-2 pr-3">Homework</th>
                  <th className="py-2 pr-3">Book</th>
                  <th className="py-2 pr-3">Uniform &amp; Hygiene</th>
                  <th className="py-2 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRoster.map((st) => {
                  const isAbsent = (statuses[st.student_id] ?? "present") === "absent";
                  const chk = checks[st.student_id] ?? DEFAULT_CHECK_STATE;
                  return (
                    <tr key={st.student_id} className={isAbsent ? "bg-rose-50/40" : ""}>
                      <td className="py-2 pr-3 align-top tabular-nums">{st.roll_number ?? "-"}</td>
                      <td className="py-2 pr-3 align-top text-xs text-slate-500">{st.admission_no}</td>
                      <td className="py-2 pr-3 align-top font-medium">{st.full_name}</td>
                      <td className="py-2 pr-3 align-top text-xs text-slate-600">
                        <span className="inline-flex items-center gap-1.5">
                          <span>{st.guardian_name || st.father_name || "—"}</span>
                          {st.phone ? (
                            <a
                              href={`tel:${st.phone.replace(/[^\d+]/g, "")}`}
                              title={`Call ${st.guardian_name || st.father_name || st.full_name} (${st.phone})`}
                              aria-label={`Call guardian of ${st.full_name}`}
                              className="inline-flex items-center justify-center rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[11px] leading-none text-emerald-700 hover:bg-emerald-100"
                            >
                              📞
                            </a>
                          ) : null}
                        </span>
                      </td>
                      <td className="py-2 pr-3 align-top">
                        <div className="flex flex-col gap-1.5">
                          <select
                            aria-label={`Homework status for ${st.full_name}`}
                            disabled={isSubmitted || isAbsent}
                            value={isAbsent ? "na" : chk.homework_completed ? "yes" : "no"}
                            onChange={(e) =>
                              setChecks((prev) => ({
                                ...prev,
                                [st.student_id]: {
                                  ...chk,
                                  homework_completed: e.target.value === "yes",
                                  homework_remark:
                                    e.target.value === "yes" ? "" : chk.homework_remark,
                                },
                              }))
                            }
                            className="w-32 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs disabled:opacity-60"
                          >
                            {isAbsent ? <option value="na">N/A</option> : null}
                            <option value="yes">Complete</option>
                            <option value="no">Incomplete</option>
                          </select>
                          {!isAbsent && !chk.homework_completed ? (
                            <input
                              type="text"
                              required
                              aria-label={`Homework incomplete detail for ${st.full_name}`}
                              disabled={isSubmitted}
                              placeholder="Which HW incomplete? *"
                              value={chk.homework_remark}
                              onChange={(e) =>
                                setChecks((prev) => ({
                                  ...prev,
                                  [st.student_id]: {
                                    ...chk,
                                    homework_remark: e.target.value,
                                  },
                                }))
                              }
                              className={`w-44 rounded-md border px-2 py-1 text-xs disabled:opacity-60 ${
                                !chk.homework_remark.trim() && !isSubmitted
                                  ? "border-rose-400 bg-rose-50/40"
                                  : "border-slate-300 bg-white"
                              }`}
                            />
                          ) : null}
                        </div>
                      </td>
                      <td className="py-2 pr-3 align-top">
                        <div className="flex flex-col gap-1.5">
                          <select
                            aria-label={`Book status for ${st.full_name}`}
                            disabled={isSubmitted || isAbsent}
                            value={isAbsent ? "na" : chk.book_completed ? "yes" : "no"}
                            onChange={(e) =>
                              setChecks((prev) => ({
                                ...prev,
                                [st.student_id]: {
                                  ...chk,
                                  book_completed: e.target.value === "yes",
                                  book_remark:
                                    e.target.value === "yes" ? "" : chk.book_remark,
                                },
                              }))
                            }
                            className="w-32 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs disabled:opacity-60"
                          >
                            {isAbsent ? <option value="na">N/A</option> : null}
                            <option value="yes">Complete</option>
                            <option value="no">Incomplete</option>
                          </select>
                          {!isAbsent && !chk.book_completed ? (
                            <input
                              type="text"
                              required
                              aria-label={`Book incomplete detail for ${st.full_name}`}
                              disabled={isSubmitted}
                              placeholder="Which book/notebook? *"
                              value={chk.book_remark}
                              onChange={(e) =>
                                setChecks((prev) => ({
                                  ...prev,
                                  [st.student_id]: {
                                    ...chk,
                                    book_remark: e.target.value,
                                  },
                                }))
                              }
                              className={`w-44 rounded-md border px-2 py-1 text-xs disabled:opacity-60 ${
                                !chk.book_remark.trim() && !isSubmitted
                                  ? "border-rose-400 bg-rose-50/40"
                                  : "border-slate-300 bg-white"
                              }`}
                            />
                          ) : null}
                        </div>
                      </td>
                      <td className="py-2 pr-3 align-top">
                        <div className="flex flex-col gap-1.5">
                          <select
                            aria-label={`Uniform status for ${st.full_name}`}
                            disabled={isSubmitted || isAbsent}
                            value={isAbsent ? "na" : chk.uniform_proper ? "yes" : "no"}
                            onChange={(e) =>
                              setChecks((prev) => ({
                                ...prev,
                                [st.student_id]: {
                                  ...chk,
                                  uniform_proper: e.target.value === "yes",
                                  uniform_remark:
                                    e.target.value === "yes" ? "" : chk.uniform_remark,
                                },
                              }))
                            }
                            className="w-32 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs disabled:opacity-60"
                          >
                            {isAbsent ? <option value="na">N/A</option> : null}
                            <option value="yes">Proper</option>
                            <option value="no">Improper</option>
                          </select>
                          {!isAbsent && !chk.uniform_proper ? (
                            <input
                              type="text"
                              required
                              aria-label={`Uniform remark for ${st.full_name}`}
                              disabled={isSubmitted}
                              placeholder="Uniform/hygiene issue? *"
                              value={chk.uniform_remark}
                              onChange={(e) =>
                                setChecks((prev) => ({
                                  ...prev,
                                  [st.student_id]: {
                                    ...chk,
                                    uniform_remark: e.target.value,
                                  },
                                }))
                              }
                              className={`w-44 rounded-md border px-2 py-1 text-xs disabled:opacity-60 ${
                                !chk.uniform_remark.trim() && !isSubmitted
                                  ? "border-rose-400 bg-rose-50/40"
                                  : "border-slate-300 bg-white"
                              }`}
                            />
                          ) : null}
                        </div>
                      </td>
                      <td className="py-2 align-top text-right">
                        <select
                          aria-label={`Attendance status for ${st.full_name}`}
                          disabled={isSubmitted}
                          value={statuses[st.student_id] ?? "present"}
                          onChange={(e) => {
                            const nextStatus = e.target.value;
                            setStatuses((prev) => ({
                              ...prev,
                              [st.student_id]: nextStatus,
                            }));
                            if (nextStatus === "absent") {
                              setChecks((prev) => ({
                                ...prev,
                                [st.student_id]: {
                                  homework_completed: false,
                                  homework_remark: prev[st.student_id]?.homework_remark ?? "",
                                  book_completed: false,
                                  book_remark: prev[st.student_id]?.book_remark ?? "",
                                  uniform_proper: false,
                                  uniform_remark:
                                    prev[st.student_id]?.uniform_remark?.trim() || "Absent",
                                },
                              }));
                            } else if (statuses[st.student_id] === "absent") {
                              setChecks((prev) => ({
                                ...prev,
                                [st.student_id]: {
                                  homework_completed: true,
                                  homework_remark: "",
                                  book_completed: true,
                                  book_remark: "",
                                  uniform_proper: true,
                                  uniform_remark:
                                    prev[st.student_id]?.uniform_remark === "Absent"
                                      ? ""
                                      : prev[st.student_id]?.uniform_remark ?? "",
                                },
                              }));
                            }
                          }}
                          className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold disabled:opacity-60"
                        >
                          <option value="present">Present</option>
                          <option value="absent">Absent</option>
                          <option value="late">Late</option>
                          <option value="excused">Excused</option>
                          <option value="half_day">Half Day</option>
                        </select>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-bold">Assigned Class Homework</h2>
            <Badge>{filteredHomework.length} active</Badge>
          </div>
          {homework.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={hwSearch}
                onChange={(e) => setHwSearch(e.target.value)}
                placeholder="Search homework or subject..."
                className="w-56 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
              <select
                value={hwSectionFilter}
                onChange={(e) => setHwSectionFilter(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              >
                <option value="all">All Sections</option>
                {homeworkSections.map((sl) => (
                  <option key={sl} value={sl}>
                    {sl}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>
        {filteredHomework.length === 0 ? (
          <p className="text-sm text-slate-500">No homework posted yet.</p>
        ) : (
          <div className="space-y-2">
            {filteredHomework.map((hw) => (
              <div
                key={hw.id}
                className="rounded-lg border border-slate-200 p-3 text-sm"
              >
                <div className="flex items-center justify-between">
                  <p className="font-semibold">{hw.title}</p>
                  <Badge>Due {hw.due_date}</Badge>
                </div>
                <p className="text-xs text-slate-500">
                  {hw.subject_name} • {hw.section_label}
                </p>
              </div>
            ))}
          </div>
        )}
      </Card>
      <MarksEntryPanel />
    </div>
  );
}
