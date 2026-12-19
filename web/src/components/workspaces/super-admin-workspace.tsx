"use client";

import React, { useCallback, useEffect, useState } from "react";
import { PlatformBillingPanel } from "@/components/billing/PlatformBillingPanel";
import { Alert, Badge, Button, Card, Input, PageHeader, Select } from "@/components/ui/primitives";
import {
  type AuditLogItem,
  type PlatformSchool,
  createPlatformSchool,
  listAuditLogs,
  listPlatformSchools,
  updatePlatformSchoolStatus,
} from "@/lib/phase2-api";
import {
  getSelectedSchoolId,
  notifySchoolsListChanged,
  setSelectedSchoolId,
} from "@/lib/platform-school-context";

export function SuperAdminWorkspace({
  activeSchoolId,
  onOpenSchool,
}: {
  activeSchoolId?: string | null;
  onOpenSchool?: (schoolId: string) => void;
}) {
  const [schools, setSchools] = useState<PlatformSchool[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const currentSelectedId = activeSchoolId ?? getSelectedSchoolId();

  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [code, setCode] = useState("");
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [adminPassword, setAdminPassword] = useState("");
  const [newPlan, setNewPlan] = useState("growth");
  const [newTrialDays, setNewTrialDays] = useState("14");
  const [creating, setCreating] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [schoolsRes, auditRes] = await Promise.all([
        listPlatformSchools(),
        listAuditLogs(),
      ]);
      setSchools(schoolsRes.items);
      setAuditLogs(auditRes.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load platform data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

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
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to create school.");
    } finally {
      setCreating(false);
    }
  };

  const handleStatusChange = async (
    school: PlatformSchool,
    nextStatus: "active" | "suspended" | "deactivated"
  ) => {
    setError(null);
    setNotice(null);
    try {
      await updatePlatformSchoolStatus(school.id, nextStatus, `Platform action: ${nextStatus}`);
      setNotice(`Updated ${school.name} status to ${nextStatus}.`);
      notifySchoolsListChanged();
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Status update failed.");
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Platform Console — All Schools"
        subtitle="Manage all registered schools, subscriptions, billing, MRR/ARR, provisioning, and global audit logs"
      />
      {error ? <Alert title="Platform operation error">{error}</Alert> : null}
      {notice ? (
        <Alert title="Platform updated" tone="success">
          {notice}
        </Alert>
      ) : null}

      <PlatformBillingPanel />

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="space-y-4 lg:col-span-5">
          <div>
            <h2 className="text-base font-bold">Provision New School Tenant</h2>
            <p className="text-xs text-slate-500">
              Creates isolated tenant, default settings, and optional initial School Admin.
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
              {creating ? "Provisioning tenant..." : "Create School Tenant"}
            </Button>
          </form>
        </Card>

        <Card className="space-y-4 lg:col-span-7">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-bold">Registered School Tenants</h2>
              <p className="text-xs text-slate-500">
                Strict PostgreSQL RLS + composite key isolation across schools.
              </p>
            </div>
            <Badge>{schools.length} schools</Badge>
          </div>

          {loading ? (
            <p className="text-sm text-slate-500">Loading platform directory...</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                    <th className="py-2 pr-3">School</th>
                    <th className="py-2 pr-3">Slug / Code</th>
                    <th className="py-2 pr-3">Users</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Lifecycle</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {schools.map((school) => (
                    <tr key={school.id}>
                      <td className="py-2.5 pr-3 font-medium">
                        <div className="flex flex-wrap items-center gap-2">
                          <span>{school.name}</span>
                          {currentSelectedId === school.id ? (
                            <Badge tone="blue">Selected</Badge>
                          ) : null}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 text-xs text-slate-500">
                        {school.slug} • {school.code}
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">{school.user_count}</td>
                      <td className="py-2.5 pr-3">
                        <Badge
                          className={
                            school.status === "active"
                              ? "bg-emerald-100 text-emerald-800"
                              : "bg-rose-100 text-rose-800"
                          }
                        >
                          {school.status}
                        </Badge>
                      </td>
                      <td className="py-2.5 text-right space-x-1 whitespace-nowrap">
                        <Button
                          variant="primary"
                          className="px-2.5 py-1 text-xs"
                          onClick={() => {
                            setSelectedSchoolId(school.id);
                            onOpenSchool?.(school.id);
                          }}
                        >
                          Open School
                        </Button>
                        {school.status !== "active" ? (
                          <Button
                            variant="secondary"
                            className="px-2.5 py-1 text-xs"
                            onClick={() => handleStatusChange(school, "active")}
                          >
                            Activate
                          </Button>
                        ) : (
                          <Button
                            variant="secondary"
                            className="px-2.5 py-1 text-xs"
                            onClick={() => handleStatusChange(school, "suspended")}
                          >
                            Suspend
                          </Button>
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

      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">Immutable Platform Audit Trail</h2>
          <Badge>{auditLogs.length} recent events</Badge>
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
              {auditLogs.map((log) => (
                <tr key={log.id}>
                  <td className="py-2 pr-3 font-semibold">{log.action}</td>
                  <td className="py-2 pr-3 text-slate-500">
                    {log.actor_email ?? "system"} ({log.actor_role ?? "-"})
                  </td>
                  <td className="py-2 pr-3 text-slate-500">
                    {log.resource_type} {log.resource_id ? `#${log.resource_id.slice(0, 8)}` : ""}
                  </td>
                  <td className="py-2 text-slate-500 tabular-nums">
                    {new Date(log.created_at).toLocaleString()}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
