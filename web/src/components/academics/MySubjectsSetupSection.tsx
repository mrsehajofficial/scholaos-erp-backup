"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card, Input, PageHeader } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";

interface MySectionOpt {
  id: string;
  label: string;
  class_name: string;
  name: string;
  is_my_incharge: boolean;
}

interface MySubjectOpt {
  id: string;
  name: string;
  code: string;
}

interface MyAllocRow {
  id: string;
  section_id: string;
  section_label: string;
  subject_id: string;
  subject_name: string;
  weekly_periods: number;
}

interface MyAllocResp {
  teacher_id: string;
  current_session_id: string | null;
  current_session_name: string;
  incharge_section_ids: string[];
  sections: MySectionOpt[];
  subjects: MySubjectOpt[];
  allocations: MyAllocRow[];
}

export function MySubjectsSetupSection() {
  const [data, setData] = useState<MyAllocResp | null>(null);
  const [inchargeId, setInchargeId] = useState("");
  const [selSectionId, setSelSectionId] = useState("");
  const [selSubjectId, setSelSubjectId] = useState("");
  const [weeklyPeriods, setWeeklyPeriods] = useState(5);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const resp = await apiRequest<MyAllocResp>("/academics/my-allocations");
      setData(resp);
      setInchargeId(resp.incharge_section_ids[0] ?? "");
      setSelSectionId((prev) => prev || resp.sections[0]?.id || "");
      setSelSubjectId((prev) => prev || resp.subjects[0]?.id || "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load your subjects.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function handleSaveIncharge() {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest("/academics/my-incharge-section", {
        method: "PUT",
        body: JSON.stringify({ section_id: inchargeId || null }),
      });
      setNotice(
        inchargeId
          ? "Class Incharge section updated! Students of this class now appear in My Students."
          : "Class Incharge section cleared.",
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update Class Incharge.");
    } finally {
      setSaving(false);
    }
  }

  async function handleAddAllocation(e: React.FormEvent) {
    e.preventDefault();
    if (!selSectionId || !selSubjectId) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest("/academics/my-allocations", {
        method: "POST",
        body: JSON.stringify({
          section_id: selSectionId,
          subject_id: selSubjectId,
          weekly_periods: weeklyPeriods,
        }),
      });
      setNotice("Subject added! It now appears in your Homework, Syllabus, and Marks pages.");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add subject.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteAllocation(row: MyAllocRow) {
    if (!window.confirm(`Remove "${row.section_label} — ${row.subject_name}" from your subjects?`)) {
      return;
    }
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/academics/my-allocations/${row.id}`, { method: "DELETE" });
      setNotice("Subject removed from your list.");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove subject.");
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="My Subjects & Classes"
        subtitle="Select your Class Incharge section and every Class & Subject you teach. Changes sync immediately to Homework, Syllabus, My Students, and Marks."
      />

      {error ? (
        <Alert title="Action Failed" tone="error">
          {error}
        </Alert>
      ) : null}
      {notice ? (
        <Alert title="Saved" tone="success">
          {notice}
        </Alert>
      ) : null}

      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-slate-900">1. My Class Incharge Section</h3>
          {data?.current_session_name ? <Badge>{data.current_session_name}</Badge> : null}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[240px] flex-1">
            <label className="mb-1 block text-xs font-semibold text-slate-600">
              Class &amp; Section (if you are Class Teacher)
            </label>
            <select
              value={inchargeId}
              onChange={(e) => setInchargeId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">None (Not a Class Incharge)</option>
              {(data?.sections ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          <Button type="button" onClick={() => void handleSaveIncharge()} disabled={saving || loading}>
            Save Class Incharge
          </Button>
        </div>
      </Card>

      <Card className="space-y-4">
        <h3 className="text-sm font-bold text-slate-900">2. Add Class &amp; Subject I Teach</h3>
        <form onSubmit={(e) => void handleAddAllocation(e)} className="grid gap-3 md:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">
              Class &amp; Section *
            </label>
            <select
              value={selSectionId}
              onChange={(e) => setSelSectionId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              required
            >
              {(data?.sections ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-600">Subject *</label>
            <select
              value={selSubjectId}
              onChange={(e) => setSelSubjectId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              required
            >
              {(data?.subjects ?? []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.code})
                </option>
              ))}
            </select>
          </div>
          <Input
            label="Weekly Periods"
            type="number"
            min={1}
            max={60}
            value={weeklyPeriods}
            onChange={(e) => setWeeklyPeriods(Number(e.target.value) || 5)}
          />
          <div className="flex items-end">
            <Button type="submit" className="w-full" disabled={saving || loading}>
              {saving ? "Adding..." : "+ Add Subject"}
            </Button>
          </div>
        </form>

        <div className="border-t border-slate-100 pt-3">
          <div className="mb-2 flex items-center justify-between">
            <h4 className="text-xs font-bold uppercase tracking-wide text-slate-600">
              My Assigned Classes &amp; Subjects ({data?.allocations.length ?? 0})
            </h4>
          </div>
          {loading ? (
            <p className="text-xs text-slate-500">Loading your subjects...</p>
          ) : (data?.allocations.length ?? 0) === 0 ? (
            <p className="rounded-lg border border-dashed border-slate-300 p-4 text-center text-xs text-slate-500">
              No subjects added yet. Use the form above to pick every class &amp; subject you teach.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 uppercase text-slate-500">
                    <th className="py-2 pr-3">Class &amp; Section</th>
                    <th className="py-2 pr-3">Subject</th>
                    <th className="py-2 pr-3">Weekly Periods</th>
                    <th className="py-2 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(data?.allocations ?? []).map((row) => (
                    <tr key={row.id}>
                      <td className="py-2 pr-3 font-semibold">{row.section_label}</td>
                      <td className="py-2 pr-3">{row.subject_name}</td>
                      <td className="py-2 pr-3 tabular-nums">{row.weekly_periods}</td>
                      <td className="py-2 text-right">
                        <button
                          type="button"
                          onClick={() => void handleDeleteAllocation(row)}
                          className="cursor-pointer rounded px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
