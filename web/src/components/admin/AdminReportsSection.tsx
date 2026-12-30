"use client";

import { StudentFeeLedgerPanel } from "@/components/academics/StudentFeeLedgerPanel";
import { downloadFormattedReportPdf, downloadReportCsv } from "@/lib/report-print";
import { receiptBranding, useSchoolBranding } from "@/lib/school-branding";
import {
  ArrowLeft,
  ArrowUpRight,
  Banknote,
  BarChart3,
  BookOpenText,
  CalendarRange,
  Check,
  Download,
  FileSpreadsheet,
  Filter,
  Pencil,
  Plus,
  Printer,
  Receipt,
  School,
  Trash2,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card, Input, PageHeader, StatCard } from "@/components/ui/primitives";
import { PrincipalWorkspace } from "@/components/workspaces/principal-workspace";
import { listSections, listStudents, type SectionItem, type StudentItem } from "@/lib/phase3-api";
import { listSchoolClassesForFees, type FeeClassOption } from "@/lib/phase6-api";
import {
  deleteSchoolInvoiceEntry,
  deleteSchoolPaymentEntry,
  listSchoolInvoices,
  listSchoolPayments,
  updateSchoolInvoiceEntry,
  updateSchoolPaymentEntry,
} from "@/lib/redesign-api";
import { openLandscapeReceiptWindow } from "@/lib/receipt-print";

type ReportView =
  | "home"
  | "by_class"
  | "by_cash"
  | "custom"
  | "monthly_register"
  | "summarize"
  | "ledger"
  | "receipts"
  | "academic";

interface InvoiceRow {
  id: string;
  invoice_number: string;
  student_id: string;
  student_name: string;
  guardian_name?: string;
  father_name?: string;
  admission_no: string;
  issue_date?: string;
  due_date: string;
  gross_amount?: string;
  base_amount?: string;
  discount_amount?: string;
  misc_amount?: string;
  particulars?: string;
  base_particulars?: string;
  misc_particulars?: string;
  concession_reason?: string;
  net_amount: string;
  paid_amount: string;
  balance: string;
  status: string;
}

interface PaymentRow {
  id: string;
  invoice_id?: string;
  student_id?: string;
  receipt_number: string;
  invoice_number: string;
  student_name: string;
  guardian_name?: string;
  father_name?: string;
  amount: string;
  misc_amount?: string;
  invoice_misc_amount?: string;
  particulars?: string;
  custom_particulars?: string;
  reference_no?: string;
  method: string;
  status?: string;
  paid_at: string;
}

type LedgerEntryKind = "invoice_base" | "invoice_misc" | "invoice_concession" | "payment";

interface EditableLedgerTarget {
  entryId: string;
  kind: LedgerEntryKind;
  invoiceId: string;
  paymentId?: string;
  date: string;
  ref: string;
  particulars: string;
  rawMethod: string;
  amount: number;
  miscAmount: number;
  linkedPaymentsCount: number;
}

const MONTHS = ["Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar"];

function inr(v: number) {
  return `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const csv = [headers.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const REPORT_CARDS: Array<{
  id: Exclude<ReportView, "home">;
  title: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: "by_class",
    title: "By Class",
    desc: "Fee report filtered by class and section.",
    icon: School,
  },
  {
    id: "by_cash",
    title: "By Cash or Cheque",
    desc: "Total fee collection report by payment mode.",
    icon: Banknote,
  },
  {
    id: "custom",
    title: "Custom Reports",
    desc: "Custom fee collection summary with multi-filters.",
    icon: Filter,
  },
  {
    id: "monthly_register",
    title: "Monthly Fee Register",
    desc: "Shows remaining months for fee collection with paid/unpaid status.",
    icon: CalendarRange,
  },
  {
    id: "summarize",
    title: "Fee Summary Report",
    desc: "View total expected vs received fees by class and section.",
    icon: FileSpreadsheet,
  },
  {
    id: "ledger",
    title: "Student Fee Ledger",
    desc: "Individual student fee statement, payments, concessions, and running balance.",
    icon: BookOpenText,
  },
  {
    id: "receipts",
    title: "Fee Receipts",
    desc: "Search all fee payment receipts and print duplicate receipts.",
    icon: Receipt,
  },
  {
    id: "academic",
    title: "Academic & Exam Reports",
    desc: "Class performance analytics and student report cards.",
    icon: BarChart3,
  },
];

export function AdminReportsSection({
  initialView,
  initialStudentId,
  onConsumedInitialLedger,
}: {
  initialView?: ReportView;
  initialStudentId?: string;
  onConsumedInitialLedger?: () => void;
} = {}) {
  const schoolBranding = useSchoolBranding();
  const pathname = usePathname();
  const workspaceSlug = useMemo(() => {
    const src = pathname || (typeof window !== "undefined" ? window.location.pathname : "");
    const m = src.match(/^\/workspace\/([^/]+)/);
    return m?.[1] || "admin";
  }, [pathname]);
  const studentProfileHref = useCallback(
    (studentId: string) => `/workspace/${workspaceSlug}/students/${encodeURIComponent(studentId)}`,
    [workspaceSlug],
  );

  const [view, setView] = useState<ReportView>(initialView ?? "home");
  const [invoices, setInvoices] = useState<InvoiceRow[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [students, setStudents] = useState<StudentItem[]>([]);
  const [classes, setClasses] = useState<FeeClassOption[]>([]);
  const [sections, setSections] = useState<SectionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Shared filters
  const [classId, setClassId] = useState("all");
  const [sectionId, setSectionId] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [miscFilter, setMiscFilter] = useState<"all" | "with_misc" | "without_misc">("all");
  const [methodFilter, setMethodFilter] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [search, setSearch] = useState("");
  const [selectedStudentId, setSelectedStudentId] = useState(initialStudentId ?? "");

  const focusStudentLedger = useCallback((studentId: string) => {
    if (!studentId) return;
    setClassId("all");
    setSectionId("all");
    setStatusFilter("all");
    setMiscFilter("all");
    setSearch("");
    setSelectedStudentId(studentId);
    setView("ledger");
  }, []);

  useEffect(() => {
    if (initialStudentId) {
      focusStudentLedger(initialStudentId);
      onConsumedInitialLedger?.();
    }
  }, [initialStudentId, focusStudentLedger, onConsumedInitialLedger]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      const storedId = window.sessionStorage.getItem("scholaos_open_ledger_student_id");
      if (storedId) {
        window.sessionStorage.removeItem("scholaos_open_ledger_student_id");
        focusStudentLedger(storedId);
      } else {
        const sp = new URLSearchParams(window.location.search);
        const qReport = sp.get("report");
        const qStudentId = sp.get("student_id");
        if (qReport === "ledger" && qStudentId) {
          focusStudentLedger(qStudentId);
        }
      }
    } catch {
      // Ignore storage access issues
    }
    const handleOpenLedgerEvent = (ev: Event) => {
      const custom = ev as CustomEvent<{ studentId?: string }>;
      if (custom.detail?.studentId) {
        try {
          window.sessionStorage.removeItem("scholaos_open_ledger_student_id");
        } catch {
          // Ignore
        }
        focusStudentLedger(custom.detail.studentId);
      }
    };
    window.addEventListener("scholaos-open-student-ledger", handleOpenLedgerEvent);
    return () => window.removeEventListener("scholaos-open-student-ledger", handleOpenLedgerEvent);
  }, [focusStudentLedger]);

  // Student Fee Ledger per-entry Edit & Delete state
  const [editingEntry, setEditingEntry] = useState<EditableLedgerTarget | null>(null);
  const [editDate, setEditDate] = useState("");
  const [editRef, setEditRef] = useState("");
  const [editParticulars, setEditParticulars] = useState("");
  const [editMethod, setEditMethod] = useState("cash");
  const [editAmount, setEditAmount] = useState("");
  const [editMiscAmount, setEditMiscAmount] = useState("0");
  const [deletingEntry, setDeletingEntry] = useState<EditableLedgerTarget | null>(null);
  const [ledgerBusy, setLedgerBusy] = useState(false);
  const [ledgerNotice, setLedgerNotice] = useState<string | null>(null);
  const [ledgerActionError, setLedgerActionError] = useState<string | null>(null);

  const reloadFinanceData = useCallback(async () => {
    const [invs, pays] = await Promise.all([listSchoolInvoices(), listSchoolPayments()]);
    setInvoices(invs);
    setPayments(pays);
  }, []);

  useEffect(() => {
    setEditingEntry(null);
    setDeletingEntry(null);
    setLedgerActionError(null);
  }, [selectedStudentId, view]);

  function openEditLedgerEntry(entry: EditableLedgerTarget) {
    setDeletingEntry(null);
    setLedgerNotice(null);
    setLedgerActionError(null);
    setEditingEntry(entry);
    setEditDate(entry.date);
    setEditRef(entry.ref);
    setEditParticulars(entry.particulars);
    setEditMethod((entry.rawMethod || "cash").toLowerCase());
    setEditAmount(String(entry.amount));
    setEditMiscAmount(String(entry.miscAmount ?? 0));
  }

  async function handleSaveLedgerEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingEntry) return;
    const parsedAmt = Number(editAmount);
    if (!Number.isFinite(parsedAmt) || parsedAmt < 0) {
      setLedgerActionError("Enter a valid non-negative amount.");
      return;
    }
    if (editingEntry.kind === "payment" && parsedAmt <= 0) {
      setLedgerActionError("Payment amount must be greater than ₹0 (use Delete to remove it).");
      return;
    }
    const parsedMisc = editingEntry.kind === "payment" ? Number(editMiscAmount || 0) : 0;
    if (
      editingEntry.kind === "payment" &&
      (!Number.isFinite(parsedMisc) || parsedMisc < 0 || parsedMisc > parsedAmt)
    ) {
      setLedgerActionError("Miscellaneous included amount must be between ₹0 and Credit Amount.");
      return;
    }

    setLedgerBusy(true);
    setLedgerActionError(null);
    setLedgerNotice(null);
    try {
      if (editingEntry.kind === "payment" && editingEntry.paymentId) {
        await updateSchoolPaymentEntry(editingEntry.paymentId, {
          paid_date: editDate || undefined,
          receipt_number: editRef.trim() || undefined,
          particulars: editParticulars.trim(),
          payment_method: editMethod,
          amount: parsedAmt.toFixed(2),
          misc_amount: parsedMisc.toFixed(2),
        });
        setLedgerNotice(`Updated payment entry ${editRef.trim() || editingEntry.ref}.`);
      } else if (editingEntry.kind === "invoice_base") {
        await updateSchoolInvoiceEntry(editingEntry.invoiceId, {
          entry_date: editDate || undefined,
          invoice_number: editRef.trim() || undefined,
          base_particulars: editParticulars.trim(),
          base_amount: parsedAmt.toFixed(2),
        });
        setLedgerNotice(`Updated fee entry ${editRef.trim() || editingEntry.ref}.`);
      } else if (editingEntry.kind === "invoice_misc") {
        await updateSchoolInvoiceEntry(editingEntry.invoiceId, {
          entry_date: editDate || undefined,
          misc_particulars: editParticulars.trim(),
          misc_amount: parsedAmt.toFixed(2),
        });
        setLedgerNotice(`Updated miscellaneous fee entry (${inr(parsedAmt)}).`);
      } else if (editingEntry.kind === "invoice_concession") {
        await updateSchoolInvoiceEntry(editingEntry.invoiceId, {
          concession_reason: editParticulars.trim(),
          concession_amount: parsedAmt.toFixed(2),
        });
        setLedgerNotice(`Updated concession entry (${inr(parsedAmt)}).`);
      }
      await reloadFinanceData();
      setEditingEntry(null);
    } catch (err) {
      setLedgerActionError(
        err instanceof Error ? err.message : "Could not update ledger entry.",
      );
    } finally {
      setLedgerBusy(false);
    }
  }

  async function handleConfirmLedgerDelete() {
    if (!deletingEntry) return;
    setLedgerBusy(true);
    setLedgerActionError(null);
    setLedgerNotice(null);
    try {
      if (deletingEntry.kind === "payment" && deletingEntry.paymentId) {
        await deleteSchoolPaymentEntry(deletingEntry.paymentId);
        setLedgerNotice(`Deleted payment receipt ${deletingEntry.ref} (${inr(deletingEntry.amount)}).`);
      } else if (deletingEntry.kind === "invoice_misc") {
        await updateSchoolInvoiceEntry(deletingEntry.invoiceId, {
          misc_amount: "0.00",
        });
        setLedgerNotice(`Deleted miscellaneous fee entry (${inr(deletingEntry.amount)}).`);
      } else if (deletingEntry.kind === "invoice_concession") {
        await updateSchoolInvoiceEntry(deletingEntry.invoiceId, {
          concession_amount: "0.00",
        });
        setLedgerNotice(`Deleted concession entry (${inr(deletingEntry.amount)}).`);
      } else if (deletingEntry.kind === "invoice_base") {
        await deleteSchoolInvoiceEntry(
          deletingEntry.invoiceId,
          deletingEntry.linkedPaymentsCount > 0,
        );
        setLedgerNotice(`Deleted fee ledger entry ${deletingEntry.ref}.`);
      }
      await reloadFinanceData();
      setDeletingEntry(null);
    } catch (err) {
      setLedgerActionError(
        err instanceof Error ? err.message : "Could not delete ledger entry.",
      );
    } finally {
      setLedgerBusy(false);
    }
  }

  function printReceiptWindow(p: {
    receipt_number: string;
    invoice_number: string;
    student_name: string;
    adm_no: string;
    father_name: string;
    address: string;
    class_name: string;
    section_name: string;
    particulars?: string;
    method: string;
    amt_num: number;
    misc_num?: number;
    paid_at: string;
    st_total_fee: number;
    st_misc_fee?: number;
    st_total_paid: number;
    st_pending_fee: number;
  }) {
    const receiptMisc = (p.misc_num ?? 0) > 0 ? (p.misc_num ?? 0) : (p.st_misc_fee ?? 0);
    openLandscapeReceiptWindow({
      ...receiptBranding(schoolBranding),
      receiptNumber: p.receipt_number,
      invoiceNumber: p.invoice_number,
      paidAt: p.paid_at,
      studentName: p.student_name,
      admissionNo: p.adm_no,
      fatherName: p.father_name,
      address: p.address,
      className: p.class_name,
      sectionName: p.section_name,
      description: p.particulars || undefined,
      paymentMode: p.method.toUpperCase(),
      totalFee: inr(p.st_total_fee),
      miscFee: receiptMisc > 0 ? inr(receiptMisc) : undefined,
      totalPaid: inr(p.st_total_paid),
      pendingFee: inr(p.st_pending_fee),
      amountLabel: "Receipt Amount",
      amountFormatted: inr(p.amt_num),
    });
  }

  useEffect(() => {
    setLoading(true);
    Promise.all([
      listSchoolInvoices(),
      listSchoolPayments(),
      listStudents(),
      listSchoolClassesForFees(),
      listSections(),
    ])
      .then(([invs, pays, sts, cls, secs]) => {
        setInvoices(invs);
        setPayments(pays);
        setStudents(sts);
        setClasses(
          [...cls].sort((a, b) => a.numeric_order - b.numeric_order || a.name.localeCompare(b.name)),
        );
        setSections(secs);
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load report data."))
      .finally(() => setLoading(false));
  }, []);

  const studentMap = useMemo(() => new Map(students.map((s) => [s.id, s])), [students]);
  const sectionMap = useMemo(() => new Map(sections.map((s) => [s.id, s])), [sections]);
  const classOrderMap = useMemo(
    () => new Map(classes.map((c) => [c.id, c.numeric_order])),
    [classes],
  );

  const classSections = useMemo(() => {
    if (classId === "all") return sections;
    return sections.filter((s) => s.class_id === classId);
  }, [sections, classId]);

  const enrichedInvoices = useMemo(
    () =>
      invoices.map((inv) => {
        const st = studentMap.get(inv.student_id);
        const sec = st?.section_id ? sectionMap.get(st.section_id) : undefined;
        const guardian = (
          inv.guardian_name ||
          inv.father_name ||
          st?.father_name ||
          st?.mother_name ||
          ""
        ).trim();
        return {
          ...inv,
          guardian_name: guardian,
          class_id: sec?.class_id ?? "",
          class_name: sec?.class_name ?? "Unassigned",
          section_id: sec?.id ?? "",
          section_name: sec?.name ?? "—",
          gross_num: Number(inv.gross_amount ?? inv.net_amount ?? 0),
          disc_num: Number(inv.discount_amount ?? 0),
          misc_num: Number(inv.misc_amount ?? 0),
          particulars: inv.particulars ?? "",
          net_num: Number(inv.net_amount || 0),
          paid_num: Number(inv.paid_amount || 0),
          bal_num: Number(inv.balance || 0),
        };
      }),
    [invoices, studentMap, sectionMap],
  );

  const filteredInvoices = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedInvoices.filter((inv) => {
      if (classId !== "all" && inv.class_id !== classId) return false;
      if (sectionId !== "all" && inv.section_id !== sectionId) return false;
      if (statusFilter !== "all" && inv.status !== statusFilter) return false;
      if (miscFilter === "with_misc" && inv.misc_num <= 0) return false;
      if (miscFilter === "without_misc" && inv.misc_num > 0) return false;
      if (!q) return true;
      return (
        inv.student_name.toLowerCase().includes(q) ||
        inv.guardian_name.toLowerCase().includes(q) ||
        inv.admission_no.toLowerCase().includes(q) ||
        inv.invoice_number.toLowerCase().includes(q) ||
        (inv.misc_particulars || "").toLowerCase().includes(q)
      );
    });
  }, [enrichedInvoices, classId, sectionId, statusFilter, miscFilter, search]);

  const studentFeeTotals = useMemo(() => {
    const m = new Map<string, { total: number; misc: number; paid: number; pending: number }>();
    for (const inv of enrichedInvoices) {
      const cur = m.get(inv.student_id) ?? { total: 0, misc: 0, paid: 0, pending: 0 };
      cur.total += inv.net_num;
      cur.misc += inv.misc_num;
      cur.paid += inv.paid_num;
      cur.pending += inv.bal_num;
      m.set(inv.student_id, cur);
    }
    return m;
  }, [enrichedInvoices]);

  const enrichedPayments = useMemo(
    () =>
      payments.map((p) => {
        const st = p.student_id ? studentMap.get(p.student_id) : undefined;
        const sec = st?.section_id ? sectionMap.get(st.section_id) : undefined;
        const ft = p.student_id ? studentFeeTotals.get(p.student_id) : undefined;
        const guardian = (
          p.guardian_name ||
          p.father_name ||
          st?.father_name ||
          st?.mother_name ||
          ""
        ).trim();
        return {
          ...p,
          guardian_name: guardian,
          class_id: sec?.class_id ?? "",
          class_name: sec?.class_name ?? "—",
          section_id: sec?.id ?? "",
          section_name: sec?.name ?? "—",
          adm_no: st?.admission_no ?? "",
          father_name: st?.father_name ?? guardian,
          address: [st?.address, st?.city, st?.state].filter(Boolean).join(", "),
          amt_num: Number(p.amount || 0),
          misc_num: Number(p.misc_amount ?? 0),
          particulars: p.particulars ?? "",
          date_iso: p.paid_at.slice(0, 10),
          st_total_fee: ft?.total ?? Number(p.amount || 0),
          st_misc_fee: ft?.misc ?? 0,
          st_total_paid: ft?.paid ?? Number(p.amount || 0),
          st_pending_fee: ft?.pending ?? 0,
        };
      }),
    [payments, studentMap, sectionMap, studentFeeTotals],
  );

  const filteredPayments = useMemo(() => {
    const q = search.trim().toLowerCase();
    return enrichedPayments.filter((p) => {
      if (methodFilter !== "all" && p.method.toLowerCase() !== methodFilter) return false;
      if (classId !== "all" && p.class_id !== classId) return false;
      if (sectionId !== "all" && p.section_id !== sectionId) return false;
      if (dateFrom && p.date_iso < dateFrom) return false;
      if (dateTo && p.date_iso > dateTo) return false;
      if (!q) return true;
      return (
        p.student_name.toLowerCase().includes(q) ||
        p.guardian_name.toLowerCase().includes(q) ||
        p.receipt_number.toLowerCase().includes(q) ||
        p.adm_no.toLowerCase().includes(q)
      );
    });
  }, [enrichedPayments, methodFilter, classId, sectionId, dateFrom, dateTo, search]);

  const classSectionSummary = useMemo(() => {
    const groups = new Map<
      string,
      {
        key: string;
        class_id: string;
        class_name: string;
        section_name: string;
        students: number;
        gross: number;
        disc: number;
        net: number;
        paid: number;
        bal: number;
      }
    >();
    for (const inv of enrichedInvoices) {
      if (classId !== "all" && inv.class_id !== classId) continue;
      const key = `${inv.class_id}::${inv.section_id || inv.section_name}`;
      const cur = groups.get(key) ?? {
        key,
        class_id: inv.class_id,
        class_name: inv.class_name,
        section_name: inv.section_name,
        students: 0,
        gross: 0,
        disc: 0,
        net: 0,
        paid: 0,
        bal: 0,
      };
      cur.students += 1;
      cur.gross += inv.gross_num;
      cur.disc += inv.disc_num;
      cur.net += inv.net_num;
      cur.paid += inv.paid_num;
      cur.bal += inv.bal_num;
      groups.set(key, cur);
    }
    return Array.from(groups.values()).sort((a, b) => {
      const oa = classOrderMap.get(a.class_id) ?? 999;
      const ob = classOrderMap.get(b.class_id) ?? 999;
      if (oa !== ob) return oa - ob;
      const cc = a.class_name.localeCompare(b.class_name);
      return cc !== 0 ? cc : a.section_name.localeCompare(b.section_name);
    });
  }, [enrichedInvoices, classId, classOrderMap]);

  if (view === "academic") {
    return (
      <div className="space-y-4">
        <PageHeader
          title="Academic & Exam Reports"
          subtitle="Class performance analytics and downloadable student report cards"
          actions={
            <Button size="sm" variant="secondary" onClick={() => setView("home")}>
              <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
              Back to Reports
            </Button>
          }
        />
        <PrincipalWorkspace />
      </div>
    );
  }

  const activeTitle = REPORT_CARDS.find((c) => c.id === view)?.title ?? "Reports Management";

  const invTotals = filteredInvoices.reduce(
    (a, i) => ({
      gross: a.gross + i.gross_num,
      disc: a.disc + i.disc_num,
      net: a.net + i.net_num,
      paid: a.paid + i.paid_num,
      bal: a.bal + i.bal_num,
    }),
    { gross: 0, disc: 0, net: 0, paid: 0, bal: 0 },
  );

  const activePayments = filteredPayments.filter((p) => p.status !== "voided");
  const cashSum = activePayments
    .filter((p) => p.method.toLowerCase() === "cash")
    .reduce((a, p) => a + p.amt_num, 0);
  const chequeSum = activePayments
    .filter((p) => p.method.toLowerCase() === "cheque")
    .reduce((a, p) => a + p.amt_num, 0);
  const allPaySum = activePayments.reduce((a, p) => a + p.amt_num, 0);

  return (
    <div id="scholaos-report-printable" className="space-y-5">
      <PageHeader
        title={activeTitle}
        subtitle={
          view === "home"
            ? "Fee collection reports, monthly register, class-section summaries, and academic analytics"
            : "Live PostgreSQL report with formatted A4 PDF & CSV download"
        }
        actions={
          view !== "home" ? (
            <div className="flex flex-wrap gap-2 print:hidden">
              <Button size="sm" variant="secondary" onClick={() => setView("home")}>
                <ArrowLeft className="mr-1.5 h-3.5 w-3.5" />
                Back
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => downloadReportCsv("scholaos-report-printable", activeTitle)}
              >
                <Download className="mr-1.5 h-3.5 w-3.5" />
                CSV
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  const ok = downloadFormattedReportPdf({
                    title: activeTitle,
                    subtitle: "Cosmonaut International School — Official Report",
                    containerId: "scholaos-report-printable",
                  });
                  if (!ok) {
                    setError(
                      "No printable table found in this view, or pop-ups are blocked by your browser.",
                    );
                  }
                }}
              >
                <Printer className="mr-1.5 h-3.5 w-3.5" />
                Download PDF
              </Button>
            </div>
          ) : null
        }
      />

      {error ? <Alert title="Report error">{error}</Alert> : null}

      {view === "home" ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {REPORT_CARDS.map((c) => {
            const Icon = c.icon;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setClassId("all");
                  setSectionId("all");
                  setStatusFilter("all");
                  setMiscFilter("all");
                  setMethodFilter("all");
                  setDateFrom("");
                  setDateTo("");
                  setSearch("");
                  setSelectedStudentId("");
                  setView(c.id);
                }}
                className="flex items-start gap-3.5 rounded-xl border border-slate-200 bg-white p-5 text-left transition hover:border-blue-400 hover:shadow-sm"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
                  <Icon className="h-5 w-5" />
                </span>
                <span>
                  <span className="block text-sm font-semibold text-slate-900">{c.title}</span>
                  <span className="mt-1 block text-xs text-slate-500">{c.desc}</span>
                </span>
              </button>
            );
          })}
        </div>
      ) : loading ? (
        <Card>
          <p className="py-8 text-center text-xs text-slate-500">Loading report data...</p>
        </Card>
      ) : (
        <div className="space-y-4">
          {/* Shared Filter Bar */}
          <Card className="flex flex-wrap items-end gap-2.5">
            {view !== "by_cash" ? (
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">Class</label>
                <select
                  value={classId}
                  onChange={(e) => {
                    setClassId(e.target.value);
                    setSectionId("all");
                  }}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="all">All Classes</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {view === "by_class" ||
            view === "custom" ||
            view === "monthly_register" ||
            view === "ledger" ||
            view === "receipts" ? (
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Section
                </label>
                <select
                  value={sectionId}
                  onChange={(e) => setSectionId(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="all">All Sections</option>
                  {classSections.map((s) => (
                    <option key={s.id} value={s.id}>
                      {classId === "all" ? `${s.class_name} - ${s.name}` : s.name}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {view === "by_cash" || view === "custom" || view === "receipts" ? (
              <>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                    Payment Mode
                  </label>
                  <select
                    value={methodFilter}
                    onChange={(e) => setMethodFilter(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <option value="all">All Modes</option>
                    <option value="cash">Cash</option>
                    <option value="cheque">Cheque</option>
                    <option value="upi">UPI</option>
                    <option value="bank_transfer">Bank Transfer</option>
                    <option value="card">Card</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                    From Date
                  </label>
                  <input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => setDateFrom(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                    To Date
                  </label>
                  <input
                    type="date"
                    value={dateTo}
                    onChange={(e) => setDateTo(e.target.value)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  />
                </div>
              </>
            ) : null}

            {view === "by_class" || view === "custom" ? (
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Status
                </label>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="all">All Statuses</option>
                  <option value="paid">Paid</option>
                  <option value="partial">Partial</option>
                  <option value="pending">Pending</option>
                </select>
              </div>
            ) : null}

            {view === "by_class" || view === "custom" || view === "ledger" ? (
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Miscellaneous
                </label>
                <select
                  aria-label="Filter Miscellaneous"
                  value={miscFilter}
                  onChange={(e) =>
                    setMiscFilter(e.target.value as "all" | "with_misc" | "without_misc")
                  }
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="all">All Students</option>
                  <option value="with_misc">
                    Has Miscellaneous ({enrichedInvoices.filter((i) => i.misc_num > 0).length})
                  </option>
                  <option value="without_misc">No Miscellaneous</option>
                </select>
              </div>
            ) : null}

            {view === "ledger" ? (
              <div className="min-w-[260px]">
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Student
                </label>
                <select
                  aria-label="Select Ledger Student"
                  value={selectedStudentId}
                  onChange={(e) => setSelectedStudentId(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="">Select Student...</option>
                  {(() => {
                    const seenStudents = new Map<
                      string,
                      (typeof filteredInvoices)[number] & { total_misc_num: number }
                    >();
                    for (const inv of filteredInvoices) {
                      const prev = seenStudents.get(inv.student_id);
                      if (prev) {
                        prev.total_misc_num += inv.misc_num;
                      } else {
                        seenStudents.set(inv.student_id, {
                          ...inv,
                          total_misc_num: inv.misc_num,
                        });
                      }
                    }
                    return Array.from(seenStudents.values()).map((i) => (
                      <option key={i.student_id} value={i.student_id}>
                        {i.student_name} ({i.guardian_name ? `${i.guardian_name} • ` : ""}
                        {i.admission_no}) — {i.class_name} {i.section_name}
                        {i.total_misc_num > 0 ? ` [Misc ${inr(i.total_misc_num)}]` : ""}
                      </option>
                    ));
                  })()}
                </select>
              </div>
            ) : null}

            {view !== "summarize" ? (
              <div>
                <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                  Search
                </label>
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Student, guardian, adm no, receipt..."
                  className="w-56 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
              </div>
            ) : null}

            <div className="ml-auto">
              <Button
                size="sm"
                onClick={() => {
                  if (view === "by_cash" || view === "receipts") {
                    downloadCsv(
                      "fee_receipts.csv",
                      ["Receipt #", "Date", "Adm No", "Student", "Guardian Name", "Class", "Mode", "Amount", "Misc Amount", "Status"],
                      filteredPayments.map((p) => [
                        p.receipt_number,
                        p.date_iso,
                        p.adm_no,
                        p.student_name,
                        p.guardian_name || "—",
                        `${p.class_name} - ${p.section_name}`,
                        p.method,
                        p.amt_num,
                        p.misc_num,
                        p.status ?? "completed",
                      ]),
                    );
                  } else if (view === "summarize") {
                    downloadCsv(
                      "fee_summary_by_class_section.csv",
                      ["Class", "Section", "Students", "Gross", "Concession", "Net", "Paid", "Pending"],
                      classSectionSummary.map((r) => [
                        r.class_name,
                        r.section_name,
                        r.students,
                        r.gross,
                        r.disc,
                        r.net,
                        r.paid,
                        r.bal,
                      ]),
                    );
                  } else if (view === "ledger") {
                    const tInv =
                      filteredInvoices.find((i) => i.student_id === selectedStudentId) ??
                      filteredInvoices[0];
                    if (tInv) {
                      const sInvs = enrichedInvoices
                        .filter((i) => i.student_id === tInv.student_id)
                        .sort((a, b) => a.due_date.localeCompare(b.due_date));
                      const sPmts = enrichedPayments
                        .filter((p) => p.student_id === tInv.student_id && p.status !== "voided")
                        .sort((a, b) => a.paid_at.localeCompare(b.paid_at));
                      const csvEntries: Array<{
                        date: string;
                        ref: string;
                        part: string;
                        mode: string;
                        deb: number;
                        misc: number;
                        cred: number;
                      }> = [];
                      for (const inv of sInvs) {
                        const d =
                          inv.issue_date ||
                          (inv.invoice_number.startsWith("LED-") ? "2026-04-01" : inv.due_date);
                        const baseP = Math.max(0, inv.gross_num - inv.misc_num);
                        if (inv.misc_num > 0 && baseP > 0) {
                          csvEntries.push({
                            date: d,
                            ref: inv.invoice_number,
                            part: inv.base_particulars || inv.particulars || "Annual Fee Assigned",
                            mode: "—",
                            deb: baseP,
                            misc: 0,
                            cred: 0,
                          });
                          csvEntries.push({
                            date: d,
                            ref: inv.invoice_number,
                            part: inv.misc_particulars || "Miscellaneous / Round-off Amount",
                            mode: "—",
                            deb: inv.misc_num,
                            misc: inv.misc_num,
                            cred: 0,
                          });
                        } else if (inv.misc_num > 0) {
                          csvEntries.push({
                            date: d,
                            ref: inv.invoice_number,
                            part: inv.misc_particulars || inv.particulars || "Miscellaneous Fee",
                            mode: "—",
                            deb: inv.misc_num,
                            misc: inv.misc_num,
                            cred: 0,
                          });
                        } else {
                          csvEntries.push({
                            date: d,
                            ref: inv.invoice_number,
                            part: inv.base_particulars || inv.particulars || "Annual Fee Assigned",
                            mode: "—",
                            deb: inv.gross_num,
                            misc: 0,
                            cred: 0,
                          });
                        }
                        if (inv.disc_num > 0) {
                          csvEntries.push({
                            date: d,
                            ref: "CONCESSION",
                            part: inv.concession_reason || "Concession / Adjustment",
                            mode: "—",
                            deb: 0,
                            misc: 0,
                            cred: inv.disc_num,
                          });
                        }
                      }
                      for (const p of sPmts) {
                        csvEntries.push({
                          date: p.date_iso,
                          ref: p.receipt_number,
                          part: p.custom_particulars || p.particulars || "Fee Payment Received",
                          mode: p.method.toUpperCase(),
                          deb: 0,
                          misc: p.misc_num,
                          cred: p.amt_num,
                        });
                      }
                      csvEntries.sort((a, b) => a.date.localeCompare(b.date));
                      let runBal = 0;
                      downloadCsv(
                        `student_fee_ledger_${tInv.admission_no}.csv`,
                        ["Date", "Receipt / Ref #", "Particulars", "Mode", "Debit", "Misc", "Credit", "Balance"],
                        csvEntries.map((r) => {
                          runBal = Math.max(0, runBal + r.deb - r.cred);
                          return [r.date, r.ref, r.part, r.mode, r.deb, r.misc, r.cred, runBal];
                        }),
                      );
                    }
                  } else {
                    downloadCsv(
                      `fee_report_${view}.csv`,
                      ["Adm No", "Student", "Guardian Name", "Class", "Section", "Gross", "Misc", "Concession", "Net", "Paid", "Pending", "Status"],
                      filteredInvoices.map((i) => [
                        i.admission_no,
                        i.student_name,
                        i.guardian_name || "—",
                        i.class_name,
                        i.section_name,
                        i.gross_num,
                        i.misc_num,
                        i.disc_num,
                        i.net_num,
                        i.paid_num,
                        i.bal_num,
                        i.status,
                      ]),
                    );
                  }
                }}
              >
                <Download className="mr-1.5 h-3.5 w-3.5" />
                Export CSV
              </Button>
            </div>
          </Card>

          {/* 1. BY CLASS / 3. CUSTOM */}
          {view === "by_class" || view === "custom" ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard label="Students" value={filteredInvoices.length} />
                <StatCard label="Net Expected" value={inr(invTotals.net)} />
                <StatCard label="Received" value={inr(invTotals.paid)} />
                <StatCard label="Pending Balance" value={inr(invTotals.bal)} />
              </div>

              {view === "custom" && (methodFilter !== "all" || dateFrom || dateTo) ? (
                <Card className="space-y-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Matching Receipts ({activePayments.length}) — Total {inr(allPaySum)}
                  </h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                          <th className="px-3 py-2 font-semibold">Receipt #</th>
                          <th className="px-3 py-2 font-semibold">Date</th>
                          <th className="px-3 py-2 font-semibold">Student</th>
                          <th className="px-3 py-2 font-semibold">Guardian Name</th>
                          <th className="px-3 py-2 font-semibold">Class</th>
                          <th className="px-3 py-2 font-semibold">Mode</th>
                          <th className="px-3 py-2 text-right font-semibold">Amount</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {activePayments.slice(0, 150).map((p) => (
                          <tr key={p.id}>
                            <td className="px-3 py-2 font-mono">{p.receipt_number}</td>
                            <td className="px-3 py-2 tabular-nums">{p.date_iso}</td>
                            <td className="px-3 py-2 font-medium">{p.student_name}</td>
                            <td className="px-3 py-2 text-slate-600">{p.guardian_name || "—"}</td>
                            <td className="px-3 py-2">
                              {p.class_name} - {p.section_name}
                            </td>
                            <td className="px-3 py-2 uppercase">{p.method}</td>
                            <td className="px-3 py-2 text-right font-semibold tabular-nums">
                              {inr(p.amt_num)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </Card>
              ) : null}

              <Card className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-3 py-2 font-semibold">Adm #</th>
                      <th className="px-3 py-2 font-semibold">Student</th>
                      <th className="px-3 py-2 font-semibold">Guardian Name</th>
                      <th className="px-3 py-2 font-semibold">Class / Section</th>
                      <th className="px-3 py-2 text-right font-semibold">Net Fee</th>
                      <th className="px-3 py-2 text-right font-semibold">Paid</th>
                      <th className="px-3 py-2 text-right font-semibold">Pending</th>
                      <th className="px-3 py-2 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredInvoices.map((i) => (
                      <tr key={i.id}>
                        <td className="px-3 py-2 font-mono">{i.admission_no}</td>
                        <td className="px-3 py-2 font-medium text-slate-900">{i.student_name}</td>
                        <td className="px-3 py-2 text-slate-600">{i.guardian_name || "—"}</td>
                        <td className="px-3 py-2">
                          {i.class_name} - {i.section_name}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">{inr(i.net_num)}</td>
                        <td className="px-3 py-2 text-right tabular-nums text-emerald-700">
                          {inr(i.paid_num)}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">
                          {inr(i.bal_num)}
                        </td>
                        <td className="px-3 py-2">
                          <Badge
                            tone={
                              i.status === "paid" ? "green" : i.status === "partial" ? "blue" : "amber"
                            }
                          >
                            {i.status}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </>
          ) : null}

          {/* 2. BY CASH OR CHEQUE */}
          {view === "by_cash" ? (
            <>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <StatCard label="Total Collected" value={inr(allPaySum)} />
                <StatCard label="Cash Collection" value={inr(cashSum)} />
                <StatCard label="Cheque Collection" value={inr(chequeSum)} />
                <StatCard label="Receipts" value={activePayments.length} />
              </div>
              <Card className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-3 py-2 font-semibold">Receipt #</th>
                      <th className="px-3 py-2 font-semibold">Date</th>
                      <th className="px-3 py-2 font-semibold">Student</th>
                      <th className="px-3 py-2 font-semibold">Guardian Name</th>
                      <th className="px-3 py-2 font-semibold">Class</th>
                      <th className="px-3 py-2 font-semibold">Particulars</th>
                      <th className="px-3 py-2 font-semibold">Payment Type</th>
                      <th className="px-3 py-2 text-right font-semibold">Amount</th>
                      <th className="px-3 py-2 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredPayments.map((p) => (
                      <tr key={p.id}>
                        <td className="px-3 py-2 font-mono">{p.receipt_number}</td>
                        <td className="px-3 py-2 tabular-nums">{p.date_iso}</td>
                        <td className="px-3 py-2 font-medium text-slate-900">{p.student_name}</td>
                        <td className="px-3 py-2 text-slate-600">{p.guardian_name || "—"}</td>
                        <td className="px-3 py-2">
                          {p.class_name} - {p.section_name}
                        </td>
                        <td className="px-3 py-2">
                          <span>{p.particulars || "—"}</span>
                          {p.misc_num > 0 ? (
                            <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              Misc {inr(p.misc_num)}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3 py-2 uppercase">{p.method}</td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">
                          {inr(p.amt_num)}
                        </td>
                        <td className="px-3 py-2">
                          <Badge tone={p.status === "voided" ? "red" : "green"}>
                            {p.status ?? "completed"}
                          </Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </>
          ) : null}

          {/* 4. MONTHLY FEE REGISTER */}
          {view === "monthly_register" ? (
            <Card className="overflow-x-auto">
              <table className="w-full text-left text-[11px]">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="px-2 py-2 font-semibold">Adm #</th>
                    <th className="px-2 py-2 font-semibold">Student</th>
                    <th className="px-2 py-2 font-semibold">Guardian</th>
                    <th className="px-2 py-2 font-semibold">Class</th>
                    {MONTHS.map((m) => (
                      <th key={m} className="px-1.5 py-2 text-center font-semibold">
                        {m}
                      </th>
                    ))}
                    <th className="px-2 py-2 text-right font-semibold">Paid</th>
                    <th className="px-2 py-2 text-right font-semibold">Due</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredInvoices.map((i) => {
                    const ratio = i.net_num > 0 ? i.paid_num / i.net_num : 1;
                    const covered = ratio * 12;
                    return (
                      <tr key={i.id}>
                        <td className="px-2 py-1.5 font-mono">{i.admission_no}</td>
                        <td className="px-2 py-1.5 font-medium text-slate-900 whitespace-nowrap">
                          {i.student_name}
                        </td>
                        <td className="px-2 py-1.5 text-slate-600 whitespace-nowrap">
                          {i.guardian_name || "—"}
                        </td>
                        <td className="px-2 py-1.5 whitespace-nowrap">
                          {i.class_name} {i.section_name}
                        </td>
                        {MONTHS.map((m, idx) => {
                          const state =
                            covered >= idx + 0.99 ? "paid" : covered > idx + 0.05 ? "part" : "due";
                          return (
                            <td key={m} className="px-1 py-1.5 text-center">
                              <span
                                className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  state === "paid"
                                    ? "bg-emerald-100 text-emerald-800"
                                    : state === "part"
                                      ? "bg-amber-100 text-amber-800"
                                      : "bg-slate-100 text-slate-500"
                                }`}
                              >
                                {state === "paid" ? "Paid" : state === "part" ? "Part" : "Due"}
                              </span>
                            </td>
                          );
                        })}
                        <td className="px-2 py-1.5 text-right tabular-nums text-emerald-700">
                          {inr(i.paid_num)}
                        </td>
                        <td className="px-2 py-1.5 text-right font-semibold tabular-nums">
                          {inr(i.bal_num)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </Card>
          ) : null}

          {/* 5. FEE SUMMARY REPORT (BY CLASS & SECTION) */}
          {view === "summarize" ? (
            <Card className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="px-3 py-2.5 font-semibold">Class</th>
                    <th className="px-3 py-2.5 font-semibold">Section</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Students</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Gross Fee</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Concession</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Net Expected</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Received</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Pending</th>
                    <th className="px-3 py-2.5 text-right font-semibold">Collection %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {classSectionSummary.map((r) => {
                    const pct = r.net > 0 ? Math.round((r.paid / r.net) * 100) : 0;
                    return (
                      <tr key={r.key}>
                        <td className="px-3 py-2 font-semibold text-slate-900">{r.class_name}</td>
                        <td className="px-3 py-2">{r.section_name}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{r.students}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{inr(r.gross)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{inr(r.disc)}</td>
                        <td className="px-3 py-2 text-right font-medium tabular-nums">
                          {inr(r.net)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-emerald-700">
                          {inr(r.paid)}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">
                          {inr(r.bal)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          <Badge tone={pct >= 80 ? "green" : pct >= 40 ? "blue" : "amber"}>
                            {pct}%
                          </Badge>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-300 bg-slate-50 font-bold text-slate-900">
                    <td className="px-3 py-2.5" colSpan={2}>
                      Total
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {classSectionSummary.reduce((a, r) => a + r.students, 0)}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {inr(classSectionSummary.reduce((a, r) => a + r.gross, 0))}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {inr(classSectionSummary.reduce((a, r) => a + r.disc, 0))}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {inr(classSectionSummary.reduce((a, r) => a + r.net, 0))}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-emerald-700">
                      {inr(classSectionSummary.reduce((a, r) => a + r.paid, 0))}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {inr(classSectionSummary.reduce((a, r) => a + r.bal, 0))}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums">
                      {(() => {
                        const n = classSectionSummary.reduce((a, r) => a + r.net, 0);
                        const p = classSectionSummary.reduce((a, r) => a + r.paid, 0);
                        return `${n > 0 ? Math.round((p / n) * 100) : 0}%`;
                      })()}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </Card>
          ) : null}

          {/* 6. STUDENT FEE LEDGER */}
          {view === "ledger" ? (
            (() => {
              const targetInv =
                filteredInvoices.find((i) => i.student_id === selectedStudentId) ??
                filteredInvoices[0] ??
                null;
              if (!targetInv) {
                return (
                  <Card>
                    <p className="py-6 text-center text-xs text-slate-500">
                      No matching student ledger found.
                    </p>
                  </Card>
                );
              }
              const stInvoices = enrichedInvoices
                .filter((i) => i.student_id === targetInv.student_id)
                .sort((a, b) => a.due_date.localeCompare(b.due_date));
              const stPayments = enrichedPayments
                .filter((p) => p.student_id === targetInv.student_id && p.status !== "voided")
                .sort((a, b) => a.paid_at.localeCompare(b.paid_at));
              const totGross = stInvoices.reduce((s, i) => s + i.gross_num, 0);
              const totDisc = stInvoices.reduce((s, i) => s + i.disc_num, 0);
              const totNet = stInvoices.reduce((s, i) => s + i.net_num, 0);
              const totPaid = stInvoices.reduce((s, i) => s + i.paid_num, 0);
              const totBal = stInvoices.reduce((s, i) => s + i.bal_num, 0);
              const totMisc = stInvoices.reduce((s, i) => s + i.misc_num, 0);
              const totBase = Math.max(0, totGross - totMisc);
              const rawMiscPaid = stPayments.reduce((s, p) => s + p.misc_num, 0);
              const totMiscPaid =
                totMisc > 0
                  ? Math.min(totMisc, rawMiscPaid > 0 ? rawMiscPaid : totBal <= 0 ? totMisc : 0)
                  : rawMiscPaid;
              const totMiscPending = Math.max(0, totMisc - totMiscPaid);
              const primaryMiscDetails = stInvoices
                .map((i) => i.misc_particulars)
                .filter(Boolean)
                .join(" • ");

              type LedgerEntry = {
                entryId: string;
                kind: LedgerEntryKind;
                invoiceId: string;
                invoiceNumber: string;
                paymentId?: string;
                paidAtRaw?: string;
                linkedPaymentsCount: number;
                rawMethod: string;
                date: string;
                ref: string;
                particulars: string;
                mode: string;
                debit: number;
                misc: number;
                credit: number;
                balance: number;
              };
              const stProfile = studentMap.get(targetInv.student_id);
              const stFatherName = stProfile?.father_name ?? "";
              const stAddress = [stProfile?.address, stProfile?.city, stProfile?.state]
                .filter(Boolean)
                .join(", ");

              const rawEntries: Array<Omit<LedgerEntry, "balance">> = [];
              for (const inv of stInvoices) {
                const invDate =
                  inv.issue_date ||
                  (inv.invoice_number.startsWith("LED-") ? "2026-04-01" : inv.due_date);
                const linkedPmtsCount = stPayments.filter((p) => p.invoice_id === inv.id).length;
                const basePart = Math.max(0, inv.gross_num - inv.misc_num);
                const baseLabel =
                  inv.base_particulars ||
                  inv.particulars ||
                  (inv.invoice_number.startsWith("LED-")
                    ? "Annual Fee Assigned"
                    : "Fee Assigned");
                const miscLabel = inv.misc_particulars || "Miscellaneous / Round-off Amount";

                if (inv.misc_num > 0 && basePart > 0) {
                  rawEntries.push({
                    entryId: `inv-base:${inv.id}`,
                    kind: "invoice_base",
                    invoiceId: inv.id,
                    invoiceNumber: inv.invoice_number,
                    linkedPaymentsCount: linkedPmtsCount,
                    rawMethod: "",
                    date: invDate,
                    ref: inv.invoice_number,
                    particulars: baseLabel,
                    mode: "—",
                    debit: basePart,
                    misc: 0,
                    credit: 0,
                  });
                  rawEntries.push({
                    entryId: `inv-misc:${inv.id}`,
                    kind: "invoice_misc",
                    invoiceId: inv.id,
                    invoiceNumber: inv.invoice_number,
                    linkedPaymentsCount: 0,
                    rawMethod: "",
                    date: invDate,
                    ref: `${inv.invoice_number} (MISC)`,
                    particulars: miscLabel,
                    mode: "—",
                    debit: inv.misc_num,
                    misc: inv.misc_num,
                    credit: 0,
                  });
                } else if (inv.misc_num > 0 && basePart <= 0) {
                  rawEntries.push({
                    entryId: `inv-misc:${inv.id}`,
                    kind: "invoice_misc",
                    invoiceId: inv.id,
                    invoiceNumber: inv.invoice_number,
                    linkedPaymentsCount: linkedPmtsCount,
                    rawMethod: "",
                    date: invDate,
                    ref: inv.invoice_number,
                    particulars: inv.misc_particulars || inv.particulars || miscLabel,
                    mode: "—",
                    debit: inv.misc_num,
                    misc: inv.misc_num,
                    credit: 0,
                  });
                } else {
                  rawEntries.push({
                    entryId: `inv-base:${inv.id}`,
                    kind: "invoice_base",
                    invoiceId: inv.id,
                    invoiceNumber: inv.invoice_number,
                    linkedPaymentsCount: linkedPmtsCount,
                    rawMethod: "",
                    date: invDate,
                    ref: inv.invoice_number,
                    particulars: baseLabel,
                    mode: "—",
                    debit: inv.gross_num,
                    misc: 0,
                    credit: 0,
                  });
                }
                if (inv.disc_num > 0) {
                  rawEntries.push({
                    entryId: `inv-conc:${inv.id}`,
                    kind: "invoice_concession",
                    invoiceId: inv.id,
                    invoiceNumber: inv.invoice_number,
                    linkedPaymentsCount: 0,
                    rawMethod: "",
                    date: invDate,
                    ref: "CONCESSION",
                    particulars: inv.concession_reason || "Concession / Adjustment",
                    mode: "—",
                    debit: 0,
                    misc: 0,
                    credit: inv.disc_num,
                  });
                }
              }
              for (const p of stPayments) {
                const displayPart = p.custom_particulars
                  ? p.custom_particulars
                  : p.particulars
                    ? `Payment (${p.particulars})`
                    : "Fee Payment Received";
                rawEntries.push({
                  entryId: `pmt:${p.id}`,
                  kind: "payment",
                  invoiceId: p.invoice_id || targetInv.id,
                  invoiceNumber: p.invoice_number || targetInv.invoice_number,
                  paymentId: p.id,
                  paidAtRaw: p.paid_at,
                  linkedPaymentsCount: 0,
                  rawMethod: p.method || "cash",
                  date: p.date_iso,
                  ref: p.receipt_number,
                  particulars: displayPart,
                  mode: p.method.toUpperCase(),
                  debit: 0,
                  misc: p.misc_num,
                  credit: p.amt_num,
                });
              }
              rawEntries.sort((a, b) => a.date.localeCompare(b.date));
              let running = 0;
              const ledgerRows: LedgerEntry[] = rawEntries.map((e) => {
                running = Math.max(0, running + e.debit - e.credit);
                return { ...e, balance: running };
              });

              const printLedgerEntryReceipt = (row: LedgerEntry) => {
                const isPayment = row.kind === "payment";
                const isConc = row.kind === "invoice_concession";
                const isMisc = row.kind === "invoice_misc";
                const receiptMiscVal = row.misc > 0 ? row.misc : totMisc;
                openLandscapeReceiptWindow({
                  ...receiptBranding(schoolBranding),
                  documentSubtitle: isPayment
                    ? "Fee Payment Receipt"
                    : isConc
                      ? "Fee Concession Receipt"
                      : isMisc
                        ? "Miscellaneous Fee Receipt"
                        : "Fee Ledger Receipt",
                  receiptNumber: row.ref,
                  invoiceNumber: row.ref !== row.invoiceNumber ? row.invoiceNumber : undefined,
                  paidAt: row.paidAtRaw || row.date,
                  studentName: targetInv.student_name,
                  admissionNo: targetInv.admission_no,
                  fatherName: stFatherName,
                  address: stAddress,
                  className: targetInv.class_name,
                  sectionName: targetInv.section_name,
                  description: row.particulars,
                  paymentMode: isPayment
                    ? row.mode
                    : isConc
                      ? "CONCESSION"
                      : "FEE LEDGER",
                  totalFee: inr(totNet),
                  miscFee: receiptMiscVal > 0 ? inr(receiptMiscVal) : undefined,
                  totalPaid: inr(totPaid),
                  pendingFee: inr(totBal),
                  amountLabel: isPayment
                    ? "Receipt Amount"
                    : isConc
                      ? "Concession Amount"
                      : isMisc
                        ? "Miscellaneous Amount"
                        : "Fee Amount",
                  amountFormatted: inr(isPayment || isConc ? row.credit : row.debit),
                });
              };

              const toEditableTarget = (row: LedgerEntry): EditableLedgerTarget => ({
                entryId: row.entryId,
                kind: row.kind,
                invoiceId: row.invoiceId,
                paymentId: row.paymentId,
                date: row.date,
                ref: row.ref,
                particulars: row.particulars,
                rawMethod: row.rawMethod,
                amount: row.kind === "payment" || row.kind === "invoice_concession" ? row.credit : row.debit,
                miscAmount: row.misc,
                linkedPaymentsCount: row.linkedPaymentsCount,
              });

              const openQuickMiscEditor = () => {
                const invDate =
                  targetInv.issue_date ||
                  (targetInv.invoice_number.startsWith("LED-") ? "2026-04-01" : targetInv.due_date);
                openEditLedgerEntry({
                  entryId: `inv-misc:${targetInv.id}`,
                  kind: "invoice_misc",
                  invoiceId: targetInv.id,
                  date: invDate,
                  ref: targetInv.invoice_number,
                  particulars:
                    targetInv.misc_particulars || "Miscellaneous / Round-off Fee",
                  rawMethod: "",
                  amount: targetInv.misc_num,
                  miscAmount: targetInv.misc_num,
                  linkedPaymentsCount: 0,
                });
              };

              return (
                <>
                  <div className="mb-4 print:hidden">
                    <StudentFeeLedgerPanel
                      key={targetInv.student_id}
                      studentId={targetInv.student_id}
                    />
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
                    <Link
                      href={studentProfileHref(targetInv.student_id)}
                      aria-label={`View Profile ${targetInv.student_name}`}
                      title={`Open ${targetInv.student_name}'s full profile`}
                      className="group block rounded-xl border border-slate-200/90 bg-white p-4 shadow-[0_1px_3px_rgba(15,23,42,0.04)] transition-all duration-150 hover:border-blue-300 hover:shadow-[0_4px_12px_rgba(37,99,235,0.07)]"
                    >
                      <div className="flex h-full flex-col justify-between gap-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold uppercase tracking-[0.045em] text-slate-500">
                            Student
                          </span>
                          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-slate-300 transition-all duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-blue-600 print:hidden" />
                        </div>
                        <span className="block truncate text-2xl font-bold tracking-tight text-slate-900 transition group-hover:text-blue-700">
                          {targetInv.student_name}
                        </span>
                        <span className="border-t border-slate-100 pt-2 text-[11px] font-medium text-slate-500">
                          {`${targetInv.guardian_name ? `Guardian: ${targetInv.guardian_name} • ` : ""}Adm ${targetInv.admission_no} • ${targetInv.class_name} ${targetInv.section_name}`}
                        </span>
                      </div>
                    </Link>
                    <StatCard
                      label="Total Fee"
                      value={inr(totNet)}
                      hint={
                        totMisc > 0 || totDisc > 0
                          ? `Base ${inr(totBase)}${totMisc > 0 ? ` + Misc ${inr(totMisc)}` : ""}${totDisc > 0 ? ` − Conc. ${inr(totDisc)}` : ""}`
                          : undefined
                      }
                    />
                    <StatCard
                      label="Miscellaneous Fee"
                      value={inr(totMisc)}
                      hint={
                        totMisc > 0
                          ? `Paid ${inr(totMiscPaid)} • Pending ${inr(totMiscPending)}`
                          : "No misc charges"
                      }
                    />
                    <StatCard label="Concession" value={inr(totDisc)} />
                    <StatCard
                      label="Total Paid"
                      value={inr(totPaid)}
                      hint={totMiscPaid > 0 ? `Includes ${inr(totMiscPaid)} Misc` : undefined}
                    />
                    <StatCard label="Pending / Balance Fee" value={inr(totBal)} />
                  </div>

                  {/* Miscellaneous Fee Breakdown & Quick Action Bar */}
                  <Card className="border-amber-200/80 bg-amber-50/40">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-xs">
                        <div className="flex items-center gap-1.5">
                          <Badge tone={totMisc > 0 ? "amber" : "neutral"}>Miscellaneous Data</Badge>
                          <span className="font-semibold text-slate-800">
                            {primaryMiscDetails ||
                              (totMisc > 0
                                ? "Miscellaneous / Round-off Fee"
                                : "No miscellaneous charges assigned")}
                          </span>
                        </div>
                        <span className="text-slate-600">
                          Base Fee:{" "}
                          <strong className="tabular-nums text-slate-900">{inr(totBase)}</strong>
                        </span>
                        <span className="text-slate-600">
                          Misc Charged:{" "}
                          <strong className="tabular-nums text-amber-900">{inr(totMisc)}</strong>
                        </span>
                        <span className="text-slate-600">
                          Misc Paid:{" "}
                          <strong className="tabular-nums text-emerald-700">
                            {inr(totMiscPaid)}
                          </strong>
                        </span>
                        <span className="text-slate-600">
                          Misc Balance:{" "}
                          <strong className="tabular-nums text-slate-900">
                            {inr(totMiscPending)}
                          </strong>
                        </span>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={openQuickMiscEditor}
                        className="print:hidden"
                      >
                        {totMisc > 0 ? (
                          <>
                            <Pencil className="mr-1 h-3.5 w-3.5" />
                            Edit Miscellaneous Fee
                          </>
                        ) : (
                          <>
                            <Plus className="mr-1 h-3.5 w-3.5" />
                            Add Miscellaneous Fee
                          </>
                        )}
                      </Button>
                    </div>
                  </Card>

                  {ledgerNotice ? (
                    <Alert tone="success" title="Ledger Updated">
                      {ledgerNotice}
                    </Alert>
                  ) : null}

                  {ledgerActionError ? (
                    <Alert tone="error" title="Could not update ledger">
                      {ledgerActionError}
                    </Alert>
                  ) : null}

                  {editingEntry ? (
                    <Card className="border-blue-200 bg-blue-50/40 print:hidden">
                      <form onSubmit={(e) => void handleSaveLedgerEdit(e)} className="space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <Badge tone="blue">
                              {editingEntry.kind === "payment"
                                ? "Edit Payment (Credit)"
                                : editingEntry.kind === "invoice_concession"
                                  ? "Edit Concession (Credit)"
                                  : editingEntry.kind === "invoice_misc"
                                    ? "Edit Miscellaneous Fee (Debit)"
                                    : "Edit Fee Charge (Debit)"}
                            </Badge>
                            <span className="text-xs font-bold text-slate-800">
                              {targetInv.student_name} ({targetInv.admission_no})
                            </span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingEntry(null);
                              setLedgerActionError(null);
                            }}
                            aria-label="Close Edit Form"
                            className="cursor-pointer rounded p-1 text-slate-500 hover:bg-slate-200/70 hover:text-slate-800"
                          >
                            <X className="h-4 w-4" />
                          </button>
                        </div>

                        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
                          {editingEntry.kind !== "invoice_concession" ? (
                            <div>
                              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                                Date
                              </label>
                              <Input
                                type="date"
                                aria-label="Edit Entry Date"
                                value={editDate}
                                onChange={(e) => setEditDate(e.target.value)}
                                required
                              />
                            </div>
                          ) : null}

                          {editingEntry.kind === "invoice_base" ||
                          editingEntry.kind === "payment" ? (
                            <div>
                              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                                Receipt / Ref #
                              </label>
                              <Input
                                type="text"
                                aria-label="Edit Entry Ref"
                                value={editRef}
                                onChange={(e) => setEditRef(e.target.value)}
                                required
                              />
                            </div>
                          ) : null}

                          <div
                            className={
                              editingEntry.kind === "invoice_concession"
                                ? "sm:col-span-2 lg:col-span-4"
                                : editingEntry.kind === "invoice_misc"
                                  ? "sm:col-span-2 lg:col-span-3"
                                  : "sm:col-span-2 lg:col-span-1"
                            }
                          >
                            <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                              Particulars
                            </label>
                            <Input
                              type="text"
                              aria-label="Edit Entry Particulars"
                              value={editParticulars}
                              onChange={(e) => setEditParticulars(e.target.value)}
                              required
                            />
                          </div>

                          {editingEntry.kind === "payment" ? (
                            <div>
                              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                                Mode
                              </label>
                              <select
                                aria-label="Edit Payment Mode"
                                value={editMethod}
                                onChange={(e) => setEditMethod(e.target.value)}
                                className="h-9 w-full rounded-lg border border-slate-300 bg-white py-1.5 pr-8 pl-2.5 text-xs font-semibold text-slate-900"
                              >
                                <option value="cash">CASH</option>
                                <option value="cheque">CHEQUE</option>
                                <option value="upi">UPI</option>
                                <option value="bank_transfer">BANK_TRANSFER</option>
                                <option value="card">CARD</option>
                                <option value="online">ONLINE</option>
                              </select>
                            </div>
                          ) : null}

                          <div>
                            <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                              {editingEntry.kind === "payment" ||
                              editingEntry.kind === "invoice_concession"
                                ? "Credit Amount (₹)"
                                : "Debit Amount (₹)"}
                            </label>
                            <Input
                              type="number"
                              min={editingEntry.kind === "payment" ? "0.01" : "0"}
                              step="0.01"
                              aria-label="Edit Entry Amount"
                              value={editAmount}
                              onChange={(e) => setEditAmount(e.target.value)}
                              required
                            />
                          </div>

                          {editingEntry.kind === "payment" ? (
                            <div>
                              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                                Misc Included (₹)
                              </label>
                              <Input
                                type="number"
                                min="0"
                                step="0.01"
                                aria-label="Edit Entry Misc Amount"
                                value={editMiscAmount}
                                onChange={(e) => setEditMiscAmount(e.target.value)}
                              />
                            </div>
                          ) : null}
                        </div>

                        <div className="flex justify-end gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => {
                              setEditingEntry(null);
                              setLedgerActionError(null);
                            }}
                            disabled={ledgerBusy}
                          >
                            Cancel
                          </Button>
                          <Button type="submit" size="sm" disabled={ledgerBusy}>
                            <Check className="mr-1 h-3.5 w-3.5" />
                            {ledgerBusy ? "Saving..." : "Save Entry"}
                          </Button>
                        </div>
                      </form>
                    </Card>
                  ) : null}

                  {deletingEntry ? (
                    <Card className="border-rose-200 bg-rose-50/50 print:hidden">
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="space-y-1 text-xs">
                          <p className="font-extrabold text-rose-950">
                            Delete Ledger Entry: {deletingEntry.ref} — {deletingEntry.particulars} (
                            {inr(deletingEntry.amount)})?
                          </p>
                          <p className="text-rose-800">
                            {deletingEntry.kind === "invoice_base" &&
                            deletingEntry.linkedPaymentsCount > 0
                              ? `Warning: This fee charge has ${deletingEntry.linkedPaymentsCount} linked payment receipt(s). Confirming delete will remove this fee charge along with its linked payment(s).`
                              : deletingEntry.kind === "payment"
                                ? "This will permanently remove this payment receipt and add the amount back to the student's Pending / Balance Fee."
                                : "This will remove this entry and recalculate the student's ledger balance immediately."}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant="secondary"
                            onClick={() => setDeletingEntry(null)}
                            disabled={ledgerBusy}
                          >
                            Cancel
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            onClick={() => void handleConfirmLedgerDelete()}
                            disabled={ledgerBusy}
                            className="bg-rose-600 text-white hover:bg-rose-700"
                          >
                            <Trash2 className="mr-1 h-3.5 w-3.5" />
                            {ledgerBusy ? "Deleting..." : "Confirm Delete"}
                          </Button>
                        </div>
                      </div>
                    </Card>
                  ) : null}

                  <Card className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                          <th className="px-3 py-2 font-semibold">Date</th>
                          <th className="px-3 py-2 font-semibold">Receipt / Ref #</th>
                          <th className="px-3 py-2 font-semibold">Particulars</th>
                          <th className="px-3 py-2 font-semibold">Mode</th>
                          <th className="px-3 py-2 text-right font-semibold">Debit</th>
                          <th className="px-3 py-2 text-right font-semibold">Misc</th>
                          <th className="px-3 py-2 text-right font-semibold">Credit</th>
                          <th className="px-3 py-2 text-right font-semibold">Balance</th>
                          <th className="px-3 py-2 text-right font-semibold print:hidden">
                            Actions
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {ledgerRows.map((row) => (
                          <tr
                            key={row.entryId}
                            className={
                              editingEntry?.entryId === row.entryId
                                ? "bg-blue-50/60"
                                : deletingEntry?.entryId === row.entryId
                                  ? "bg-rose-50/60"
                                  : row.kind === "invoice_misc"
                                    ? "bg-amber-50/30 hover:bg-amber-50/60"
                                    : "hover:bg-slate-50/70"
                            }
                          >
                            <td className="px-3 py-2 tabular-nums">{row.date}</td>
                            <td className="px-3 py-2 font-mono">{row.ref}</td>
                            <td className="px-3 py-2 font-medium text-slate-900">
                              <span>{row.particulars}</span>
                              {row.kind === "invoice_misc" ? (
                                <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                  MISC CHARGE
                                </span>
                              ) : row.kind === "payment" && row.misc > 0 ? (
                                <span className="ml-1.5 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                  Misc {inr(row.misc)}
                                </span>
                              ) : null}
                            </td>
                            <td className="px-3 py-2">{row.mode}</td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {row.debit > 0 ? inr(row.debit) : "—"}
                            </td>
                            <td className="px-3 py-2 text-right font-medium tabular-nums text-amber-800">
                              {row.misc > 0 ? inr(row.misc) : "—"}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums text-emerald-700">
                              {row.credit > 0 ? inr(row.credit) : "—"}
                            </td>
                            <td className="px-3 py-2 text-right font-semibold tabular-nums">
                              {inr(row.balance)}
                            </td>
                            <td className="px-3 py-2 text-right whitespace-nowrap print:hidden">
                              <div className="inline-flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => printLedgerEntryReceipt(row)}
                                  aria-label={`Receipt ${row.ref}`}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-emerald-200 bg-white px-2 py-1 text-[11px] font-semibold text-emerald-700 transition hover:border-emerald-300 hover:bg-emerald-50"
                                >
                                  <Receipt className="h-3 w-3" />
                                  <span>Receipt</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openEditLedgerEntry(toEditableTarget(row))}
                                  aria-label={`Edit ${row.ref}`}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 transition hover:border-blue-300 hover:bg-blue-50 hover:text-blue-700"
                                >
                                  <Pencil className="h-3 w-3" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingEntry(null);
                                    setLedgerNotice(null);
                                    setLedgerActionError(null);
                                    setDeletingEntry(toEditableTarget(row));
                                  }}
                                  aria-label={`Delete ${row.ref}`}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-rose-200 bg-white px-2 py-1 text-[11px] font-semibold text-rose-700 transition hover:border-rose-300 hover:bg-rose-50"
                                >
                                  <Trash2 className="h-3 w-3" />
                                  <span>Delete</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="border-t-2 border-slate-300 bg-slate-50 font-bold text-slate-900">
                          <td className="px-3 py-2" colSpan={4}>
                            Closing Ledger Summary
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {inr(totGross)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-amber-800">
                            {inr(totMisc)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-emerald-700">
                            {inr(totPaid + totDisc)}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {inr(totBal)}
                          </td>
                          <td className="px-3 py-2 print:hidden" />
                        </tr>
                      </tfoot>
                    </table>
                  </Card>
                </>
              );
            })()
          ) : null}

          {/* 7. FEE RECEIPTS */}
          {view === "receipts" ? (
            <>
              <div className="grid gap-3 sm:grid-cols-3">
                <StatCard label="Matching Receipts" value={activePayments.length} />
                <StatCard label="Total Receipt Amount" value={inr(allPaySum)} />
                <StatCard
                  label="Voided Receipts"
                  value={filteredPayments.filter((p) => p.status === "voided").length}
                />
              </div>
              <Card className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-3 py-2 font-semibold">Receipt #</th>
                      <th className="px-3 py-2 font-semibold">Date</th>
                      <th className="px-3 py-2 font-semibold">Adm #</th>
                      <th className="px-3 py-2 font-semibold">Student</th>
                      <th className="px-3 py-2 font-semibold">Guardian Name</th>
                      <th className="px-3 py-2 font-semibold">Class</th>
                      <th className="px-3 py-2 font-semibold">Particulars</th>
                      <th className="px-3 py-2 font-semibold">Mode</th>
                      <th className="px-3 py-2 text-right font-semibold">Receipt Paid</th>
                      <th className="px-3 py-2 text-right font-semibold">Total Fee</th>
                      <th className="px-3 py-2 text-right font-semibold">Pending Fee</th>
                      <th className="px-3 py-2 font-semibold">Status</th>
                      <th className="px-3 py-2 text-right font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredPayments.slice(0, 200).map((p) => (
                      <tr key={p.id}>
                        <td className="px-3 py-2 font-mono">{p.receipt_number}</td>
                        <td className="px-3 py-2 tabular-nums">{p.date_iso}</td>
                        <td className="px-3 py-2 font-mono">{p.adm_no || "—"}</td>
                        <td className="px-3 py-2 font-medium text-slate-900">{p.student_name}</td>
                        <td className="px-3 py-2 text-slate-600">{p.guardian_name || "—"}</td>
                        <td className="px-3 py-2">
                          {p.class_name} - {p.section_name}
                        </td>
                        <td className="px-3 py-2">
                          <span>{p.particulars || "—"}</span>
                          {p.misc_num > 0 ? (
                            <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                              Misc {inr(p.misc_num)}
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3 py-2 uppercase">{p.method}</td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-emerald-700">
                          {inr(p.amt_num)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {inr(p.st_total_fee)}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">
                          {inr(p.st_pending_fee)}
                        </td>
                        <td className="px-3 py-2">
                          <Badge tone={p.status === "voided" ? "red" : "green"}>
                            {p.status ?? "completed"}
                          </Badge>
                        </td>
                        <td className="px-3 py-2 text-right">
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={() => printReceiptWindow(p)}
                          >
                            <Printer className="mr-1 h-3 w-3" />
                            Print
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
