"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Badge, Button, Card, Input, Select, StatCard } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";
import { notifyNotificationsChanged } from "@/lib/phase7-api";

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
  father_name?: string;
  phone?: string;
  village?: string;
  class_name?: string;
  section_name?: string;
  class_section: string;
  gross_amount?: string;
  concession_amount?: string;
  misc_amount?: string;
  net_amount: string;
  paid_amount: string;
  balance: string;
  payment_mode?: string;
  auto_filled_fields?: string[];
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
  auto_filled_records_count?: number;
  auto_filled_breakdown?: Record<string, number>;
  erp_profiles_enriched_count?: number;
  created_count?: number;
  updated_count?: number;
  unchanged_count?: number;
  unmatched_count?: number;
  unmatched_rows?: UnmatchedRow[];
  critical_alert_triggered?: boolean;
  critical_alert_recipients?: number;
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

interface AutofillExportResponse {
  filename: string;
  content_base64: string;
  matched_students: number;
  auto_filled_records_count: number;
  auto_filled_breakdown: Record<string, number>;
  unmatched_count: number;
}

interface StagedExcelFile {
  name: string;
  base64: string;
  sizeBytes: number;
}

function inr(v: string | number | undefined) {
  return `₹${Number(v || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function encodeFileToBase64(file: File): Promise<string> {
  const buf: ArrayBuffer =
    typeof file.arrayBuffer === "function"
      ? await file.arrayBuffer()
      : await new Promise<ArrayBuffer>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(reader.result as ArrayBuffer);
          reader.onerror = () => reject(reader.error ?? new Error("Failed to read file."));
          reader.readAsArrayBuffer(file);
        });
  const bytes = new Uint8Array(buf);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(binary);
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

  const [isDragging, setIsDragging] = useState(false);
  const [stagedFile, setStagedFile] = useState<StagedExcelFile | null>(null);
  const [rowSearch, setRowSearch] = useState("");
  const [rowFilter, setRowFilter] = useState<"all" | "autofilled" | "changes">("all");
  const [showAllRows, setShowAllRows] = useState(false);

  const dropInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);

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
      if ((res.unmatched_count ?? 0) > 0) {
        notifyNotificationsChanged();
      }
      const afNote =
        (res.auto_filled_records_count ?? 0) > 0
          ? ` Auto-filled missing details on ${res.auto_filled_records_count} student(s) from ERP records.`
          : "";
      if (dryRun) {
        setNotice(
          `Preview complete: matched ${res.matched_students ?? 0} student(s) (${res.updated_count ?? 0} to update, ${res.created_count ?? 0} new, ${res.unchanged_count ?? 0} unchanged).${afNote}`,
        );
      } else {
        setNotice(
          `Synced ${res.matched_students ?? 0} student(s): ${res.updated_count ?? 0} updated, ${res.created_count ?? 0} created.${afNote}`,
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

  const runStagedFileSync = useCallback(
    async (filePayload: StagedExcelFile, dryRun: boolean) => {
      setBusy(dryRun ? "upload_preview" : "upload_sync");
      setError(null);
      setNotice(null);
      try {
        const res = await apiRequest<SyncSummary>("/finance/excel-sync/upload", {
          method: "POST",
          body: JSON.stringify({
            filename: filePayload.name,
            content_base64: filePayload.base64,
            dry_run: dryRun,
          }),
        });
        setLatestRun(res);
        if ((res.unmatched_count ?? 0) > 0) {
          notifyNotificationsChanged();
        }
        const afCount = res.auto_filled_records_count ?? 0;
        const afMsg =
          afCount > 0
            ? ` Auto-filled missing details (Admission No / Name / Father / Contact / Class) for ${afCount} student(s).`
            : "";
        if (dryRun) {
          setNotice(
            `Preview ready for ${filePayload.name}: matched ${res.matched_students ?? 0} student(s), ${(res.updated_count ?? 0) + (res.created_count ?? 0)} change(s), ${res.unmatched_count ?? 0} unmatched.${afMsg}`,
          );
        } else {
          setNotice(
            `Synced ${filePayload.name} to ERP: ${res.updated_count ?? 0} updated, ${res.created_count ?? 0} created.${afMsg}`,
          );
          await loadConfig();
          onSynced?.();
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to process uploaded Excel file.");
      } finally {
        setBusy(null);
      }
    },
    [loadConfig, onSynced],
  );

  async function processIncomingFile(file: File, dryRun = true) {
    const lower = file.name.toLowerCase();
    if (!lower.endsWith(".xlsx") && !lower.endsWith(".csv")) {
      setError("Unsupported file type. Drop an Excel (.xlsx) or CSV (.csv) fee sheet.");
      return;
    }
    setBusy("reading_file");
    setError(null);
    setNotice(null);
    try {
      const b64 = await encodeFileToBase64(file);
      const staged: StagedExcelFile = {
        name: file.name,
        base64: b64,
        sizeBytes: file.size,
      };
      setStagedFile(staged);
      await runStagedFileSync(staged, dryRun);
    } catch (err) {
      setBusy(null);
      setError(err instanceof Error ? err.message : "Could not read selected file.");
    }
  }

  async function downloadAutofilledWorkbook() {
    if (!stagedFile && !sourceUrl.trim()) return;
    setBusy("download_autofill");
    setError(null);
    try {
      const res = await apiRequest<AutofillExportResponse>("/finance/excel-sync/autofill-xlsx", {
        method: "POST",
        body: JSON.stringify(
          stagedFile
            ? { filename: stagedFile.name, content_base64: stagedFile.base64 }
            : { source_url: sourceUrl.trim() },
        ),
      });
      const bin = atob(res.content_base64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        bytes[i] = bin.charCodeAt(i);
      }
      const blob = new Blob([bytes], {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = res.filename || "FEE_RECORD_AutoFilled.xlsx";
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice(
        `Downloaded ${res.filename} with ${res.auto_filled_records_count} student record(s) auto-filled from ERP.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to export auto-filled Excel workbook.");
    } finally {
      setBusy(null);
    }
  }

  function handleDragEnter(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setIsDragging(true);
  }

  function handleDragOver(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
    if (!isDragging) setIsDragging(true);
  }

  function handleDragLeave(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDragging(false);
    }
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDragging(false);
    if (busy !== null) return;
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) {
      void processIncomingFile(dropped, true);
    }
  }

  const displaySummary = latestRun ?? config?.last_summary ?? null;
  const autofillBreakdownEntries = useMemo(
    () => Object.entries(displaySummary?.auto_filled_breakdown ?? {}),
    [displaySummary?.auto_filled_breakdown],
  );

  const filteredPreviewRows = useMemo(() => {
    const rows = displaySummary?.preview_rows ?? [];
    const q = rowSearch.trim().toLowerCase();
    return rows.filter((r) => {
      if (rowFilter === "autofilled" && !(r.auto_filled_fields && r.auto_filled_fields.length > 0)) {
        return false;
      }
      if (rowFilter === "changes" && r.action === "unchanged") {
        return false;
      }
      if (!q) return true;
      const hay = [
        r.admission_no,
        r.student_name,
        r.father_name,
        r.phone,
        r.village,
        r.class_section,
        ...(r.auto_filled_fields ?? []),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [displaySummary?.preview_rows, rowFilter, rowSearch]);

  const visiblePreviewRows = showAllRows ? filteredPreviewRows : filteredPreviewRows.slice(0, 100);

  return (
    <div className="space-y-4">
      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Fee Record Excel Drag &amp; Drop + Cloud Auto-Sync
            </h3>
            <p className="text-xs text-slate-500">
              Drag &amp; drop any offline Fee Record <code>.xlsx</code> / <code>.csv</code> sheet or
              link Google Drive / OneDrive. Missing <strong>Admission No</strong>,{" "}
              <strong>Student Name</strong>, <strong>Father Name</strong>, <strong>Contact</strong>,{" "}
              <strong>Village</strong>, or <strong>Class</strong> are automatically matched and
              filled from existing ERP student records.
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
          <Alert title="Fee Excel Sync & Auto-Fill" tone="success">
            {notice}
          </Alert>
        ) : null}

        {/* Drag & Drop Upload Zone */}
        <div
          data-testid="fee-excel-dropzone"
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={() => {
            if (busy === null) dropInputRef.current?.click();
          }}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if ((e.key === "Enter" || e.key === " ") && busy === null) {
              e.preventDefault();
              dropInputRef.current?.click();
            }
          }}
          className={`cursor-pointer rounded-xl border-2 border-dashed p-5 transition-colors ${
            isDragging
              ? "border-blue-600 bg-blue-50"
              : stagedFile
                ? "border-emerald-300 bg-emerald-50/40 hover:border-emerald-400"
                : "border-slate-300 bg-slate-50/70 hover:border-blue-400 hover:bg-blue-50/30"
          }`}
        >
          <input
            ref={dropInputRef}
            data-testid="fee-excel-file-input"
            type="file"
            accept=".xlsx,.csv"
            className="hidden"
            disabled={busy !== null}
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              if (f) void processIncomingFile(f, true);
            }}
          />

          <div className="flex flex-col items-center justify-center gap-2 text-center">
            <div
              className={`flex h-10 w-10 items-center justify-center rounded-full border text-sm font-bold ${
                isDragging
                  ? "border-blue-300 bg-blue-100 text-blue-700"
                  : stagedFile
                    ? "border-emerald-300 bg-emerald-100 text-emerald-700"
                    : "border-slate-200 bg-white text-blue-600 shadow-sm"
              }`}
            >
              {stagedFile ? "✓" : "↑"}
            </div>
            <div>
              <p className="text-sm font-semibold text-slate-900">
                {isDragging
                  ? "Drop Fee Record .xlsx / .csv here to match & auto-fill students"
                  : stagedFile
                    ? `${stagedFile.name} (${formatBytes(stagedFile.sizeBytes)})`
                    : "Drag & drop Fee Record Excel (.xlsx) or .csv file here, or click to browse"}
              </p>
              <p className="mt-0.5 text-xs text-slate-500">
                {busy === "reading_file" || busy === "upload_preview"
                  ? "Scanning sheets, matching student clues, and auto-filling missing details..."
                  : "Auto-matches students even when Admission No, Contact, Father Name, or Class is blank and fills them from ERP records"}
              </p>
            </div>

            {stagedFile ? (
              <div
                className="mt-2 flex flex-wrap items-center justify-center gap-2"
                onClick={(e) => e.stopPropagation()}
              >
                <Button
                  size="sm"
                  onClick={() => void runStagedFileSync(stagedFile, false)}
                  disabled={busy !== null}
                >
                  {busy === "upload_sync" ? "Syncing to ERP..." : "Confirm & Sync to ERP"}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void downloadAutofilledWorkbook()}
                  disabled={busy !== null}
                >
                  {busy === "download_autofill"
                    ? "Generating .xlsx..."
                    : "Download Auto-Filled .xlsx"}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void runStagedFileSync(stagedFile, true)}
                  disabled={busy !== null}
                >
                  {busy === "upload_preview" ? "Re-checking..." : "Re-Preview"}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setStagedFile(null);
                  }}
                  disabled={busy !== null}
                >
                  Clear File
                </Button>
              </div>
            ) : null}
          </div>
        </div>

        <div className="rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
          <p className="font-semibold text-slate-900">
            Optional Continuous Google Drive / OneDrive Folder Sync:
          </p>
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
            <strong>Supported School Columns &amp; Smart Student Auto-Fill:</strong>{" "}
            <code>
              Sr NO. | Admission No (optional) | Name | Father Name | Contact | Village | Class
              (U/N) | Siblings | Previous Balance | Opening Balance | Date | Paid Fess | Pending
              Fees | Mode | ERP
            </code>
            .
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
          {sourceUrl.trim() && !stagedFile ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void downloadAutofilledWorkbook()}
              disabled={busy !== null}
            >
              {busy === "download_autofill"
                ? "Generating .xlsx..."
                : "Download Auto-Filled Cloud .xlsx"}
            </Button>
          ) : null}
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
          {(displaySummary.unmatched_count ?? 0) > 0 ? (
            <Alert title="CRITICAL ALERT — Unmatched Fee Records Detected">
              <strong>{displaySummary.unmatched_count}</strong> fee entry/entries could not be
              matched to any existing ERP student record even after multi-clue checking. A{" "}
              <strong>CRITICAL ALERT</strong> notification has been dispatched to{" "}
              <strong>Admin &amp; Super Admin</strong> inboxes for immediate verification.
            </Alert>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-7">
            <StatCard label="Excel Rows" value={displaySummary.total_excel_rows ?? 0} />
            <StatCard label="Matched Students" value={displaySummary.matched_students ?? 0} />
            <StatCard
              label="Auto-Filled Records"
              value={displaySummary.auto_filled_records_count ?? 0}
            />
            <StatCard
              label={displaySummary.dry_run ? "Would Update" : "Updated"}
              value={(displaySummary.updated_count ?? 0) + (displaySummary.created_count ?? 0)}
            />
            <StatCard label="Unmatched" value={displaySummary.unmatched_count ?? 0} />
            <StatCard label="Excel Total Paid" value={inr(displaySummary.totals?.paid_amount)} />
            <StatCard label="Excel Pending" value={inr(displaySummary.totals?.balance)} />
          </div>

          {autofillBreakdownEntries.length > 0 ? (
            <Card className="flex flex-wrap items-center justify-between gap-3 border-blue-200 bg-blue-50/50 py-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-slate-900">
                  Missing Fields Auto-Filled from Existing ERP Student Records:
                </span>
                {autofillBreakdownEntries.map(([field, count]) => (
                  <Badge key={field} tone="blue">
                    {field}: {count}
                  </Badge>
                ))}
                {(displaySummary.erp_profiles_enriched_count ?? 0) > 0 ? (
                  <Badge tone="green">
                    ERP Profiles Enriched: {displaySummary.erp_profiles_enriched_count}
                  </Badge>
                ) : null}
              </div>
              {stagedFile || sourceUrl.trim() ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void downloadAutofilledWorkbook()}
                  disabled={busy !== null}
                >
                  {busy === "download_autofill"
                    ? "Generating .xlsx..."
                    : "Download Auto-Filled .xlsx"}
                </Button>
              ) : null}
            </Card>
          ) : null}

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
                    <span className="text-slate-600">Mapped: {sh.mapped_roles.join(", ")}</span>
                  </div>
                ))}
              </div>
            </Card>
          ) : null}

          {displaySummary.preview_rows && displaySummary.preview_rows.length > 0 ? (
            <Card className="overflow-x-auto p-0">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2.5">
                <div className="text-xs font-semibold text-slate-800">
                  Matched &amp; Auto-Filled Student Fee Records (
                  {displaySummary.dry_run ? "Dry-Run Preview" : "Synced"} — showing{" "}
                  {visiblePreviewRows.length} of {filteredPreviewRows.length})
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="w-56">
                    <Input
                      value={rowSearch}
                      onChange={(e) => setRowSearch(e.target.value)}
                      placeholder="Search student, adm #, father, phone..."
                    />
                  </div>
                  <Select
                    value={rowFilter}
                    onChange={(e) =>
                      setRowFilter(e.target.value as "all" | "autofilled" | "changes")
                    }
                  >
                    <option value="all">All Matched ({displaySummary.preview_rows.length})</option>
                    <option value="autofilled">Auto-Filled Missing Fields Only</option>
                    <option value="changes">Pending Changes Only</option>
                  </Select>
                </div>
              </div>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="px-3 py-2 font-semibold">Adm #</th>
                    <th className="px-3 py-2 font-semibold">Student &amp; Parent Clues</th>
                    <th className="px-3 py-2 font-semibold">Class / Section</th>
                    <th className="px-3 py-2 font-semibold">Auto-Filled From ERP</th>
                    <th className="px-3 py-2 text-right font-semibold">Net Fee</th>
                    <th className="px-3 py-2 text-right font-semibold">Paid</th>
                    <th className="px-3 py-2 text-right font-semibold">Disc / Misc</th>
                    <th className="px-3 py-2 text-right font-semibold">Balance</th>
                    <th className="px-3 py-2 font-semibold">Mode</th>
                    <th className="px-3 py-2 font-semibold">Sync Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {visiblePreviewRows.map((r) => {
                    const filledSet = new Set(r.auto_filled_fields ?? []);
                    return (
                      <tr key={r.admission_no}>
                        <td className="px-3 py-2 font-mono text-slate-700">
                          <span className="inline-flex items-center gap-1">
                            <span>{r.admission_no}</span>
                            {filledSet.has("Admission No") ? (
                              <span className="rounded bg-blue-100 px-1 py-0.5 text-[10px] font-semibold text-blue-700">
                                Auto
                              </span>
                            ) : null}
                          </span>
                        </td>
                        <td className="px-3 py-2">
                          <div className="font-medium text-slate-900">{r.student_name}</div>
                          <div className="text-[11px] text-slate-500">
                            Father: {r.father_name || "—"} • Ph: {r.phone || "—"}
                            {r.village && r.village !== "—" ? ` • ${r.village}` : ""}
                          </div>
                        </td>
                        <td className="px-3 py-2">{r.class_section}</td>
                        <td className="px-3 py-2">
                          {r.auto_filled_fields && r.auto_filled_fields.length > 0 ? (
                            <div className="flex flex-wrap gap-1">
                              {r.auto_filled_fields.map((fld) => (
                                <Badge key={fld} tone="blue">
                                  +{fld}
                                </Badge>
                              ))}
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-400">All fields present</span>
                          )}
                        </td>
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
                    );
                  })}
                </tbody>
              </table>
              {filteredPreviewRows.length > 100 ? (
                <div className="border-t border-slate-200 bg-slate-50 px-4 py-2 text-center">
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setShowAllRows((prev) => !prev)}
                  >
                    {showAllRows
                      ? "Show First 100 Rows"
                      : `Show All ${filteredPreviewRows.length} Matched Rows`}
                  </Button>
                </div>
              ) : null}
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
