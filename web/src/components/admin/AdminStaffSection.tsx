"use client";

import React, { useCallback, useEffect, useState } from "react";
import { AttendanceCalendar } from "@/components/attendance/AttendanceCalendar";
import { PerformanceAnalyticsView } from "@/components/shared/PerformanceAnalyticsView";
import { Alert, Badge, Button, Card, Input, PageHeader, Select } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";
import {
  getAttendanceToday,
  listMyOrSchoolStaffAttendance,
  type StaffAttendanceItem,
} from "@/lib/phase3-api";
import {
  bulkImportStaff,
  createDesignation,
  deleteDesignation,
  deleteStaffMember,
  listDesignations,
  updateStaffMember,
  type DesignationItem,
  type StaffBulkImportResult,
} from "@/lib/redesign-api";

type StaffSubPage =
  | "enrollment"
  | "non_teaching"
  | "attendance"
  | "designations"
  | "bulk_upload"
  | "performance";

interface StaffMember {
  id: string;
  user_id: string | null;
  teacher_id: string | null;
  employee_code: string;
  full_name: string;
  email: string | null;
  department: string;
  designation: string;
  designation_id: string | null;
  designation_category: string | null;
  phone: string | null;
  gender: string | null;
  state: string | null;
  city: string | null;
  address: string | null;
  category: string | null;
  financial_status: string | null;
  qualification: string | null;
  specialization?: string | null;
  class_incharge?: string | null;
  joining_date: string;
  employment_status: string;
  base_salary: string;
  primary_role?: string | null;
  is_admin?: boolean;
}

const SAMPLE_STAFF_CSV = `Sr No,Name,Gender,Category,Teacher Type,Subjects,Class Incharge,Session
1,Harjot Kaur,Female,General,TGT,"Science, LDP",7th - Uranus,
2,Neha Saini,Female,General,TGT,"SST, LDP, Science",8th - Neptune,`;

const SAMPLE_NON_TEACHING_CSV = `Sr No,Name,Designation,Gender,Contact,Session
1,Pawan Kumar,Clerk,Male,9306222237,
2,Naveen,Clerk,Male,9017777037,`;

export function AdminStaffSection({
  canManageAdmins = false,
  currentUserId,
  initialSubPage = "enrollment",
  attendanceOnly = false,
}: {
  canManageAdmins?: boolean;
  currentUserId?: string;
  initialSubPage?: StaffSubPage;
  attendanceOnly?: boolean;
} = {}) {
  const [subPage, setSubPage] = useState<StaffSubPage>(initialSubPage);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [designations, setDesignations] = useState<DesignationItem[]>([]);
  const [staffAtt, setStaffAtt] = useState<StaffAttendanceItem[]>([]);
  const [search, setSearch] = useState("");
  const [selectedStaffForPerf, setSelectedStaffForPerf] = useState<StaffMember | null>(null);
  const [editingStaff, setEditingStaff] = useState<StaffMember | null>(null);
  const [editEmpCode, setEditEmpCode] = useState("");
  const [editFullName, setEditFullName] = useState("");
  const [editDept, setEditDept] = useState("");
  const [editDesignationId, setEditDesignationId] = useState("");
  const [editDesignationText, setEditDesignationText] = useState("");
  const [editJoiningDate, setEditJoiningDate] = useState("");
  const [editEmpStatus, setEditEmpStatus] = useState("active");
  const [editBaseSalary, setEditBaseSalary] = useState("0.00");
  const [editQualification, setEditQualification] = useState("");
  const [editSpecialization, setEditSpecialization] = useState("");
  const [editPhone, setEditPhone] = useState("");
  const [editGender, setEditGender] = useState("");
  const [editCategory, setEditCategory] = useState("");
  const [editCity, setEditCity] = useState("");
  const [editState, setEditState] = useState("");
  const [editAddress, setEditAddress] = useState("");
  const [savingEdit, setSavingEdit] = useState(false);

  const handleMoveStaffCategory = async (
    s: StaffMember,
    targetCategory: "teacher" | "non_teacher",
  ) => {
    const label = targetCategory === "non_teacher" ? "Non-Teaching" : "Teaching";
    if (!window.confirm(`Move ${s.full_name} to ${label} Staff?`)) return;
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/academics/staff/${s.id}/category`, {
        method: "POST",
        body: JSON.stringify({ target_category: targetCategory }),
      });
      setNotice(`Moved ${s.full_name} to ${label} Staff.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to move ${s.full_name} to ${label}.`);
    }
  };

  const openEditStaff = (s: StaffMember) => {
    setEditingStaff(s);
    setEditEmpCode(s.employee_code);
    setEditFullName(s.full_name);
    setEditDept(s.department);
    setEditDesignationId(s.designation_id ?? "");
    setEditDesignationText(s.designation);
    setEditJoiningDate(s.joining_date);
    setEditEmpStatus(s.employment_status);
    setEditBaseSalary(s.base_salary ?? "0.00");
    setEditQualification(s.qualification ?? "");
    setEditSpecialization(s.specialization ?? "");
    setEditPhone(s.phone ?? "");
    setEditGender(s.gender ?? "");
    setEditCategory(s.category ?? "");
    setEditCity(s.city ?? "");
    setEditState(s.state ?? "");
    setEditAddress(s.address ?? "");
  };

  const handleSaveStaffEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStaff) return;
    setSavingEdit(true);
    setError(null);
    setNotice(null);
    try {
      await updateStaffMember(editingStaff.id, {
        employee_code: editEmpCode.trim(),
        full_name: editFullName.trim(),
        department: editDept.trim(),
        designation_id: editDesignationId || null,
        designation: editDesignationId ? undefined : editDesignationText.trim(),
        joining_date: editJoiningDate || undefined,
        employment_status: editEmpStatus,
        base_salary: editBaseSalary || "0.00",
        qualification: editQualification.trim(),
        specialization: editSpecialization.trim(),
        phone: editPhone.trim() || null,
        gender: editGender || null,
        category: editCategory.trim() || null,
        city: editCity.trim() || null,
        state: editState.trim() || null,
        address: editAddress.trim() || null,
      });
      setNotice(`Updated staff profile for ${editFullName.trim()}.`);
      setEditingStaff(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update staff profile.");
    } finally {
      setSavingEdit(false);
    }
  };

  // Add Staff Form
  const [empCode, setEmpCode] = useState("");
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [gender, setGender] = useState("Female");
  const [city, setCity] = useState("");
  const [stateVal, setStateVal] = useState("");
  const [department, setDepartment] = useState("Academics");
  const [designationId, setDesignationId] = useState("");
  const [qualification, setQualification] = useState("");
  const [isTeacher, setIsTeacher] = useState(true);

  // Add Designation Form
  const [desName, setDesName] = useState("");
  const [desCat, setDesCat] = useState<"teacher" | "non_teacher">("teacher");

  // Non-Teaching Staff Enrollment & Quick Bulk Import
  const [ntEmpCode, setNtEmpCode] = useState("");
  const [ntFullName, setNtFullName] = useState("");
  const [ntDesignation, setNtDesignation] = useState("Clerk");
  const [ntGender, setNtGender] = useState("Male");
  const [ntPhone, setNtPhone] = useState("");
  const [ntDepartment, setNtDepartment] = useState("Administration");
  const [ntEmail, setNtEmail] = useState("");
  const [showNtImport, setShowNtImport] = useState(false);
  const [ntCsvText, setNtCsvText] = useState(SAMPLE_NON_TEACHING_CSV);
  const [ntXlsxBase64, setNtXlsxBase64] = useState<string | null>(null);
  const [ntFileName, setNtFileName] = useState<string | null>(null);
  const [importingNt, setImportingNt] = useState(false);

  // Bulk Upload (Excel .xlsx / CSV)
  const [csvText, setCsvText] = useState(SAMPLE_STAFF_CSV);
  const [xlsxBase64, setXlsxBase64] = useState<string | null>(null);
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [importMode, setImportMode] = useState<"upsert" | "create_only">("upsert");
  const [bulkCategory, setBulkCategory] = useState<"" | "teacher" | "non_teacher">("");
  const [importingStaff, setImportingStaff] = useState(false);
  const [csvResult, setCsvResult] = useState<StaffBulkImportResult | null>(null);

  // Staff daily attendance locked to today's current date & filters
  const [attDate, setAttDate] = useState(() => {
    try {
      return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    } catch {
      return new Date().toISOString().slice(0, 10);
    }
  });
  const [isStaffAttSubmitted, setIsStaffAttSubmitted] = useState(false);
  const [savingStaffAtt, setSavingStaffAtt] = useState(false);
  const [attStatuses, setAttStatuses] = useState<Record<string, string>>({});
  const [attSearch, setAttSearch] = useState("");
  const [attTypeFilter, setAttTypeFilter] = useState<"all" | "teaching" | "non_teaching">("all");
  const [attStatusFilter, setAttStatusFilter] = useState("all");
  const [calendarStaffId, setCalendarStaffId] = useState("all");

  // Designation filters
  const [desSearch, setDesSearch] = useState("");
  const [desCatFilter, setDesCatFilter] = useState<"all" | "teacher" | "non_teacher">("all");

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [sList, dList, attList, todayInfo] = await Promise.all([
        apiRequest<StaffMember[]>("/academics/staff"),
        listDesignations(),
        listMyOrSchoolStaffAttendance().catch(() => []),
        getAttendanceToday().catch(() => null),
      ]);
      const resolvedToday = todayInfo?.today || attDate;
      if (todayInfo?.today && todayInfo.today !== attDate) {
        setAttDate(todayInfo.today);
      }
      setStaff(sList);
      setDesignations(dList);
      setStaffAtt(attList);
      if (dList.length > 0 && !designationId) {
        setDesignationId(dList[0].id);
      }
      const map: Record<string, string> = {};
      for (const s of sList) {
        map[s.id] = "present";
      }
      let hasTodayRecords = false;
      for (const a of attList) {
        if (a.attendance_date === resolvedToday) {
          map[a.staff_id] = a.status;
          hasTodayRecords = true;
        }
      }
      setAttStatuses(map);
      setIsStaffAttSubmitted(hasTodayRecords);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load staff data.");
    }
  }, [attDate, designationId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleAddStaff(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const chosenDes = designations.find((d) => d.id === designationId);
    try {
      await apiRequest("/academics/staff", {
        method: "POST",
        body: JSON.stringify({
          employee_code: empCode.trim().toUpperCase(),
          full_name: fullName.trim(),
          email: email.trim() || null,
          phone: phone.trim() || null,
          gender,
          city: city.trim() || null,
          state: stateVal.trim() || null,
          department: department.trim(),
          designation: chosenDes?.name ?? "Teacher",
          designation_id: designationId || null,
          qualification: qualification.trim(),
          joining_date: new Date().toISOString().slice(0, 10),
          is_teacher: isTeacher,
        }),
      });
      setEmpCode("");
      setFullName("");
      setEmail("");
      setPhone("");
      setNotice("Staff member enrolled successfully.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add staff member.");
    }
  }

  function generateNextNonTeachingCode(): string {
    const used = new Set(staff.map((s) => s.employee_code.trim().toUpperCase()));
    let seq = 1;
    while (used.has(`EMP-${String(seq).padStart(3, "0")}`)) {
      seq += 1;
    }
    return `EMP-${String(seq).padStart(3, "0")}`;
  }

  async function handleAddNonTeachingStaff(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const code = ntEmpCode.trim().toUpperCase() || generateNextNonTeachingCode();
    const matchedDes = designations.find(
      (d) =>
        d.category === "non_teacher" &&
        d.name.trim().toLowerCase() === ntDesignation.trim().toLowerCase(),
    );
    try {
      await apiRequest("/academics/staff", {
        method: "POST",
        body: JSON.stringify({
          employee_code: code,
          full_name: ntFullName.trim(),
          email: ntEmail.trim() || null,
          phone: ntPhone.trim() || null,
          gender: ntGender,
          department: ntDepartment.trim() || "Administration",
          designation: ntDesignation.trim() || "Clerk",
          designation_id: matchedDes?.id ?? null,
          joining_date: new Date().toISOString().slice(0, 10),
          is_teacher: false,
        }),
      });
      setNtEmpCode("");
      setNtFullName("");
      setNtPhone("");
      setNtEmail("");
      setNotice(`Enrolled non-teaching staff member ${ntFullName.trim()} (${code}).`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to enroll non-teaching staff.");
    }
  }

  function handleNtFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setNtFileName(file.name);
    const ext = file.name.split(".").pop()?.toLowerCase();
    if (ext === "xlsx") {
      const reader = new FileReader();
      reader.onload = () => {
        const res = typeof reader.result === "string" ? reader.result : "";
        const b64 = res.includes(",") ? res.split(",", 2)[1] : res;
        setNtXlsxBase64(b64);
      };
      reader.readAsDataURL(file);
    } else {
      setNtXlsxBase64(null);
      const reader = new FileReader();
      reader.onload = () => {
        setNtCsvText(typeof reader.result === "string" ? reader.result : "");
      };
      reader.readAsText(file);
    }
  }

  async function handleRunNtImport() {
    setError(null);
    setNotice(null);
    setImportingNt(true);
    try {
      const res = await bulkImportStaff({
        file_format: ntXlsxBase64 ? "xlsx" : "csv",
        xlsx_base64: ntXlsxBase64 ?? undefined,
        csv_text: ntXlsxBase64 ? undefined : ntCsvText,
        mode: "upsert",
        staff_category: "non_teacher",
        dry_run: false,
      });
      const upd = res.updated_count ?? 0;
      setNotice(
        `Non-Teaching Staff import complete: ${res.created_count} added, ${upd} updated, ${res.error_count} error(s).`,
      );
      setShowNtImport(false);
      setNtXlsxBase64(null);
      setNtFileName(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Non-teaching staff import failed.");
    } finally {
      setImportingNt(false);
    }
  }

  async function handleAddDesignation(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await createDesignation({ name: desName.trim(), category: desCat });
      setDesName("");
      setNotice("Designation saved.");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save designation.");
    }
  }

  async function handleDeleteDesignation(d: DesignationItem) {
    if (!window.confirm(`Delete designation "${d.name}"?`)) return;
    setError(null);
    setNotice(null);
    try {
      await deleteDesignation(d.id);
      setNotice(`Deleted designation "${d.name}".`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to delete designation.");
    }
  }

  async function handleSaveStaffAttendance() {
    if (isStaffAttSubmitted || savingStaffAtt) return;
    setError(null);
    setNotice(null);
    setSavingStaffAtt(true);
    try {
      await apiRequest("/attendance/staff/mark", {
        method: "POST",
        body: JSON.stringify({
          attendance_date: attDate,
          entries: staff.map((s) => ({
            staff_id: s.id,
            status: attStatuses[s.id] ?? "present",
          })),
        }),
      });
      setIsStaffAttSubmitted(true);
      setNotice(`Submitted and locked staff attendance for ${attDate}.`);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save staff attendance.");
    } finally {
      setSavingStaffAtt(false);
    }
  }

  function handleStaffFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setCsvResult(null);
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

  async function runStaffBulkImport(dryRun: boolean) {
    setError(null);
    setNotice(null);
    setImportingStaff(true);
    try {
      const res = await bulkImportStaff({
        file_format: xlsxBase64 ? "xlsx" : "csv",
        xlsx_base64: xlsxBase64 ?? undefined,
        csv_text: xlsxBase64 ? undefined : csvText,
        mode: importMode,
        staff_category: bulkCategory || undefined,
        dry_run: dryRun,
      });
      setCsvResult(res);
      if (!dryRun) {
        const upd = res.updated_count ?? 0;
        const subj = res.subjects_created ?? 0;
        const sec = res.sections_assigned ?? 0;
        setNotice(
          `Bulk teacher/staff import complete: ${res.created_count} added, ${upd} updated` +
            (subj > 0 || sec > 0
              ? ` (${subj} new subject(s), ${sec} class-incharge section(s) linked)`
              : "") +
            `, ${res.error_count} error(s).`,
        );
        await loadAll();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bulk staff import failed.");
    } finally {
      setImportingStaff(false);
    }
  }

  function handleExportStaffCsv() {
    const esc = (v: string | number | null | undefined) =>
      `"${String(v ?? "").replace(/"/g, '""')}"`;
    const header = "Sr No,Name,Gender,Category,Teacher Type,Subjects,Class Incharge,Session\n";
    const rows = filteredStaff
      .map((s, i) =>
        [
          i + 1,
          esc(s.full_name),
          esc(s.gender),
          esc(s.category),
          esc(s.designation),
          esc(s.specialization),
          esc(s.class_incharge),
          esc(""),
        ].join(","),
      )
      .join("\n");
    const blob = new Blob([header + rows], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Teacher_Report.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  const isTeachingMember = (s: StaffMember) =>
    Boolean(s.teacher_id) || s.designation_category === "teacher";

  const teachingStaffAll = staff.filter(isTeachingMember);
  const nonTeachingStaffAll = staff.filter((s) => !isTeachingMember(s));

  const matchesSearch = (s: StaffMember) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      s.full_name.toLowerCase().includes(q) ||
      s.employee_code.toLowerCase().includes(q) ||
      s.designation.toLowerCase().includes(q) ||
      (s.phone ?? "").toLowerCase().includes(q) ||
      (s.specialization ?? "").toLowerCase().includes(q) ||
      (s.class_incharge ?? "").toLowerCase().includes(q)
    );
  };

  const filteredStaff = teachingStaffAll.filter(matchesSearch);
  const filteredNonTeachingStaff = nonTeachingStaffAll.filter(matchesSearch);

  function handleExportNonTeachingCsv() {
    const esc = (v: string | number | null | undefined) =>
      `"${String(v ?? "").replace(/"/g, '""')}"`;
    const header = "Sr No,Name,Designation,Gender,Contact,Session\n";
    const rows = filteredNonTeachingStaff
      .map((s, i) =>
        [
          i + 1,
          esc(s.full_name),
          esc(s.designation),
          esc(s.gender),
          esc(s.phone),
          esc(""),
        ].join(","),
      )
      .join("\n");
    const blob = new Blob([header + rows], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "Non_Teaching_Staff_Report.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title={attendanceOnly ? "Teacher & Staff Attendance" : "Staff Management"}
        subtitle={
          attendanceOnly
            ? "Daily teacher and staff attendance register (locked to current date) and attendance calendar"
            : "Teaching faculty, non-teaching support staff, attendance, designations, bulk upload, and session performance"
        }
      />

      {!attendanceOnly ? (
        <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
          {(
            [
              { id: "enrollment", label: `Teaching Staff (${teachingStaffAll.length})` },
              { id: "non_teaching", label: `Non-Teaching Staff (${nonTeachingStaffAll.length})` },
              { id: "attendance", label: "Staff Attendance" },
              { id: "designations", label: "Add Designation" },
              { id: "bulk_upload", label: "Bulk Upload" },
              { id: "performance", label: "Staff Performance" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setSubPage(tab.id);
                setSelectedStaffForPerf(null);
              }}
              className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
                subPage === tab.id
                  ? "border-blue-600 bg-blue-600 text-white"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      ) : null}

      {error ? <Alert title="Staff management notice">{error}</Alert> : null}
      {notice ? (
        <Alert title="Success" tone="success">
          {notice}
        </Alert>
      ) : null}

      {subPage === "enrollment" ? (
        <div className="space-y-5">
          <Card className="space-y-3">
            <h3 className="text-sm font-semibold">Enroll New Staff / Teacher</h3>
            <form onSubmit={handleAddStaff} className="grid gap-3 md:grid-cols-4">
              <Input
                label="Employee Code"
                value={empCode}
                onChange={(e) => setEmpCode(e.target.value)}
                placeholder="EMP-101"
                required
              />
              <Input
                label="Full Name"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Gurpreet Kaur"
                required
              />
              <Input
                label="Email (for login)"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="teacher@school.edu"
              />
              <Select
                label="Designation"
                value={designationId}
                onChange={(e) => {
                  const id = e.target.value;
                  setDesignationId(id);
                  const d = designations.find((x) => x.id === id);
                  if (d) setIsTeacher(d.category === "teacher");
                }}
              >
                {designations.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name} ({d.category === "teacher" ? "Teacher" : "Non-Teacher"})
                  </option>
                ))}
              </Select>
              <Input
                label="Phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="9876543210"
              />
              <Select label="Gender" value={gender} onChange={(e) => setGender(e.target.value)}>
                <option value="Female">Female</option>
                <option value="Male">Male</option>
                <option value="Other">Other</option>
              </Select>
              <Input
                label="City"
                value={city}
                onChange={(e) => setCity(e.target.value)}
                placeholder="Sirsa"
              />
              <Input
                label="State"
                value={stateVal}
                onChange={(e) => setStateVal(e.target.value)}
                placeholder="Haryana"
              />
              <Input
                label="Department"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="Academics"
              />
              <Input
                label="Qualification"
                value={qualification}
                onChange={(e) => setQualification(e.target.value)}
                placeholder="BA / M.Sc"
              />
              <label className="flex items-center gap-2 pt-5 text-xs font-medium">
                <input
                  type="checkbox"
                  checked={isTeacher}
                  onChange={(e) => setIsTeacher(e.target.checked)}
                />
                Create Teacher Profile
              </label>
              <div className="flex items-end">
                <Button type="submit" className="w-full">
                  Save Staff Member
                </Button>
              </div>
            </form>
          </Card>

          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Staff Directory ({filteredStaff.length})</h3>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name, code, subjects, class incharge..."
                  className="w-64 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
                <Button size="sm" variant="secondary" onClick={handleExportStaffCsv}>
                  Export CSV
                </Button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="px-3 py-2 font-semibold">Code</th>
                    <th className="px-3 py-2 font-semibold">Name</th>
                    <th className="px-3 py-2 font-semibold">Type / Designation</th>
                    <th className="px-3 py-2 font-semibold">Subjects</th>
                    <th className="px-3 py-2 font-semibold">Class Incharge</th>
                    <th className="px-3 py-2 font-semibold">Category</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                    <th className="px-3 py-2 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredStaff.map((s) => (
                    <tr key={s.id}>
                      <td className="px-3 py-2 font-medium tabular-nums">{s.employee_code}</td>
                      <td className="px-3 py-2 font-medium text-slate-900">
                        <div className="inline-flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditStaff(s)}
                            className="text-left text-blue-600 hover:underline"
                          >
                            {s.full_name}
                          </button>
                          {s.is_admin ? <Badge tone="blue">Admin</Badge> : null}
                        </div>
                      </td>
                      <td className="px-3 py-2">{s.designation}</td>
                      <td className="max-w-xs truncate px-3 py-2 text-slate-600"title={s.specialization ?? ""}>
                        {s.specialization || "—"}
                      </td>
                      <td className="px-3 py-2 font-medium">{s.class_incharge || "—"}</td>
                      <td className="px-3 py-2 text-slate-500">{s.category ?? "—"}</td>
                      <td className="px-3 py-2">
                        <Badge tone={s.employment_status === "active" ? "green" : "red"}>
                          {s.employment_status}
                        </Badge>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {canManageAdmins && (!s.user_id || s.user_id !== currentUserId) ? (
                            <Button
                              size="sm"
                              variant={s.is_admin ? "secondary" : "primary"}
                              onClick={async () => {
                                const nextMakeAdmin = !s.is_admin;
                                if (
                                  !window.confirm(
                                    nextMakeAdmin
                                      ? `Grant Administrator privileges to "${s.full_name}"?`
                                      : `Remove Administrator privileges from "${s.full_name}" and restore their Teacher role?`,
                                  )
                                ) {
                                  return;
                                }
                                setError(null);
                                setNotice(null);
                                try {
                                  await apiRequest(`/academics/staff/${s.id}/admin-access`, {
                                    method: "POST",
                                    body: JSON.stringify({ make_admin: nextMakeAdmin }),
                                  });
                                  setNotice(
                                    nextMakeAdmin
                                      ? `${s.full_name} is now an Administrator.`
                                      : `Removed Administrator privileges from ${s.full_name}.`,
                                  );
                                  await loadAll();
                                } catch (err) {
                                  setError(
                                    err instanceof Error
                                      ? err.message
                                      : "Failed to update Administrator privileges.",
                                  );
                                }
                              }}
                            >
                              {s.is_admin ? "Remove Admin" : "Make Admin"}
                            </Button>
                          ) : null}
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => void handleMoveStaffCategory(s, "non_teacher")}
                          >
                            To Non-Teaching
                          </Button>
                          <Button size="sm" variant="secondary" onClick={() => openEditStaff(s)}>
                            Edit
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={async () => {
                              await updateStaffMember(s.id, {
                                employment_status:
                                  s.employment_status === "active" ? "inactive" : "active",
                              });
                              await loadAll();
                            }}
                          >
                            {s.employment_status === "active" ? "Deactivate" : "Activate"}
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={async () => {
                              if (
                                !window.confirm(
                                  `Permanently delete staff member "${s.full_name}" (${s.employee_code})?`,
                                )
                              ) {
                                return;
                              }
                              setError(null);
                              setNotice(null);
                              try {
                                await deleteStaffMember(s.id);
                                setNotice(`Deleted staff member ${s.full_name}.`);
                                await loadAll();
                              } catch (err) {
                                setError(
                                  err instanceof Error ? err.message : "Failed to delete staff member.",
                                );
                              }
                            }}
                          >
                            Delete
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      ) : subPage === "non_teaching" ? (
        <div className="space-y-5">
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold">Enroll Non-Teaching Staff</h3>
                <p className="text-xs text-slate-500">
                  Add clerks, accountants, receptionists, transport/support staff, or office personnel.
                </p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => setShowNtImport((v) => !v)}
              >
                {showNtImport
                  ? "Close Excel / CSV Import"
                  : "Import Non-Teaching Excel / CSV"}
              </Button>
            </div>
            <form onSubmit={handleAddNonTeachingStaff} className="grid gap-3 md:grid-cols-4">
              <Input
                label="Employee Code (blank = auto)"
                value={ntEmpCode}
                onChange={(e) => setNtEmpCode(e.target.value)}
                placeholder="EMP-001"
              />
              <Input
                label="Full Name"
                value={ntFullName}
                onChange={(e) => setNtFullName(e.target.value)}
                placeholder="Pawan Kumar"
                required
              />
              <Input
                label="Designation"
                value={ntDesignation}
                onChange={(e) => setNtDesignation(e.target.value)}
                placeholder="Clerk"
                list="non-teaching-designations"
                required
              />
              <datalist id="non-teaching-designations">
                {designations
                  .filter((d) => d.category === "non_teacher")
                  .map((d) => (
                    <option key={d.id} value={d.name} />
                  ))}
              </datalist>
              <Select
                label="Gender"
                value={ntGender}
                onChange={(e) => setNtGender(e.target.value)}
              >
                <option value="Male">Male</option>
                <option value="Female">Female</option>
                <option value="Other">Other</option>
              </Select>
              <Input
                label="Contact / Phone"
                value={ntPhone}
                onChange={(e) => setNtPhone(e.target.value)}
                placeholder="9306222237"
              />
              <Input
                label="Department"
                value={ntDepartment}
                onChange={(e) => setNtDepartment(e.target.value)}
                placeholder="Administration"
              />
              <Input
                label="Login Email (optional)"
                type="email"
                value={ntEmail}
                onChange={(e) => setNtEmail(e.target.value)}
                placeholder="clerk@school.edu"
              />
              <div className="flex items-end">
                <Button type="submit" className="w-full">
                  Save Non-Teaching Staff
                </Button>
              </div>
            </form>
          </Card>

          {showNtImport ? (
            <Card className="space-y-3">
              <div>
                <h3 className="text-sm font-semibold">
                  Import Non-Teaching Staff Report (Excel .xlsx / CSV)
                </h3>
                <p className="text-xs text-slate-500">
                  Supports{" "}
                  <span className="font-mono">
                    Sr No, Name, Designation, Gender, Contact, Session
                  </span>{" "}
                  (auto-assigns <span className="font-mono">EMP-xxx</span> codes, creates missing
                  non-teaching designations like <span className="font-mono">Clerk</span>, and
                  updates existing employees by Name or Code).
                </p>
              </div>
              <label className="block space-y-1 text-xs font-medium">
                <span>Select Non-Teaching Excel (.xlsx) or CSV (.csv)</span>
                <input
                  type="file"
                  accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                  onChange={handleNtFileSelect}
                  className="block w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
              </label>
              {ntXlsxBase64 ? (
                <div className="flex items-center justify-between rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
                  <span>
                    Loaded Excel workbook: <strong className="font-mono">{ntFileName}</strong>
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setNtXlsxBase64(null);
                      setNtFileName(null);
                    }}
                  >
                    Clear File
                  </Button>
                </div>
              ) : (
                <textarea
                  rows={5}
                  value={ntCsvText}
                  onChange={(e) => setNtCsvText(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white p-3 font-mono text-xs"
                />
              )}
              <div className="flex justify-end gap-2">
                <Button variant="secondary" onClick={() => setShowNtImport(false)}>
                  Cancel
                </Button>
                <Button disabled={importingNt} onClick={() => void handleRunNtImport()}>
                  {importingNt ? "Importing..." : "Import & Update Non-Teaching Staff"}
                </Button>
              </div>
            </Card>
          ) : null}

          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">
                Non-Teaching Staff Directory ({filteredNonTeachingStaff.length})
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search name, code, designation, phone..."
                  className="w-64 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
                <Button size="sm" variant="secondary" onClick={handleExportNonTeachingCsv}>
                  Export Non-Teaching CSV
                </Button>
              </div>
            </div>
            {filteredNonTeachingStaff.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No non-teaching staff records found. Use the form above or click{" "}
                <strong>Import Non-Teaching Excel / CSV</strong> to add clerks and support staff.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-3 py-2 font-semibold">Sr No</th>
                      <th className="px-3 py-2 font-semibold">Code</th>
                      <th className="px-3 py-2 font-semibold">Name</th>
                      <th className="px-3 py-2 font-semibold">Designation</th>
                      <th className="px-3 py-2 font-semibold">Gender</th>
                      <th className="px-3 py-2 font-semibold">Contact</th>
                      <th className="px-3 py-2 font-semibold">Department</th>
                      <th className="px-3 py-2 font-semibold">Status</th>
                      <th className="px-3 py-2 text-right font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredNonTeachingStaff.map((s, idx) => (
                      <tr key={s.id}>
                        <td className="px-3 py-2 font-mono text-slate-500">{idx + 1}</td>
                        <td className="px-3 py-2 font-medium tabular-nums">{s.employee_code}</td>
                        <td className="px-3 py-2 font-medium text-slate-900">
                          <button
                            type="button"
                            onClick={() => openEditStaff(s)}
                            className="text-left text-blue-600 hover:underline"
                          >
                            {s.full_name}
                          </button>
                        </td>
                        <td className="px-3 py-2 font-medium">{s.designation}</td>
                        <td className="px-3 py-2">{s.gender || "—"}</td>
                        <td className="px-3 py-2 font-mono">{s.phone || "—"}</td>
                        <td className="px-3 py-2 text-slate-500">{s.department || "—"}</td>
                        <td className="px-3 py-2">
                          <Badge tone={s.employment_status === "active" ? "green" : "red"}>
                            {s.employment_status}
                          </Badge>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => void handleMoveStaffCategory(s, "teacher")}
                            >
                              To Teaching
                            </Button>
                            <Button size="sm" variant="secondary" onClick={() => openEditStaff(s)}>
                              Edit
                            </Button>
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={async () => {
                                await updateStaffMember(s.id, {
                                  employment_status:
                                    s.employment_status === "active" ? "inactive" : "active",
                                });
                                await loadAll();
                              }}
                            >
                              {s.employment_status === "active" ? "Deactivate" : "Activate"}
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={async () => {
                                if (
                                  !window.confirm(
                                    `Permanently delete non-teaching staff "${s.full_name}" (${s.employee_code})?`,
                                  )
                                ) {
                                  return;
                                }
                                setError(null);
                                setNotice(null);
                                try {
                                  await deleteStaffMember(s.id);
                                  setNotice(`Deleted non-teaching staff member ${s.full_name}.`);
                                  await loadAll();
                                } catch (err) {
                                  setError(
                                    err instanceof Error
                                      ? err.message
                                      : "Failed to delete staff member.",
                                  );
                                }
                              }}
                            >
                              Delete
                            </Button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      ) : subPage === "attendance" ? (
        <div className="space-y-5">
          {(() => {
            const q = attSearch.trim().toLowerCase();
            const filteredAttStaff = staff.filter((s) => {
              const isT = isTeachingMember(s);
              if (attTypeFilter === "teaching" && !isT) return false;
              if (attTypeFilter === "non_teaching" && isT) return false;
              const curSt = attStatuses[s.id] ?? "present";
              if (attStatusFilter !== "all" && curSt !== attStatusFilter) return false;
              if (!q) return true;
              return (
                s.full_name.toLowerCase().includes(q) ||
                s.employee_code.toLowerCase().includes(q) ||
                s.designation.toLowerCase().includes(q) ||
                (s.department ?? "").toLowerCase().includes(q)
              );
            });
            const presentCnt = staff.filter((s) => (attStatuses[s.id] ?? "present") === "present").length;
            const absentCnt = staff.filter((s) => (attStatuses[s.id] ?? "present") === "absent").length;
            const leaveCnt = staff.filter((s) => (attStatuses[s.id] ?? "present") === "on_leave").length;
            const lateCnt = staff.filter((s) => (attStatuses[s.id] ?? "present") === "late").length;
            const calRecords = (
              calendarStaffId === "all"
                ? staffAtt
                : staffAtt.filter((a) => a.staff_id === calendarStaffId)
            ).map((a) => ({
              date: a.attendance_date,
              status: a.status,
              remarks: a.remarks ?? undefined,
            }));

            return (
              <>
                <Card className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold">Daily Staff Attendance Register</h3>
                      <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
                        <Badge tone="neutral">Total: {staff.length}</Badge>
                        <Badge tone="green">Present: {presentCnt}</Badge>
                        <Badge tone="red">Absent: {absentCnt}</Badge>
                        {leaveCnt > 0 ? <Badge tone="amber">Leave: {leaveCnt}</Badge> : null}
                        {lateCnt > 0 ? <Badge tone="amber">Late: {lateCnt}</Badge> : null}
                        {isStaffAttSubmitted ? <Badge tone="blue">Locked</Badge> : null}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={isStaffAttSubmitted || filteredAttStaff.length === 0}
                        onClick={() => {
                          const next = { ...attStatuses };
                          for (const s of filteredAttStaff) {
                            next[s.id] = "present";
                          }
                          setAttStatuses(next);
                        }}
                      >
                        Mark Shown Present
                      </Button>
                      <span
                        aria-label="Current staff attendance date"
                        className="inline-flex items-center rounded-md border border-slate-300 bg-slate-100 px-2.5 py-1.5 text-xs font-semibold text-slate-700"
                      >
                        Today: {attDate} (Locked)
                      </span>
                      <Button
                        size="sm"
                        onClick={handleSaveStaffAttendance}
                        disabled={isStaffAttSubmitted || savingStaffAtt || staff.length === 0}
                      >
                        {isStaffAttSubmitted
                          ? "Submitted & Locked"
                          : savingStaffAtt
                            ? "Submitting..."
                            : "Save Staff Attendance"}
                      </Button>
                    </div>
                  </div>

                  {isStaffAttSubmitted ? (
                    <Alert
                      title={`Staff Attendance Submitted & Locked (${attDate})`}
                      tone="success"
                    >
                      Today&apos;s staff attendance has already been submitted and permanently
                      locked. Submitted records cannot be modified.
                    </Alert>
                  ) : null}

                  <div className="grid gap-2 sm:grid-cols-3">
                    <input
                      type="text"
                      value={attSearch}
                      onChange={(e) => setAttSearch(e.target.value)}
                      placeholder="Search staff name, code, or designation..."
                      className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    />
                    <select
                      value={attTypeFilter}
                      onChange={(e) =>
                        setAttTypeFilter(e.target.value as "all" | "teaching" | "non_teaching")
                      }
                      className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    >
                      <option value="all">All Staff (Teaching + Non-Teaching)</option>
                      <option value="teaching">Teaching Staff Only</option>
                      <option value="non_teaching">Non-Teaching Staff Only</option>
                    </select>
                    <select
                      value={attStatusFilter}
                      onChange={(e) => setAttStatusFilter(e.target.value)}
                      className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    >
                      <option value="all">All Attendance Statuses</option>
                      <option value="present">Present</option>
                      <option value="absent">Absent</option>
                      <option value="on_leave">Leave</option>
                      <option value="late">Late</option>
                    </select>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                          <th className="px-3 py-2 font-semibold">Code</th>
                          <th className="px-3 py-2 font-semibold">Staff Member</th>
                          <th className="px-3 py-2 font-semibold">Designation</th>
                          <th className="px-3 py-2 font-semibold">Category</th>
                          <th className="px-3 py-2 text-right font-semibold">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {filteredAttStaff.map((s) => (
                          <tr key={s.id}>
                            <td className="px-3 py-2 font-mono">{s.employee_code}</td>
                            <td className="px-3 py-2 font-medium">{s.full_name}</td>
                            <td className="px-3 py-2 text-slate-500">{s.designation}</td>
                            <td className="px-3 py-2">
                              <Badge tone={isTeachingMember(s) ? "blue" : "neutral"}>
                                {isTeachingMember(s) ? "Teaching" : "Non-Teaching"}
                              </Badge>
                            </td>
                            <td className="px-3 py-2 text-right">
                              <select
                                disabled={isStaffAttSubmitted}
                                value={attStatuses[s.id] ?? "present"}
                                onChange={(e) =>
                                  setAttStatuses((prev) => ({ ...prev, [s.id]: e.target.value }))
                                }
                                className="rounded border border-slate-300 bg-white px-2 py-1 text-xs disabled:opacity-60"
                              >
                                <option value="present">Present</option>
                                <option value="absent">Absent</option>
                                <option value="on_leave">Leave</option>
                                <option value="late">Late</option>
                              </select>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>

                <div className="space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-600">
                      Filter Attendance Calendar by Staff Member:
                    </span>
                    <select
                      value={calendarStaffId}
                      onChange={(e) => setCalendarStaffId(e.target.value)}
                      className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                    >
                      <option value="all">All Staff Combined</option>
                      {staff.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.full_name} ({s.employee_code} — {s.designation})
                        </option>
                      ))}
                    </select>
                  </div>
                  <AttendanceCalendar
                    title="School Staff Attendance Calendar"
                    records={calRecords}
                  />
                </div>
              </>
            );
          })()}
        </div>
      ) : subPage === "designations" ? (
        <div className="space-y-5">
          <Card className="space-y-3">
            <h3 className="text-sm font-semibold">Create New Designation</h3>
            <form onSubmit={handleAddDesignation} className="grid gap-3 md:grid-cols-3">
              <Input
                label="Designation Name"
                value={desName}
                onChange={(e) => setDesName(e.target.value)}
                placeholder="e.g. PGT Teacher, Clerk"
                required
              />
              <Select
                label="Designation Type"
                value={desCat}
                onChange={(e) => setDesCat(e.target.value as "teacher" | "non_teacher")}
              >
                <option value="teacher">Teacher</option>
                <option value="non_teacher">Non-Teacher</option>
              </Select>
              <div className="flex items-end">
                <Button type="submit" className="w-full">
                  Save Designation
                </Button>
              </div>
            </form>
          </Card>

          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Existing Designations</h3>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={desSearch}
                  onChange={(e) => setDesSearch(e.target.value)}
                  placeholder="Search designation..."
                  className="w-52 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
                <select
                  value={desCatFilter}
                  onChange={(e) =>
                    setDesCatFilter(e.target.value as "all" | "teacher" | "non_teacher")
                  }
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                >
                  <option value="all">All Categories</option>
                  <option value="teacher">Teacher</option>
                  <option value="non_teacher">Non-Teacher</option>
                </select>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="px-3 py-2 font-semibold">Sr. No.</th>
                    <th className="px-3 py-2 font-semibold">Designation ID</th>
                    <th className="px-3 py-2 font-semibold">Designation Name</th>
                    <th className="px-3 py-2 font-semibold">Category</th>
                    <th className="px-3 py-2 text-right font-semibold">Assigned Staff</th>
                    <th className="px-3 py-2 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {designations
                    .filter((d) => {
                      if (desCatFilter !== "all" && d.category !== desCatFilter) return false;
                      if (!desSearch.trim()) return true;
                      return d.name.toLowerCase().includes(desSearch.trim().toLowerCase());
                    })
                    .map((d, idx) => (
                    <tr key={d.id}>
                      <td className="px-3 py-2 tabular-nums">{idx + 1}</td>
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-500">{d.id}</td>
                      <td className="px-3 py-2 font-medium text-slate-900">
                        {d.name}
                      </td>
                      <td className="px-3 py-2">
                        <Badge tone={d.category === "teacher" ? "blue" : "neutral"}>
                          {d.category === "teacher" ? "Teacher" : "Non-Teacher"}
                        </Badge>
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">{d.staff_count}</td>
                      <td className="px-3 py-2 text-right">
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => handleDeleteDesignation(d)}
                        >
                          Delete
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      ) : subPage === "bulk_upload" ? (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold">
                Bulk Teacher &amp; Staff Import / Update (Excel .xlsx / CSV)
              </h3>
              <p className="text-xs text-slate-500">
                Supports the school&apos;s Teacher sheet (
                <span className="font-mono">
                  Sr No, Name, Gender, Category, Teacher Type, Subjects, Class Incharge, Session
                </span>
                ) as well as standard Staff CSVs. Automatically creates/updates teacher profiles,
                subjects, class-incharge assignments, and subject allocations.
              </p>
            </div>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                const blob = new Blob([SAMPLE_STAFF_CSV], { type: "text/csv" });
                const url = URL.createObjectURL(blob);
                const a = document.createElement("a");
                a.href = url;
                a.download = "teacher_import_template.csv";
                a.click();
                URL.revokeObjectURL(url);
              }}
            >
              Download Sample Template
            </Button>
          </div>

          <div className="grid gap-3 md:grid-cols-3">
            <label className="space-y-1 text-xs font-medium">
              <span>Select Excel (.xlsx) or CSV (.csv) File</span>
              <input
                type="file"
                accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                onChange={handleStaffFileSelect}
                className="block w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
            </label>
            <Select
              label="Sheet Category"
              value={bulkCategory}
              onChange={(e) => {
                const cat = e.target.value as "" | "teacher" | "non_teacher";
                setBulkCategory(cat);
                if (!xlsxBase64 && !selectedFileName) {
                  setCsvText(
                    cat === "non_teacher" ? SAMPLE_NON_TEACHING_CSV : SAMPLE_STAFF_CSV,
                  );
                }
              }}
            >
              <option value="">Auto-Detect (Teachers or Non-Teaching)</option>
              <option value="teacher">Teaching Staff (Teacher Report)</option>
              <option value="non_teacher">Non-Teaching Staff (Clerks / Support)</option>
            </Select>
            <Select
              label="Import Mode"
              value={importMode}
              onChange={(e) => setImportMode(e.target.value as "upsert" | "create_only")}
            >
              <option value="upsert">Bulk Add + Update Existing (by Name / Employee Code)</option>
              <option value="create_only">Add New Staff Only (skip duplicates)</option>
            </Select>
          </div>

          {xlsxBase64 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
              <span>
                Excel workbook loaded in memory:{" "}
                <strong className="font-mono">{selectedFileName}</strong> (no raw file stored on
                server)
              </span>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => {
                  setXlsxBase64(null);
                  setSelectedFileName(null);
                }}
              >
                Clear File &amp; Paste CSV Instead
              </Button>
            </div>
          ) : (
            <textarea
              rows={8}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder="Sr No,Name,Gender,Category,Teacher Type,Subjects,Class Incharge,Session"
              className="w-full rounded-md border border-slate-300 bg-white p-3 font-mono text-xs"
            />
          )}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              disabled={importingStaff}
              onClick={() => void runStaffBulkImport(true)}
            >
              {importingStaff ? "Processing..." : "Validate Preview"}
            </Button>
            <Button disabled={importingStaff} onClick={() => void runStaffBulkImport(false)}>
              {importingStaff
                ? "Importing..."
                : importMode === "upsert"
                  ? "Import & Bulk Update Teachers / Staff"
                  : "Import New Teachers / Staff"}
            </Button>
            {selectedFileName && !xlsxBase64 ? (
              <span className="text-xs text-slate-500">Loaded CSV: {selectedFileName}</span>
            ) : null}
          </div>

          {csvResult ? (
            <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs">
              <p className="font-semibold">
                {csvResult.dry_run ? "Validation Preview:" : "Import Summary:"}{" "}
                {csvResult.valid_count} valid row(s), {csvResult.created_count} added,{" "}
                {csvResult.updated_count ?? 0} updated, {csvResult.error_count} error(s)
              </p>
              {csvResult.errors.map((err, i) => (
                <p key={i} className="text-rose-600">
                  Row {err.row}: {err.error}
                </p>
              ))}
              {csvResult.preview && csvResult.preview.length > 0 ? (
                <div className="max-h-60 overflow-auto rounded border border-slate-200 bg-white">
                  <table className="w-full text-left text-[11px]">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50">
                        <th className="px-2 py-1.5">Row</th>
                        <th className="px-2 py-1.5">Action</th>
                        <th className="px-2 py-1.5">Code</th>
                        <th className="px-2 py-1.5">Name</th>
                        <th className="px-2 py-1.5">Type</th>
                        <th className="px-2 py-1.5">Subjects</th>
                        <th className="px-2 py-1.5">Class Incharge</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {csvResult.preview.slice(0, 50).map((row, idx) => (
                        <tr key={idx}>
                          <td className="px-2 py-1 tabular-nums">{row.row}</td>
                          <td className="px-2 py-1">
                            <Badge tone={row.action === "update" ? "amber" : "green"}>
                              {String(row.action ?? "create")}
                            </Badge>
                          </td>
                          <td className="px-2 py-1 font-mono">{row.employee_code}</td>
                          <td className="px-2 py-1 font-medium">{row.full_name}</td>
                          <td className="px-2 py-1">{row.designation}</td>
                          <td className="max-w-xs truncate px-2 py-1">{row.subjects || "—"}</td>
                          <td className="px-2 py-1">{row.class_incharge || "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : null}
            </div>
          ) : null}
        </Card>
      ) : selectedStaffForPerf ? (
        <div className="space-y-4">
          <Button
            size="sm"
            variant="secondary"
            onClick={() => setSelectedStaffForPerf(null)}
          >
            Back to Staff Performance Table
          </Button>
          <PerformanceAnalyticsView
            mode="admin"
            teacherId={selectedStaffForPerf.teacher_id ?? undefined}
            titleOverride={`Staff Performance — ${selectedStaffForPerf.full_name} (${selectedStaffForPerf.designation})`}
          />
        </div>
      ) : (
        <Card className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Staff Performance Overview</h3>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search staff..."
              className="w-60 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <th className="px-3 py-2 font-semibold">Staff Name</th>
                  <th className="px-3 py-2 font-semibold">Designation</th>
                  <th className="px-3 py-2 font-semibold">Department</th>
                  <th className="px-3 py-2 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filteredStaff.map((s) => (
                  <tr key={s.id}>
                    <td className="px-3 py-2 font-medium">{s.full_name}</td>
                    <td className="px-3 py-2">{s.designation}</td>
                    <td className="px-3 py-2 text-slate-500">{s.department}</td>
                    <td className="px-3 py-2 text-right">
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!s.teacher_id}
                        onClick={() => setSelectedStaffForPerf(s)}
                      >
                        {s.teacher_id ? "View Session Analytics" : "Non-Teaching"}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {editingStaff ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit Staff Profile"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditingStaff(null);
          }}
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
            <div className="mb-4 flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Edit Staff Profile — {editingStaff.full_name}
                </h3>
                <p className="text-xs text-slate-500">
                  Update employee demographics, designation, salary, and status.
                </p>
              </div>
              <Button variant="secondary" size="sm" onClick={() => setEditingStaff(null)}>
                Close
              </Button>
            </div>

            <form onSubmit={handleSaveStaffEdit} className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <Input
                  label="Employee Code"
                  value={editEmpCode}
                  onChange={(e) => setEditEmpCode(e.target.value)}
                  required
                />
                <Input
                  label="Full Name"
                  value={editFullName}
                  onChange={(e) => setEditFullName(e.target.value)}
                  required
                />
                <Input
                  label="Department"
                  value={editDept}
                  onChange={(e) => setEditDept(e.target.value)}
                  required
                />
                {designations.length > 0 ? (
                  <Select
                    label="Designation"
                    value={editDesignationId}
                    onChange={(e) => setEditDesignationId(e.target.value)}
                  >
                    <option value="">Custom ({editDesignationText})</option>
                    {designations.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </Select>
                ) : (
                  <Input
                    label="Designation"
                    value={editDesignationText}
                    onChange={(e) => setEditDesignationText(e.target.value)}
                    required
                  />
                )}
                {!editDesignationId && designations.length > 0 ? (
                  <Input
                    label="Custom Designation Title"
                    value={editDesignationText}
                    onChange={(e) => setEditDesignationText(e.target.value)}
                  />
                ) : null}
                <Input
                  label="Joining Date"
                  type="date"
                  value={editJoiningDate}
                  onChange={(e) => setEditJoiningDate(e.target.value)}
                  required
                />
                <Select
                  label="Employment Status"
                  value={editEmpStatus}
                  onChange={(e) => setEditEmpStatus(e.target.value)}
                >
                  <option value="active">Active</option>
                  <option value="on_leave">On Leave</option>
                  <option value="inactive">Inactive</option>
                  <option value="terminated">Terminated</option>
                </Select>
                <Input
                  label="Base Monthly Salary"
                  type="number"
                  step="0.01"
                  min="0"
                  value={editBaseSalary}
                  onChange={(e) => setEditBaseSalary(e.target.value)}
                />
                <Input
                  label="Qualification"
                  value={editQualification}
                  onChange={(e) => setEditQualification(e.target.value)}
                />
                <Input
                  label="Subjects / Specialization"
                  value={editSpecialization}
                  onChange={(e) => setEditSpecialization(e.target.value)}
                  placeholder="Science, LDP, Math"
                />
                <Input
                  label="Phone"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                />
                <Select
                  label="Gender"
                  value={editGender}
                  onChange={(e) => setEditGender(e.target.value)}
                >
                  <option value="">Unspecified</option>
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Other">Other</option>
                </Select>
                <Input
                  label="Category"
                  value={editCategory}
                  onChange={(e) => setEditCategory(e.target.value)}
                />
                <Input
                  label="City"
                  value={editCity}
                  onChange={(e) => setEditCity(e.target.value)}
                />
                <Input
                  label="State"
                  value={editState}
                  onChange={(e) => setEditState(e.target.value)}
                />
                <Input
                  label="Address"
                  value={editAddress}
                  onChange={(e) => setEditAddress(e.target.value)}
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setEditingStaff(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={savingEdit}>
                  {savingEdit ? "Saving..." : "Save Staff Profile"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
