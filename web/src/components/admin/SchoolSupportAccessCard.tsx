"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card, Input, Select } from "@/components/ui/primitives";
import {
  type SupportAccessGrantItem,
  type SupportAccessScopeItem,
  approveSupportRequestAsSchoolAdmin,
  getMySchoolSupportAccess,
  grantSupportAccessAsSchoolAdmin,
  rejectSupportRequestAsSchoolAdmin,
  revokeSupportGrantAsSchoolAdmin,
} from "@/lib/support-access-api";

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

export function SchoolSupportAccessCard() {
  const [catalog, setCatalog] = useState<SupportAccessScopeItem[]>([]);
  const [grants, setGrants] = useState<SupportAccessGrantItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [selectedScopes, setSelectedScopes] = useState<string[]>([]);
  const [durationHours, setDurationHours] = useState("24");
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getMySchoolSupportAccess();
      setCatalog(res.scopes_catalog);
      setGrants(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load support access permissions.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const groupedScopes = useMemo(() => {
    const map = new Map<string, SupportAccessScopeItem[]>();
    for (const s of catalog) {
      const arr = map.get(s.category) ?? [];
      arr.push(s);
      map.set(s.category, arr);
    }
    return Array.from(map.entries());
  }, [catalog]);

  const toggleScope = (key: string) => {
    setSelectedScopes((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
    );
  };

  const handleGrant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedScopes.length === 0) {
      setError("Select at least one permission scope to grant.");
      return;
    }
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      await grantSupportAccessAsSchoolAdmin({
        scopes: selectedScopes,
        duration_hours: Number(durationHours) || 24,
        reason: reason.trim(),
      });
      setNotice("Temporary support access granted. You can revoke it anytime.");
      setSelectedScopes([]);
      setReason("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to grant support access.");
    } finally {
      setSaving(false);
    }
  };

  const handleApprove = async (g: SupportAccessGrantItem) => {
    setError(null);
    setNotice(null);
    try {
      await approveSupportRequestAsSchoolAdmin(g.id, {
        scopes: g.scopes,
        duration_hours: g.duration_hours,
        admin_note: "Approved by School Admin",
      });
      setNotice("Approved platform support access request.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to approve request.");
    }
  };

  const handleReject = async (g: SupportAccessGrantItem) => {
    setError(null);
    setNotice(null);
    try {
      await rejectSupportRequestAsSchoolAdmin(g.id, "Declined by School Admin");
      setNotice("Declined platform support access request.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to decline request.");
    }
  };

  const handleRevoke = async (g: SupportAccessGrantItem) => {
    setError(null);
    setNotice(null);
    try {
      await revokeSupportGrantAsSchoolAdmin(g.id, "Revoked by School Admin");
      setNotice("Support access revoked immediately.");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke access.");
    }
  };

  const pending = grants.filter((g) => g.status === "pending");
  const active = grants.filter((g) => g.status === "active");
  const history = grants.filter((g) => g.status !== "pending" && g.status !== "active");

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-bold text-slate-900">
            Platform Support Access &amp; Data Privacy
          </h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Platform Super Admin cannot view your students, fees, staff, or confidential records
            unless you explicitly grant temporary permission here.
          </p>
        </div>
        <Badge tone={active.length > 0 ? "amber" : "green"}>
          {active.length > 0 ? `${active.length} active grant(s)` : "All Data Private"}
        </Badge>
      </div>

      {error ? <Alert title="Support access error">{error}</Alert> : null}
      {notice ? (
        <Alert title="Permissions updated" tone="success">
          {notice}
        </Alert>
      ) : null}

      {loading ? (
        <p className="text-xs text-slate-500">Loading support access permissions...</p>
      ) : (
        <>
          {pending.length > 0 ? (
            <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/70 p-3">
              <p className="text-xs font-bold text-amber-950">
                Pending Requests ({pending.length})
              </p>
              {pending.map((g) => (
                <div
                  key={g.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-white p-3"
                >
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-slate-900">
                      Requested by {g.requested_by_email ?? "Platform Support"} •{" "}
                      {g.duration_hours}h
                    </p>
                    <div className="flex flex-wrap gap-1">
                      {g.scopes.map((s) => (
                        <Badge key={s} tone="amber">
                          {s}
                        </Badge>
                      ))}
                    </div>
                    {g.reason ? (
                      <p className="text-[11px] text-slate-600">Reason: {g.reason}</p>
                    ) : null}
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => void handleApprove(g)}>
                      Approve
                    </Button>
                    <Button variant="secondary" size="sm" onClick={() => void handleReject(g)}>
                      Decline
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {active.length > 0 ? (
            <div className="space-y-2 rounded-lg border border-blue-200 bg-blue-50/60 p-3">
              <p className="text-xs font-bold text-blue-950">Active Grants ({active.length})</p>
              {active.map((g) => (
                <div
                  key={g.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-blue-200 bg-white p-3"
                >
                  <div className="space-y-1">
                    <p className="text-xs font-semibold text-slate-900">
                      Expires {formatDateTime(g.expires_at)}
                    </p>
                    <div className="flex flex-wrap gap-1">
                      {g.scopes.map((s) => (
                        <Badge key={s} tone="blue">
                          {s}
                        </Badge>
                      ))}
                    </div>
                    {g.reason ? (
                      <p className="text-[11px] text-slate-600">{g.reason}</p>
                    ) : null}
                  </div>
                  <Button variant="secondary" size="sm" onClick={() => void handleRevoke(g)}>
                    Revoke Immediately
                  </Button>
                </div>
              ))}
            </div>
          ) : null}

          <form onSubmit={handleGrant} className="space-y-3 border-t border-slate-200 pt-3">
            <p className="text-xs font-bold text-slate-800">Grant Temporary Support Access</p>
            <div className="grid gap-3 md:grid-cols-2">
              <Select
                label="Duration"
                value={durationHours}
                onChange={(e) => setDurationHours(e.target.value)}
              >
                <option value="1">1 hour</option>
                <option value="6">6 hours</option>
                <option value="24">24 hours</option>
                <option value="72">3 days</option>
                <option value="168">7 days</option>
              </Select>
              <Input
                label="Purpose / Note"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="e.g. Allow adding new session students"
              />
            </div>

            <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
              {groupedScopes.map(([category, items]) => (
                <div key={category} className="rounded-lg border border-slate-200 bg-slate-50/60 p-2.5">
                  <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                    {category}
                  </p>
                  <div className="space-y-1.5">
                    {items.map((scope) => (
                      <label
                        key={scope.key}
                        className="flex cursor-pointer items-start gap-2 text-xs"
                      >
                        <input
                          type="checkbox"
                          checked={selectedScopes.includes(scope.key)}
                          onChange={() => toggleScope(scope.key)}
                          className="mt-0.5 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                        />
                        <span>
                          <span className="block font-medium text-slate-800">{scope.label}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <Button type="submit" size="sm" disabled={saving}>
              {saving ? "Granting..." : "Grant Temporary Access"}
            </Button>
          </form>

          {history.length > 0 ? (
            <div className="border-t border-slate-200 pt-3">
              <p className="mb-2 text-xs font-bold text-slate-700">Recent Access History</p>
              <div className="space-y-1 text-xs text-slate-600">
                {history.slice(0, 8).map((g) => (
                  <div key={g.id} className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {g.scopes.join(", ")} —{" "}
                      <Badge tone={g.status === "rejected" ? "red" : "neutral"}>{g.status}</Badge>
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {formatDateTime(g.created_at)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
        </>
      )}
    </Card>
  );
}
