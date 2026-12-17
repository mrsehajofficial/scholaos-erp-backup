"use client";

import React, { useState } from "react";
import { AcademicStructurePanel } from "@/components/academics/academic-structure-panel";
import { DailyHomeworkSection } from "@/components/academics/DailyHomeworkSection";
import { StudentBehaviourSection } from "@/components/academics/StudentBehaviourSection";
import { SyllabusTrackingSection } from "@/components/academics/SyllabusTrackingSection";
import { StudentDirectory } from "@/components/academics/student-directory";
import { SchoolRegistersHub } from "@/components/register/SchoolRegistersHub";
import { AdminApprovalsSection } from "@/components/admin/AdminApprovalsSection";
import { AdminDashboard } from "@/components/admin/AdminDashboard";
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
import { SuperAdminForensicsPanel } from "@/components/admin/SuperAdminForensicsPanel";
import { MarksEntryPanel } from "@/components/examinations/marks-entry-panel";
import { NotificationsView } from "@/components/shared/NotificationsView";
import { ProfileHub } from "@/components/shared/ProfileHub";
import { Badge, Button, PageHeader } from "@/components/ui/primitives";
import { ExamControllerWorkspace } from "@/components/workspaces/exam-controller-workspace";
import { SchoolAdminWorkspace } from "@/components/workspaces/school-admin-workspace";
import { useAuth } from "@/lib/auth-context";

export function AdminPortal({
  activeTab,
  onNavigate,
}: {
  activeTab: string;
  onNavigate: (tab: string) => void;
}) {
  const { user } = useAuth();
  const [pendingLedgerStudentId, setPendingLedgerStudentId] = useState("");
  const isSuperAdmin = Boolean(user?.is_platform_admin || user?.primary_role === "super_admin");
  const canManageAdmins = Boolean(isSuperAdmin || user?.primary_role === "school_admin");
  const tab = activeTab || "dashboard";

  switch (tab) {
    case "registers":
    case "record_register":
      return <SchoolRegistersHub />;
    case "ai_assistant":
      return <AIAssistantWorkspace roleExperience="admin" />;
    case "security_forensics":
      if (!isSuperAdmin) {
        return <AdminDashboard onNavigate={onNavigate} />;
      }
      return <SuperAdminForensicsPanel />;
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
    case "attendance":
      return <AdminStaffSection initialSubPage="attendance" attendanceOnly={true} />;
    case "behaviour":
      return <StudentBehaviourSection roleMode="admin" />;
    case "examination":
      return (
        <div className="space-y-5">
          <PageHeader
            title="Examinations & Result Approvals"
            subtitle="Unit tests, weekly tests, session exams, marks verification, and publication"
          />
          <ExamControllerWorkspace roleSlug="school-admin" />
          <MarksEntryPanel canManageSubjects={canManageAdmins} />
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
}
