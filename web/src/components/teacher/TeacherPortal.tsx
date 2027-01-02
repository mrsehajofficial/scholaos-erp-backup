"use client";

import { useRouter } from "next/navigation";
import React, { useEffect, useState } from "react";
import { DailyHomeworkSection } from "@/components/academics/DailyHomeworkSection";
import { MySubjectsSetupSection } from "@/components/academics/MySubjectsSetupSection";
import { StudentBehaviourSection } from "@/components/academics/StudentBehaviourSection";
import { SyllabusTrackingSection } from "@/components/academics/SyllabusTrackingSection";
import { AIAssistantWorkspace } from "@/components/ai/AIAssistantWorkspace";
import { SchoolRegistersHub } from "@/components/register/SchoolRegistersHub";
import { ComplaintRegisterSection } from "@/components/register/ComplaintRegisterSection";
import { CreateQuestionPaperSection } from "@/components/register/CreateQuestionPaperSection";
import { QuestionPaperSection } from "@/components/register/QuestionPaperSection";
import { getRoleWorkspaceConfig } from "@/lib/roles";
import { AttendanceCalendar } from "@/components/attendance/AttendanceCalendar";
import { BarChartCard, LineChartCard } from "@/components/charts/Charts";
import { ExamDatesheetSection } from "@/components/examinations/ExamDatesheetSection";
import { MarksEntryPanel } from "@/components/examinations/marks-entry-panel";
import { NotificationsView } from "@/components/shared/NotificationsView";
import { PerformanceAnalyticsView } from "@/components/shared/PerformanceAnalyticsView";
import { TeacherPerformanceBoard } from "@/components/performance/TeacherPerformanceBoard";
import { GeneralMeetingsSection } from "@/components/meetings/GeneralMeetingsSection";
import { SchoolCalendarSection } from "@/components/calendar/SchoolCalendarSection";
import { ProfileHub } from "@/components/shared/ProfileHub";
import { WeeklyScheduleView } from "@/components/shared/WeeklyScheduleView";
import { Badge, Button, Card, PageHeader, StatCard } from "@/components/ui/primitives";
import { TeacherWorkspace } from "@/components/workspaces/teacher-workspace";
import { useAuth } from "@/lib/auth-context";
import { getSyllabusOverview, type SyllabusOverviewResponse } from "@/lib/syllabus-api";
import {
  listAllocations,
  listHomework,
  listMyOrSchoolStaffAttendance,
  listSections,
  listStudents,
  type AllocationItem,
  type HomeworkItem,
  type SectionItem,
  type StaffAttendanceItem,
  type StudentItem,
} from "@/lib/phase3-api";
import { listAssessments, type AssessmentItem } from "@/lib/phase4-api";
import {
  getPerformanceExplorer,
  getTeacherInchargeFeeReport,
  type InchargeFeeReportResponse,
  type PerformanceExplorerResponse,
} from "@/lib/redesign-api";

export function TeacherPortal({
  activeTab,
  onNavigate,
}: {
  activeTab: string;
  onNavigate: (tab: string) => void;
}) {
  const { user } = useAuth();
  const router = useRouter();
  const routeSlug = getRoleWorkspaceConfig(user?.primary_role).routeSlug;
  const [sections, setSections] = useState<SectionItem[]>([]);
  const [allSections, setAllSections] = useState<SectionItem[]>([]);
  const [allocations, setAllocations] = useState<AllocationItem[]>([]);
  const [homework, setHomework] = useState<HomeworkItem[]>([]);
  const [staffAtt, setStaffAtt] = useState<StaffAttendanceItem[]>([]);
  const [assessments, setAssessments] = useState<AssessmentItem[]>([]);
  const [allStudents, setAllStudents] = useState<StudentItem[]>([]);
  const [assignedStudents, setAssignedStudents] = useState<StudentItem[]>([]);
  const [perf, setPerf] = useState<PerformanceExplorerResponse | null>(null);
  const [syllabusOv, setSyllabusOv] = useState<SyllabusOverviewResponse | null>(null);
  const [inchargeFees, setInchargeFees] = useState<InchargeFeeReportResponse | null>(null);
  const [attMode, setAttMode] = useState<"register" | "calendar">("calendar");
  const [studentSearch, setStudentSearch] = useState("");
  const [studentClassFilter, setStudentClassFilter] = useState("all");
  const [studentSectionFilter, setStudentSectionFilter] = useState("all");
  const [feeSearch, setFeeSearch] = useState("");
  const [feeStatusFilter, setFeeStatusFilter] = useState<"all" | "pending" | "paid">("all");
  const [feeSectionFilter, setFeeSectionFilter] = useState("all");

  useEffect(() => {
    Promise.all([
      listSections().catch(() => []),
      listSections(true).catch(() => []),
      listStudents(undefined, true).catch(() => []),
      listAllocations().catch(() => []),
      listHomework().catch(() => []),
      listMyOrSchoolStaffAttendance().catch(() => []),
      listAssessments().catch(() => []),
      getPerformanceExplorer({ category: "overall" }).catch(() => null),
      getSyllabusOverview().catch(() => null),
      getTeacherInchargeFeeReport().catch(() => null),
    ]).then(([secs, everySec, everyStudent, allocs, hws, sAtt, assess, perfRes, sylRes, feeRes]) => {
      setSections(secs);
      setAllSections(everySec);
      setAllStudents(everyStudent);
      const assignedIds = new Set(secs.map((s) => s.id));
      setAssignedStudents(
        everyStudent.filter(
          (st) => st.status === "active" && st.section_id !== null && assignedIds.has(st.section_id),
        ),
      );
      setAllocations(allocs);
      setHomework(hws);
      setStaffAtt(sAtt);
      setAssessments(assess);
      setPerf(perfRes);
      setSyllabusOv(sylRes);
      setInchargeFees(feeRes);
    });
  }, []);

  const tab = activeTab || "dashboard";

  if (tab === "ai_assistant") {
    return <AIAssistantWorkspace roleExperience="teacher" />;
  }

  if (tab === "my_students") {
    const q = studentSearch.trim().toLowerCase();
    const classNames = Array.from(
      new Set(allSections.map((s) => s.class_name).filter(Boolean)),
    );
    const visibleSections =
      studentClassFilter === "all"
        ? allSections
        : allSections.filter((s) => s.class_name === studentClassFilter);
    const visibleSectionIds = new Set(visibleSections.map((s) => s.id));
    const filteredStudents = allStudents
      .filter((st) => {
        if (st.status !== "active") return false;
        if (studentSectionFilter !== "all") {
          if (st.section_id !== studentSectionFilter) return false;
        } else if (studentClassFilter !== "all") {
          if (!st.section_id || !visibleSectionIds.has(st.section_id)) return false;
        }
        if (!q) return true;
        const guardian = st.father_name || st.mother_name || "";
        return (
          st.full_name.toLowerCase().includes(q) ||
          guardian.toLowerCase().includes(q) ||
          st.admission_no.toLowerCase().includes(q) ||
          String(st.roll_number ?? "").includes(q) ||
          (st.section_label ?? "").toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const secCmp = (a.section_label ?? "").localeCompare(b.section_label ?? "");
        if (studentSectionFilter === "all" && secCmp !== 0) return secCmp;
        const ra = a.roll_number ?? Number.MAX_SAFE_INTEGER;
        const rb = b.roll_number ?? Number.MAX_SAFE_INTEGER;
        if (ra !== rb) return ra - rb;
        return a.full_name.localeCompare(b.full_name);
      });
    const activeTotal = allStudents.filter((st) => st.status === "active").length;

    return (
      <div className="space-y-5">
        <PageHeader
          title="My Students"
          subtitle="Browse all students across school classes using the Class and Section selectors"
          actions={
            <Badge tone="blue">
              {filteredStudents.length} / {activeTotal} student(s)
            </Badge>
          }
        />
        <Card className="grid gap-3 sm:grid-cols-3">
          <input
            type="text"
            value={studentSearch}
            onChange={(e) => setStudentSearch(e.target.value)}
            placeholder="Search student, guardian name, admission no, or roll #..."
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
          />
          <select
            aria-label="Filter by class"
            value={studentClassFilter}
            onChange={(e) => {
              setStudentClassFilter(e.target.value);
              setStudentSectionFilter("all");
            }}
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
          >
            <option value="all">All Classes</option>
            {classNames.map((cn) => (
              <option key={cn} value={cn}>
                Class: {cn}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter by section"
            value={studentSectionFilter}
            onChange={(e) => setStudentSectionFilter(e.target.value)}
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
          >
            <option value="all">
              {studentClassFilter === "all" ? "All Sections" : `All ${studentClassFilter} Sections`}
            </option>
            {visibleSections.map((sec) => (
              <option key={sec.id} value={sec.id}>
                {sec.class_name} - {sec.name}
              </option>
            ))}
          </select>
        </Card>
        <Card className="overflow-x-auto p-0">
          {filteredStudents.length === 0 ? (
            <p className="p-6 text-xs text-slate-500">
              No students match the current class, section, or search filter.
            </p>
          ) : (
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="px-3 py-2.5 font-semibold">Roll #</th>
                  <th className="px-3 py-2.5 font-semibold">Admission No</th>
                  <th className="px-3 py-2.5 font-semibold">Student Name</th>
                  <th className="px-3 py-2.5 font-semibold">Guardian Name</th>
                  <th className="px-3 py-2.5 font-semibold">Class &amp; Section</th>
                  <th className="px-3 py-2.5 text-right font-semibold">Record</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredStudents.map((st) => (
                  <tr key={st.id} className="hover:bg-slate-50/60">
                    <td className="px-3 py-2 tabular-nums">{st.roll_number ?? "—"}</td>
                    <td className="px-3 py-2 text-slate-500">{st.admission_no}</td>
                    <td className="px-3 py-2 font-medium text-slate-900">
                      <button
                        type="button"
                        onClick={() =>
                          router.push(`/workspace/${routeSlug}/students/${st.id}`)
                        }
                        className="text-left text-blue-600 hover:underline"
                      >
                        {st.full_name}
                      </button>
                    </td>
                    <td className="px-3 py-2 text-slate-700">
                      {st.father_name || st.mother_name || "—"}
                    </td>
                    <td className="px-3 py-2">{st.section_label ?? "Unassigned"}</td>
                    <td className="px-3 py-2 text-right">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          router.push(`/workspace/${routeSlug}/students/${st.id}`)
                        }
                      >
                        View Profile
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    );
  }

  if (tab === "daily_attendance") {
    return (
      <div className="space-y-5">
        <PageHeader
          title="Class Daily Attendance Register"
          subtitle="Mark daily student attendance, homework, books, and uniform & hygiene"
        />
        <TeacherWorkspace />
      </div>
    );
  }

  if (tab === "meetings") {
    return <GeneralMeetingsSection />;
  }

  if (tab === "calendar") {
    return <SchoolCalendarSection readOnlyOverride={true} />;
  }

  if (tab === "my_attendance") {
    return (
      <div className="space-y-5">
        <PageHeader
          title="Attendance Management"
          subtitle="View your monthly attendance calendar or mark your class daily register"
          actions={
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setAttMode("calendar")}
                className={`rounded-md border px-3 py-1.5 text-xs font-medium ${
                  attMode === "calendar"
                    ? "border-blue-600 bg-blue-600 text-white"
                    : "border-slate-300 bg-white text-slate-700"
                }`}
              >
                My Attendance Calendar
              </button>
              <button
                type="button"
                onClick={() => setAttMode("register")}
                className={`rounded-md border px-3 py-1.5 text-xs font-medium ${
                  attMode === "register"
                    ? "border-blue-600 bg-blue-600 text-white"
                    : "border-slate-300 bg-white text-slate-700"
                }`}
              >
                Class Daily Register
              </button>
            </div>
          }
        />
        {attMode === "calendar" ? (
          <AttendanceCalendar
            title="My Personal Attendance Calendar"
            records={staffAtt.map((r) => ({
              date: r.attendance_date,
              status: r.status,
              remarks: r.remarks,
            }))}
          />
        ) : (
          <TeacherWorkspace />
        )}
      </div>
    );
  }

  if (tab === "my_schedule") {
    return <WeeklyScheduleView mode="teacher" ownerName={user?.full_name ?? "Teacher"} />;
  }

  if (tab === "my_subjects") {
    return <MySubjectsSetupSection />;
  }

  if (tab === "homework") {
    return <DailyHomeworkSection roleMode="teacher" />;
  }

  if (tab === "academics") {
    return (
      <div className="space-y-5">
        <PageHeader
          title="Academics & Homework"
          subtitle="Assigned subjects, chapter milestone completion, and homework posted for your classes"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={() => onNavigate("homework")}>
                Send Daily Homework (WhatsApp)
              </Button>
              <Button size="sm" variant="secondary" onClick={() => onNavigate("syllabus")}>
                Mark Syllabus Chapter Milestones
              </Button>
            </div>
          }
        />
        <Card className="space-y-3">
          <h3 className="text-sm font-semibold">Subject Allocations ({allocations.length})</h3>
          {allocations.length === 0 ? (
            <p className="text-xs text-slate-500">No subjects allocated yet.</p>
          ) : (
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {allocations.map((a) => (
                <div
                  key={a.id}
                  className="rounded-md border border-slate-200 p-3 text-xs"
                >
                  <p className="font-semibold">{a.subject_name}</p>
                  <p className="text-slate-500">
                    {a.section_label} • {a.weekly_periods} periods/week
                  </p>
                </div>
              ))}
            </div>
          )}
        </Card>
        <Card className="space-y-3">
          <h3 className="text-sm font-semibold">Posted Homework ({homework.length})</h3>
          {homework.length === 0 ? (
            <p className="text-xs text-slate-500">No homework posted yet.</p>
          ) : (
            <ul className="divide-y divide-slate-200 text-xs">
              {homework.map((hw) => (
                <li key={hw.id} className="flex items-center justify-between py-2">
                  <div>
                    <p className="font-medium">{hw.title}</p>
                    <p className="text-slate-500">{hw.instructions}</p>
                  </div>
                  <Badge>Due {hw.due_date}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    );
  }

  if (tab === "registers" || tab === "record_register") {
    return <SchoolRegistersHub />;
  }

  if (tab === "complaint_register") {
    return <ComplaintRegisterSection />;
  }

  if (tab === "question_papers") {
    return <QuestionPaperSection />;
  }

  if (tab === "create_question_paper") {
    return <CreateQuestionPaperSection roleMode="teacher" onNavigateTab={onNavigate} />;
  }

  if (tab === "behaviour") {
    return <StudentBehaviourSection roleMode="teacher" />;
  }

  if (tab === "syllabus") {
    return <SyllabusTrackingSection roleMode="teacher" />;
  }

  if (tab === "examination") {
    return (
      <div className="space-y-5">
        <PageHeader
          title="Examinations & Class Tests"
          subtitle="View UT & Term/SA datesheets, schedule Class Tests, and submit question papers for Admin approval"
        />
        <ExamDatesheetSection roleMode="teacher" onNavigateTab={onNavigate} />
        <MarksEntryPanel roleMode="teacher" onNavigateTab={onNavigate} />
      </div>
    );
  }

  if (tab === "fees") {
    const inchargeSecs = inchargeFees?.sections ?? [];
    const allRows = inchargeFees?.rows ?? [];
    const fq = feeSearch.trim().toLowerCase();
    const filteredFeeRows = allRows.filter((r) => {
      if (feeSectionFilter !== "all" && r.section_id !== feeSectionFilter) return false;
      const bal = Number(r.balance || 0);
      if (feeStatusFilter === "pending" && bal <= 0) return false;
      if (feeStatusFilter === "paid" && bal > 0) return false;
      if (!fq) return true;
      return (
        r.student_name.toLowerCase().includes(fq) ||
        (r.guardian_name ?? r.father_name ?? "").toLowerCase().includes(fq) ||
        r.admission_no.toLowerCase().includes(fq)
      );
    });
    const sumTotal = filteredFeeRows.reduce((s, r) => s + Number(r.total_amount || 0), 0);
    const sumPaid = filteredFeeRows.reduce((s, r) => s + Number(r.paid_amount || 0), 0);
    const sumBal = filteredFeeRows.reduce((s, r) => s + Number(r.balance || 0), 0);
    const inrFmt = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
    const headerSuffix =
      inchargeSecs.length > 0
        ? ` (${inchargeSecs
            .filter((s) => feeSectionFilter === "all" || s.section_id === feeSectionFilter)
            .map((s) => s.label)
            .join(", ")})`
        : "";

    return (
      <div className="space-y-5">
        <PageHeader
          title={`Fee Report${headerSuffix}`}
          subtitle="Read-only fee summary for students in the class and section you are incharge of"
          actions={
            inchargeSecs.length > 0 ? (
              <Badge tone="blue">{filteredFeeRows.length} student(s)</Badge>
            ) : undefined
          }
        />
        {inchargeSecs.length === 0 ? (
          <Card>
            <p className="py-6 text-center text-xs text-slate-500">
              You are not currently assigned as Class Incharge of any section.
            </p>
          </Card>
        ) : (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <StatCard label="Students" value={filteredFeeRows.length} />
              <StatCard label="Total Amount" value={inrFmt(sumTotal)} />
              <StatCard label="Paid Amount" value={inrFmt(sumPaid)} />
              <StatCard label="Pending Balance" value={inrFmt(sumBal)} />
            </div>
            <Card className="grid gap-3 sm:grid-cols-3">
              <input
                type="text"
                value={feeSearch}
                onChange={(e) => setFeeSearch(e.target.value)}
                placeholder="Search student, guardian name, or admission no..."
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
              />
              <select
                value={feeStatusFilter}
                onChange={(e) => setFeeStatusFilter(e.target.value as "all" | "pending" | "paid")}
                className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                <option value="all">All Students</option>
                <option value="pending">Pending Balance</option>
                <option value="paid">Fully Paid (₹0 Balance)</option>
              </select>
              {inchargeSecs.length > 1 ? (
                <select
                  value={feeSectionFilter}
                  onChange={(e) => setFeeSectionFilter(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
                >
                  <option value="all">All Incharge Sections</option>
                  {inchargeSecs.map((s) => (
                    <option key={s.section_id} value={s.section_id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              ) : (
                <div className="flex items-center rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-700">
                  Class Incharge: {inchargeSecs[0].label}
                </div>
              )}
            </Card>
            <Card className="overflow-x-auto p-0">
              {filteredFeeRows.length === 0 ? (
                <p className="p-6 text-center text-xs text-slate-500">
                  No students match the current filter.
                </p>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-4 py-2.5 font-semibold">Student Name</th>
                      <th className="px-4 py-2.5 font-semibold">Guardian Name</th>
                      <th className="px-4 py-2.5 font-semibold">Admission No</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Total Amount</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Paid Amount</th>
                      <th className="px-4 py-2.5 text-right font-semibold">Balance</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredFeeRows.map((row) => {
                      const bal = Number(row.balance || 0);
                      const guardian = row.guardian_name || row.father_name || row.mother_name || "—";
                      return (
                        <tr key={`${row.section_id}-${row.student_id}`} className="hover:bg-slate-50/60">
                          <td className="px-4 py-2.5 font-medium text-slate-900">
                            {row.student_name}
                          </td>
                          <td className="px-4 py-2.5 text-slate-700">
                            {guardian}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-slate-500">
                            {row.admission_no}
                          </td>
                          <td className="px-4 py-2.5 text-right tabular-nums">
                            {inrFmt(Number(row.total_amount || 0))}
                          </td>
                          <td className="px-4 py-2.5 text-right tabular-nums text-emerald-700">
                            {inrFmt(Number(row.paid_amount || 0))}
                          </td>
                          <td
                            className={`px-4 py-2.5 text-right font-semibold tabular-nums ${
                              bal > 0 ? "text-amber-700" : "text-slate-600"
                            }`}
                          >
                            {inrFmt(bal)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-300 bg-slate-50 font-bold text-slate-900">
                      <td className="px-4 py-2.5" colSpan={3}>
                        Total ({filteredFeeRows.length} students)
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{inrFmt(sumTotal)}</td>
                      <td className="px-4 py-2.5 text-right tabular-nums text-emerald-700">
                        {inrFmt(sumPaid)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">{inrFmt(sumBal)}</td>
                    </tr>
                  </tfoot>
                </table>
              )}
            </Card>
          </>
        )}
      </div>
    );
  }

  if (tab === "my_performance") {
    return (
      <div className="space-y-6">
        <TeacherPerformanceBoard roleMode="teacher" />
        <PerformanceAnalyticsView mode="teacher" titleOverride="My Subject Exam Analytics" />
      </div>
    );
  }

  if (tab === "notifications") {
    return <NotificationsView canBroadcast={false} />;
  }

  if (tab === "profile") {
    return <ProfileHub roleExperience="teacher" />;
  }

  // Default: Teacher Dashboard
  const todayIso = new Date().toISOString().slice(0, 10);
  const todayStaffStatus = staffAtt.find((a) => a.attendance_date === todayIso)?.status ?? "Not Marked";
  const upcomingExams = assessments.filter((a) => a.assessment_date >= todayIso);

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Teacher Dashboard — ${user?.full_name ?? "Faculty"}`}
        subtitle="Overview of your assigned classes, subjects, syllabus completion, attendance, and student analytics"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {(inchargeFees?.sections?.length ?? 0) > 0 ? (
              <Button size="sm" variant="secondary" onClick={() => onNavigate("registers")}>
                Open Registers
              </Button>
            ) : null}
            <Button size="sm" onClick={() => onNavigate("syllabus")}>
              Mark Syllabus Completion
            </Button>
          </div>
        }
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <StatCard
          label="Assigned Students"
          value={assignedStudents.length}
          hint="Strictly scoped to you"
          onClick={() => onNavigate("my_students")}
        />
        <StatCard
          label="Classes Assigned"
          value={sections.length}
          onClick={() => onNavigate("academics")}
        />
        <StatCard
          label="Subjects Assigned"
          value={allocations.length || syllabusOv?.section_subject_progress.length || 0}
          onClick={() => onNavigate("academics")}
        />
        <StatCard
          label="Syllabus Milestones"
          value={`${syllabusOv?.summary.milestone_progress_pct ?? 0}%`}
          hint={`${syllabusOv?.summary.completed_chapters ?? 0}/${syllabusOv?.summary.total_chapters ?? 0} chapters 100%`}
          onClick={() => onNavigate("syllabus")}
        />
        <StatCard
          label="Today's Attendance"
          value={todayStaffStatus}
          onClick={() => onNavigate("my_attendance")}
        />
        <StatCard
          label="Upcoming Exams"
          value={upcomingExams.length}
          onClick={() => onNavigate("examination")}
        />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <LineChartCard
          title="Assigned Student Performance Trend"
          subtitle="Chronological average % across your published exams"
          data={(perf?.trend ?? []).map((t) => ({
            label: t.name,
            value: t.average_pct,
          }))}
          valueSuffix="%"
          emptyMessage="No published assessments for your classes yet."
        />
        <BarChartCard
          title="Class-wise Average Marks (%)"
          subtitle="Average across eligible students in your assigned classes"
          data={(perf?.class_averages ?? []).map((c) => ({
            label: c.class_label,
            value: c.average_pct,
          }))}
          valueSuffix="%"
          emptyMessage="No class averages calculated yet."
        />
        <BarChartCard
          title="Subject-wise Performance (%)"
          subtitle="Normalized by assessment maximum marks"
          data={(perf?.subject_averages ?? []).map((s) => ({
            label: s.subject,
            value: s.average_pct,
          }))}
          valueSuffix="%"
          color="#0f766e"
          emptyMessage="No subject performance records yet."
        />
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">Upcoming Examinations</h3>
            <button
              type="button"
              onClick={() => onNavigate("examination")}
              className="text-xs font-medium text-blue-600 hover:underline"
            >
              Manage exams
            </button>
          </div>
          {upcomingExams.length === 0 ? (
            <p className="text-xs text-slate-500">No upcoming examinations scheduled.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {upcomingExams.slice(0, 5).map((ex) => (
                <li key={ex.id} className="flex items-center justify-between py-2">
                  <span className="font-medium">{ex.name}</span>
                  <span className="tabular-nums text-slate-500">{ex.assessment_date}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
