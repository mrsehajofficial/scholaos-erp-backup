"use client";

import { Eye, Save } from "lucide-react";
import React, { useEffect, useState } from "react";
import { Alert, Button, Card } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";
import { ROLE_WORKSPACE_REGISTRY } from "@/lib/roles";

type VisibilityMap = Record<string, { hidden_tabs: string[] }>;

const CONFIGURABLE_ROLES = [
  "teacher",
  "class_teacher",
  "receptionist",
  "printing_staff",
  "accountant",
  "exam_controller",
  "vice_principal",
  "principal",
  "school_admin",
  "student",
  "parent",
] as const;

export function RoleVisibilitySettingsCard() {
  const [selectedRole, setSelectedRole] = useState<string>("teacher");
  const [visibility, setVisibility] = useState<VisibilityMap>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ visibility: VisibilityMap }>("/register/role-nav-visibility")
      .then((res) => setVisibility(res.visibility ?? {}))
      .catch(() => setVisibility({}))
      .finally(() => setLoading(false));
  }, []);

  const roleCfg = ROLE_WORKSPACE_REGISTRY[selectedRole];
  const hiddenSet = new Set(visibility[selectedRole]?.hidden_tabs ?? []);

  const toggleTab = (tabId: string) => {
    if (selectedRole === "school_admin" && (tabId === "settings" || tabId === "profile")) return;
    setVisibility((prev) => {
      const cur = new Set(prev[selectedRole]?.hidden_tabs ?? []);
      if (cur.has(tabId)) cur.delete(tabId);
      else cur.add(tabId);
      return { ...prev, [selectedRole]: { hidden_tabs: Array.from(cur) } };
    });
    setNotice(null);
  };

  async function handleSave() {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ visibility: VisibilityMap }>(
        "/register/role-nav-visibility",
        {
          method: "PUT",
          body: JSON.stringify({ visibility }),
        },
      );
      setVisibility(res.visibility ?? {});
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("scholaos-role-visibility-updated"));
      }
      setNotice("Role menu visibility saved! Users will see the updated sidebar immediately.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save visibility settings.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
            <Eye className="h-4 w-4 text-blue-600" />
            Role Menu Visibility (Show / Hide Tabs per Role)
          </h3>
          <p className="text-xs text-slate-500">
            Choose exactly which sidebar sections and tools each role can see.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={selectedRole}
            onChange={(e) => {
              setSelectedRole(e.target.value);
              setNotice(null);
            }}
            className="h-9 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-900"
          >
            {CONFIGURABLE_ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_WORKSPACE_REGISTRY[r]?.displayName ?? r}
              </option>
            ))}
          </select>
          <Button type="button" size="sm" disabled={saving || loading} onClick={() => void handleSave()}>
            <Save className="h-3.5 w-3.5" />
            {saving ? "Saving..." : "Save Visibility"}
          </Button>
        </div>
      </div>

      {error ? <Alert title="Role Visibility">{error}</Alert> : null}
      {notice ? (
        <Alert title="Role Visibility" tone="success">
          {notice}
        </Alert>
      ) : null}

      {loading ? (
        <p className="text-xs text-slate-500">Loading role settings...</p>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
          {(roleCfg?.navItems ?? []).map((item) => {
            const isHidden = hiddenSet.has(item.id);
            const isLocked =
              selectedRole === "school_admin" && (item.id === "settings" || item.id === "profile");
            return (
              <label
                key={item.id}
                className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs transition ${
                  isHidden
                    ? "border-slate-200 bg-slate-50 text-slate-400"
                    : "border-emerald-200 bg-emerald-50/40 text-slate-900"
                } ${isLocked ? "cursor-not-allowed opacity-70" : ""}`}
              >
                <span className="truncate font-semibold">{item.label}</span>
                <input
                  type="checkbox"
                  checked={!isHidden}
                  disabled={isLocked}
                  onChange={() => toggleTab(item.id)}
                  className="h-4 w-4 accent-blue-600"
                />
              </label>
            );
          })}
        </div>
      )}
    </Card>
  );
}
