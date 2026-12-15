"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";

interface MigrationJobItem {
  id: string;
  source_system: string;
  source_format: string;
  entity_type: string;
  status: string;
  summary: Record<string, number>;
  reconciliation?: Record<string, unknown> | null;
  created_at?: string;
}

interface StagingRowItem {
  id: string;
  row_index: number;
  legacy_id: string | null;
  validation_status: string;
  errors: string[];
  mapped_payload: Record<string, unknown>;
}

export function AdminMigrationPanel() {
  const [jobs, setJobs] = useState<MigrationJobItem[]>([]);
  const [selectedJob, setSelectedJob] = useState<MigrationJobItem | null>(null);
  const [previewRows, setPreviewRows] = useState<StagingRowItem[]>([]);
  const [sourceSystem, setSourceSystem] = useState("cis.gurukulerp.in");
  const [sourceFormat, setSourceFormat] = useState<"csv" | "xlsx" | "json" | "sql">("csv");
  const [entityType, setEntityType] = useState<"students" | "staff" | "classes" | "fee_payments">(
    "students",
  );
  const [content, setContent] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadJobs = useCallback(async () => {
    try {
      const list = await apiRequest<MigrationJobItem[]>("/migrations/jobs");
      setJobs(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load migration jobs.");
    }
  }, []);

  useEffect(() => {
    void loadJobs();
  }, [loadJobs]);

  const loadPreview = async (jobId: string) => {
    setError(null);
    try {
      const res = await apiRequest<{ job: MigrationJobItem; rows: StagingRowItem[] }>(
        `/migrations/jobs/${jobId}/preview`,
      );
      setSelectedJob(res.job);
      setPreviewRows(res.rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load job preview.");
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const ext = file.name.split(".").pop()?.toLowerCase();
    if (ext === "xlsx") {
      setSourceFormat("xlsx");
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === "string" ? reader.result : "";
        const b64 = result.includes(",") ? result.split(",")[1] : result;
        setContent(b64);
      };
      reader.readAsDataURL(file);
    } else {
      if (ext === "json" || ext === "sql" || ext === "csv") {
        setSourceFormat(ext);
      }
      const reader = new FileReader();
      reader.onload = () => {
        setContent(typeof reader.result === "string" ? reader.result : "");
      };
      reader.readAsText(file);
    }
  };

  const handleStage = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<MigrationJobItem>("/migrations/stage", {
        method: "POST",
        body: JSON.stringify({
          source_system: sourceSystem,
          source_format: sourceFormat,
          entity_type: entityType,
          content,
        }),
      });
      setMessage(`Staged migration job ${res.id.slice(0, 8)} for preview.`);
      await loadJobs();
      await loadPreview(res.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Staging failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleCommit = async (jobId: string) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{ id: string; status: string; summary: Record<string, number> }>(
        `/migrations/jobs/${jobId}/commit`,
        { method: "POST" },
      );
      setMessage(
        `Committed job ${res.id.slice(0, 8)} (${res.summary.imported ?? 0} records imported).`,
      );
      await loadJobs();
      await loadPreview(jobId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Commit failed.");
    } finally {
      setBusy(false);
    }
  };

  const handleRollback = async (jobId: string) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await apiRequest<{ id: string; status: string }>(
        `/migrations/jobs/${jobId}/rollback`,
        { method: "POST" },
      );
      setMessage(`Rolled back job ${res.id.slice(0, 8)}.`);
      await loadJobs();
      await loadPreview(jobId);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Rollback failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {error ? <Alert title="Migration error">{error}</Alert> : null}
      {message ? (
        <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
          {message}
        </div>
      ) : null}

      <Card className="space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            Legacy Data Migration Engine
          </h3>
          <p className="text-xs text-slate-500">
            Stage authorized CSV, XLSX, JSON, or SQL exports from Gurukul 2.0, preview duplicates &
            reconciliation totals, then commit or safely roll back.
          </p>
        </div>

        <form onSubmit={handleStage} className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-4">
            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-700">Source System</span>
              <input
                type="text"
                value={sourceSystem}
                onChange={(e) => setSourceSystem(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              />
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-700">Entity Type</span>
              <select
                value={entityType}
                onChange={(e) =>
                  setEntityType(
                    e.target.value as "students" | "staff" | "classes" | "fee_payments",
                  )
                }
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="students">Students</option>
                <option value="staff">Staff / Teachers</option>
                <option value="classes">Classes & Sections</option>
                <option value="fee_payments">Fee Payments</option>
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-700">Export Format</span>
              <select
                value={sourceFormat}
                onChange={(e) =>
                  setSourceFormat(e.target.value as "csv" | "xlsx" | "json" | "sql")
                }
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
              >
                <option value="csv">CSV</option>
                <option value="xlsx">XLSX (Excel)</option>
                <option value="json">JSON</option>
                <option value="sql">SQL INSERT Dump</option>
              </select>
            </label>
            <label className="space-y-1 text-xs">
              <span className="font-medium text-slate-700">Load File</span>
              <input
                type="file"
                accept=".csv,.xlsx,.json,.sql"
                onChange={handleFileChange}
                className="w-full text-xs text-slate-600"
              />
            </label>
          </div>

          <textarea
            rows={4}
            placeholder="Paste CSV, JSON, SQL dump, or upload a file above..."
            value={content}
            onChange={(e) => setContent(e.target.value)}
            className="w-full rounded-md border border-slate-300 bg-white p-2.5 font-mono text-xs"
          />

          <div className="flex items-center justify-end gap-2">
            <Button type="submit" disabled={busy || content.trim().length < 2}>
              {busy ? "Staging..." : "Stage & Preview"}
            </Button>
          </div>
        </form>
      </Card>

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="space-y-3">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Migration Jobs ({jobs.length})
          </h4>
          {jobs.length === 0 ? (
            <p className="text-xs text-slate-500">No migration jobs staged yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {jobs.map((j) => (
                <li key={j.id} className="py-2">
                  <button
                    type="button"
                    onClick={() => loadPreview(j.id)}
                    className="flex w-full items-center justify-between text-left hover:text-blue-600"
                  >
                    <div>
                      <p className="font-medium capitalize">
                        {j.entity_type} ({j.source_format.toUpperCase()})
                      </p>
                      <p className="text-slate-500">
                        Total: {j.summary?.total ?? 0} | Ready: {j.summary?.ready ?? 0}
                      </p>
                    </div>
                    <Badge tone={j.status === "completed" ? "green" : "neutral"}>{j.status}</Badge>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="space-y-3 lg:col-span-2">
          {!selectedJob ? (
            <p className="text-xs text-slate-500">
              Select a staged migration job to inspect row-level validation, duplicates, and
              reconciliation before committing.
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold capitalize">
                    Job {selectedJob.id.slice(0, 8)} — {selectedJob.entity_type}
                  </h4>
                  <p className="text-xs text-slate-500">
                    Ready: {selectedJob.summary?.ready ?? 0} | Duplicates:{" "}
                    {selectedJob.summary?.duplicate ?? 0} | Invalid:{" "}
                    {selectedJob.summary?.invalid ?? 0} | Review:{" "}
                    {selectedJob.summary?.manual_review ?? 0}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {selectedJob.status === "preview_ready" || selectedJob.status === "staged" ? (
                    <Button
                      onClick={() => handleCommit(selectedJob.id)}
                      disabled={busy || (selectedJob.summary?.ready ?? 0) === 0}
                    >
                      Commit Valid Rows
                    </Button>
                  ) : null}
                  {selectedJob.status === "completed" ? (
                    <Button
                      variant="secondary"
                      onClick={() => handleRollback(selectedJob.id)}
                      disabled={busy}
                    >
                      Rollback Import
                    </Button>
                  ) : null}
                </div>
              </div>

              {selectedJob.reconciliation &&
              Object.keys(selectedJob.reconciliation).length > 0 ? (
                <div className="rounded border border-slate-200 bg-slate-50 p-2.5 text-xs">
                  <span className="font-semibold">Financial Reconciliation: </span>
                  <span className="font-mono">{JSON.stringify(selectedJob.reconciliation)}</span>
                </div>
              ) : null}

              <div className="max-h-72 overflow-auto rounded border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-2.5 py-2">#</th>
                      <th className="px-2.5 py-2">Legacy ID</th>
                      <th className="px-2.5 py-2">Status</th>
                      <th className="px-2.5 py-2">Mapped Preview</th>
                      <th className="px-2.5 py-2">Notes</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {previewRows.map((r) => (
                      <tr key={r.id}>
                        <td className="px-2.5 py-1.5 tabular-nums">{r.row_index}</td>
                        <td className="px-2.5 py-1.5 font-mono text-[11px]">
                          {r.legacy_id ?? "—"}
                        </td>
                        <td className="px-2.5 py-1.5">
                          <Badge
                            tone={
                              r.validation_status === "ready"
                                ? "green"
                                : r.validation_status === "invalid"
                                  ? "red"
                                  : "amber"
                            }
                          >
                            {r.validation_status}
                          </Badge>
                        </td>
                        <td className="px-2.5 py-1.5 font-mono text-[11px] text-slate-600">
                          {JSON.stringify(r.mapped_payload).slice(0, 90)}
                        </td>
                        <td className="px-2.5 py-1.5 text-rose-600">
                          {r.errors.join("; ") || "OK"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
