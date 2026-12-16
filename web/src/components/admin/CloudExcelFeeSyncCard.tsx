"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card, Input, Select, StatCard } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";

interface DetectedSheetInfo {
  sheet: string;
  is_master_sheet?: boolean;
  headers: string[];
  mapped_roles: string[];
  rows_parsed: number;
}

interface PreviewRow {
  admission_no: string;
  student_name: string;
  class_section: string;
  gross_amount?: string;
  concession_amount?: string;
  misc_amount?: string;
  net_amount: string;
  paid_amount: string;
  balance: string;
  payment_mode?: string;
  action: "create" | "update" | "unchanged";
}

interface UnmatchedRow {
  sheet: string;
  admission_no: string;
  student_name: string;
  father_name: string;
  class_name: string;
  net_amount: string;
  paid_amount: string;
  balance: string;
}

interface SyncSummary {
  sha256?: string;
  source?: string;
  dry_run?: boolean;
  synced_at?: string;
  detected_sheets?: DetectedSheetInfo[];
  total_excel_rows?: number;
  matched_students?: number;
  created_count?: number;
  updated_count?: number;
  unchanged_count?: number;
  unmatched_count?: number;
  unmatched_rows?: UnmatchedRow[];
  preview_rows?: PreviewRow[];
  totals?: {
    net_amount: string;
    paid_amount: string;
    balance: string;
  };
}

interface ExcelSyncConfig {
  enabled: boolean;
  source_url: string;
  poll_interval_minutes: number;
  last_sha256: string | null;
  last_checked_at: string | null;
  last_synced_at: string | null;
  last_status: string | null;
  last_error: string | null;
  last_summary: SyncSummary | null;
}

function inr(v: string | number | undefined) {
  return `₹${Number(v || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

export function CloudExcelFeeSyncCard({ onSynced }: { onSynced?: () => void }) {
  const [config, setConfig] = useState<ExcelSyncConfig | null>(null);
  const [sourceUrl, setSourceUrl] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [intervalMin, setIntervalMin] = useState("5");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [latestRun, setLatestRun] = useState<SyncSummary | null>(null);

  const loadConfig = useCallback(async () => {
    try {
      const res = await apiRequest<ExcelSyncConfig>("/finance/excel-sync/config");
      setConfig(res);
      setSourceUrl(res.source_url || "");
      setEnabled(Boolean(res.enabled));
      setIntervalMin(String(res.poll_interval_minutes || 5));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load Excel auto-sync settings.");
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  async function saveConfig() {
    setBusy("save");
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<ExcelSyncConfig>("/finance/excel-sync/config", {
        method: "PUT",
        body: JSON.stringify({
          enabled,
          source_url: sourceUrl.trim(),
          poll_interval_minutes: Number(intervalMin) || 5,
        }),
      });
      setConfig(res);
      setNotice(
        res.enabled
          ? `Cloud Auto-Sync enabled (polling every ${res.poll_interval_minutes} min).`
          : "Cloud Auto-Sync configuration saved.",
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save sync configuration.");
    } finally {
      setBusy(null);
    }
  }

  async function runCloudSync(dryRun: boolean) {
    setBusy(dryRun ? "preview" : "sync");
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<SyncSummary>("/finance/excel-sync/run", {
        method: "POST",
        body: JSON.stringify({
          source_url: sourceUrl.trim() || undefined,
          dry_run: dryRun,
          force: true,
        }),
      });
      setLatestRun(res);
      if (dryRun) {
        setNotice(
          `Preview complete: matched ${res.matched_students ?? 0} student(s) (${res.updated_count ?? 0} to update, ${res.created_count ?? 0} new, ${res.unchanged_count ?? 0} unchanged).`,
        );
      } else {
        setNotice(
          `Synced ${res.matched_students ?? 0} student(s): ${res.updated_count ?? 0} updated, ${res.created_count ?? 0} created.`,
        );
        await loadConfig();
        onSynced?.();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Cloud Excel sync failed.");
    } finally {
      setBusy(null);
    }
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>, dryRun: boolean) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(dryRun ? "upload_preview" : "upload_sync");
    setError(null);
    setNotice(null);
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let binary = "";
      for (let i = 0; i < bytes.length; i += 8192) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
      }
      const b64 = btoa(binary);
      const res = await apiRequest<SyncSummary>("/finance/excel-sync/upload", {
        method: "POST",
        body: JSON.stringify({
          filename: file.name,
          content_base64: b64,
          dry_run: dryRun,
        }),
      });
      setLatestRun(res);
      if (dryRun) {
        setNotice(
          `File preview (${file.name}): matched ${res.matched_students ?? 0} student(s), ${res.updated_count ?? 0} to update, ${res.unmatched_count ?? 0} unmatched.`,
        );
      } else {
        setNotice(
          `Imported ${file.name}: ${res.updated_count ?? 0} updated, ${res.created_count ?? 0} created.`,
        );
        await loadConfig();
        onSynced?.();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to process uploaded Excel file.");
    } finally {
      setBusy(null);
    }
  }

  const displaySummary = latestRun ?? config?.last_summary ?? null;

  return (
    <div className="space-y-4">
      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Google Drive / OneDrive Fee Excel Auto-Sync
            </h3>
            <p className="text-xs text-slate-500">
              Keep the school&apos;s master Fee Excel inside a Google Drive Desktop or OneDrive folder on
              the office PC. Every time staff hit Save, ScholaOS detects the change, sorts the
              records, and updates student ledgers &amp; balances automatically.
            </p>
          </div>
          <Badge tone={config?.enabled ? "green" : "neutral"}>
            {config?.enabled
              ? `Auto-Sync ON (every ${config.poll_interval_minutes}m)`
              : "Auto-Sync Paused"}
          </Badge>
        </div>

        {error ? <Alert title="Excel Sync Error">{error}</Alert> : null}
        {config?.last_error ? (
          <Alert title="Last Background Poll Error">{config.last_error}</Alert>
        ) : null}
        {notice ? (
          <Alert title="Excel Auto-Sync" tone="success">
            {notice}
          </Alert>
        ) : null}

        <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
          <p className="font-semibold text-slate-900">One-Time Setup on School PC:</p>
          <ol className="mt-1 list-inside list-decimal space-y-0.5">
            <li>
              Place the school&apos;s offline Fee <code>.xlsx</code> file inside their{" "}
              <strong>Google Drive Desktop</strong> or <strong>OneDrive</strong> folder.
            </li>
            <li>
              Right-click the file &rarr; <strong>Share / Copy Link</strong> &rarr; set access to{" "}
              <strong>&quot;Anyone with the link can view&quot;</strong>.
            </li>
            <li>Paste the link below, preview once to verify columns, and turn on Auto-Sync.</li>
          </ol>
          <p className="mt-2 border-t border-slate-200 pt-2 text-[11px] text-slate-600">
            <strong>Configured School Sheet Columns:</strong>{" "}
            <code>
              Sr NO. | Name | Father Name | Contact | Village | Class (U/N) | Siblings | Previous
              Balance | Opening Balance | Date | Paid Fess | Pending Fees | Mode | ERP
            </code>{" "}
            (auto-parses multi-date installments, <code>DISCOUNT</code> notes,{" "}
            <code>extra / ADVANCE</code> misc amounts, and Master + Class tabs).
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-4">
          <div className="sm:col-span-3">
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Shared Google Drive / Google Sheets / OneDrive Link
            </label>
            <Input
              value={sourceUrl}
              onChange={(e) => setSourceUrl(e.target.value)}
              placeholder="https://drive.google.com/file/d/... or https://1drv.ms/x/..."
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-700">
              Check Interval
            </label>
            <Select value={intervalMin} onChange={(e) => setIntervalMin(e.target.value)}>
              <option value="1">Every 1 minute</option>
              <option value="3">Every 3 minutes</option>
              <option value="5">Every 5 minutes</option>
              <option value="10">Every 10 minutes</option>
              <option value="15">Every 15 minutes</option>
              <option value="30">Every 30 minutes</option>
            </Select>
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-800">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="h-4 w-4 rounded border-slate-300"
          />
          Automatically poll shared link in background and update fees whenever Excel file changes
        </label>

        <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3">
          <Button size="sm" onClick={() => void saveConfig()} disabled={busy !== null}>
            {busy === "save" ? "Saving..." : "Save Auto-Sync Settings"}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void runCloudSync(true)}
            disabled={busy !== null || !sourceUrl.trim()}
          >
            {busy === "preview" ? "Checking Link..." : "Preview Cloud Link (Dry Run)"}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void runCloudSync(false)}
            disabled={busy !== null || !sourceUrl.trim()}
          >
            {busy === "sync" ? "Syncing..." : "Sync Cloud Link Now"}
          </Button>

          <label className="ml-auto inline-flex cursor-pointer items-center rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">
            <span>{busy === "upload_preview" ? "Reading..." : "Preview Local .xlsx"}</span>
            <input
              type="file"
              accept=".xlsx,.csv"
              className="hidden"
              disabled={busy !== null}
              onChange={(e) => void handleFileSelect(e, true)}
            />
          </label>
          <label className="inline-flex cursor-pointer items-center rounded-md border border-blue-600 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100">
            <span>{busy === "upload_sync" ? "Importing..." : "Import Local .xlsx Now"}</span>
            <input
              type="file"
              accept=".xlsx,.csv"
              className="hidden"
              disabled={busy !== null}
              onChange={(e) => void handleFileSelect(e, false)}
            />
          </label>
        </div>

        {config?.last_checked_at || config?.last_synced_at ? (
          <div className="flex flex-wrap gap-4 text-[11px] text-slate-500">
            {config.last_checked_at ? (
              <span>
                Last Checked: {new Date(config.last_checked_at).toLocaleString("en-IN")} (
                {config.last_status ?? "—"})
              </span>
            ) : null}
            {config.last_synced_at ? (
              <span>Last Synced: {new Date(config.last_synced_at).toLocaleString("en-IN")}</span>
            ) : null}
            {config.last_sha256 ? (
              <span className="font-mono">SHA-256: {config.last_sha256.slice(0, 12)}</span>
            ) : null}
          </div>
        ) : null}
      </Card>

      {displaySummary ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
            <StatCard label="Excel Rows" value={displaySummary.total_excel_rows ?? 0} />
            <StatCard label="Matched Students" value={displaySummary.matched_students ?? 0} />
            <StatCard
              label={displaySummary.dry_run ? "Would Update" : "Updated"}
              value={(displaySummary.updated_count ?? 0) + (displaySummary.created_count ?? 0)}
            />
            <StatCard label="Unmatched" value={displaySummary.unmatched_count ?? 0} />
            <StatCard label="Excel Total Paid" value={inr(displaySummary.totals?.paid_amount)} />
            <StatCard label="Excel Pending" value={inr(displaySummary.totals?.balance)} />
          </div>

          {displaySummary.detected_sheets && displaySummary.detected_sheets.length > 0 ? (
            <Card className="space-y-2">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-600">
                Detected Workbook Sheets &amp; Mapped Columns
              </h4>
              <div className="space-y-1.5 text-xs">
                {displaySummary.detected_sheets.map((sh) => (
                  <div
                    key={sh.sheet}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2"
                  >
                    <span className="flex items-center gap-2 font-semibold text-slate-900">
                      <span>
                        Sheet: {sh.sheet} ({sh.rows_parsed} rows)
                      </span>
                      {sh.is_master_sheet ? <Badge tone="blue">Master Ledger</Badge> : null}
                    </span>
                    <span className="text-slate-600">
                      Mapped: {sh.mapped_roles.join(", ")}
                    </span>
                  </div>
                ))}
              </div>
            </Card>
          ) : null}

          {displaySummary.preview_rows && displaySummary.preview_rows.length > 0 ? (
            <Card className="overflow-x-auto p-0">
              <div className="border-b border-slate-200 px-4 py-2.5 text-xs font-semibold text-slate-800">
                Sorted Student Fee Records ({displaySummary.dry_run ? "Dry-Run Preview" : "Synced"} —
                showing first {displaySummary.preview_rows.length})
              </div>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="px-3 py-2 font-semibold">Adm #</th>
                    <th className="px-3 py-2 font-semibold">Student</th>
                    <th className="px-3 py-2 font-semibold">Class / Section</th>
                    <th className="px-3 py-2 text-right font-semibold">Net Fee</th>
                    <th className="px-3 py-2 text-right font-semibold">Paid</th>
                    <th className="px-3 py-2 text-right font-semibold">Disc / Misc</th>
                    <th className="px-3 py-2 text-right font-semibold">Balance</th>
                    <th className="px-3 py-2 font-semibold">Mode</th>
                    <th className="px-3 py-2 font-semibold">Sync Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {displaySummary.preview_rows.map((r) => (
                    <tr key={r.admission_no}>
                      <td className="px-3 py-2 font-mono text-slate-500">{r.admission_no}</td>
                      <td className="px-3 py-2 font-medium text-slate-900">{r.student_name}</td>
                      <td className="px-3 py-2">{r.class_section}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{inr(r.net_amount)}</td>
                      <td className="px-3 py-2 text-right tabular-nums text-emerald-700">
                        {inr(r.paid_amount)}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums text-slate-500">
                        {Number(r.concession_amount || 0) > 0
                          ? `-${inr(r.concession_amount)}`
                          : Number(r.misc_amount || 0) > 0
                            ? `+${inr(r.misc_amount)}`
                            : "—"}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">
                        {inr(r.balance)}
                      </td>
                      <td className="px-3 py-2 text-slate-600">{r.payment_mode || "—"}</td>
                      <td className="px-3 py-2">
                        <Badge
                          tone={
                            r.action === "unchanged"
                              ? "neutral"
                              : r.action === "update"
                                ? "amber"
                                : "green"
                          }
                        >
                          {r.action}
                        </Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ) : null}

          {displaySummary.unmatched_rows && displaySummary.unmatched_rows.length > 0 ? (
            <Card className="overflow-x-auto p-0">
              <div className="border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-900">
                Unmatched Excel Rows ({displaySummary.unmatched_count}) — check Admission No or
                Student Name
              </div>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="px-3 py-2 font-semibold">Sheet</th>
                    <th className="px-3 py-2 font-semibold">Excel Adm #</th>
                    <th className="px-3 py-2 font-semibold">Student Name</th>
                    <th className="px-3 py-2 font-semibold">Father</th>
                    <th className="px-3 py-2 font-semibold">Class</th>
                    <th className="px-3 py-2 text-right font-semibold">Total</th>
                    <th className="px-3 py-2 text-right font-semibold">Paid</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {displaySummary.unmatched_rows.map((u, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2">{u.sheet}</td>
                      <td className="px-3 py-2 font-mono">{u.admission_no || "—"}</td>
                      <td className="px-3 py-2 font-medium">{u.student_name || "—"}</td>
                      <td className="px-3 py-2">{u.father_name || "—"}</td>
                      <td className="px-3 py-2">{u.class_name || "—"}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{inr(u.net_amount)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{inr(u.paid_amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
