"use client";

import React, { useEffect, useState } from "react";
import { AcademicStructurePanel } from "@/components/academics/academic-structure-panel";
import { DailyHomeworkSection } from "@/components/academics/DailyHomeworkSection";
import { StudentBehaviourSection } from "@/components/academics/StudentBehaviourSection";
import { SyllabusTrackingSection } from "@/components/academics/SyllabusTrackingSection";
import { StudentDirectory } from "@/components/academics/student-directory";
import { SchoolRegistersHub } from "@/components/register/SchoolRegistersHub";
import { ComplaintRegisterSection } from "@/components/register/ComplaintRegisterSection";
import { PrintingRegisterSection } from "@/components/register/PrintingRegisterSection";
import { CreateQuestionPaperSection } from "@/components/register/CreateQuestionPaperSection";
import { QuestionPaperSection } from "@/components/register/QuestionPaperSection";
import { AdminApprovalsSection } from "@/components/admin/AdminApprovalsSection";
import { AdminDashboard } from "@/components/admin/AdminDashboard";
import { RecentActivitiesSection } from "@/components/admin/RecentActivitiesSection";
import { AIAssistantWorkspace } from "@/components/ai/AIAssistantWorkspace";
import { AdminReportsSection } from "@/components/admin/AdminReportsSection";
import { AdminFeesSection } from "@/components/admin/AdminFeesSection";
import {
  AdminEventsThoughtsAchievementsPanel,
  AdminGatepassAndCertsPanel,
  AdminResetPasswordPanel,
  AdminToppersAndOldPapersPanel,
} from "@/components/admin/AdminGurukulPanels";
import {
  AdminGallerySection,
  AdminHiringSection,
  AdminPromoteStudentsSection,
  AdminSalarySection,
  AdminTransportSection,
} from "@/components/admin/AdminOperationsSections";
import { AdminSettingsAndProfileFields } from "@/components/admin/AdminSettingsAndProfileFields";
import { AdminStaffSection } from "@/components/admin/AdminStaffSection";
import { AdminStudentAttendanceSection } from "@/components/admin/AdminStudentAttendanceSection";
import { SuperAdminForensicsPanel } from "@/components/admin/SuperAdminForensicsPanel";
import { SuperAdminPortal } from "@/components/super-admin/SuperAdminPortal";
import { TeacherPerformanceBoard } from "@/components/performance/TeacherPerformanceBoard";
import { GeneralMeetingsSection } from "@/components/meetings/GeneralMeetingsSection";
import { SchoolCalendarSection } from "@/components/calendar/SchoolCalendarSection";
import { TeacherAdjustmentSection } from "@/components/academics/TeacherAdjustmentSection";
import { TimetableManagerSection } from "@/components/academics/TimetableManagerSection";
import { AppointmentLettersSection } from "@/components/register/AppointmentLettersSection";
import { ExamDatesheetSection } from "@/components/examinations/ExamDatesheetSection";
import { MarksEntryPanel } from "@/components/examinations/marks-entry-panel";
import { NotificationsView } from "@/components/shared/NotificationsView";
import { ProfileHub } from "@/components/shared/ProfileHub";
import { Badge, Button, PageHeader } from "@/components/ui/primitives";
import { ExamControllerWorkspace } from "@/components/workspaces/exam-controller-workspace";
import { SchoolAdminWorkspace } from "@/components/workspaces/school-admin-workspace";
import { SuperAdminWorkspace } from "@/components/workspaces/super-admin-workspace";
import { useAuth } from "@/lib/auth-context";
import {
  SCHOOL_CHANGE_EVENT,
  getSelectedSchoolId,
  setSelectedSchoolId,
} from "@/lib/platform-school-context";

export function AdminPortal({
  activeTab,
  onNavigate,
}: {
  activeTab: string;
  onNavigate: (tab: string) => void;
}) {
  const { user, refreshUser } = useAuth();
  const [pendingLedgerStudentId, setPendingLedgerStudentId] = useState("");
  const [selectedSchoolId, setLocalSelectedSchoolId] = useState<string | null>(() =>
    getSelectedSchoolId(),
  );
  const isSuperAdmin = Boolean(user?.is_platform_admin || user?.primary_role === "super_admin");
  const canManageAdmins = Boolean(isSuperAdmin || user?.primary_role === "school_admin");
  const tab = activeTab || "dashboard";

  useEffect(() => {
    if (!isSuperAdmin) return;
    const onSchoolChange = (ev: Event) => {
      const custom = ev as CustomEvent<string | null>;
      setLocalSelectedSchoolId(custom.detail ?? getSelectedSchoolId());
      setPendingLedgerStudentId("");
    };
    window.addEventListener(SCHOOL_CHANGE_EVENT, onSchoolChange);
    return () => window.removeEventListener(SCHOOL_CHANGE_EVENT, onSchoolChange);
  }, [isSuperAdmin]);

  if (isSuperAdmin) {
    return <SuperAdminPortal activeTab={activeTab} onNavigate={onNavigate} />;
  }

  const effectiveSchoolKey = selectedSchoolId || user?.school?.id || "default";

  const handleOpenSchool = (schoolId: string) => {
    setSelectedSchoolId(schoolId);
    setLocalSelectedSchoolId(schoolId);
    void refreshUser();
    onNavigate("dashboard");
  };

  const renderTabContent = () => {
    switch (tab) {
      case "platform_console":
        if (!isSuperAdmin) {
          return <AdminDashboard onNavigate={onNavigate} />;
        }
        return (
          <SuperAdminWorkspace
            activeSchoolId={selectedSchoolId ?? user?.school?.id ?? null}
            onOpenSchool={handleOpenSchool}
          />
        );
      case "registers":
    case "record_register":
      return <SchoolRegistersHub />;
    case "complaint_register":
      return <ComplaintRegisterSection />;
    case "printing_register":
      return <PrintingRegisterSection />;
    case "question_papers":
      return <QuestionPaperSection />;
    case "create_question_paper":
      return <CreateQuestionPaperSection roleMode="admin" onNavigateTab={onNavigate} />;
    case "ai_assistant":
      return <AIAssistantWorkspace roleExperience="admin" />;
    case "security_forensics":
      if (!isSuperAdmin) {
        return <AdminDashboard onNavigate={onNavigate} />;
      }
      return <SuperAdminForensicsPanel />;
    case "recent_activities":
      return <RecentActivitiesSection onNavigate={onNavigate} />;
    case "approvals":
      if (!canManageAdmins) {
        return <AdminDashboard onNavigate={onNavigate} />;
      }
      return <AdminApprovalsSection />;
    case "students":
      return (
        <div className="space-y-5">
          <PageHeader
            title="Student Management"
            subtitle="Admissions, directory, student profiles, and CSV bulk upload"
          />
          <StudentDirectory />
          <AdminGatepassAndCertsPanel />
        </div>
      );
    case "staff":
      return (
        <AdminStaffSection
          canManageAdmins={canManageAdmins}
          currentUserId={user?.id}
        />
      );
    case "users":
      return (
        <div className="space-y-5">
          <PageHeader
            title="Users & Access Control"
            subtitle="Manage school user accounts, roles, and RBAC permission scopes"
          />
          <SchoolAdminWorkspace
            initialTab="users"
            currentUserId={user?.id}
            canManageAdmins={canManageAdmins}
          />
          {canManageAdmins ? <AdminResetPasswordPanel /> : null}
        </div>
      );
    case "academics":
      return (
        <div className="space-y-5">
          <PageHeader
            title="Academic Configuration"
            subtitle="Sessions, classes, sections, subjects, teacher allocations, and timetables"
          />
          <AcademicStructurePanel />
        </div>
      );
    case "homework":
      return <DailyHomeworkSection roleMode="admin" />;
    case "syllabus":
      return <SyllabusTrackingSection roleMode="admin" canApproveMarks={canManageAdmins} />;
      case "student_attendance":
        return <AdminStudentAttendanceSection />;
      case "attendance":
        return <AdminStaffSection initialSubPage="attendance" attendanceOnly={true} />;
      case "teacher_adjustments":
        return <TeacherAdjustmentSection />;
      case "timetable":
        return <TimetableManagerSection />;
      case "teacher_performance":
        return <TeacherPerformanceBoard roleMode="admin" />;
      case "meetings":
        return <GeneralMeetingsSection />;
      case "calendar":
        return <SchoolCalendarSection />;
      case "appointment_letters":
        return <AppointmentLettersSection />;
      case "my_performance":
        return <TeacherPerformanceBoard roleMode="teacher" />;
      case "behaviour":
      return <StudentBehaviourSection roleMode="admin" />;
    case "examination":
      return (
        <div className="space-y-5">
          <PageHeader
            title="Examinations, Datesheet & Result Approvals"
            subtitle="Publish UT & Term/SA datesheets as tables, manage marks verification, and approve question papers"
          />
          <ExamDatesheetSection roleMode="admin" onNavigateTab={onNavigate} />
          <ExamControllerWorkspace roleSlug="school-admin" />
          <MarksEntryPanel
            roleMode="admin"
            canManageSubjects={canManageAdmins}
            onNavigateTab={onNavigate}
          />
          <AdminToppersAndOldPapersPanel />
        </div>
      );
    case "promote_students":
      return <AdminPromoteStudentsSection />;
    case "fees":
      return (
        <AdminFeesSection
          onOpenStudentLedger={(studentId) => {
            setPendingLedgerStudentId(studentId);
            onNavigate("reports");
          }}
        />
      );
    case "salary":
      return <AdminSalarySection />;
    case "transportation":
      return <AdminTransportSection />;
    case "hiring":
      return <AdminHiringSection />;
    case "gallery":
      return <AdminGallerySection />;
    case "notifications":
      return (
        <div className="space-y-5">
          <NotificationsView canBroadcast={true} />
          <AdminEventsThoughtsAchievementsPanel />
        </div>
      );
    case "reports":
      return (
        <AdminReportsSection
          initialView={pendingLedgerStudentId ? "ledger" : undefined}
          initialStudentId={pendingLedgerStudentId || undefined}
          onConsumedInitialLedger={() => setPendingLedgerStudentId("")}
        />
      );
    case "settings":
      return <AdminSettingsAndProfileFields />;
    case "profile":
      return <ProfileHub roleExperience="admin" />;
      default:
        return (
          <div className="space-y-4">
            {isSuperAdmin ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <Badge tone="blue">SUPER ADMIN EXCLUSIVE</Badge>
                  <p className="text-xs font-medium text-slate-700">
                    Live Security &amp; Forensic Audit Trail: Monitor real-time login IPs, failed
                    attempts, mark changes, fee edits, and active sessions.
                  </p>
                </div>
                <Button size="sm" onClick={() => onNavigate("security_forensics")}>
                  Open Security &amp; Forensics
                </Button>
              </div>
            ) : null}
            <AdminDashboard onNavigate={onNavigate} />
          </div>
        );
    }
  };

  const isPlatformWideTab = tab === "platform_console" || tab === "security_forensics";

  if (isSuperAdmin && !isPlatformWideTab) {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-200 bg-blue-50/70 px-4 py-2.5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-blue-950">
            <Badge tone="blue">MANAGING SCHOOL</Badge>
            <span className="font-semibold">{user?.school?.name ?? "Select a school"}</span>
            {user?.school?.slug ? (
              <span className="text-blue-700">({user.school.slug})</span>
            ) : null}
          </div>
          <Button variant="secondary" size="sm" onClick={() => onNavigate("platform_console")}>
            ← All Schools &amp; Billing
          </Button>
        </div>
        <div key={effectiveSchoolKey}>{renderTabContent()}</div>
      </div>
    );
  }

  return <>{renderTabContent()}</>;
}
