"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card, PageHeader } from "@/components/ui/primitives";
import {
  type AcademicSessionItem,
  type RosterStudentItem,
  type SectionItem,
  getAttendanceToday,
  getClassAttendance,
  getSectionRoster,
  listAcademicSessions,
  listSections,
  markStudentAttendance,
} from "@/lib/phase3-api";

function getLocalKolkataDateIso(): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function AdminStudentAttendanceSection() {
  const [sessions, setSessions] = useState<AcademicSessionItem[]>([]);
  const [sections, setSections] = useState<SectionItem[]>([]);
  const [submittedBySection, setSubmittedBySection] = useState<Record<string, boolean>>({});
  const [todayDate, setTodayDate] = useState<string>(() => getLocalKolkataDateIso());
  const [loadingBase, setLoadingBase] = useState(true);

  const [classFilter, setClassFilter] = useState("all");
  const [completionFilter, setCompletionFilter] = useState<"all" | "pending" | "submitted">("all");
  const [selectedSectionId, setSelectedSectionId] = useState("");

  const [loadingRoster, setLoadingRoster] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [roster, setRoster] = useState<RosterStudentItem[]>([]);
  const [statuses, setStatuses] = useState<Record<string, string>>({});
  const [checks, setChecks] = useState<
    Record<
      string,
      {
        homework_completed: boolean;
        book_completed: boolean;
        uniform_proper: boolean;
        uniform_remark: string;
      }
    >
  >({});

  const [rosterSearch, setRosterSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [checkFilter, setCheckFilter] = useState<
    "all" | "homework_incomplete" | "book_incomplete" | "uniform_improper"
  >("all");

  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadBase = useCallback(async () => {
    setLoadingBase(true);
    setError(null);
    try {
      const [sess, secs, todayInfo] = await Promise.all([
        listAcademicSessions(),
        listSections(),
        getAttendanceToday().catch(() => null),
      ]);
      const dateStr = todayInfo?.today || getLocalKolkataDateIso();
      setSessions(sess);
      setSections(secs);
      setTodayDate(dateStr);

      // Check which sections already submitted attendance today (batched for responsiveness)
      const statusMap: Record<string, boolean> = {};
      const batchSize = 8;
      for (let i = 0; i < secs.length; i += batchSize) {
        const chunk = secs.slice(i, i + batchSize);
        const results = await Promise.all(
          chunk.map((s) =>
            getClassAttendance(s.id, dateStr)
              .then((rows) => ({ id: s.id, done: rows.length > 0 }))
              .catch(() => ({ id: s.id, done: false })),
          ),
        );
        for (const r of results) {
          statusMap[r.id] = r.done;
        }
      }
      setSubmittedBySection(statusMap);

      if (secs.length > 0) {
        setSelectedSectionId((prev) => {
          if (prev && secs.some((s) => s.id === prev)) return prev;
          const firstPending = secs.find((s) => !statusMap[s.id]);
          return firstPending ? firstPending.id : secs[0].id;
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load classes and sections.");
    } finally {
      setLoadingBase(false);
    }
  }, []);

  useEffect(() => {
    void loadBase();
  }, [loadBase]);

  const distinctClasses = useMemo(
    () => Array.from(new Set(sections.map((s) => s.class_name).filter(Boolean))),
    [sections],
  );

  const visibleSections = useMemo(() => {
    return sections.filter((s) => {
      if (classFilter !== "all" && s.class_name !== classFilter) return false;
      const done = Boolean(submittedBySection[s.id]);
      if (completionFilter === "pending" && done) return false;
      if (completionFilter === "submitted" && !done) return false;
      return true;
    });
  }, [sections, classFilter, completionFilter, submittedBySection]);

  useEffect(() => {
    if (
      visibleSections.length > 0 &&
      !visibleSections.some((s) => s.id === selectedSectionId)
    ) {
      setSelectedSectionId(visibleSections[0].id);
    }
  }, [visibleSections, selectedSectionId]);

  const sectionSummary = useMemo(() => {
    let submitted = 0;
    for (const s of sections) {
      if (submittedBySection[s.id]) submitted += 1;
    }
    return {
      total: sections.length,
      submitted,
      pending: Math.max(0, sections.length - submitted),
    };
  }, [sections, submittedBySection]);

  useEffect(() => {
    if (!selectedSectionId) return;
    let cancelled = false;
    setLoadingRoster(true);
    setError(null);
    setNotice(null);
    Promise.all([
      getSectionRoster(selectedSectionId),
      getClassAttendance(selectedSectionId, todayDate),
    ])
      .then(([rosterList, existing]) => {
        if (cancelled) return;
        const done = existing.length > 0;
        setRoster(rosterList);
        setIsSubmitted(done);
        setSubmittedBySection((prev) => ({ ...prev, [selectedSectionId]: done }));
        const map: Record<string, string> = {};
        const checkMap: Record<
          string,
          {
            homework_completed: boolean;
            book_completed: boolean;
            uniform_proper: boolean;
            uniform_remark: string;
          }
        > = {};
        for (const r of rosterList) {
          map[r.student_id] = "present";
          checkMap[r.student_id] = {
            homework_completed: true,
            book_completed: true,
            uniform_proper: true,
            uniform_remark: "",
          };
        }
        for (const rec of existing) {
          map[rec.student_id] = rec.status;
          checkMap[rec.student_id] = {
            homework_completed: rec.homework_completed ?? true,
            book_completed: rec.book_completed ?? true,
            uniform_proper: rec.uniform_proper ?? true,
            uniform_remark: rec.uniform_remark ?? "",
          };
        }
        setStatuses(map);
        setChecks(checkMap);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "Unable to load section roster.");
      })
      .finally(() => {
        if (!cancelled) setLoadingRoster(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedSectionId, todayDate]);

  const activeSection = useMemo(
    () => sections.find((s) => s.id === selectedSectionId) ?? null,
    [sections, selectedSectionId],
  );

  const filteredRoster = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    return roster.filter((st) => {
      const stStatus = statuses[st.student_id] ?? "present";
      const chk = checks[st.student_id] ?? {
        homework_completed: true,
        book_completed: true,
        uniform_proper: true,
        uniform_remark: "",
      };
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

  const handleSaveAttendance = async () => {
    const activeSession = sessions.find((s) => s.is_active) ?? sessions[0];
    if (!activeSession || !selectedSectionId || roster.length === 0 || isSubmitted) return;

    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await markStudentAttendance({
        academic_session_id: activeSession.id,
        section_id: selectedSectionId,
        attendance_date: todayDate,
        entries: roster.map((r) => {
          const st = statuses[r.student_id] ?? "present";
          const isAbsent = st === "absent";
          const c = checks[r.student_id];
          const uniformOk = isAbsent ? false : (c?.uniform_proper ?? true);
          return {
            student_id: r.student_id,
            status: st,
            homework_completed: isAbsent ? false : (c?.homework_completed ?? true),
            book_completed: isAbsent ? false : (c?.book_completed ?? true),
            uniform_proper: uniformOk,
            uniform_remark: isAbsent
              ? c?.uniform_remark.trim() || "Absent"
              : !uniformOk && c?.uniform_remark.trim()
                ? c.uniform_remark.trim()
                : null,
          };
        }),
      });
      setIsSubmitted(true);
      setSubmittedBySection((prev) => ({ ...prev, [selectedSectionId]: true }));
      const label = activeSection
        ? `${activeSection.class_name} - ${activeSection.name}`
        : "selected section";
      setNotice(
        `Attendance submitted and locked by Admin for ${label} (${roster.length} students) on ${todayDate}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save attendance.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Student Attendance (Admin Cover)"
        subtitle="Mark and save daily student attendance for any class/section when the class teacher is absent"
      />

      {error ? <Alert title="Attendance notice">{error}</Alert> : null}
      {notice ? (
        <Alert title="Attendance saved" tone="success">
          {notice}
        </Alert>
      ) : null}

      <div className="grid gap-4 md:grid-cols-3">
        <Card className="space-y-1">
          <p className="text-xs font-medium uppercase text-slate-500">Total Sections</p>
          <p className="text-2xl font-bold tabular-nums">{sectionSummary.total}</p>
          <p className="text-xs text-slate-500">School-wide sections available to Admin</p>
        </Card>
        <Card className="space-y-1">
          <p className="text-xs font-medium uppercase text-slate-500">Submitted Today</p>
          <p className="text-2xl font-bold tabular-nums text-emerald-700">
            {sectionSummary.submitted}
          </p>
          <p className="text-xs text-slate-500">Attendance locked for {todayDate}</p>
        </Card>
        <Card className="space-y-1">
          <p className="text-xs font-medium uppercase text-slate-500">Pending (Not Marked)</p>
          <p className="text-2xl font-bold tabular-nums text-amber-700">
            {sectionSummary.pending}
          </p>
          <p className="text-xs text-slate-500">Ready for Admin cover if teacher is absent</p>
        </Card>
      </div>

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold">
              Student Attendance Register
              {activeSection ? ` — ${activeSection.class_name} - ${activeSection.name}` : ""}
            </h2>
            <p className="text-xs text-slate-500">
              Select any pending class/section below to mark attendance on behalf of an absent teacher.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by submission status"
              value={completionFilter}
              onChange={(e) =>
                setCompletionFilter(e.target.value as "all" | "pending" | "submitted")
              }
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="all">All Statuses ({sectionSummary.total})</option>
              <option value="pending">Pending Only ({sectionSummary.pending})</option>
              <option value="submitted">Submitted Only ({sectionSummary.submitted})</option>
            </select>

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
              aria-label="Select section"
              value={selectedSectionId}
              onChange={(e) => setSelectedSectionId(e.target.value)}
              disabled={visibleSections.length === 0}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:opacity-60"
            >
              {visibleSections.length === 0 ? (
                <option value="">No matching sections</option>
              ) : (
                visibleSections.map((s) => {
                  const done = Boolean(submittedBySection[s.id]);
                  return (
                    <option key={s.id} value={s.id}>
                      {s.class_name} - {s.name} ({done ? "Submitted" : "Pending"})
                    </option>
                  );
                })
              )}
            </select>

            <span
              aria-label="Current attendance date"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700"
            >
              Today: {todayDate}
            </span>

            <Button
              onClick={handleSaveAttendance}
              disabled={saving || loadingRoster || isSubmitted || roster.length === 0}
            >
              {isSubmitted
                ? "Submitted & Locked"
                : saving
                  ? "Submitting..."
                  : "Save Attendance"}
            </Button>
          </div>
        </div>

        {isSubmitted ? (
          <Alert title={`Attendance Submitted & Locked (${todayDate})`} tone="success">
            Today&apos;s attendance for this section has already been submitted and locked.
            Submitted records are permanently saved.
          </Alert>
        ) : null}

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
                {isSubmitted ? <Badge tone="blue">Locked</Badge> : <Badge tone="amber">Pending</Badge>}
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

        {loadingBase || loadingRoster ? (
          <p className="py-6 text-center text-sm text-slate-500">Loading attendance register...</p>
        ) : visibleSections.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">
            No sections match the selected filter.
          </p>
        ) : roster.length === 0 ? (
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
                  <th className="py-2 pr-3">Uniform &amp; Hygiene Remark</th>
                  <th className="py-2 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRoster.map((st) => {
                  const isAbsent = (statuses[st.student_id] ?? "present") === "absent";
                  const chk = checks[st.student_id] ?? {
                    homework_completed: true,
                    book_completed: true,
                    uniform_proper: true,
                    uniform_remark: "",
                  };
                  return (
                    <tr key={st.student_id} className={isAbsent ? "bg-rose-50/40" : ""}>
                      <td className="py-2 pr-3 tabular-nums">{st.roll_number ?? "-"}</td>
                      <td className="py-2 pr-3 text-xs text-slate-500">{st.admission_no}</td>
                      <td className="py-2 pr-3 font-medium">{st.full_name}</td>
                      <td className="py-2 pr-3 text-xs text-slate-600">
                        {st.guardian_name || st.father_name || "—"}
                      </td>
                      <td className="py-2 pr-3">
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
                              },
                            }))
                          }
                          className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs disabled:opacity-60"
                        >
                          {isAbsent ? <option value="na">N/A</option> : null}
                          <option value="yes">Complete</option>
                          <option value="no">Incomplete</option>
                        </select>
                      </td>
                      <td className="py-2 pr-3">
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
                              },
                            }))
                          }
                          className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs disabled:opacity-60"
                        >
                          {isAbsent ? <option value="na">N/A</option> : null}
                          <option value="yes">Complete</option>
                          <option value="no">Incomplete</option>
                        </select>
                      </td>
                      <td className="py-2 pr-3">
                        <select
                          aria-label={`Uniform and hygiene status for ${st.full_name}`}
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
                          className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs disabled:opacity-60"
                        >
                          {isAbsent ? <option value="na">N/A</option> : null}
                          <option value="yes">Proper</option>
                          <option value="no">Improper</option>
                        </select>
                      </td>
                      <td className="py-2 pr-3">
                        <input
                          type="text"
                          aria-label={`Uniform and hygiene remark for ${st.full_name}`}
                          disabled={isSubmitted || isAbsent || chk.uniform_proper}
                          placeholder={
                            isAbsent
                              ? "N/A"
                              : chk.uniform_proper
                                ? "Proper uniform & hygiene"
                                : "Note uniform / hygiene issue..."
                          }
                          value={isAbsent ? "N/A" : chk.uniform_remark}
                          onChange={(e) =>
                            setChecks((prev) => ({
                              ...prev,
                              [st.student_id]: {
                                ...chk,
                                uniform_remark: e.target.value,
                              },
                            }))
                          }
                          className="w-44 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs disabled:opacity-50"
                        />
                      </td>
                      <td className="py-2 text-right">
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
                                  book_completed: false,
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
                                  book_completed: true,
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
    </div>
  );
}
