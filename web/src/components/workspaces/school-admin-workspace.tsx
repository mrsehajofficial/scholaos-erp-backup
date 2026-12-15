"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AcademicStructurePanel } from "@/components/academics/academic-structure-panel";
import { StudentDirectory } from "@/components/academics/student-directory";
import { Alert, Badge, Button, Card, Input } from "@/components/ui/primitives";
import { ExamControllerWorkspace } from "@/components/workspaces/exam-controller-workspace";
import { SchoolDashboard } from "@/components/workspaces/school-dashboard";
import {
  type AuditLogItem,
  type PermissionItem,
  type RoleItem,
  type SchoolSettingsItem,
  type SchoolUserItem,
  createCustomRole,
  createSchoolUser,
  deleteSchoolUser,
  getSchoolSettings,
  listAuditLogs,
  listPermissionsCatalog,
  listSchoolRoles,
  listSchoolUsers,
  toggleSchoolUserActive,
  toggleSchoolUserAdminRole,
  updateSchoolSettings,
} from "@/lib/phase2-api";

type TabId =
  | "dashboard"
  | "students"
  | "academics"
  | "exams"
  | "users"
  | "roles"
  | "settings"
  | "audit";

export function SchoolAdminWorkspace({
  initialTab = "dashboard",
  currentUserId,
  canManageAdmins = false,
}: {
  initialTab?: TabId;
  currentUserId?: string;
  canManageAdmins?: boolean;
} = {}) {
  const [tab, setTab] = useState<TabId>(initialTab);
  const [users, setUsers] = useState<SchoolUserItem[]>([]);
  const [roles, setRoles] = useState<RoleItem[]>([]);
  const [permissions, setPermissions] = useState<PermissionItem[]>([]);
  const [settings, setSettings] = useState<SchoolSettingsItem | null>(null);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Create user form
  const [userFullName, setUserFullName] = useState("");
  const [userEmail, setUserEmail] = useState("");
  const [userPassword, setUserPassword] = useState("");
  const [userRoleSlug, setUserRoleSlug] = useState("teacher");

  // Create custom role form
  const [roleSlug, setRoleSlug] = useState("");
  const [roleName, setRoleName] = useState("");
  const [roleWorkspace, setRoleWorkspace] = useState("teacher");
  const [selectedPerms, setSelectedPerms] = useState<string[]>([
    "attendance.student.view",
    "attendance.staff.view",
  ]);

  // Settings form
  const [attendanceMode, setAttendanceMode] = useState<"daily" | "period" | "both">("both");
  const [currencyCode, setCurrencyCode] = useState("INR");
  const [timezone, setTimezone] = useState("Asia/Kolkata");

  // Users & Audit Search / Filters
  const [userSearch, setUserSearch] = useState("");
  const [userRoleFilter, setUserRoleFilter] = useState("all");
  const [userStatusFilter, setUserStatusFilter] = useState<"all" | "active" | "disabled">("all");
  const [auditSearch, setAuditSearch] = useState("");
  const [auditResourceFilter, setAuditResourceFilter] = useState("all");

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [uRes, rRes, pRes, sRes, aRes] = await Promise.all([
        listSchoolUsers(),
        listSchoolRoles(),
        listPermissionsCatalog(),
        getSchoolSettings(),
        listAuditLogs(),
      ]);
      setUsers(uRes.items);
      setRoles(rRes);
      setPermissions(pRes);
      setSettings(sRes);
      setAttendanceMode(sRes.attendance_mode);
      setCurrencyCode(sRes.currency_code);
      setTimezone(sRes.timezone);
      setAuditLogs(aRes.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load school administration data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const created = await createSchoolUser({
        full_name: userFullName.trim(),
        email: userEmail.trim().toLowerCase(),
        password: userPassword,
        role_slug: userRoleSlug,
      });
      setNotice(`Created user ${created.email} (${created.primary_role}).`);
      setUserFullName("");
      setUserEmail("");
      setUserPassword("");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create user.");
    }
  };

  const handleToggleUser = async (u: SchoolUserItem) => {
    setError(null);
    setNotice(null);
    try {
      await toggleSchoolUserActive(u.id, !u.is_active);
      setNotice(`${u.email} is now ${!u.is_active ? "active" : "deactivated"}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update user.");
    }
  };

  const handleToggleAdminRole = async (u: SchoolUserItem, makeAdmin: boolean) => {
    if (
      !window.confirm(
        makeAdmin
          ? `Grant Administrator privileges to "${u.full_name}" (${u.email})?`
          : `Remove Administrator privileges from "${u.full_name}" (${u.email})?`,
      )
    ) {
      return;
    }
    setError(null);
    setNotice(null);
    try {
      await toggleSchoolUserAdminRole(u.id, makeAdmin);
      setNotice(
        makeAdmin
          ? `Granted Administrator access to ${u.full_name}.`
          : `Removed Administrator access from ${u.full_name}.`,
      );
      await loadAll();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to update Administrator privileges.",
      );
    }
  };

  const handleDeleteUser = async (u: SchoolUserItem) => {
    if (
      !window.confirm(
        `Permanently delete user "${u.full_name}" (${u.email}) and revoke all their sessions?`,
      )
    ) {
      return;
    }
    setError(null);
    setNotice(null);
    try {
      await deleteSchoolUser(u.id);
      setNotice(`Permanently deleted user ${u.email}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete user.");
    }
  };

  const handleCreateRole = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const created = await createCustomRole({
        slug: roleSlug.trim().toLowerCase(),
        name: roleName.trim(),
        description: "Custom school-defined role",
        workspace_type: roleWorkspace,
        permission_codes: selectedPerms,
      });
      setNotice(`Created custom role "${created.name}" with ${created.permissions.length} permissions.`);
      setRoleSlug("");
      setRoleName("");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create custom role.");
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await updateSchoolSettings({
        attendance_mode: attendanceMode,
        currency_code: currencyCode.trim().toUpperCase(),
        timezone: timezone.trim(),
      });
      setNotice("Saved school & attendance configuration.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save school settings.");
    }
  };

  const togglePermissionCode = (code: string) => {
    setSelectedPerms((prev) =>
      prev.includes(code) ? prev.filter((item) => item !== code) : [...prev, code]
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {(
          [
            ["dashboard", "Dashboard"],
            ["students", "Students & Admissions"],
            ["academics", "Classes & Teachers"],
            ["exams", "Examinations"],
            ["users", `Users (${users.length})`],
            ["roles", `Roles & RBAC (${roles.length})`],
            ["settings", "Settings"],
            ["audit", `Audit (${auditLogs.length})`],
          ] as Array<[TabId, string]>
        ).map(([id, label]) => (
          <Button
            key={id}
            variant={tab === id ? "primary" : "secondary"}
            className="px-3.5 py-2 text-xs"
            onClick={() => setTab(id)}
          >
            {label}
          </Button>
        ))}
      </div>

      {tab === "dashboard" ? (
        <SchoolDashboard onNavigateTab={(next) => setTab(next as TabId)} />
      ) : null}
      {tab === "students" ? <StudentDirectory /> : null}
      {tab === "academics" ? <AcademicStructurePanel /> : null}
      {tab === "exams" ? <ExamControllerWorkspace roleSlug="school_admin" /> : null}

      {error ? <Alert title="Action failed">{error}</Alert> : null}
      {notice ? (
        <Alert title="Saved" tone="success">
          {notice}
        </Alert>
      ) : null}

      {loading ? (
        <Card>
          <p className="text-sm text-slate-500">Loading School Admin operations...</p>
        </Card>
      ) : null}

      {!loading && tab === "users" ? (
        <div className="grid gap-6 lg:grid-cols-12">
          <Card className="space-y-4 lg:col-span-4">
            <h2 className="text-base font-bold">Provision School User</h2>
            <form onSubmit={handleCreateUser} className="space-y-3">
              <Input
                label="Full Name"
                value={userFullName}
                onChange={(e) => setUserFullName(e.target.value)}
                required
              />
              <Input
                label="Email"
                type="email"
                value={userEmail}
                onChange={(e) => setUserEmail(e.target.value)}
                required
              />
              <Input
                label="Temporary Password"
                type="password"
                value={userPassword}
                onChange={(e) => setUserPassword(e.target.value)}
                placeholder="Min 10 chars, upper+lower+digit"
                required
              />
              <div className="space-y-1.5">
                <label className="block text-sm font-medium">Assigned Role</label>
                <select
                  value={userRoleSlug}
                  onChange={(e) => setUserRoleSlug(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  {roles.map((r) => (
                    <option key={r.id} value={r.slug}>
                      {r.name} ({r.slug})
                    </option>
                  ))}
                </select>
              </div>
              <Button type="submit" className="w-full">
                Create User Account
              </Button>
            </form>
          </Card>

          <Card className="space-y-3 lg:col-span-8">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-bold">School User Directory</h2>
              <Badge tone="neutral">{users.length} total</Badge>
            </div>
            <div className="grid gap-2 sm:grid-cols-3">
              <input
                type="text"
                value={userSearch}
                onChange={(e) => setUserSearch(e.target.value)}
                placeholder="Search user name or email..."
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
              <select
                value={userRoleFilter}
                onChange={(e) => setUserRoleFilter(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              >
                <option value="all">All Roles</option>
                {Array.from(new Set(users.flatMap((u) => u.roles))).map((rSlug) => (
                  <option key={rSlug} value={rSlug}>
                    Role: {rSlug}
                  </option>
                ))}
              </select>
              <select
                value={userStatusFilter}
                onChange={(e) =>
                  setUserStatusFilter(e.target.value as "all" | "active" | "disabled")
                }
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              >
                <option value="all">All Account Statuses</option>
                <option value="active">Active Only</option>
                <option value="disabled">Disabled Only</option>
              </select>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <th className="py-2 pr-3">Name</th>
                    <th className="py-2 pr-3">Email</th>
                    <th className="py-2 pr-3">Role</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {users
                    .filter((u) => {
                      if (userRoleFilter !== "all" && !u.roles.includes(userRoleFilter)) {
                        return false;
                      }
                      if (userStatusFilter === "active" && !u.is_active) return false;
                      if (userStatusFilter === "disabled" && u.is_active) return false;
                      const q = userSearch.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        u.full_name.toLowerCase().includes(q) ||
                        u.email.toLowerCase().includes(q) ||
                        u.roles.some((r) => r.toLowerCase().includes(q))
                      );
                    })
                    .map((u) => (
                    <tr key={u.id}>
                      <td className="py-2 pr-3 font-medium">{u.full_name}</td>
                      <td className="py-2 pr-3 text-xs text-slate-500">{u.email}</td>
                      <td className="py-2 pr-3">
                        <Badge>{u.roles.join(", ")}</Badge>
                      </td>
                      <td className="py-2 pr-3">
                        <Badge
                          className={
                            u.is_active
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-slate-200 text-slate-700"
                          }
                        >
                          {u.is_active ? "Active" : "Disabled"}
                        </Badge>
                      </td>
                      <td className="py-2 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {canManageAdmins &&
                          currentUserId !== u.id &&
                          (u.primary_role === "teacher" ||
                            u.primary_role === "class_teacher" ||
                            u.primary_role === "school_admin" ||
                            u.roles.includes("teacher") ||
                            u.roles.includes("class_teacher") ||
                            u.roles.includes("school_admin")) ? (
                            <Button
                              variant={
                                u.primary_role === "school_admin" ||
                                u.roles.includes("school_admin")
                                  ? "secondary"
                                  : "primary"
                              }
                              size="sm"
                              onClick={() =>
                                handleToggleAdminRole(
                                  u,
                                  !(
                                    u.primary_role === "school_admin" ||
                                    u.roles.includes("school_admin")
                                  ),
                                )
                              }
                            >
                              {u.primary_role === "school_admin" ||
                              u.roles.includes("school_admin")
                                ? "Remove Admin"
                                : "Make Admin"}
                            </Button>
                          ) : null}
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => handleToggleUser(u)}
                            disabled={currentUserId === u.id}
                          >
                            {u.is_active ? "Disable" : "Enable"}
                          </Button>
                          {currentUserId !== u.id ? (
                            <Button
                              variant="danger"
                              size="sm"
                              onClick={() => handleDeleteUser(u)}
                            >
                              Delete
                            </Button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      ) : null}

      {!loading && tab === "roles" ? (
        <div className="grid gap-6 lg:grid-cols-12">
          <Card className="space-y-4 lg:col-span-5">
            <h2 className="text-base font-bold">Create Custom School Role</h2>
            <form onSubmit={handleCreateRole} className="space-y-3">
              <Input
                label="Role Name"
                value={roleName}
                onChange={(e) => setRoleName(e.target.value)}
                placeholder="Attendance Coordinator"
                required
              />
              <Input
                label="Role Slug (lowercase_underscore)"
                value={roleSlug}
                onChange={(e) => setRoleSlug(e.target.value)}
                placeholder="attendance_coordinator"
                required
              />
              <div className="space-y-1.5">
                <label className="block text-sm font-medium">UI Workspace Layout</label>
                <select
                  value={roleWorkspace}
                  onChange={(e) => setRoleWorkspace(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                >
                  <option value="teacher">Teacher Workspace</option>
                  <option value="class_teacher">Class Teacher Workspace</option>
                  <option value="vice_principal">Vice Principal Workspace</option>
                  <option value="exam_controller">Exam Controller Workspace</option>
                  <option value="accountant">Accountant Workspace</option>
                  <option value="hr_manager">HR Manager Workspace</option>
                  <option value="librarian">Librarian Workspace</option>
                  <option value="transport_manager">Transport Manager Workspace</option>
                  <option value="receptionist">Receptionist Workspace</option>
                </select>
              </div>
              <div className="space-y-1.5">
                <p className="text-xs font-semibold uppercase text-slate-500">
                  Permissions ({selectedPerms.length} selected)
                </p>
                <div className="max-h-56 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 p-2.5 text-xs">
                  {permissions
                    .filter((p) => !p.code.startsWith("platform."))
                    .map((p) => (
                      <label key={p.id} className="flex items-start gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedPerms.includes(p.code)}
                          onChange={() => togglePermissionCode(p.code)}
                          className="mt-0.5"
                        />
                        <span>
                          <span className="font-semibold">{p.code}</span>
                          <span className="block text-[11px] text-slate-500">{p.description}</span>
                        </span>
                      </label>
                    ))}
                </div>
              </div>
              <Button type="submit" className="w-full">
                Create Custom Role
              </Button>
            </form>
          </Card>

          <Card className="space-y-3 lg:col-span-7">
            <h2 className="text-base font-bold">Configured School &amp; System Roles</h2>
            <div className="space-y-2.5">
              {roles.map((r) => (
                <div
                  key={r.id}
                  className="rounded-lg border border-slate-200 p-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold">{r.name}</p>
                      <p className="text-xs text-slate-500">
                        Slug: {r.slug} • Workspace: {r.workspace_type}
                      </p>
                    </div>
                    <Badge>{r.is_system ? "System Template" : "Custom School Role"}</Badge>
                  </div>
                  <p className="mt-2 text-xs text-slate-600">
                    {r.permissions.length} permissions granted
                  </p>
                </div>
              ))}
            </div>
          </Card>
        </div>
      ) : null}

      {!loading && tab === "settings" && settings ? (
        <Card className="max-w-xl space-y-4">
          <h2 className="text-base font-bold">School &amp; Comprehensive Attendance Settings</h2>
          <form onSubmit={handleSaveSettings} className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-sm font-medium">Student Attendance Mode</label>
              <select
                value={attendanceMode}
                onChange={(e) =>
                  setAttendanceMode(e.target.value as "daily" | "period" | "both")
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="both">Both Daily Homeroom &amp; Period/Subject-Wise</option>
                <option value="daily">Daily Homeroom Register Only</option>
                <option value="period">Period / Subject-Wise Only</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Currency Code"
                value={currencyCode}
                onChange={(e) => setCurrencyCode(e.target.value)}
                maxLength={3}
              />
              <Input
                label="Timezone"
                value={timezone}
                onChange={(e) => setTimezone(e.target.value)}
              />
            </div>
            <Button type="submit">Save Configuration</Button>
          </form>
        </Card>
      ) : null}

      {!loading && tab === "audit" ? (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold">School Immutable Audit Log</h2>
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={auditSearch}
                onChange={(e) => setAuditSearch(e.target.value)}
                placeholder="Search action, actor email, or resource..."
                className="w-64 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
              <select
                value={auditResourceFilter}
                onChange={(e) => setAuditResourceFilter(e.target.value)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              >
                <option value="all">All Resources</option>
                {Array.from(new Set(auditLogs.map((l) => l.resource_type).filter(Boolean))).map(
                  (rt) => (
                    <option key={rt} value={rt}>
                      {rt}
                    </option>
                  ),
                )}
              </select>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 uppercase text-slate-500">
                  <th className="py-2 pr-3">Action</th>
                  <th className="py-2 pr-3">Actor</th>
                  <th className="py-2 pr-3">Resource</th>
                  <th className="py-2">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditLogs
                  .filter((log) => {
                    if (
                      auditResourceFilter !== "all" &&
                      log.resource_type !== auditResourceFilter
                    ) {
                      return false;
                    }
                    const q = auditSearch.trim().toLowerCase();
                    if (!q) return true;
                    return (
                      log.action.toLowerCase().includes(q) ||
                      (log.actor_email ?? "").toLowerCase().includes(q) ||
                      log.resource_type.toLowerCase().includes(q)
                    );
                  })
                  .map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 pr-3 font-semibold">{log.action}</td>
                    <td className="py-2 pr-3 text-slate-500">{log.actor_email ?? "-"}</td>
                    <td className="py-2 pr-3 text-slate-500">{log.resource_type}</td>
                    <td className="py-2 text-slate-500 tabular-nums">
                      {new Date(log.created_at).toLocaleString()}
                    </td>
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
