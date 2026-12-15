"use client";

import {
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  Plus,
  Trash2,
  Upload,
  Users,
} from "lucide-react";
import { useRouter } from "next/navigation";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card, Input, Select } from "@/components/ui/primitives";
import { useAuth } from "@/lib/auth-context";
import { admitStudent, deleteStudent, importStudentsCsv } from "@/lib/erp-api";
import {
  type AcademicSessionItem,
  type SectionItem,
  type StudentItem,
  listAcademicSessions,
  listSections,
  listStudents,
} from "@/lib/phase3-api";
import { getRoleWorkspaceConfig } from "@/lib/roles";
import { StudentSiblingsPanel } from "./student-siblings-panel";

function studentInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "ST";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function StudentDirectory() {
  const { user } = useAuth();
  const router = useRouter();
  const routeSlug = getRoleWorkspaceConfig(user?.primary_role).routeSlug;

  const [activeSubTab, setActiveSubTab] = useState<"students_info" | "sibling_info">(
    "students_info",
  );
  const [students, setStudents] = useState<StudentItem[]>([]);
  const [sessions, setSessions] = useState<AcademicSessionItem[]>([]);
  const [sections, setSections] = useState<SectionItem[]>([]);
  const [search, setSearch] = useState("");
  const [classFilter, setClassFilter] = useState("all");
  const [sectionFilter, setSectionFilter] = useState("all");
  const [genderFilter, setGenderFilter] = useState("all");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("active");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(50);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Admission drawer state
  const [showAdmit, setShowAdmit] = useState(false);
  const [admNo, setAdmNo] = useState("");
  const [fullName, setFullName] = useState("");
  const [dob, setDob] = useState("");
  const [gender, setGender] = useState("female");
  const [phone, setPhone] = useState("");
  const [admDate, setAdmDate] = useState(new Date().toISOString().slice(0, 10));
  const [selSessionId, setSelSessionId] = useState("");
  const [selSectionId, setSelSectionId] = useState("");
  const [rollNo, setRollNo] = useState("");

  // Excel / CSV bulk import & update state
  const [showCsv, setShowCsv] = useState(false);
  const [csvText, setCsvText] = useState(
    "Sr No.,Admission No,Name,Class,Section,Gender,Contact No.,Address,Father Name,Mother Name,Category,Financial,Status\n",
  );
  const [xlsxBase64, setXlsxBase64] = useState<string | null>(null);
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [importMode, setImportMode] = useState<"upsert" | "create_only">("upsert");
  const [importing, setImporting] = useState(false);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [stList, sessList, secList] = await Promise.all([
        listStudents(),
        listAcademicSessions(),
        listSections(),
      ]);
      setStudents(stList);
      setSessions(sessList);
      setSections(secList);
      const activeSess = sessList.find((s) => s.is_active) ?? sessList[0];
      if (activeSess) setSelSessionId((prev) => prev || activeSess.id);
      if (secList.length > 0) {
        setSelSectionId((prev) => prev || secList[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load student directory.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const distinctClasses = useMemo(
    () => Array.from(new Set(sections.map((s) => s.class_name).filter(Boolean))),
    [sections],
  );

  const distinctCategories = useMemo(
    () =>
      Array.from(
        new Set(students.map((s) => (s.category ?? "").trim()).filter(Boolean)),
      ).sort(),
    [students],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return students.filter((s) => {
      if (statusFilter !== "all" && s.status !== statusFilter) return false;
      if (classFilter !== "all") {
        const clsName = (s.section_label ?? "").split(" - ")[0] ?? "";
        if (clsName !== classFilter) return false;
      }
      if (sectionFilter !== "all" && s.section_id !== sectionFilter) return false;
      if (genderFilter !== "all" && (s.gender ?? "").toLowerCase() !== genderFilter) {
        return false;
      }
      if (
        categoryFilter !== "all" &&
        (s.category ?? "").toLowerCase() !== categoryFilter.toLowerCase()
      ) {
        return false;
      }
      if (!q) return true;
      return (
        s.full_name.toLowerCase().includes(q) ||
        s.admission_no.toLowerCase().includes(q) ||
        (s.father_name ?? "").toLowerCase().includes(q) ||
        (s.mother_name ?? "").toLowerCase().includes(q) ||
        (s.phone ?? "").toLowerCase().includes(q) ||
        (s.section_label ?? "").toLowerCase().includes(q)
      );
    });
  }, [
    students,
    search,
    classFilter,
    sectionFilter,
    genderFilter,
    categoryFilter,
    statusFilter,
  ]);

  useEffect(() => {
    setPage(1);
  }, [search, classFilter, sectionFilter, genderFilter, categoryFilter, statusFilter, pageSize]);

  const totalPages = pageSize > 0 ? Math.max(1, Math.ceil(filtered.length / pageSize)) : 1;
  const safePage = Math.min(page, totalPages);
  const paginatedRows = useMemo(() => {
    if (pageSize <= 0) return filtered;
    const start = (safePage - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, safePage, pageSize]);

  async function handleAdmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const generatedAdm =
        admNo.trim() ||
        `ADM-${new Date().getFullYear()}-${String(students.length + 1).padStart(4, "0")}`;
      await admitStudent({
        admission_no: generatedAdm,
        full_name: fullName.trim(),
        admission_date: admDate,
        date_of_birth: dob || null,
        gender: gender || null,
        guardian_emergency_phone: phone || null,
        academic_session_id: selSessionId || null,
        section_id: selSectionId || null,
        roll_number: rollNo ? Number(rollNo) : null,
      });
      setNotice(`Admitted student ${fullName.trim()} (${generatedAdm}).`);
      setAdmNo("");
      setFullName("");
      setDob("");
      setPhone("");
      setRollNo("");
      setShowAdmit(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Admission failed.");
    }
  }

  function openProfile(studentId: string) {
    router.push(`/workspace/${routeSlug}/students/${studentId}`);
  }

  function handleImportFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setSelectedFileName(file.name);
    const ext = file.name.split(".").pop()?.toLowerCase();
    if (ext === "xlsx") {
      const reader = new FileReader();
      reader.onload = () => {
        const res = typeof reader.result === "string" ? reader.result : "";
        const b64 = res.includes(",") ? res.split(",", 2)[1] : res;
        setXlsxBase64(b64);
      };
      reader.readAsDataURL(file);
    } else {
      setXlsxBase64(null);
      const reader = new FileReader();
      reader.onload = () => {
        setCsvText(typeof reader.result === "string" ? reader.result : "");
      };
      reader.readAsText(file);
    }
  }

  async function handleCsvImport(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setImporting(true);
    try {
      const res = await importStudentsCsv({
        file_format: xlsxBase64 ? "xlsx" : "csv",
        xlsx_base64: xlsxBase64 ?? undefined,
        csv_text: xlsxBase64 ? undefined : csvText,
        mode: importMode,
        academic_session_id: selSessionId || null,
        section_id: selSectionId || null,
      });
      const updated = res.updated_count ?? 0;
      const clsCreated = res.classes_created ?? 0;
      const secCreated = res.sections_created ?? 0;
      const structInfo =
        clsCreated > 0 || secCreated > 0
          ? ` (${clsCreated} new class(es), ${secCreated} new section(s) auto-created)`
          : "";
      setNotice(
        `Bulk student import complete: ${res.created_count} added, ${updated} updated${structInfo}, ${res.error_count} error(s).` +
          (res.errors.length > 0
            ? ` First error (row ${res.errors[0].row}): ${res.errors[0].error}`
            : ""),
      );
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bulk student import failed.");
    } finally {
      setImporting(false);
    }
  }

  function handleExportCsv() {
    const esc = (v: string | number | null | undefined) =>
      `"${String(v ?? "").replace(/"/g, '""')}"`;
    const header =
      "Sr No.,Admission No,Name,Class,Section,Gender,Contact No.,Address,Father Name,Mother Name,Category,Financial,Status\n";
    const rows = filtered
      .map((s, i) => {
        const parts = (s.section_label ?? "").split(" - ");
        const clsName = parts[0] ?? "";
        const secName = parts.slice(1).join(" - ");
        return [
          i + 1,
          esc(s.admission_no),
          esc(s.full_name),
          esc(clsName),
          esc(secName),
          esc(s.gender),
          esc(s.phone ?? s.guardian_emergency_phone),
          esc(s.address),
          esc(s.father_name),
          esc(s.mother_name),
          esc(s.category),
          esc(s.financial_status),
          esc(s.status),
        ].join(",");
      })
      .join("\n");
    const blob = new Blob([header + rows], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Student_Report.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  const startRow = filtered.length === 0 ? 0 : pageSize <= 0 ? 1 : (safePage - 1) * pageSize + 1;
  const endRow =
    filtered.length === 0
      ? 0
      : pageSize <= 0
        ? filtered.length
        : Math.min(filtered.length, safePage * pageSize);

  return (
    <div className="space-y-5">
      {/* Sub-Navigation & Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200/90 bg-white px-4 py-3 shadow-[0_1px_3px_rgba(15,23,42,0.04)]">
        <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
          <button
            type="button"
            onClick={() => setActiveSubTab("students_info")}
            className={`inline-flex items-center gap-2 rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              activeSubTab === "students_info"
                ? "bg-blue-600 text-white shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <span>Student Directory</span>
            <span
              className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold tabular-nums ${
                activeSubTab === "students_info"
                  ? "bg-blue-700 text-white"
                  : "bg-slate-200/70 text-slate-700"
              }`}
            >
              {students.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveSubTab("sibling_info")}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors ${
              activeSubTab === "sibling_info"
                ? "bg-blue-600 text-white shadow-2xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            <span>Sibling Directory</span>
          </button>
        </div>

        {activeSubTab === "students_info" ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => setShowAdmit((v) => !v)}>
              <Plus className="h-3.5 w-3.5" />
              <span>{showAdmit ? "Close Admission Form" : "New Admission"}</span>
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setShowCsv((v) => !v)}>
              <Upload className="h-3.5 w-3.5" />
              <span>{showCsv ? "Close Bulk Import" : "Import Excel / CSV"}</span>
            </Button>
            <Button size="sm" variant="secondary" onClick={handleExportCsv}>
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
            </Button>
          </div>
        ) : null}
      </div>

      {activeSubTab === "sibling_info" ? (
        <StudentSiblingsPanel
          allStudents={students}
          sessions={sessions}
          selectedSessionId={selSessionId}
          onOpenProfile={(sid) => openProfile(sid)}
          onDataChanged={loadAll}
        />
      ) : (
        <>
          {error ? <Alert title="Student Directory Error">{error}</Alert> : null}
          {notice ? (
            <Alert title="Student Directory Updated" tone="success">
              {notice}
            </Alert>
          ) : null}

          {showAdmit ? (
            <Card className="space-y-4 border-blue-200">
              <div className="border-b border-slate-100 pb-2.5">
                <h3 className="text-sm font-bold text-slate-900">
                  New Student Admission &amp; Section Enrollment
                </h3>
                <p className="text-xs text-slate-500">
                  Leave Admission Number blank to generate the next sequential institutional ID.
                </p>
              </div>
              <form onSubmit={handleAdmit} className="grid gap-3 md:grid-cols-3">
                <Input
                  label="Admission Number (Optional)"
                  value={admNo}
                  onChange={(e) => setAdmNo(e.target.value)}
                  placeholder="ADM-2026-0001"
                />
                <Input
                  label="Student Full Name"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                />
                <Input
                  label="Admission Date"
                  type="date"
                  value={admDate}
                  onChange={(e) => setAdmDate(e.target.value)}
                  required
                />
                <Input
                  label="Date of Birth"
                  type="date"
                  value={dob}
                  onChange={(e) => setDob(e.target.value)}
                />
                <Select
                  label="Gender"
                  value={gender}
                  onChange={(e) => setGender(e.target.value)}
                >
                  <option value="female">Female</option>
                  <option value="male">Male</option>
                  <option value="other">Other</option>
                </Select>
                <Input
                  label="Guardian Emergency Contact"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="+91-9876543210"
                />
                <Select
                  label="Academic Session"
                  value={selSessionId}
                  onChange={(e) => setSelSessionId(e.target.value)}
                >
                  <option value="">Optional</option>
                  {sessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </Select>
                <Select
                  label="Assigned Class & Section"
                  value={selSectionId}
                  onChange={(e) => setSelSectionId(e.target.value)}
                >
                  <option value="">Optional</option>
                  {sections.map((sec) => (
                    <option key={sec.id} value={sec.id}>
                      Class {sec.class_name} — Section {sec.name}
                    </option>
                  ))}
                </Select>
                <Input
                  label="Roll Number"
                  type="number"
                  value={rollNo}
                  onChange={(e) => setRollNo(e.target.value)}
                />
                <div className="flex justify-end gap-2 md:col-span-3">
                  <Button type="button" variant="secondary" onClick={() => setShowAdmit(false)}>
                    Cancel
                  </Button>
                  <Button type="submit">Complete Admission</Button>
                </div>
              </form>
            </Card>
          ) : null}

          {showCsv ? (
            <Card className="space-y-3.5 border-blue-200">
              <div className="border-b border-slate-100 pb-2.5">
                <h3 className="text-sm font-bold text-slate-900">
                  Bulk Student Import &amp; Update (Excel .xlsx / CSV)
                </h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Supports Student Report Excel (.xlsx) and CSV sheets. Existing Admission Numbers
                  are updated automatically in Upsert mode.
                </p>
              </div>
              <form onSubmit={handleCsvImport} className="space-y-3">
                <div className="grid gap-3 md:grid-cols-3">
                  <div className="space-y-1.5">
                    <label className="block text-[11px] font-semibold text-slate-600">
                      Select Excel (.xlsx) or CSV (.csv) File
                    </label>
                    <input
                      type="file"
                      accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                      onChange={handleImportFileSelect}
                      className="block h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs"
                    />
                  </div>
                  <Select
                    label="Import Strategy"
                    value={importMode}
                    onChange={(e) => setImportMode(e.target.value as "upsert" | "create_only")}
                  >
                    <option value="upsert">Upsert (Add New + Update Existing)</option>
                    <option value="create_only">Create Only (Skip Duplicates)</option>
                  </Select>
                  <Select
                    label="Target Academic Session"
                    value={selSessionId}
                    onChange={(e) => setSelSessionId(e.target.value)}
                  >
                    {sessions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </Select>
                </div>

                {xlsxBase64 ? (
                  <div className="flex items-center justify-between rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-blue-900">
                    <span>
                      Ready to process Excel workbook: <strong>{selectedFileName}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setXlsxBase64(null);
                        setSelectedFileName(null);
                      }}
                      className="font-semibold text-blue-700 hover:underline"
                    >
                      Switch to CSV Text
                    </button>
                  </div>
                ) : (
                  <textarea
                    rows={4}
                    value={csvText}
                    onChange={(e) => setCsvText(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white p-2.5 font-mono text-xs"
                  />
                )}

                <div className="flex items-center justify-end gap-3">
                  {selectedFileName && !xlsxBase64 ? (
                    <span className="text-xs text-slate-500">Loaded CSV: {selectedFileName}</span>
                  ) : null}
                  <Button type="button" variant="secondary" onClick={() => setShowCsv(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={importing}>
                    {importing
                      ? "Processing Sheet..."
                      : importMode === "upsert"
                        ? "Import & Update Students"
                        : "Import New Students"}
                  </Button>
                </div>
              </form>
            </Card>
          ) : null}

          <Card className="space-y-4">
            {/* 6-Column Structured Filter Bar */}
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
              <Input
                label="Search Student or Guardian"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Name, Adm #, Father, Phone..."
              />
              <Select
                label="Class"
                value={classFilter}
                onChange={(e) => {
                  setClassFilter(e.target.value);
                  setSectionFilter("all");
                }}
              >
                <option value="all">All Classes</option>
                {distinctClasses.map((cn) => (
                  <option key={cn} value={cn}>
                    Class {cn}
                  </option>
                ))}
              </Select>
              <Select
                label="Section"
                value={sectionFilter}
                onChange={(e) => setSectionFilter(e.target.value)}
              >
                <option value="all">All Sections</option>
                {sections
                  .filter((sec) => classFilter === "all" || sec.class_name === classFilter)
                  .map((sec) => (
                    <option key={sec.id} value={sec.id}>
                      {sec.class_name} — {sec.name}
                    </option>
                  ))}
              </Select>
              <Select
                label="Gender"
                value={genderFilter}
                onChange={(e) => setGenderFilter(e.target.value)}
              >
                <option value="all">All Genders</option>
                <option value="male">Male</option>
                <option value="female">Female</option>
              </Select>
              <Select
                label="Category"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
              >
                <option value="all">All Categories</option>
                {distinctCategories.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </Select>
              <Select
                label="Enrollment Status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
              >
                <option value="all">All Statuses</option>
                <option value="active">Active</option>
                <option value="transferred">Transferred</option>
                <option value="withdrawn">Withdrawn</option>
                <option value="archived">Archived</option>
              </Select>
            </div>

            {loading ? (
              <p className="py-10 text-center text-xs font-medium text-slate-500">
                Loading institutional student directory...
              </p>
            ) : filtered.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 py-10 text-center">
                <p className="text-xs font-semibold text-slate-700">
                  No students match the active filter criteria.
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Try clearing search keywords or switching the class/status filter.
                </p>
              </div>
            ) : (
              <>
                <div className="overflow-x-auto rounded-lg border border-slate-200/90">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr>
                        <th className="px-3.5 py-2.5">Student</th>
                        <th className="px-3.5 py-2.5">Admission No</th>
                        <th className="px-3.5 py-2.5">Class &amp; Section</th>
                        <th className="px-3.5 py-2.5">Parents / Guardians</th>
                        <th className="px-3.5 py-2.5">Contact</th>
                        <th className="px-3.5 py-2.5">Status</th>
                        <th className="px-3.5 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {paginatedRows.map((s) => (
                        <tr key={s.id}>
                          <td className="px-3.5 py-2.5">
                            <div className="flex items-center gap-2.5">
                              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-blue-200 bg-blue-50 text-[11px] font-bold text-blue-700">
                                {studentInitials(s.full_name)}
                              </div>
                              <div className="min-w-0">
                                <button
                                  type="button"
                                  onClick={() => openProfile(s.id)}
                                  className="truncate text-left font-semibold text-slate-900 hover:text-blue-600 hover:underline"
                                >
                                  {s.full_name}
                                </button>
                                <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                                  {s.gender ? (
                                    <span className="capitalize">{s.gender}</span>
                                  ) : null}
                                  {s.category ? (
                                    <>
                                      <span>•</span>
                                      <span className="uppercase">{s.category}</span>
                                    </>
                                  ) : null}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-3.5 py-2.5">
                            <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] font-semibold text-slate-700">
                              {s.admission_no}
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5">
                            <div className="font-medium text-slate-800">
                              {s.section_label ?? "Unassigned"}
                            </div>
                            {s.roll_number ? (
                              <div className="text-[11px] text-slate-400">
                                Roll #{s.roll_number}
                              </div>
                            ) : null}
                          </td>
                          <td className="px-3.5 py-2.5 text-slate-600">
                            {s.father_name || s.mother_name ? (
                              <div>
                                {s.father_name ? (
                                  <div className="font-medium text-slate-800">{s.father_name}</div>
                                ) : null}
                                {s.mother_name ? (
                                  <div className="text-[11px] text-slate-500">{s.mother_name}</div>
                                ) : null}
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="px-3.5 py-2.5 tabular-nums text-slate-600">
                            {s.phone || s.guardian_emergency_phone || "—"}
                          </td>
                          <td className="px-3.5 py-2.5">
                            <Badge tone={s.status === "active" ? "green" : "neutral"}>
                              <span className="capitalize">{s.status}</span>
                            </Badge>
                          </td>
                          <td className="px-3.5 py-2.5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => openProfile(s.id)}
                              >
                                <ExternalLink className="h-3.5 w-3.5" />
                                <span>View Profile</span>
                              </Button>
                              <Button
                                variant="danger"
                                size="sm"
                                title={`Delete ${s.full_name}`}
                                onClick={async () => {
                                  if (
                                    !window.confirm(
                                      `Permanently delete student "${s.full_name}" (Adm No: ${s.admission_no})?`,
                                    )
                                  ) {
                                    return;
                                  }
                                  setError(null);
                                  setNotice(null);
                                  try {
                                    await deleteStudent(s.id);
                                    setNotice(`Deleted student ${s.full_name} (${s.admission_no}).`);
                                    await loadAll();
                                  } catch (err) {
                                    setError(
                                      err instanceof Error
                                        ? err.message
                                        : "Failed to delete student.",
                                    );
                                  }
                                }}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Pagination & Record Count Footer */}
                <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs text-slate-600">
                  <div>
                    Showing <strong className="text-slate-900">{startRow}</strong> to{" "}
                    <strong className="text-slate-900">{endRow}</strong> of{" "}
                    <strong className="text-slate-900">{filtered.length}</strong> students
                  </div>

                  <div className="flex items-center gap-2">
                    <select
                      aria-label="Rows per page"
                      value={String(pageSize)}
                      onChange={(e) => setPageSize(Number(e.target.value))}
                      className="h-8 rounded-lg border border-slate-200 bg-white pl-2.5 pr-7 text-xs font-medium text-slate-700"
                    >
                      <option value="50">50 / page</option>
                      <option value="100">100 / page</option>
                      <option value="0">Show All ({filtered.length})</option>
                    </select>

                    {pageSize > 0 && totalPages > 1 ? (
                      <div className="inline-flex items-center gap-1">
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={safePage <= 1}
                          onClick={() => setPage((p) => Math.max(1, p - 1))}
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                        </Button>
                        <span className="px-2 font-medium tabular-nums text-slate-700">
                          Page {safePage} of {totalPages}
                        </span>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={safePage >= totalPages}
                          onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        >
                          <ChevronRight className="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    ) : null}
                  </div>
                </div>
              </>
            )}
          </Card>
        </>
      )}
    </div>
  );
}
