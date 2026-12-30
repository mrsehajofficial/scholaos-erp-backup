"use client";

import {
  ArrowLeft,
  ArrowUpRight,
  Award,
  BarChart3,
  BookMarked,
  CheckCircle2,
  CheckSquare,
  Clock3,
  CreditCard,
  Download,
  Edit3,
  HeartHandshake,
  MessageSquareWarning,
  Phone,
  Plus,
  ShieldCheck,
  Trash2,
  User as UserIcon,
  Users,
} from "lucide-react";
import { useRouter } from "next/navigation";
import React, { useCallback, useEffect, useState } from "react";
import { BehaviourTrajectoryChart } from "@/components/academics/BehaviourTrajectoryChart";
import { StudentPerformanceGraphs } from "@/components/performance/StudentPerformanceGraphs";
import { BarChartCard, LineChartCard } from "@/components/charts/Charts";
import { StudentProfileRegistersCard } from "@/components/register/StudentProfileRegistersCard";
import { StudentFeeLedgerPanel } from "@/components/academics/StudentFeeLedgerPanel";
import {
  Alert,
  Badge,
  Button,
  Card,
  Input,
  Select,
  StatCard,
} from "@/components/ui/primitives";
import { useAuth } from "@/lib/auth-context";
import {
  BEHAVIOUR_EVALUATION_OPTIONS,
  type BehaviourEvaluationType,
  createBehaviourRecord,
  deleteBehaviourRecord,
} from "@/lib/behaviour-api";
import {
  enrollOrPromoteStudent,
  getStudentProfile,
  type Student360Profile,
  updateStudent,
} from "@/lib/erp-api";
import {
  listAcademicSessions,
  listSections,
  type AcademicSessionItem,
  type SectionItem,
} from "@/lib/phase3-api";
import { downloadStudentReportCardPdf } from "@/lib/phase5-api";
import { apiRequest } from "@/lib/api-client";
import { getStudentLdpRecords } from "@/lib/ldp-register-api";
import { getStudentRegisterRecords } from "@/lib/register-api";
import {
  CONSENT_MODE_LABELS,
  type ComplaintConsentMode,
  type ComplaintEventRecord,
  type ComplaintListResponse,
  listComplaints,
} from "@/lib/complaint-api";
import { complaintElapsedMs, formatElapsed } from "@/lib/elapsed";
import {
  printCompleteStudentReportBook,
  type ExhaustiveStudentDbDump,
} from "@/lib/student-report-book-print";
import { getRoleWorkspaceConfig } from "@/lib/roles";

const BEHAVIOUR_CATEGORIES = [
  { key: "classroom_conduct", label: "Classroom Conduct & Discipline" },
  { key: "academic_effort", label: "Academic Effort & Participation" },
  { key: "peer_respect", label: "Peer Respect & Teamwork" },
  { key: "punctuality", label: "Punctuality & Responsibility" },
  { key: "leadership", label: "Leadership & Positive Initiative" },
  { key: "uniform_discipline", label: "Uniform & Campus Etiquette" },
];

type SectionViewTab =
  | "personal"
  | "registers"
  | "complaints"
  | "performance"
  | "graphs"
  | "attendance"
  | "behaviour"
  | "finance";

const COMPLAINT_EVENT_LABELS: Record<ComplaintEventRecord["event_type"], string> = {
  registered: "Registered",
  assigned: "Assigned",
  updated: "Details updated",
  note: "Follow-up note",
  closed: "Closed with parent's permission",
  reopened: "Reopened",
};

function FieldRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-slate-100 py-2 last:border-b-0 sm:flex-row sm:items-center sm:justify-between">
      <span className="text-xs text-slate-500">{label}</span>
      <span className="text-xs font-medium text-slate-900">{value || "—"}</span>
    </div>
  );
}

export function Student360ProfilePage({ studentId }: { studentId: string }) {
  const { user } = useAuth();
  const router = useRouter();
  const roleCfg = getRoleWorkspaceConfig(user?.primary_role);
  const backTab = roleCfg.navItems.some((n) => n.id === "students")
    ? "students"
    : roleCfg.navItems.some((n) => n.id === "my_students")
      ? "my_students"
      : "dashboard";

  const [profile, setProfile] = useState<Student360Profile | null>(null);
  const [complaintsData, setComplaintsData] = useState<ComplaintListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<SectionViewTab>("personal");

  // Edit Personal & Section State (for Admins)
  const [showEditDrawer, setShowEditDrawer] = useState(false);
  const [sessions, setSessions] = useState<AcademicSessionItem[]>([]);
  const [sections, setSections] = useState<SectionItem[]>([]);
  const [selSessionId, setSelSessionId] = useState("");
  const [promoteSectionId, setPromoteSectionId] = useState("");
  const [promoteRollNo, setPromoteRollNo] = useState("");

  const [editAdmNo, setEditAdmNo] = useState("");
  const [editName, setEditName] = useState("");
  const [editFatherName, setEditFatherName] = useState("");
  const [editMotherName, setEditMotherName] = useState("");
  const [editDob, setEditDob] = useState("");
  const [editAdmDate, setEditAdmDate] = useState("");
  const [editGender, setEditGender] = useState("");
  const [editStudentPhone, setEditStudentPhone] = useState("");
  const [editEmergencyPhone, setEditEmergencyPhone] = useState("");
  const [editCategory, setEditCategory] = useState("");
  const [editFinancialStatus, setEditFinancialStatus] = useState("");
  const [editCity, setEditCity] = useState("");
  const [editState, setEditState] = useState("");
  const [editAddress, setEditAddress] = useState("");
  const [editStatus, setEditStatus] = useState<
    "active" | "transferred" | "withdrawn" | "archived"
  >("active");
  const [savingEdit, setSavingEdit] = useState(false);

  // Inline Behaviour Recording Drawer
  const [showBehaviourForm, setShowBehaviourForm] = useState(false);
  const [behCategory, setBehCategory] = useState("classroom_conduct");
  const [behEvalType, setBehEvalType] = useState<BehaviourEvaluationType>("improving");
  const [behDate, setBehDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [behTitle, setBehTitle] = useState("");
  const [behRemarks, setBehRemarks] = useState("");
  const [savingBeh, setSavingBeh] = useState(false);

  const syncEditForm = useCallback((prof: Student360Profile) => {
    setEditAdmNo(prof.student.admission_no);
    setEditName(prof.student.full_name);
    setEditFatherName(prof.student.father_name ?? "");
    setEditMotherName(prof.student.mother_name ?? "");
    setEditDob(prof.student.date_of_birth ?? "");
    setEditAdmDate(prof.student.admission_date ?? "");
    setEditGender(prof.student.gender ?? "");
    setEditStudentPhone(prof.student.phone ?? "");
    setEditEmergencyPhone(prof.student.guardian_emergency_phone ?? "");
    setEditCategory(prof.student.category ?? "");
    setEditFinancialStatus(prof.student.financial_status ?? "");
    setEditCity(prof.student.city ?? "");
    setEditState(prof.student.state ?? "");
    setEditAddress(prof.student.address ?? "");
    setEditStatus(
      (prof.student.status as "active" | "transferred" | "withdrawn" | "archived") || "active",
    );
    const currentRoll = prof.enrollments[0]?.roll_number;
    setPromoteRollNo(currentRoll !== null && currentRoll !== undefined ? String(currentRoll) : "");
  }, []);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [prof, compl] = await Promise.all([
        getStudentProfile(studentId),
        listComplaints({ student_id: studentId, include_events: true }).catch(() => null),
      ]);
      setProfile(prof);
      setComplaintsData(compl);
      syncEditForm(prof);

      if (prof.can_edit_profile) {
        const [sessList, secList] = await Promise.all([
          listAcademicSessions().catch(() => []),
          listSections().catch(() => []),
        ]);
        setSessions(sessList);
        setSections(secList);
        const activeSess = sessList.find((s) => s.is_active) ?? sessList[0];
        if (activeSess) setSelSessionId(activeSess.id);
        if (secList.length > 0) {
          const curLabel = prof.enrollments[0]?.section_label;
          const matchingSec = secList.find((s) => `${s.class_name} - ${s.name}` === curLabel);
          setPromoteSectionId(matchingSec?.id ?? secList[0].id);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load student profile.");
    } finally {
      setLoading(false);
    }
  }, [studentId, syncEditForm]);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  const handleSaveStudentEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSavingEdit(true);
    setError(null);
    setNotice(null);
    try {
      await updateStudent(profile.student.id, {
        admission_no: editAdmNo.trim() || undefined,
        full_name: editName.trim(),
        father_name: editFatherName.trim() || null,
        mother_name: editMotherName.trim() || null,
        date_of_birth: editDob || null,
        admission_date: editAdmDate || undefined,
        gender: editGender || null,
        phone: editStudentPhone.trim() || null,
        guardian_emergency_phone: editEmergencyPhone.trim() || null,
        category: editCategory.trim() || null,
        financial_status: editFinancialStatus.trim() || null,
        city: editCity.trim() || null,
        state: editState.trim() || null,
        address: editAddress.trim() || null,
        status: editStatus,
      });
      setNotice(`Saved updated personal record for ${editName.trim()}.`);
      setShowEditDrawer(false);
      await loadProfile();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update student profile.");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleAssignSection = async () => {
    if (!profile || !selSessionId || !promoteSectionId) return;
    setSavingEdit(true);
    setError(null);
    setNotice(null);
    try {
      await enrollOrPromoteStudent(profile.student.id, {
        academic_session_id: selSessionId,
        section_id: promoteSectionId,
        roll_number: promoteRollNo.trim() ? Number(promoteRollNo) : undefined,
      });
      setNotice(`Updated class, section, and roll assignment for ${profile.student.full_name}.`);
      await loadProfile();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update class/section assignment.");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleRecordBehaviour = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSavingBeh(true);
    setError(null);
    setNotice(null);
    try {
      await createBehaviourRecord({
        student_id: profile.student.id,
        observed_date: behDate,
        category: behCategory,
        evaluation_type: behEvalType,
        title: behTitle,
        remarks: behRemarks,
      });
      setBehTitle("");
      setBehRemarks("");
      setShowBehaviourForm(false);
      setNotice("Recorded behaviour observation and updated progression graph.");
      await loadProfile();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to record behaviour observation.");
    } finally {
      setSavingBeh(false);
    }
  };

  const handleDeleteBehaviour = async (recordId: string) => {
    setError(null);
    setNotice(null);
    try {
      await deleteBehaviourRecord(recordId);
      setNotice("Removed behaviour observation and recalculated conduct score.");
      await loadProfile();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove behaviour record.");
    }
  };

  const goBack = () => {
    router.push(`/workspace/${roleCfg.routeSlug}?tab=${encodeURIComponent(backTab)}`);
  };

  if (loading) {
    return (
      <Card className="py-12 text-center text-xs font-medium text-slate-500">
        Loading student profile...
      </Card>
    );
  }

  if (!profile) {
    return (
      <div className="space-y-4">
        <Button size="sm" variant="secondary" onClick={goBack}>
          <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
          Back to Students
        </Button>
        <Alert title="Unable to Open Student Profile">
          {error ?? "The requested student record could not be found or is outside your scope."}
        </Alert>
      </div>
    );
  }

  const st = profile.student;
  const activeEnrollment = profile.enrollments[0] ?? null;
  const att = profile.attendance_details;
  const perf = profile.performance;
  const beh = profile.behaviour;
  const fin = profile.finance_summary;
  const canEdit = Boolean(profile.can_edit_profile);
  const canRecordBeh = Boolean(beh?.can_record);

  const initials = st.full_name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");

  const examTrendChartData = (perf?.exam_trend ?? []).map((pt) => ({
    label: pt.label,
    value: pt.percentage,
  }));

  const subjectMasteryChartData = (perf?.subject_averages ?? []).map((s) => ({
    label: s.subject,
    value: s.average_pct,
  }));

  const monthlyAttendanceChartData = (att?.monthly_trend ?? []).map((m) => ({
    label: m.month,
    value: m.percentage,
  }));

  const showRegisters = activeSection === "registers";
  const showComplaints = activeSection === "complaints";
  const showPersonal = activeSection === "personal";
  const showBehaviour = activeSection === "behaviour";
  const showPerformance = activeSection === "performance";
  const showGraphs = activeSection === "graphs";
  const showAttendance = activeSection === "attendance";
  const showFinance = activeSection === "finance";

  return (
    <div className="space-y-5">
      {/* Top Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={goBack}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 hover:text-slate-900"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>Back to {backTab === "my_students" ? "My Students" : "Student Directory"}</span>
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            onClick={() => {
              void (async () => {
                setError(null);
                try {
                  const [registers, ldp, dbDump] = await Promise.all([
                    getStudentRegisterRecords(st.id).catch(() => null),
                    getStudentLdpRecords(st.id).catch(() => null),
                    apiRequest<ExhaustiveStudentDbDump>(
                      `/academics/students/${st.id}/complete-report-book`,
                    ).catch(() => null),
                  ]);
                  const ok = printCompleteStudentReportBook({ profile, registers, ldp, dbDump });
                  if (!ok) {
                    setError(
                      "Please allow pop-ups in your browser to download the Complete Student Report Book PDF.",
                    );
                  }
                } catch (err) {
                  setError(
                    err instanceof Error
                      ? err.message
                      : "Failed to build complete Student Report Book.",
                  );
                }
              })();
            }}
          >
            <Download className="mr-1.5 h-3.5 w-3.5" />
            Complete Report Book (PDF)
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              void downloadStudentReportCardPdf(st.id, `report_card_${st.admission_no}.pdf`)
            }
          >
            <Download className="mr-1.5 h-3.5 w-3.5" />
            Report Card (PDF)
          </Button>
          {canRecordBeh ? (
            <Button
              size="sm"
              variant={showBehaviourForm ? "primary" : "secondary"}
              onClick={() => setShowBehaviourForm((v) => !v)}
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" />
              {showBehaviourForm ? "Close Behaviour Form" : "Record Behaviour"}
            </Button>
          ) : null}
          {canEdit ? (
            <Button
              size="sm"
              variant={showEditDrawer ? "secondary" : "primary"}
              onClick={() => setShowEditDrawer((v) => !v)}
            >
              <Edit3 className="mr-1.5 h-3.5 w-3.5" />
              {showEditDrawer ? "Close Profile Editor" : "Edit Student Profile"}
            </Button>
          ) : null}
        </div>
      </div>

      {error ? <Alert title="Profile Action Error">{error}</Alert> : null}
      {notice ? (
        <Alert title="Student Record Updated" tone="success">
          {notice}
        </Alert>
      ) : null}

      {/* Executive Student Identity Card */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-xl font-bold text-white shadow-xs">
              {initials || "ST"}
            </div>
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-xl font-bold tracking-tight text-slate-900">{st.full_name}</h1>
                <Badge tone={st.status === "active" ? "green" : "neutral"}>
                  {st.status.toUpperCase()}
                </Badge>
                {activeEnrollment ? (
                  <Badge tone="blue">Class {activeEnrollment.section_label}</Badge>
                ) : (
                  <Badge tone="amber">Section Unassigned</Badge>
                )}
                {activeEnrollment?.roll_number ? (
                  <Badge tone="neutral">Roll #{activeEnrollment.roll_number}</Badge>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                <span>
                  Admission No:{" "}
                  <strong className="font-mono text-slate-900">{st.admission_no}</strong>
                </span>
                <span>•</span>
                <span>
                  Academic Session:{" "}
                  <strong className="text-slate-800">
                    {activeEnrollment?.session ?? "Current"}
                  </strong>
                </span>
                {st.gender ? (
                  <>
                    <span>•</span>
                    <span className="capitalize">Gender: {st.gender}</span>
                  </>
                ) : null}
                {st.date_of_birth ? (
                  <>
                    <span>•</span>
                    <span>DOB: {st.date_of_birth}</span>
                  </>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                {st.father_name ? <span>Father: {st.father_name}</span> : null}
                {st.mother_name ? <span>Mother: {st.mother_name}</span> : null}
                {st.phone || st.guardian_emergency_phone ? (
                  <span className="inline-flex items-center gap-1 text-slate-700">
                    <Phone className="h-3 w-3 text-blue-600" />
                    {st.phone || st.guardian_emergency_phone}
                  </span>
                ) : null}
              </div>
            </div>
          </div>

          {beh ? (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-right">
              <p className="text-[11px] font-medium text-slate-500">Conduct &amp; Behaviour Index</p>
              <div className="mt-0.5 flex items-center justify-end gap-1.5">
                <span className="text-lg font-bold tabular-nums text-slate-900">
                  {beh.current_score} / 100
                </span>
                {beh.net_delta > 0 ? (
                  <Badge tone="green">
                    <ArrowUpRight className="mr-0.5 h-3 w-3" />+{beh.net_delta} Improving
                  </Badge>
                ) : beh.net_delta < 0 ? (
                  <Badge tone="amber">{beh.net_delta} Support</Badge>
                ) : (
                  <Badge tone="blue">Steady</Badge>
                )}
              </div>
            </div>
          ) : null}
        </div>
      </Card>

      {/* Inline Behaviour Entry Drawer */}
      {canRecordBeh && showBehaviourForm ? (
        <Card className="space-y-3.5 border-blue-200">
          <div className="border-b border-slate-200 pb-2.5">
            <h2 className="text-sm font-semibold text-slate-900">
              Record Behaviour Observation for {st.full_name}
            </h2>
            <p className="text-xs text-slate-500">
              Positive evaluations increase {st.full_name}&apos;s Behaviour &amp; Conduct graph
              upward.
            </p>
          </div>
          <form onSubmit={handleRecordBehaviour} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Select
              label="Conduct Category"
              value={behCategory}
              onChange={(e) => setBehCategory(e.target.value)}
            >
              {BEHAVIOUR_CATEGORIES.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </Select>
            <Select
              label="Evaluation & Score Impact"
              value={behEvalType}
              onChange={(e) => setBehEvalType(e.target.value as BehaviourEvaluationType)}
            >
              {BEHAVIOUR_EVALUATION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label} ({opt.deltaLabel})
                </option>
              ))}
            </Select>
            <Input
              label="Observation Date"
              type="date"
              value={behDate}
              onChange={(e) => setBehDate(e.target.value)}
              required
            />
            <Input
              label="Observation Summary"
              value={behTitle}
              onChange={(e) => setBehTitle(e.target.value)}
              placeholder="e.g. Consistent improvement in class"
            />
            <div className="sm:col-span-2 lg:col-span-3">
              <Input
                label="Detailed Remarks (Optional)"
                value={behRemarks}
                onChange={(e) => setBehRemarks(e.target.value)}
                placeholder="Notes on improvement, commendation, or guidance provided"
              />
            </div>
            <div className="flex items-end justify-end gap-2">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setShowBehaviourForm(false)}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={savingBeh}>
                {savingBeh ? "Saving..." : "Save Entry"}
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {/* Admin Edit Student Profile & Section Drawer */}
      {canEdit && showEditDrawer ? (
        <Card className="space-y-4 border-blue-200">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Edit Personal Information &amp; Class Assignment
              </h2>
              <p className="text-xs text-slate-500">
                Changes save directly to the central PostgreSQL student record.
              </p>
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-12">
            <form onSubmit={handleSaveStudentEdit} className="space-y-3 lg:col-span-8">
              <div className="grid gap-3 sm:grid-cols-3">
                <Input
                  label="Admission Number"
                  value={editAdmNo}
                  onChange={(e) => setEditAdmNo(e.target.value)}
                  required
                />
                <Input
                  label="Full Name"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  required
                />
                <Input
                  label="Admission Date"
                  type="date"
                  value={editAdmDate}
                  onChange={(e) => setEditAdmDate(e.target.value)}
                  required
                />
                <Input
                  label="Father / Guardian Name"
                  value={editFatherName}
                  onChange={(e) => setEditFatherName(e.target.value)}
                />
                <Input
                  label="Mother Name"
                  value={editMotherName}
                  onChange={(e) => setEditMotherName(e.target.value)}
                />
                <Input
                  label="Date of Birth"
                  type="date"
                  value={editDob}
                  onChange={(e) => setEditDob(e.target.value)}
                />
                <Select
                  label="Gender"
                  value={editGender}
                  onChange={(e) => setEditGender(e.target.value)}
                >
                  <option value="">Unspecified</option>
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                  <option value="other">Other</option>
                </Select>
                <Input
                  label="Primary Phone"
                  value={editStudentPhone}
                  onChange={(e) => setEditStudentPhone(e.target.value)}
                />
                <Input
                  label="Emergency Contact Phone"
                  value={editEmergencyPhone}
                  onChange={(e) => setEditEmergencyPhone(e.target.value)}
                />
                <Input
                  label="Social Category"
                  value={editCategory}
                  onChange={(e) => setEditCategory(e.target.value)}
                  placeholder="General / OBC / SC / ST"
                />
                <Input
                  label="Financial Category"
                  value={editFinancialStatus}
                  onChange={(e) => setEditFinancialStatus(e.target.value)}
                  placeholder="APL / BPL"
                />
                <Select
                  label="Enrollment Status"
                  value={editStatus}
                  onChange={(e) =>
                    setEditStatus(
                      e.target.value as "active" | "transferred" | "withdrawn" | "archived",
                    )
                  }
                >
                  <option value="active">Active</option>
                  <option value="transferred">Transferred</option>
                  <option value="withdrawn">Withdrawn</option>
                  <option value="archived">Archived</option>
                </Select>
                <Input
                  label="City"
                  value={editCity}
                  onChange={(e) => setEditCity(e.target.value)}
                />
                <Input
                  label="State"
                  value={editState}
                  onChange={(e) => setEditState(e.target.value)}
                />
                <Input
                  label="Residential Address"
                  value={editAddress}
                  onChange={(e) => setEditAddress(e.target.value)}
                />
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => setShowEditDrawer(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" size="sm" disabled={savingEdit}>
                  {savingEdit ? "Saving..." : "Save Personal Information"}
                </Button>
              </div>
            </form>

            <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-4 lg:col-span-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                Class, Section &amp; Roll Allocation
              </p>
              {sessions.length > 0 ? (
                <Select
                  label="Academic Session"
                  value={selSessionId}
                  onChange={(e) => setSelSessionId(e.target.value)}
                >
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              ) : null}
              <Select
                label="Assigned Class & Section"
                value={promoteSectionId}
                onChange={(e) => setPromoteSectionId(e.target.value)}
              >
                {sections.map((sec) => (
                  <option key={sec.id} value={sec.id}>
                    Class {sec.class_name} — Section {sec.name}
                  </option>
                ))}
              </Select>
              <Input
                label="Roll Number"
                type="number"
                min={1}
                value={promoteRollNo}
                onChange={(e) => setPromoteRollNo(e.target.value)}
              />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={savingEdit}
                onClick={() => void handleAssignSection()}
                className="w-full"
              >
                Update Section &amp; Roll Number
              </Button>
            </div>
          </div>
        </Card>
      ) : null}

      {/* 5 Executive KPI Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard
          label="Academic Average"
          value={
            perf?.overall_percentage !== null && perf?.overall_percentage !== undefined
              ? `${perf.overall_percentage}%`
              : "—"
          }
          hint={
            perf?.graded_count
              ? `Across ${perf.graded_count} published assessment(s)`
              : "No published assessments yet"
          }
        />
        <StatCard
          label="Attendance Rate"
          value={
            profile.attendance.attendance_pct !== null
              ? `${profile.attendance.attendance_pct}%`
              : "—"
          }
          hint={`${profile.attendance.present_count} of ${profile.attendance.total_records} recorded days`}
        />
        <StatCard
          label="Behaviour Score"
          value={`${beh?.current_score ?? 75} / 100`}
          hint={
            (beh?.net_delta ?? 0) > 0
              ? `+${beh?.net_delta} pts above baseline (Improving)`
              : (beh?.net_delta ?? 0) < 0
                ? `${beh?.net_delta} pts from baseline`
                : "At 75 baseline"
          }
        />
        <StatCard
          label="Daily Compliance"
          value={
            att?.uniform_pct !== null && att?.uniform_pct !== undefined
              ? `${att.uniform_pct}%`
              : att?.homework_pct !== null && att?.homework_pct !== undefined
                ? `${att.homework_pct}%`
                : "—"
          }
          hint={`HW: ${att?.homework_pct ?? "—"}% • Book: ${att?.book_pct ?? "—"}% • Uniform: ${att?.uniform_pct ?? "—"}%`}
        />
        <StatCard
          label={fin ? "Fee Balance" : "Siblings Enrolled"}
          value={fin ? `₹${fin.total_outstanding}` : (profile.siblings?.length ?? 0)}
          hint={
            fin
              ? `Paid ₹${fin.total_paid} of ₹${fin.total_billed}`
              : "Linked family enrollments"
          }
        />
      </div>

      {/* Pending Complaint Alert Banner */}
      {(complaintsData?.summary.pending ?? 0) > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
          <div className="flex items-center gap-2 font-semibold">
            <MessageSquareWarning className="h-4 w-4 shrink-0 text-amber-700" />
            <span>
              {complaintsData?.summary.pending} pending complaint
              {(complaintsData?.summary.pending ?? 0) === 1 ? "" : "s"} registered for{" "}
              {st.full_name} ({complaintsData?.summary.total} total on record).
            </span>
          </div>
          <button
            type="button"
            onClick={() => setActiveSection("complaints")}
            className="cursor-pointer rounded-md border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-100"
          >
            View Complaint Report →
          </button>
        </div>
      ) : null}

      {/* Domain Navigation Bar */}
      <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-white p-1.5">
        {(
          [
            { id: "personal", label: "Personal & Family", icon: Users },
            { id: "registers", label: "Registers", icon: BookMarked },
            { id: "complaints", label: "Complaints", icon: MessageSquareWarning },
            { id: "behaviour", label: "Behaviour & Conduct", icon: HeartHandshake },
            { id: "performance", label: "Academic Performance", icon: Award },
            { id: "graphs", label: "Performance Graphs", icon: BarChart3 },
            { id: "attendance", label: "Attendance & Discipline", icon: CheckSquare },
            { id: "finance" as const, label: "Fees & Ledger", icon: CreditCard },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeSection === tab.id;
          const complTotal = complaintsData?.summary.total ?? 0;
          const complPending = complaintsData?.summary.pending ?? 0;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveSection(tab.id)}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                active
                  ? "bg-blue-600 text-white"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{tab.label}</span>
              {tab.id === "complaints" && complTotal > 0 ? (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold leading-none ${
                    active
                      ? "bg-white/25 text-white"
                      : complPending > 0
                        ? "bg-red-600 text-white"
                        : "bg-slate-200 text-slate-700"
                  }`}
                >
                  {complPending > 0 ? `${complPending} open` : complTotal}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* DOMAIN 0: CLASS SECTION RECORD REGISTERS FOR THIS STUDENT */}
      {showRegisters ? (
        <StudentProfileRegistersCard studentId={st.id} routeSlug={roleCfg.routeSlug} />
      ) : null}

      {/* DOMAIN 1: PERSONAL, DEMOGRAPHIC, FAMILY & ENROLLMENT RECORD */}
      {showPersonal ? (
        <div className="grid gap-4 lg:grid-cols-3">
          <Card className="space-y-2">
            <h2 className="border-b border-slate-200 pb-2 text-xs font-bold uppercase tracking-wider text-slate-600">
              Personal &amp; Demographic Information
            </h2>
            <div className="divide-y divide-slate-100">
              <FieldRow label="Full Name" value={st.full_name} />
              <FieldRow
                label="Admission Number"
                value={<span className="font-mono">{st.admission_no}</span>}
              />
              <FieldRow label="Admission Date" value={st.admission_date} />
              <FieldRow label="Date of Birth" value={st.date_of_birth} />
              <FieldRow
                label="Gender"
                value={st.gender ? <span className="capitalize">{st.gender}</span> : null}
              />
              <FieldRow label="Social Category" value={st.category} />
              <FieldRow label="Financial Category" value={st.financial_status} />
              <FieldRow label="Residential Address" value={st.address} />
              <FieldRow
                label="City / State"
                value={[st.city, st.state].filter(Boolean).join(", ") || null}
              />
              {(profile.custom_fields ?? []).map((cf) => (
                <FieldRow key={cf.field_id} label={cf.label} value={cf.value} />
              ))}
            </div>
          </Card>

          <Card className="space-y-3">
            <h2 className="border-b border-slate-200 pb-2 text-xs font-bold uppercase tracking-wider text-slate-600">
              Family, Guardians &amp; Siblings
            </h2>
            <div>
              <FieldRow label="Father / Guardian Name" value={st.father_name} />
              <FieldRow label="Mother Name" value={st.mother_name} />
              <FieldRow label="Primary Phone" value={st.phone} />
              <FieldRow label="Emergency Contact" value={st.guardian_emergency_phone} />
            </div>

            {profile.parents.length > 0 ? (
              <div className="space-y-1.5 border-t border-slate-200 pt-2.5">
                <p className="text-xs font-semibold text-slate-700">Linked Guardian Accounts</p>
                {profile.parents.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs"
                  >
                    <p className="font-semibold text-slate-900">
                      {p.full_name}{" "}
                      <span className="font-normal capitalize text-slate-500">
                        ({p.relationship})
                      </span>
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {[p.phone, p.email].filter(Boolean).join(" • ")}
                    </p>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="space-y-1.5 border-t border-slate-200 pt-2.5">
              <p className="text-xs font-semibold text-slate-700">
                Siblings Enrolled in School ({profile.siblings?.length ?? 0})
              </p>
              {!profile.siblings || profile.siblings.length === 0 ? (
                <p className="text-xs text-slate-500">No linked or matching siblings found.</p>
              ) : (
                <div className="space-y-1.5">
                  {profile.siblings.map((sib) => (
                    <div
                      key={sib.id}
                      className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-slate-900">
                          {sib.full_name}{" "}
                          <span className="font-mono text-[11px] font-normal text-slate-500">
                            (#{sib.admission_no})
                          </span>
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {sib.section_label ? `Class ${sib.section_label}` : "Unassigned"}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          router.push(`/workspace/${roleCfg.routeSlug}/students/${sib.id}`)
                        }
                        className="shrink-0 text-xs font-semibold text-blue-600 hover:underline"
                      >
                        View Profile →
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </Card>

          <Card className="space-y-3">
            <h2 className="border-b border-slate-200 pb-2 text-xs font-bold uppercase tracking-wider text-slate-600">
              Academic Enrollment History
            </h2>
            {profile.enrollments.length === 0 ? (
              <p className="text-xs text-slate-500">No academic enrollments recorded yet.</p>
            ) : (
              <div className="space-y-2">
                {profile.enrollments.map((en) => (
                  <div
                    key={en.id}
                    className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs"
                  >
                    <div>
                      <p className="font-semibold text-slate-900">Class {en.section_label}</p>
                      <p className="text-[11px] text-slate-500">
                        Session {en.session} • Roll #{en.roll_number ?? "—"}
                      </p>
                    </div>
                    <Badge tone={en.status === "active" ? "green" : "neutral"}>{en.status}</Badge>
                  </div>
                ))}
              </div>
            )}

            {perf ? (
              <div className="space-y-1.5 border-t border-slate-200 pt-3 text-xs">
                <p className="font-semibold text-slate-700">Academic Highlights</p>
                <FieldRow
                  label="Strongest Subject"
                  value={perf.strongest_subject ?? "Awaiting results"}
                />
                <FieldRow
                  label="Recommended Focus Area"
                  value={perf.focus_subject ?? "Balanced"}
                />
                <FieldRow label="Subjects Evaluated" value={perf.subjects_evaluated} />
              </div>
            ) : null}
          </Card>
        </div>
      ) : null}

      {/* DEDICATED STUDENT COMPLAINTS & FULL REPORT HISTORY */}
      {showComplaints ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-extrabold text-slate-900">
                Complaint Record &amp; History — {st.full_name}
              </h2>
              <p className="text-xs text-slate-500">
                Every complaint registered for this student, resolution report, parent confirmation,
                and permanent activity timeline.
              </p>
            </div>
            <Button
              size="sm"
              variant="secondary"
              onClick={() =>
                router.push(`/workspace/${roleCfg.routeSlug}?tab=complaint_register`)
              }
            >
              <MessageSquareWarning className="mr-1.5 h-3.5 w-3.5" />
              Open Complaint Register
            </Button>
          </div>

          <div className="grid gap-3 sm:grid-cols-4">
            <StatCard label="Total Complaints" value={complaintsData?.summary.total ?? 0} />
            <StatCard
              label="Pending"
              value={complaintsData?.summary.pending ?? 0}
              hint="Waiting for Admin to close"
            />
            <StatCard
              label="Closed"
              value={complaintsData?.summary.closed ?? 0}
              hint="Parent confirmed"
            />
            <StatCard
              label="Reopened"
              value={complaintsData?.summary.reopened ?? 0}
              hint="Closed then raised again"
            />
          </div>

          {(complaintsData?.complaints.length ?? 0) === 0 ? (
            <Card className="py-10 text-center text-xs text-slate-500">
              No complaints registered for {st.full_name}.
            </Card>
          ) : (
            <div className="space-y-3">
              {complaintsData?.complaints.map((c) => {
                const nowMs = Date.now();
                const dFmt = (iso?: string | null) => {
                  if (!iso) return "—";
                  const [y, m, d] = iso.slice(0, 10).split("-");
                  return y && m && d ? `${d}/${m}/${y}` : iso;
                };
                const tsFmt = (iso?: string | null) => {
                  if (!iso) return "—";
                  const dt = new Date(iso);
                  return Number.isNaN(dt.getTime()) ? iso : dt.toLocaleString("en-IN");
                };
                return (
                  <Card
                    key={c.id}
                    className={`space-y-3 border ${
                      c.status === "pending" ? "border-amber-300 bg-amber-50/20" : "border-slate-200"
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
                          Complaint #{c.complaint_no} • {dFmt(c.complaint_date)}
                        </p>
                        <p className="mt-0.5 text-sm font-extrabold text-slate-900">
                          {c.student_name}
                          {c.class_label ? (
                            <span className="ml-2 text-xs font-medium text-slate-500">
                              Class {c.class_label}
                            </span>
                          ) : null}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone={c.status === "pending" ? "amber" : "green"}>
                          {c.status === "pending" ? "Pending" : "Closed"}
                        </Badge>
                        {c.reopen_count > 0 ? (
                          <Badge tone="red">Reopened ×{c.reopen_count}</Badge>
                        ) : null}
                      </div>
                    </div>

                    <div className="grid gap-3 sm:grid-cols-3">
                      <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs sm:col-span-2">
                        <p className="mb-1 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                          Complaint Details
                        </p>
                        <p className="whitespace-pre-wrap text-slate-800">{c.complaint_details}</p>
                      </div>
                      <div className="space-y-1 rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs">
                        <p>
                          <span className="text-slate-500">Received by:</span>{" "}
                          <strong>{c.received_by_name || c.raised_by_name || "—"}</strong>
                        </p>
                        {c.raised_by_name && c.raised_by_name !== c.received_by_name ? (
                          <p>
                            <span className="text-slate-500">Entered by:</span>{" "}
                            <strong>{c.raised_by_name}</strong>
                          </p>
                        ) : null}
                        <p>
                          <span className="text-slate-500">Assigned to:</span>{" "}
                          <strong>{c.assigned_to_name || "Not assigned"}</strong>
                        </p>
                        <p>
                          <span className="text-slate-500">Deadline:</span>{" "}
                          <strong>{c.deadline_date ? dFmt(c.deadline_date) : "Not set"}</strong>
                          {c.resolved_on_time ? (
                            <span className="ml-1.5 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800">
                              On time
                            </span>
                          ) : null}
                        </p>
                        <p className="flex items-center gap-1 text-slate-600">
                          <Clock3 className="h-3.5 w-3.5" />
                          {c.status === "pending"
                            ? `Open for ${formatElapsed(complaintElapsedMs(c, nowMs))}`
                            : `Solved in ${formatElapsed(complaintElapsedMs(c, nowMs))}`}
                        </p>
                      </div>
                    </div>

                    {c.status === "closed" ? (
                      <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-xs">
                        <p className="flex items-center gap-1.5 font-bold text-emerald-800">
                          <CheckCircle2 className="h-4 w-4" />
                          Resolved on {dFmt(c.resolution_date)} — closed by {c.closed_by_name || "Admin"}
                        </p>
                        <p className="mt-1 whitespace-pre-wrap text-slate-800">{c.resolution}</p>
                        {c.parent_consent_given ? (
                          <p className="mt-1 flex items-center gap-1 text-emerald-800">
                            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                            <span>
                              Parent confirmation: <strong>{c.parent_consent_by}</strong>
                              {c.parent_consent_mode
                                ? ` (${CONSENT_MODE_LABELS[c.parent_consent_mode as ComplaintConsentMode]})`
                                : ""}
                              {c.parent_consent_note ? ` — ${c.parent_consent_note}` : ""}
                            </span>
                          </p>
                        ) : null}
                        {c.remarks ? (
                          <p className="mt-1 text-slate-600">Remarks: {c.remarks}</p>
                        ) : null}
                      </div>
                    ) : null}

                    {(c.events?.length ?? 0) > 0 ? (
                      <div>
                        <p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                          Activity History ({c.events?.length})
                        </p>
                        <ul>
                          {c.events?.map((ev) => (
                            <li
                              key={ev.id}
                              className="relative border-l-2 border-slate-200 pb-3 pl-4 last:pb-0"
                            >
                              <span
                                className={`absolute -left-[5px] top-1 h-2 w-2 rounded-full ${
                                  ev.event_type === "closed"
                                    ? "bg-emerald-600"
                                    : ev.event_type === "reopened"
                                      ? "bg-rose-600"
                                      : "bg-blue-600"
                                }`}
                              />
                              <p className="text-xs font-bold text-slate-900">
                                {COMPLAINT_EVENT_LABELS[ev.event_type]}
                                <span className="ml-2 font-medium text-slate-500">
                                  {ev.actor_name} • {tsFmt(ev.created_at)}
                                </span>
                              </p>
                              {ev.note ? (
                                <p className="mt-0.5 whitespace-pre-wrap text-xs text-slate-700">
                                  {ev.note}
                                </p>
                              ) : null}
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      ) : null}

      {/* DEDICATED FULL-WIDTH PERFORMANCE GRAPHS SECTION */}
      {showGraphs ? <StudentPerformanceGraphs studentId={st.id} /> : null}

      {/* DOMAIN 2: BEHAVIOUR & CONDUCT ANALYTICS + UPWARD IMPROVEMENT GRAPH */}
      {showBehaviour && beh ? (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-12">
            <div className="lg:col-span-8">
              <BehaviourTrajectoryChart
                title={`Behaviour & Conduct Trajectory — ${st.full_name}`}
                subtitle="Starts at Baseline 75 and increases upward with every positive conduct or improvement evaluation"
                points={beh.trajectory}
                baseline={beh.baseline_score}
                currentScore={beh.current_score}
                netDelta={beh.net_delta}
              />
            </div>

            <Card className="space-y-3 lg:col-span-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Conduct Pillars Summary</h3>
                <p className="text-xs text-slate-500">
                  {beh.total_records} total observation(s) • {beh.positive_count} positive •{" "}
                  {beh.concern_count} warnings
                </p>
              </div>
              <div className="space-y-2.5">
                {beh.category_summary.map((cat) => (
                  <div key={cat.category} className="space-y-1 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-slate-700">{cat.label}</span>
                      <span className="tabular-nums text-slate-500">
                        {cat.count > 0 ? `${cat.average_rating}/5 (${cat.count})` : "No entries"}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full bg-blue-600"
                        style={{ width: `${Math.min(100, (cat.average_rating / 5) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Behaviour &amp; Conduct Log ({beh.records.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Complete chronological history of classroom conduct, improvements, and faculty
                  remarks
                </p>
              </div>
              {canRecordBeh && !showBehaviourForm ? (
                <Button size="sm" variant="secondary" onClick={() => setShowBehaviourForm(true)}>
                  <Plus className="mr-1.5 h-3.5 w-3.5" />
                  Add Observation
                </Button>
              ) : null}
            </div>

            {beh.records.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No behaviour observations recorded for {st.full_name} yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-3 py-2.5 font-semibold">Date</th>
                      <th className="px-3 py-2.5 font-semibold">Category</th>
                      <th className="px-3 py-2.5 font-semibold">Evaluation</th>
                      <th className="px-3 py-2.5 font-semibold">Conduct Score</th>
                      <th className="px-3 py-2.5 font-semibold">Observation &amp; Remarks</th>
                      <th className="px-3 py-2.5 font-semibold">Recorded By</th>
                      {canEdit ? (
                        <th className="px-3 py-2.5 text-right font-semibold">Action</th>
                      ) : null}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {beh.records.map((rec) => (
                      <tr key={rec.id} className="hover:bg-slate-50/60">
                        <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-slate-600">
                          {rec.observed_date}
                        </td>
                        <td className="px-3 py-2.5 text-slate-700">{rec.category_label}</td>
                        <td className="px-3 py-2.5">
                          <Badge
                            tone={
                              rec.score_delta >= 4
                                ? "green"
                                : rec.score_delta > 0
                                  ? "blue"
                                  : rec.score_delta <= -5
                                    ? "red"
                                    : "amber"
                            }
                          >
                            {rec.evaluation_label} (
                            {rec.score_delta > 0 ? `+${rec.score_delta}` : rec.score_delta})
                          </Badge>
                        </td>
                        <td className="px-3 py-2.5 font-bold tabular-nums text-slate-900">
                          {rec.score_after} / 100
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-medium text-slate-900">{rec.title}</p>
                          {rec.remarks ? (
                            <p className="text-[11px] text-slate-500">{rec.remarks}</p>
                          ) : null}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">{rec.recorded_by_name}</td>
                        {canEdit ? (
                          <td className="px-3 py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => void handleDeleteBehaviour(rec.id)}
                              className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Remove
                            </button>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      ) : null}

      {/* DOMAIN 3: ACADEMIC PERFORMANCE & EXAMINATION ANALYTICS */}
      {showPerformance ? (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <LineChartCard
              title="Examination Score Progression"
              subtitle="Percentage trend across published unit tests, weekly tests, and term exams"
              data={examTrendChartData}
              valueSuffix="%"
              color="#2563eb"
              emptyMessage="No published assessment percentages recorded yet."
            />
            <BarChartCard
              title="Subject-Wise Academic Mastery"
              subtitle="Average score percentage across evaluated subjects"
              data={subjectMasteryChartData}
              valueSuffix="%"
              color="#059669"
              emptyMessage="No subject averages available yet."
            />
          </div>

          <Card className="space-y-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Published Examination &amp; Assessment Results (
                {perf?.assessments.length ?? profile.recent_marks.length})
              </h3>
              <p className="text-xs text-slate-500">
                Verified marks across unit tests, weekly tests, and semester examinations
              </p>
            </div>

            {(perf?.assessments.length ?? 0) === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No published examination marks have been recorded for {st.full_name} yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-3 py-2.5 font-semibold">Date</th>
                      <th className="px-3 py-2.5 font-semibold">Assessment</th>
                      <th className="px-3 py-2.5 font-semibold">Category</th>
                      <th className="px-3 py-2.5 font-semibold">Subject</th>
                      <th className="px-3 py-2.5 font-semibold">Marks</th>
                      <th className="px-3 py-2.5 font-semibold">Percentage</th>
                      <th className="px-3 py-2.5 font-semibold">Outcome</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {(perf?.assessments ?? []).map((a) => (
                      <tr key={a.assessment_id} className="hover:bg-slate-50/60">
                        <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-slate-600">
                          {a.date}
                        </td>
                        <td className="px-3 py-2.5 font-semibold text-slate-900">
                          {a.assessment}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">{a.category}</td>
                        <td className="px-3 py-2.5 font-medium text-slate-800">
                          {a.subject}{" "}
                          <span className="font-normal text-slate-500">({a.subject_code})</span>
                        </td>
                        <td className="px-3 py-2.5 font-semibold tabular-nums text-slate-900">
                          {a.marks_obtained !== null
                            ? `${a.marks_obtained} / ${a.max_marks}`
                            : a.status.toUpperCase()}
                        </td>
                        <td className="px-3 py-2.5 font-semibold tabular-nums text-slate-800">
                          {a.percentage !== null ? `${a.percentage}%` : "—"}
                        </td>
                        <td className="px-3 py-2.5">
                          {a.status !== "present" ? (
                            <Badge tone="amber">{a.status.toUpperCase()}</Badge>
                          ) : a.passed ? (
                            <Badge tone="green">Passed</Badge>
                          ) : (
                            <Badge tone="red">Below Passing</Badge>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      ) : null}

      {/* DOMAIN 4: ATTENDANCE & DAILY CLASSROOM DISCIPLINE */}
      {showAttendance && att ? (
        <div className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <LineChartCard
                title="Monthly Attendance Trend"
                subtitle="Monthly attendance rate percentage across the academic year"
                data={monthlyAttendanceChartData}
                valueSuffix="%"
                color="#2563eb"
                emptyMessage="No monthly attendance records available yet."
              />
            </div>

            <Card className="space-y-4 lg:col-span-5">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Attendance &amp; Daily Classroom Checks
                </h3>
                <p className="text-xs text-slate-500">
                  Status breakdown and teacher daily verification rates
                </p>
              </div>

              <div className="grid grid-cols-4 gap-2 text-center text-xs">
                <div className="rounded-lg border border-slate-200 bg-emerald-50/60 p-2">
                  <p className="font-bold tabular-nums text-emerald-800">{att.present_count}</p>
                  <p className="text-[11px] text-slate-600">Present</p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-rose-50/60 p-2">
                  <p className="font-bold tabular-nums text-rose-800">{att.absent_count}</p>
                  <p className="text-[11px] text-slate-600">Absent</p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-amber-50/60 p-2">
                  <p className="font-bold tabular-nums text-amber-800">{att.late_count}</p>
                  <p className="text-[11px] text-slate-600">Late</p>
                </div>
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2">
                  <p className="font-bold tabular-nums text-slate-800">
                    {att.excused_count + att.half_day_count}
                  </p>
                  <p className="text-[11px] text-slate-600">Excused</p>
                </div>
              </div>

              <div className="space-y-3 pt-1 text-xs">
                {[
                  {
                    label: "Homework Completion",
                    pct: att.homework_pct,
                    detail: `${att.homework_completed_count} / ${att.homework_checked_count} days verified`,
                  },
                  {
                    label: "Notebook / Book Completion",
                    pct: att.book_pct,
                    detail: `${att.book_completed_count} / ${att.book_checked_count} days verified`,
                  },
                  {
                    label: "Proper Uniform Compliance",
                    pct: att.uniform_pct,
                    detail: `${att.uniform_proper_count} / ${att.uniform_checked_count} days verified`,
                  },
                ].map((item) => (
                  <div key={item.label} className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-slate-700">{item.label}</span>
                      <span className="font-semibold tabular-nums text-slate-900">
                        {item.pct !== null ? `${item.pct}%` : "Not Checked"}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                      <div
                        className="h-full bg-blue-600"
                        style={{ width: `${Math.min(100, item.pct ?? 0)}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-slate-400">{item.detail}</p>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <Card className="space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              Recent Daily Attendance &amp; Classroom Compliance Log ({att.recent_logs.length})
            </h3>
            {att.recent_logs.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No daily attendance records marked yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-3 py-2.5 font-semibold">Date</th>
                      <th className="px-3 py-2.5 font-semibold">Attendance</th>
                      <th className="px-3 py-2.5 font-semibold">Homework</th>
                      <th className="px-3 py-2.5 font-semibold">Book / Notes</th>
                      <th className="px-3 py-2.5 font-semibold">Uniform</th>
                      <th className="px-3 py-2.5 font-semibold">Teacher / Uniform Remarks</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {att.recent_logs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50/60">
                        <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-slate-700">
                          {log.date}
                        </td>
                        <td className="px-3 py-2.5">
                          <Badge
                            tone={
                              log.status === "present"
                                ? "green"
                                : log.status === "absent"
                                  ? "red"
                                  : "amber"
                            }
                          >
                            {log.status.toUpperCase()}
                          </Badge>
                        </td>
                        <td className="px-3 py-2.5">
                          {log.homework_completed === null
                            ? "—"
                            : log.homework_completed
                              ? "Complete"
                              : "Incomplete"}
                        </td>
                        <td className="px-3 py-2.5">
                          {log.book_completed === null
                            ? "—"
                            : log.book_completed
                              ? "Complete"
                              : "Incomplete"}
                        </td>
                        <td className="px-3 py-2.5">
                          {log.uniform_proper === null ? (
                            "—"
                          ) : log.uniform_proper ? (
                            <Badge tone="green">Proper</Badge>
                          ) : (
                            <Badge tone="amber">Issue Noted</Badge>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">
                          {[log.uniform_remark, log.remarks].filter(Boolean).join(" • ") || "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      ) : null}

      {/* DOMAIN 5: FEE INVOICES & FINANCIAL SUMMARY */}
      {showFinance ? (
        <>
          <StudentFeeLedgerPanel studentId={st.id} />
          <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Fee Account &amp; Invoices ({profile.invoices.length})
              </h3>
              <p className="text-xs text-slate-500">
                Individual fee total, paid balance, and pending dues
              </p>
            </div>
          </div>

          {(() => {
            const totalFee = fin
              ? Number(fin.total_billed || 0)
              : profile.invoices.reduce((a, i) => a + Number(i.net_amount || 0), 0);
            const miscFee = profile.invoices.reduce((a, i) => a + Number(i.misc_amount || 0), 0);
            const paidFee = fin
              ? Number(fin.total_paid || 0)
              : profile.invoices.reduce((a, i) => a + Number(i.paid_amount || 0), 0);
            const pendingFee = fin
              ? Number(fin.total_outstanding || 0)
              : profile.invoices.reduce((a, i) => a + Number(i.balance || 0), 0);
            return (
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                  <p className="text-[11px] font-medium text-slate-500">Total Fee</p>
                  <p className="text-base font-bold tabular-nums text-slate-900">
                    ₹{totalFee.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                  </p>
                </div>
                <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 px-3.5 py-2.5">
                  <p className="text-[11px] font-medium text-indigo-700">Miscellaneous Fee</p>
                  <p className="text-base font-bold tabular-nums text-indigo-900">
                    ₹{miscFee.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                  </p>
                </div>
                <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-3.5 py-2.5">
                  <p className="text-[11px] font-medium text-emerald-700">Paid / Balance Settled</p>
                  <p className="text-base font-bold tabular-nums text-emerald-800">
                    ₹{paidFee.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                  </p>
                </div>
                <div className="rounded-lg border border-amber-200 bg-amber-50/60 px-3.5 py-2.5">
                  <p className="text-[11px] font-medium text-amber-800">Pending Fee</p>
                  <p className="text-base font-bold tabular-nums text-amber-900">
                    ₹{pendingFee.toLocaleString("en-IN", { maximumFractionDigits: 2 })}
                  </p>
                </div>
              </div>
            );
          })()}

          {profile.invoices.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              No fee invoices currently issued for {st.full_name}.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="px-3 py-2.5 font-semibold">Invoice Number</th>
                    <th className="px-3 py-2.5 font-semibold">Due Date</th>
                    <th className="px-3 py-2.5 font-semibold">Net Amount</th>
                    <th className="px-3 py-2.5 font-semibold">Misc Fee</th>
                    <th className="px-3 py-2.5 font-semibold">Paid Amount</th>
                    <th className="px-3 py-2.5 font-semibold">Balance</th>
                    <th className="px-3 py-2.5 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {profile.invoices.map((inv) => {
                    const invMisc = Number(inv.misc_amount || 0);
                    return (
                      <tr key={inv.id} className="hover:bg-slate-50/60">
                        <td className="px-3 py-2.5 font-mono font-semibold text-slate-900">
                          {inv.invoice_number}
                        </td>
                        <td className="px-3 py-2.5 tabular-nums text-slate-600">{inv.due_date}</td>
                        <td className="px-3 py-2.5 tabular-nums">₹{inv.net_amount}</td>
                        <td className="px-3 py-2.5 tabular-nums text-indigo-700">
                          {invMisc > 0
                            ? `₹${invMisc.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`
                            : "₹0"}
                        </td>
                        <td className="px-3 py-2.5 tabular-nums text-emerald-700">
                          ₹{inv.paid_amount}
                        </td>
                        <td className="px-3 py-2.5 font-semibold tabular-nums text-slate-900">
                          ₹{inv.balance}
                        </td>
                        <td className="px-3 py-2.5">
                          <Badge tone={inv.status === "paid" ? "green" : "amber"}>
                            {inv.status.toUpperCase()}
                          </Badge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          </Card>
        </>
      ) : null}
    </div>
  );
}
