"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { AcademicStructurePanel } from "@/components/academics/academic-structure-panel";
import { DailyHomeworkSection } from "@/components/academics/DailyHomeworkSection";
import { SyllabusTrackingSection } from "@/components/academics/SyllabusTrackingSection";
import { StudentDirectory } from "@/components/academics/student-directory";
import { AdminFeesSection } from "@/components/admin/AdminFeesSection";
import { AdminTransportSection } from "@/components/admin/AdminOperationsSections";
import { AdminReportsSection } from "@/components/admin/AdminReportsSection";
import { AdminSettingsAndProfileFields } from "@/components/admin/AdminSettingsAndProfileFields";
import { AdminStaffSection } from "@/components/admin/AdminStaffSection";
import { SuperAdminForensicsPanel } from "@/components/admin/SuperAdminForensicsPanel";
import { PlatformBillingPanel } from "@/components/billing/PlatformBillingPanel";
import { MarksEntryPanel } from "@/components/examinations/marks-entry-panel";
import { SchoolRegistersHub } from "@/components/register/SchoolRegistersHub";
import { NotificationsView } from "@/components/shared/NotificationsView";
import { ChangePasswordCard } from "@/components/shared/ChangePasswordCard";
import { SecuritySessionsPanel } from "@/components/shared/SecuritySessionsPanel";
import { Alert, Badge, Button, Card, Input, PageHeader, Select } from "@/components/ui/primitives";
import { SchoolAdminWorkspace } from "@/components/workspaces/school-admin-workspace";
import { useAuth } from "@/lib/auth-context";
import { type BillingOverview, getBillingOverview } from "@/lib/billing-api";
import { formatInr } from "@/lib/format-money";
import {
  type AuditLogItem,
  type PlatformSchool,
  createPlatformSchool,
  listAuditLogs,
  listPlatformSchools,
  updatePlatformSchoolStatus,
} from "@/lib/phase2-api";
import {
  clearSelectedSchoolId,
  notifySchoolsListChanged,
  setSelectedSchoolId,
} from "@/lib/platform-school-context";
import {
  type SupportAccessGrantItem,
  type SupportAccessScopeItem,
  getSchoolSupportAccessForPlatform,
  listAllPlatformSupportGrants,
  requestSchoolSupportAccess,
  revokeSupportGrantAsPlatform,
} from "@/lib/support-access-api";

type SupportToolTab =
  | "students"
  | "staff"
  | "users"
  | "academics"
  | "registers"
  | "examination"
  | "homework"
  | "syllabus"
  | "fees"
  | "reports"
  | "transportation"
  | "notifications"
  | "settings";

interface SupportSessionState {
  schoolId: string;
  schoolName: string;
  schoolSlug: string;
  activeScopes: string[];
  expiresAt: string | null;
  activeTool: SupportToolTab;
}

const TOOL_SCOPE_MAP: Array<{ id: SupportToolTab; label: string; required: string[] }> = [
  { id: "students", label: "Students", required: ["students_read", "students_write"] },
  { id: "staff", label: "Staff", required: ["staff_read", "staff_write"] },
  { id: "users", label: "User Accounts", required: ["staff_read", "staff_write"] },
  { id: "academics", label: "Academics", required: ["academics_read", "academics_write"] },
  { id: "registers", label: "Registers", required: ["academics_read", "academics_write"] },
  { id: "examination", label: "Examination", required: ["academics_read", "academics_write"] },
  { id: "homework", label: "Homework", required: ["academics_read", "academics_write"] },
  { id: "syllabus", label: "Syllabus", required: ["academics_read", "academics_write"] },
  { id: "fees", label: "Fees", required: ["fees_read", "fees_write"] },
  { id: "reports", label: "Fee Ledger & Reports", required: ["fees_read", "fees_write"] },
  { id: "transportation", label: "Transport", required: ["operations_read", "operations_write"] },
  {
    id: "notifications",
    label: "Notifications",
    required: ["notifications_read", "notifications_write"],
  },
  { id: "settings", label: "Settings", required: ["settings_read", "settings_write"] },
];

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("en-IN", {
      dateStyle: "medium",
      timeStyle: "short",
    });
  } catch {
    return iso;
  }
}

export function SuperAdminPortal({
  activeTab,
  onNavigate,
}: {
  activeTab: string;
  onNavigate: (tab: string) => void;
}) {
  const { user } = useAuth();
  const tab = activeTab || "overview";

  const [schools, setSchools] = useState<PlatformSchool[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [billingOverview, setBillingOverview] = useState<BillingOverview | null>(null);
  const [grants, setGrants] = useState<SupportAccessGrantItem[]>([]);
  const [scopeCatalog, setScopeCatalog] = useState<SupportAccessScopeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create School form
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [code, setCode] = useState("");
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [newPlan, setNewPlan] = useState("growth");
  const [newTrialDays, setNewTrialDays] = useState("14");
  const [creating, setCreating] = useState(false);

  // Request Support Access form
  const [reqSchoolId, setReqSchoolId] = useState("");
  const [reqScopes, setReqScopes] = useState<string[]>(["students_read"]);
  const [reqDuration, setReqDuration] = useState("24");
  const [reqReason, setReqReason] = useState("");
  const [requesting, setRequesting] = useState(false);

  // Active consent-gated Support Mode session
  const [supportSession, setSupportSession] = useState<SupportSessionState | null>(null);
  const [pendingLedgerStudentId, setPendingLedgerStudentId] = useState("");

  const loadPlatform = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [schoolsRes, auditRes, grantsRes, billingRes] = await Promise.all([
        listPlatformSchools(),
        listAuditLogs().catch(() => ({ items: [] })),
        listAllPlatformSupportGrants().catch(() => ({ scopes_catalog: [], items: [] })),
        getBillingOverview().catch(() => null),
      ]);
      setSchools(schoolsRes.items);
      setAuditLogs(auditRes.items);
      setGrants(grantsRes.items);
      setScopeCatalog(grantsRes.scopes_catalog);
      setBillingOverview(billingRes);
      if (!reqSchoolId && schoolsRes.items.length > 0) {
        setReqSchoolId(schoolsRes.items[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load platform data.");
    } finally {
      setLoading(false);
    }
  }, [reqSchoolId]);

  useEffect(() => {
    void loadPlatform();
  }, [loadPlatform]);

  const activeGrantsBySchool = useMemo(() => {
    const map = new Map<string, SupportAccessGrantItem[]>();
    for (const g of grants) {
      if (g.status !== "active") continue;
      const arr = map.get(g.school_id) ?? [];
      arr.push(g);
      map.set(g.school_id, arr);
    }
    return map;
  }, [grants]);

  const groupedScopes = useMemo(() => {
    const map = new Map<string, SupportAccessScopeItem[]>();
    for (const s of scopeCatalog) {
      const arr = map.get(s.category) ?? [];
      arr.push(s);
      map.set(s.category, arr);
    }
    return Array.from(map.entries());
  }, [scopeCatalog]);

  const openPermittedTools = async (schoolId: string) => {
    setError(null);
    try {
      const info = await getSchoolSupportAccessForPlatform(schoolId);
      if (info.active_scopes.length === 0) {
        setError(
          `No active access granted by ${info.school_name}. Request permission first and wait for their School Admin to approve.`,
        );
        return;
      }
      const allowedTools = TOOL_SCOPE_MAP.filter((t) =>
        t.required.some((r) => info.active_scopes.includes(r)),
      );
      if (allowedTools.length === 0) {
        setError("Granted scopes do not unlock any tool screens.");
        return;
      }
      const earliestExpiry =
        info.items
          .filter((g) => g.status === "active" && g.expires_at)
          .sort((a, b) => (a.expires_at ?? "").localeCompare(b.expires_at ?? ""))[0]
          ?.expires_at ?? null;
      setSelectedSchoolId(schoolId);
      setSupportSession({
        schoolId: info.school_id,
        schoolName: info.school_name,
        schoolSlug: info.school_slug,
        activeScopes: info.active_scopes,
        expiresAt: earliestExpiry,
        activeTool: allowedTools[0].id,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open school support tools.");
    }
  };

  const exitSupportMode = () => {
    clearSelectedSchoolId();
    setSupportSession(null);
    setPendingLedgerStudentId("");
    void loadPlatform();
  };

  const handleCreateSchool = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setCreating(true);
    try {
      const created = await createPlatformSchool({
        name: name.trim(),
        slug: slug.trim().toLowerCase(),
        code: code.trim().toUpperCase(),
        currency_code: "INR",
        timezone: "Asia/Kolkata",
        plan_code: newPlan,
        trial_days: Number(newTrialDays) || 0,
        initial_admin:
          adminEmail.trim() && adminPassword
            ? {
                full_name: adminName.trim() || `${name.trim()} Admin`,
                email: adminEmail.trim().toLowerCase(),
                password: adminPassword,
              }
            : undefined,
      });
      setNotice(`Provisioned school "${created.name}" (${created.slug}).`);
      setName("");
      setSlug("");
      setCode("");
      setAdminName("");
      setAdminEmail("");
      setAdminPassword("");
      notifySchoolsListChanged();
      await loadPlatform();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to create school.");
    } finally {
      setCreating(false);
    }
  };

  const handleStatusChange = async (
    school: PlatformSchool,
    nextStatus: "active" | "suspended" | "deactivated",
  ) => {
    setError(null);
    setNotice(null);
    try {
      await updatePlatformSchoolStatus(school.id, nextStatus, `Platform action: ${nextStatus}`);
      setNotice(`Updated ${school.name} status to ${nextStatus}.`);
      notifySchoolsListChanged();
      await loadPlatform();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Status update failed.");
    }
  };

  const toggleReqScope = (key: string) => {
    setReqScopes((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]));
  };

  const handleRequestAccess = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reqSchoolId || reqScopes.length === 0) {
      setError("Select a school and at least one permission scope.");
      return;
    }
    setError(null);
    setNotice(null);
    setRequesting(true);
    try {
      const created = await requestSchoolSupportAccess(reqSchoolId, {
        scopes: reqScopes,
        duration_hours: Number(reqDuration) || 24,
        reason: reqReason.trim(),
      });
      setNotice(
        `Access request sent to ${created.school_name}. The School Admin must approve it before you can view or edit those records.`,
      );
      setReqReason("");
      await loadPlatform();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send access request.");
    } finally {
      setRequesting(false);
    }
  };

  const handleRevokeGrant = async (grant: SupportAccessGrantItem) => {
    setError(null);
    setNotice(null);
    try {
      await revokeSupportGrantAsPlatform(grant.id, "Ended by Super Admin");
      setNotice(`Ended access grant for ${grant.school_name}.`);
      if (supportSession?.schoolId === grant.school_id) {
        exitSupportMode();
      } else {
        await loadPlatform();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to end access grant.");
    }
  };

  // --- If inside consent-gated Support Mode for a school ---
  if (supportSession) {
    const allowedTools = TOOL_SCOPE_MAP.filter((t) =>
      t.required.some((r) => supportSession.activeScopes.includes(r)),
    );
    const hasScope = (s: string) => supportSession.activeScopes.includes(s);

    const renderTool = () => {
      switch (supportSession.activeTool) {
        case "students":
          return <StudentDirectory />;
        case "staff":
          return <AdminStaffSection canManageAdmins={false} currentUserId={user?.id} />;
        case "users":
          return (
            <SchoolAdminWorkspace
              initialTab="users"
              currentUserId={user?.id}
              canManageAdmins={hasScope("staff_write")}
            />
          );
        case "academics":
          return <AcademicStructurePanel />;
        case "registers":
          return <SchoolRegistersHub />;
        case "examination":
          return <MarksEntryPanel canManageSubjects={hasScope("academics_write")} />;
        case "homework":
          return <DailyHomeworkSection roleMode="admin" />;
        case "syllabus":
          return (
            <SyllabusTrackingSection
              roleMode="admin"
              canApproveMarks={hasScope("academics_write")}
            />
          );
        case "fees":
          return (
            <AdminFeesSection
              onOpenStudentLedger={(studentId) => {
                setPendingLedgerStudentId(studentId);
                setSupportSession((prev) => (prev ? { ...prev, activeTool: "reports" } : null));
              }}
            />
          );
        case "reports":
          return (
            <AdminReportsSection
              initialView={pendingLedgerStudentId ? "ledger" : undefined}
              initialStudentId={pendingLedgerStudentId || undefined}
              onConsumedInitialLedger={() => setPendingLedgerStudentId("")}
            />
          );
        case "transportation":
          return <AdminTransportSection />;
        case "notifications":
          return <NotificationsView canBroadcast={hasScope("notifications_write")} />;
        case "settings":
          return <AdminSettingsAndProfileFields />;
      }
    };

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="amber">CONSENT-GATED SUPPORT MODE</Badge>
              <span className="text-sm font-bold text-amber-950">{supportSession.schoolName}</span>
              <span className="text-xs text-amber-800">({supportSession.schoolSlug})</span>
            </div>
            <p className="text-xs text-amber-900">
              Expires: <span className="font-semibold">{formatDateTime(supportSession.expiresAt)}</span>
              {" • "}
              Only the tools explicitly approved by this school&apos;s admin are unlocked.
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={exitSupportMode}>
            Exit Support Mode
          </Button>
        </div>

        <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200 bg-white p-2">
          {allowedTools.map((tool) => (
            <button
              key={tool.id}
              type="button"
              onClick={() =>
                setSupportSession((prev) => (prev ? { ...prev, activeTool: tool.id } : null))
              }
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                supportSession.activeTool === tool.id
                  ? "bg-blue-600 text-white"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              {tool.label}
            </button>
          ))}
        </div>

        <div key={`${supportSession.schoolId}-${supportSession.activeTool}`}>{renderTool()}</div>
      </div>
    );
  }

  // --- Standard Pure Platform Super Admin Views ---
  if (tab === "security_forensics") {
    return <SuperAdminForensicsPanel />;
  }

  if (tab === "profile") {
    return (
      <div className="space-y-5">
        <PageHeader
          title="Super Admin Account"
          subtitle={`${user?.full_name ?? "Platform Super Admin"} • School OS Platform Console`}
        />
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Account Information</h2>
            <Badge tone="blue">Platform Super Admin</Badge>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="space-y-0.5">
              <p className="text-[11px] font-medium text-slate-500">Full Name</p>
              <p className="text-sm font-semibold text-slate-900">
                {user?.full_name ?? "Platform Super Admin"}
              </p>
            </div>
            <div className="space-y-0.5">
              <p className="text-[11px] font-medium text-slate-500">Email</p>
              <p className="text-sm font-semibold text-slate-900">{user?.email ?? "—"}</p>
            </div>
            <div className="space-y-0.5">
              <p className="text-[11px] font-medium text-slate-500">Scope</p>
              <p className="text-sm font-semibold text-slate-900">All Schools (Platform Level)</p>
            </div>
            <div className="space-y-0.5">
              <p className="text-[11px] font-medium text-slate-500">Data Privacy Mode</p>
              <p className="text-sm font-semibold text-emerald-700">Consent-Gated Only</p>
            </div>
          </div>
        </Card>
        <ChangePasswordCard />
        <SecuritySessionsPanel />
      </div>
    );
  }

  if (tab === "billing") {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Billing & Subscription Plans"
          subtitle="Platform-wide revenue (MRR/ARR), plans, renewals, and GST invoices across all schools"
        />
        <PlatformBillingPanel />
      </div>
    );
  }

  const pendingGrants = grants.filter((g) => g.status === "pending");
  const activeGrants = grants.filter((g) => g.status === "active");
  const pastGrants = grants.filter((g) => g.status !== "pending" && g.status !== "active");

  if (tab === "support_access") {
    return (
      <div className="space-y-6">
        <PageHeader
          title="School Access Grants"
          subtitle="Private school data (students, fees, staff, confidential records) is locked by default. Request temporary scoped permission from a School Admin here."
        />
        {error ? <Alert title="Access grant error">{error}</Alert> : null}
        {notice ? (
          <Alert title="Updated" tone="success">
            {notice}
          </Alert>
        ) : null}

        <Card className="space-y-4">
          <div>
            <h2 className="text-base font-bold">Request Temporary School Access</h2>
            <p className="text-xs text-slate-500">
              Select only the exact permissions you need. The School Admin must approve before you
              can open any private records, and access automatically expires.
            </p>
          </div>
          <form onSubmit={handleRequestAccess} className="space-y-4">
            <div className="grid gap-3 md:grid-cols-3">
              <Select
                label="School"
                value={reqSchoolId}
                onChange={(e) => setReqSchoolId(e.target.value)}
                required
              >
                <option value="">Select school...</option>
                {schools.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.slug})
                  </option>
                ))}
              </Select>
              <Select
                label="Duration"
                value={reqDuration}
                onChange={(e) => setReqDuration(e.target.value)}
              >
                <option value="1">1 hour</option>
                <option value="6">6 hours</option>
                <option value="24">24 hours</option>
                <option value="72">3 days</option>
                <option value="168">7 days</option>
              </Select>
              <Input
                label="Reason (shown to School Admin)"
                value={reqReason}
                onChange={(e) => setReqReason(e.target.value)}
                placeholder="e.g. Help import new Class 1 students"
              />
            </div>

            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {groupedScopes.map(([category, items]) => (
                <div key={category} className="rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                  <p className="mb-2 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    {category}
                  </p>
                  <div className="space-y-2">
                    {items.map((scope) => (
                      <label
                        key={scope.key}
                        className="flex cursor-pointer items-start gap-2 text-xs"
                      >
                        <input
                          type="checkbox"
                          checked={reqScopes.includes(scope.key)}
                          onChange={() => toggleReqScope(scope.key)}
                          className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                        />
                        <span>
                          <span className="block font-semibold text-slate-800">{scope.label}</span>
                          <span className="block text-[11px] text-slate-500">
                            {scope.description}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <Button type="submit" disabled={requesting}>
              {requesting ? "Sending request..." : "Send Permission Request"}
            </Button>
          </form>
        </Card>

        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold">Active Granted Access</h2>
            <Badge tone="green">{activeGrants.length} active</Badge>
          </div>
          {activeGrants.length === 0 ? (
            <p className="text-xs text-slate-500">
              No schools currently have active support access enabled. All school data is private.
            </p>
          ) : (
            <div className="divide-y divide-slate-100">
              {activeGrants.map((g) => (
                <div key={g.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-slate-900">{g.school_name}</span>
                      <Badge tone="green">Active</Badge>
                      <span className="text-xs text-slate-500">
                        Expires {formatDateTime(g.expires_at)}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {g.scopes.map((s) => (
                        <Badge key={s} tone="blue">
                          {s}
                        </Badge>
                      ))}
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Approved by {g.granted_by_email ?? "School Admin"}
                      {g.admin_note ? ` • Note: ${g.admin_note}` : ""}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => void openPermittedTools(g.school_id)}>
                      Open Permitted Tools
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => void handleRevokeGrant(g)}
                    >
                      End Early
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold">Pending School Approval</h2>
            <Badge tone="amber">{pendingGrants.length} pending</Badge>
          </div>
          {pendingGrants.length === 0 ? (
            <p className="text-xs text-slate-500">No pending requests.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {pendingGrants.map((g) => (
                <div key={g.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">{g.school_name}</span>
                      <Badge tone="amber">Awaiting Admin Approval</Badge>
                      <span className="text-xs text-slate-500">{g.duration_hours}h requested</span>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {g.scopes.map((s) => (
                        <Badge key={s} tone="neutral">
                          {s}
                        </Badge>
                      ))}
                    </div>
                    {g.reason ? (
                      <p className="text-[11px] text-slate-500">Reason: {g.reason}</p>
                    ) : null}
                  </div>
                  <Button variant="secondary" size="sm" onClick={() => void handleRevokeGrant(g)}>
                    Cancel Request
                  </Button>
                </div>
              ))}
            </div>
          )}
        </Card>

        {pastGrants.length > 0 ? (
          <Card className="space-y-3">
            <h2 className="text-base font-bold">Access Grant History</h2>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 uppercase text-slate-500">
                    <th className="py-2 pr-3">School</th>
                    <th className="py-2 pr-3">Scopes</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {pastGrants.slice(0, 20).map((g) => (
                    <tr key={g.id}>
                      <td className="py-2 pr-3 font-medium">{g.school_name}</td>
                      <td className="py-2 pr-3 text-slate-600">{g.scopes.join(", ")}</td>
                      <td className="py-2 pr-3">
                        <Badge tone={g.status === "rejected" ? "red" : "neutral"}>
                          {g.status}
                        </Badge>
                      </td>
                      <td className="py-2 text-slate-500">{formatDateTime(g.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        ) : null}
      </div>
    );
  }

  if (tab === "schools") {
    return (
      <div className="space-y-6">
        <PageHeader
          title="Schools Directory"
          subtitle="Provision new schools, manage tenant status, and enter a school only when its Admin grants permission"
        />
        {error ? <Alert title="Platform error">{error}</Alert> : null}
        {notice ? (
          <Alert title="Updated" tone="success">
            {notice}
          </Alert>
        ) : null}

        <div className="grid gap-6 lg:grid-cols-12">
          <Card className="space-y-4 lg:col-span-5">
            <div>
              <h2 className="text-base font-bold">Provision New School</h2>
              <p className="text-xs text-slate-500">
                Creates an isolated school tenant with its own encrypted data boundary and initial
                School Admin.
              </p>
            </div>
            <form onSubmit={handleCreateSchool} className="space-y-3">
              <Input
                label="School Name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="St. Xavier Public School"
                required
              />
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label="Portal Slug"
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  placeholder="st-xavier"
                  required
                />
                <Input
                  label="School Code"
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="SXPS-01"
                  required
                />
              </div>
              <Input
                label="Initial Admin Name (optional)"
                value={adminName}
                onChange={(e) => setAdminName(e.target.value)}
                placeholder="Rajesh Nair"
              />
              <div className="grid grid-cols-2 gap-3">
                <Input
                  label="Initial Admin Email"
                  type="email"
                  value={adminEmail}
                  onChange={(e) => setAdminEmail(e.target.value)}
                  placeholder="admin@sxps.edu"
                />
                <Input
                  label="Initial Password"
                  type="password"
                  value={adminPassword}
                  onChange={(e) => setAdminPassword(e.target.value)}
                  placeholder="Min 10 chars"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Select label="Plan" value={newPlan} onChange={(e) => setNewPlan(e.target.value)}>
                  <option value="starter">Starter</option>
                  <option value="growth">Growth</option>
                  <option value="scale">Scale</option>
                </Select>
                <Input
                  label="Free trial (days)"
                  type="number"
                  min={0}
                  value={newTrialDays}
                  onChange={(e) => setNewTrialDays(e.target.value)}
                />
              </div>
              <Button type="submit" disabled={creating} className="w-full">
                {creating ? "Provisioning..." : "Create School Tenant"}
              </Button>
            </form>
          </Card>

          <Card className="space-y-4 lg:col-span-7">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold">Registered Schools</h2>
                <p className="text-xs text-slate-500">
                  Private student, fee, and staff data stays hidden until approved by each
                  school&apos;s admin.
                </p>
              </div>
              <Badge tone="blue">{schools.length} schools</Badge>
            </div>

            {loading ? (
              <p className="text-sm text-slate-500">Loading schools...</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                      <th className="py-2 pr-3">School</th>
                      <th className="py-2 pr-3">Accounts</th>
                      <th className="py-2 pr-3">Data Access</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {schools.map((school) => {
                      const hasActiveGrant = (activeGrantsBySchool.get(school.id)?.length ?? 0) > 0;
                      return (
                        <tr key={school.id}>
                          <td className="py-2.5 pr-3">
                            <p className="font-semibold text-slate-900">{school.name}</p>
                            <p className="text-xs text-slate-500">
                              {school.slug} • {school.code}
                            </p>
                          </td>
                          <td className="py-2.5 pr-3 tabular-nums text-slate-700">
                            {school.user_count}
                          </td>
                          <td className="py-2.5 pr-3">
                            {hasActiveGrant ? (
                              <Badge tone="green">Access Granted</Badge>
                            ) : (
                              <Badge tone="neutral">Private (Locked)</Badge>
                            )}
                          </td>
                          <td className="py-2.5 pr-3">
                            <Badge tone={school.status === "active" ? "green" : "red"}>
                              {school.status}
                            </Badge>
                          </td>
                          <td className="py-2.5 text-right space-x-1 whitespace-nowrap">
                            {hasActiveGrant ? (
                              <Button
                                size="sm"
                                onClick={() => void openPermittedTools(school.id)}
                              >
                                Open Tools
                              </Button>
                            ) : (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => {
                                  setReqSchoolId(school.id);
                                  onNavigate("support_access");
                                }}
                              >
                                Request Access
                              </Button>
                            )}
                            {school.status !== "active" ? (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => void handleStatusChange(school, "active")}
                              >
                                Activate
                              </Button>
                            ) : (
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => void handleStatusChange(school, "suspended")}
                              >
                                Suspend
                              </Button>
                            )}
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
      </div>
    );
  }

  // --- Default: Platform Overview ---
  const activeSchoolsCount = schools.filter((s) => s.status === "active").length;
  const suspendedSchoolsCount = schools.filter((s) => s.status !== "active").length;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Platform Overview"
        subtitle="Manage all registered schools, subscriptions, and security — private student, fee, and staff data stays strictly locked inside each school unless their Admin grants temporary access."
      />
      {error ? <Alert title="Platform error">{error}</Alert> : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Total Schools
          </p>
          <p className="text-2xl font-bold tabular-nums text-slate-900">{schools.length}</p>
          <p className="text-xs text-slate-500">
            {activeSchoolsCount} active • {suspendedSchoolsCount} paused
          </p>
        </Card>
        <Card className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Monthly Revenue (MRR)
          </p>
          <p className="text-2xl font-bold tabular-nums text-slate-900">
            {billingOverview ? formatInr(billingOverview.mrr) : "—"}
          </p>
          <p className="text-xs text-slate-500">
            ARR: {billingOverview ? formatInr(billingOverview.arr) : "—"}
          </p>
        </Card>
        <Card className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Support Access Grants
          </p>
          <p className="text-2xl font-bold tabular-nums text-slate-900">{activeGrants.length}</p>
          <p className="text-xs text-slate-500">{pendingGrants.length} awaiting school approval</p>
        </Card>
        <Card className="space-y-1">
          <p className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            Pending Invoices
          </p>
          <p className="text-2xl font-bold tabular-nums text-slate-900">
            {billingOverview ? formatInr(billingOverview.pending_invoices_total) : "—"}
          </p>
          <p className="text-xs text-slate-500">
            {billingOverview?.needs_attention.length ?? 0} schools need attention
          </p>
        </Card>
      </div>

      <Card className="flex flex-wrap items-center justify-between gap-3 border-blue-200 bg-blue-50/70">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Badge tone="blue">PRIVACY BY DESIGN</Badge>
            <span className="text-sm font-bold text-blue-950">
              School Data Protection Enforced
            </span>
          </div>
          <p className="text-xs text-blue-900">
            As Platform Super Admin, you manage school accounts, plans, billing, and security.
            Student details, fee collections, ledgers, staff records, and notifications are
            automatically blocked unless a school&apos;s Admin grants temporary permission.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => onNavigate("schools")}>
            Manage Schools
          </Button>
          <Button variant="secondary" size="sm" onClick={() => onNavigate("support_access")}>
            Request School Access
          </Button>
          <Button variant="secondary" size="sm" onClick={() => onNavigate("billing")}>
            Billing &amp; Plans
          </Button>
        </div>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold">Recent Schools</h2>
            <Button variant="secondary" size="sm" onClick={() => onNavigate("schools")}>
              View All
            </Button>
          </div>
          {loading ? (
            <p className="text-xs text-slate-500">Loading schools...</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {schools.slice(0, 6).map((s) => {
                const hasGrant = (activeGrantsBySchool.get(s.id)?.length ?? 0) > 0;
                return (
                  <div key={s.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">{s.name}</p>
                      <p className="text-xs text-slate-500">
                        {s.slug} • {s.user_count} accounts
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge tone={hasGrant ? "green" : "neutral"}>
                        {hasGrant ? "Access Granted" : "Locked"}
                      </Badge>
                      <Badge tone={s.status === "active" ? "green" : "red"}>{s.status}</Badge>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>

        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold">Recent Platform Audit Trail</h2>
            <Button variant="secondary" size="sm" onClick={() => onNavigate("security_forensics")}>
              Forensics
            </Button>
          </div>
          {auditLogs.length === 0 ? (
            <p className="text-xs text-slate-500">No recent audit events.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {auditLogs.slice(0, 6).map((log) => (
                <div key={log.id} className="flex items-center justify-between gap-3 py-2 text-xs">
                  <div>
                    <p className="font-semibold text-slate-900">{log.action}</p>
                    <p className="text-slate-500">
                      {log.actor_email ?? "system"} ({log.actor_role ?? "-"})
                    </p>
                  </div>
                  <span className="shrink-0 tabular-nums text-slate-500">
                    {formatDateTime(log.created_at)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
