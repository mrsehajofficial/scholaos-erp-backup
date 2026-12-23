"use client";

import { CheckCircle2, Clock, RefreshCw, Save } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card, Input } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";

export interface ReminderCycleItem {
  key: string;
  label: string;
  frequency: string;
  unit: string;
  description: string;
  enabled: boolean;
}

interface ReminderCyclesResponse {
  cycles: ReminderCycleItem[];
  updated_at?: string | null;
  updated_by?: string | null;
}

export function UpdateCyclesPanel({ canManage }: { canManage: boolean }) {
  const [cycles, setCycles] = useState<ReminderCycleItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<ReminderCyclesResponse>("/school/reminder-cycles");
      setCycles(res.cycles);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load reminder cycles.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  function updateField(idx: number, field: keyof ReminderCycleItem, value: string | boolean) {
    setCycles((prev) =>
      prev.map((c, i) => (i === idx ? { ...c, [field]: value } : c)),
    );
  }

  async function handleSave() {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<ReminderCyclesResponse>("/school/reminder-cycles", {
        method: "PUT",
        body: JSON.stringify({ cycles }),
      });
      setCycles(res.cycles);
      setNotice("Reminder & update cycles saved successfully.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save reminder cycles.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Clock className="h-4 w-4 text-indigo-600" />
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Reminder &amp; Update Cycles
            </h3>
            <p className="text-xs text-slate-500">
              Standard school update cycles (automatically paused on Holidays &amp; Staff-Only days marked in the calendar above).
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
          {canManage ? (
            <Button size="sm" onClick={() => void handleSave()} disabled={saving || loading}>
              <Save className="mr-1 h-3.5 w-3.5" />
              {saving ? "Saving..." : "Save Cycles"}
            </Button>
          ) : null}
        </div>
      </div>

      {error ? <Alert title="Cycles Error">{error}</Alert> : null}
      {notice ? (
        <div className="mb-3 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      ) : null}

      {loading ? (
        <div className="p-6 text-center text-xs text-slate-500">Loading reminder cycles...</div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {cycles.map((c, idx) => (
            <div
              key={c.key}
              className={`rounded-xl border p-3.5 transition ${
                c.enabled
                  ? "border-slate-200 bg-white"
                  : "border-slate-200/70 bg-slate-50 opacity-65"
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="font-semibold text-sm text-slate-900">{c.label}</div>
                <Badge tone={c.enabled ? "blue" : "neutral"}>
                  {c.frequency}
                </Badge>
              </div>
              <div className="mt-1 text-[11px] text-slate-500">{c.description}</div>

              {canManage ? (
                <div className="mt-3 space-y-2 border-t border-slate-100 pt-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[10px] font-medium text-slate-500">
                        Frequency
                      </label>
                      <Input
                        value={c.frequency}
                        onChange={(e) => updateField(idx, "frequency", e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="block text-[10px] font-medium text-slate-500">
                        Schedule
                      </label>
                      <Input
                        value={c.unit}
                        onChange={(e) => updateField(idx, "unit", e.target.value)}
                      />
                    </div>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-700">
                    <input
                      type="checkbox"
                      checked={c.enabled}
                      onChange={(e) => updateField(idx, "enabled", e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>Active reminder cycle</span>
                  </label>
                </div>
              ) : (
                <div className="mt-2 text-[11px] font-medium text-slate-600">
                  Cycle: {c.frequency} ({c.unit})
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}
