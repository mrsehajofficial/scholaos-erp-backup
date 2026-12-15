"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card } from "@/components/ui/primitives";
import {
  type StudentSiblingsResponse,
  getStudentSiblings,
  importStudentSiblings,
} from "@/lib/erp-api";
import type { AcademicSessionItem, StudentItem } from "@/lib/phase3-api";

interface StudentSiblingsPanelProps {
  allStudents?: StudentItem[];
  sessions: AcademicSessionItem[];
  selectedSessionId: string;
  onOpenProfile: (studentId: string) => void;
  onDataChanged: () => void | Promise<void>;
}

const SIBLING_TEMPLATE_HEADER =
  "Sr No.,Admission No,Name,Father's Name,Mother's Name,Class,Section,Gender,Category,Financial,Status,Phone\n";

export function StudentSiblingsPanel({
  sessions,
  selectedSessionId,
  onOpenProfile,
  onDataChanged,
}: StudentSiblingsPanelProps) {
  const [data, setData] = useState<StudentSiblingsResponse | null>(null);
  const [search, setSearch] = useState("");
  const [classFilter, setClassFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Import Sibling Report state
  const [showImport, setShowImport] = useState(false);
  const [csvText, setCsvText] = useState(SIBLING_TEMPLATE_HEADER);
  const [xlsxBase64, setXlsxBase64] = useState<string | null>(null);
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState(selectedSessionId);
  const [importing, setImporting] = useState(false);

  useEffect(() => {
    if (selectedSessionId && !sessionId) {
      setSessionId(selectedSessionId);
    }
  }, [selectedSessionId, sessionId]);

  const loadSiblings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getStudentSiblings("auto");
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load sibling report.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSiblings();
  }, [loadSiblings]);

  const classOptions = useMemo(() => {
    const set = new Set<string>();
    for (const s of data?.students ?? []) {
      if (s.class_name) set.add(s.class_name);
    }
    return Array.from(set).sort();
  }, [data]);

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.students ?? []).filter((s) => {
      if (classFilter !== "all" && s.class_name !== classFilter) return false;
      if (!q) return true;
      return (
        s.full_name.toLowerCase().includes(q) ||
        s.admission_no.toLowerCase().includes(q) ||
        s.father_name.toLowerCase().includes(q) ||
        s.mother_name.toLowerCase().includes(q) ||
        s.class_name.toLowerCase().includes(q) ||
        s.section_name.toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q)
      );
    });
  }, [data, search, classFilter]);

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setSelectedFileName(file.name);
    const lower = file.name.toLowerCase();
    if (lower.endsWith(".xlsx")) {
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let binary = "";
      const chunkSize = 8192;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
      }
      setXlsxBase64(btoa(binary));
    } else {
      const text = await file.text();
      setXlsxBase64(null);
      setCsvText(text);
    }
  }

  async function handleImportSubmit() {
    setError(null);
    setNotice(null);
    setImporting(true);
    try {
      const res = await importStudentSiblings({
        file_format: xlsxBase64 ? "xlsx" : "csv",
        xlsx_base64: xlsxBase64 ?? undefined,
        csv_text: xlsxBase64 ? undefined : csvText,
        mode: "upsert",
        academic_session_id: sessionId || null,
      });
      const updated = res.updated_count ?? 0;
      setNotice(
        `Sibling Report imported: ${res.created_count} added, ${updated} updated (${res.error_count} errors).`,
      );
      setShowImport(false);
      setXlsxBase64(null);
      setSelectedFileName(null);
      await loadSiblings();
      await onDataChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to import Sibling Report.");
    } finally {
      setImporting(false);
    }
  }

  function handleExportExcelCsv() {
    const esc = (v: string | number | null | undefined) =>
      `"${String(v ?? "").replace(/"/g, '""')}"`;
    const header =
      "Sr No.,Admission No,Name,Father's Name,Mother's Name,Class,Section,Gender,Category,Financial,Status,Phone";
    const rows = filteredStudents.map((s, idx) =>
      [
        idx + 1,
        esc(s.admission_no),
        esc(s.full_name),
        esc(s.father_name || "N/A"),
        esc(s.mother_name || "N/A"),
        esc(s.class_name),
        esc(s.section_name),
        esc(s.gender),
        esc(s.category),
        esc(s.financial_status),
        esc(s.status),
        esc(s.phone),
      ].join(","),
    );
    const footer = `,,${esc(`Total Students with Siblings: ${filteredStudents.length}`)},,,,,,,,,`;
    const content = "\uFEFF" + [header, ...rows, footer].join("\n");
    const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Sibling_Report.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">
            Sibling Report
          </h2>
          <p className="text-sm font-medium text-slate-600">
            Total Matched Students: {filteredStudents.length}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          <Button variant="secondary" onClick={() => setShowImport((v) => !v)}>
            {showImport ? "Close Import" : "Import Excel / CSV"}
          </Button>
          <Button variant="secondary" onClick={handleExportExcelCsv}>
            Export Excel
          </Button>
          <Button variant="secondary" onClick={() => window.print()}>
            Print
          </Button>
        </div>
      </div>

      {error ? <Alert title="Sibling report error">{error}</Alert> : null}
      {notice ? (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm text-emerald-900 print:hidden">
          {notice}
        </div>
      ) : null}

      {showImport ? (
        <Card className="space-y-4 print:hidden">
          <div>
            <h3 className="text-base font-bold text-slate-900">
              Import Sibling Report (.xlsx or .csv)
            </h3>
            <p className="text-xs text-slate-500">
              Upload your official{" "}
              <code className="font-mono">Sibling_Report.xlsx</code> or CSV sheet.
            </p>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>Select Excel (.xlsx) or CSV File</span>
              <input
                type="file"
                accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                onChange={handleFileUpload}
                className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-700 file:mr-3 file:rounded-md file:border-0 file:bg-blue-600 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-white hover:file:bg-blue-700"
              />
              {selectedFileName ? (
                <p className="text-[11px] font-medium text-blue-600">
                  Loaded: {selectedFileName}
                </p>
              ) : null}
            </label>

            <label className="space-y-1 text-xs font-medium text-slate-700">
              <span>Academic Session</span>
              <select
                value={sessionId}
                onChange={(e) => setSessionId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">-- Active Session (Auto) --</option>
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {!xlsxBase64 ? (
            <textarea
              rows={4}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white p-3 font-mono text-xs"
            />
          ) : null}

          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setShowImport(false)}>
              Cancel
            </Button>
            <Button onClick={handleImportSubmit} disabled={importing}>
              {importing ? "Importing..." : "Import Sibling Report"}
            </Button>
          </div>
        </Card>
      ) : null}

      <Card className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2 print:hidden">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by admission no, name, father, mother, or phone..."
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          />
          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            <option value="all">All Classes</option>
            {classOptions.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        {loading ? (
          <p className="py-6 text-sm text-slate-500">Loading sibling report...</p>
        ) : filteredStudents.length === 0 ? (
          <p className="py-8 text-center text-sm text-slate-500">
            No matched sibling students found.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-2">Sr</th>
                  <th className="py-2 pr-3">Admission</th>
                  <th className="py-2 pr-3">Name</th>
                  <th className="py-2 pr-3">Father</th>
                  <th className="py-2 pr-3">Mother</th>
                  <th className="py-2 pr-3">Class</th>
                  <th className="py-2 pr-3">Section</th>
                  <th className="py-2 pr-3">Gender</th>
                  <th className="py-2 pr-3">Category</th>
                  <th className="py-2 pr-3">Financial</th>
                  <th className="py-2 pr-3">Phone</th>
                  <th className="py-2">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredStudents.map((s, index) => (
                  <tr key={s.id} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pr-2 font-mono text-slate-500">{index + 1}</td>
                    <td className="py-2.5 pr-3 font-mono font-medium">{s.admission_no}</td>
                    <td className="py-2.5 pr-3 font-medium text-slate-900">
                      <button
                        type="button"
                        onClick={() => onOpenProfile(s.id)}
                        className="text-left hover:text-blue-600 hover:underline"
                      >
                        {s.full_name}
                      </button>
                    </td>
                    <td className="py-2.5 pr-3">{s.father_name || "N/A"}</td>
                    <td className="py-2.5 pr-3">{s.mother_name || "N/A"}</td>
                    <td className="py-2.5 pr-3">{s.class_name || "—"}</td>
                    <td className="py-2.5 pr-3">{s.section_name || "—"}</td>
                    <td className="py-2.5 pr-3">{s.gender || "—"}</td>
                    <td className="py-2.5 pr-3">{s.category || "—"}</td>
                    <td className="py-2.5 pr-3">{s.financial_status || "—"}</td>
                    <td className="py-2.5 pr-3 font-mono">{s.phone || "—"}</td>
                    <td className="py-2.5">
                      <Badge tone={s.status === "active" ? "green" : "neutral"}>{s.status}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
