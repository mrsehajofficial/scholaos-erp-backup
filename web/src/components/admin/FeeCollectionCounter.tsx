"use client";

import { receiptBranding, useSchoolBranding } from "@/lib/school-branding";
import { ArrowUpRight, BookOpenText } from "lucide-react";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Button, Card } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";
import {
  listAcademicSessions,
  listSections,
  listStudents,
  type AcademicSessionItem,
  type SectionItem,
  type StudentItem,
} from "@/lib/phase3-api";
import type { ClassFeeStructureItem, FeeClassOption } from "@/lib/phase6-api";
import { openLandscapeReceiptWindow } from "@/lib/receipt-print";

interface DepositSummary {
  student_id: string;
  student_name: string;
  admission_no: string;
  father_name: string;
  phone: string;
  class_id?: string;
  section_id?: string;
  class_label: string;
  session_id: string;
  session_name: string;
  source: "fee_structure" | "existing_invoices" | "none";
  student_type: string;
  available_student_types: string[];
  admission_fee_target: string;
  tuition_fee_target: string;
  transport_fee_target: string;
  tuition_transport_target: string;
  total_fee: string;
  existing_discount: string;
  net_fee: string;
  already_paid: string;
  allocated_admission: string;
  allocated_tuition_transport: string;
  allocated_misc: string;
  pending_balance: string;
}

interface DepositReceipt {
  receipt_number: string;
  invoice_number: string;
  student_id?: string;
  student_name: string;
  admission_no: string;
  session_name: string;
  description: string;
  amount: string;
  misc_amount?: string;
  discount_amount?: string;
  payment_method: string;
  cheque_no: string;
  paid_at: string;
  student_total_fee?: string;
  student_total_paid?: string;
  student_pending_balance?: string;
}

const fieldCls =
  "w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600 disabled:bg-slate-100 disabled:text-slate-400";
const labelCls = "mb-1 block text-xs font-semibold text-slate-700";

function num(v: number | string | null | undefined) {
  const n = Number(v ?? 0);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function inr(v: number | string | null | undefined) {
  return `₹${num(v).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

export function FeeCollectionCounter({
  classes,
  schoolName,
  onCollected,
  onOpenStudentLedger,
}: {
  classes: FeeClassOption[];
  feeStructures?: ClassFeeStructureItem[];
  schoolName?: string;
  onCollected?: () => void;
  onOpenStudentLedger?: (studentId: string) => void;
}) {
  const schoolBranding = useSchoolBranding();
  const [sessions, setSessions] = useState<AcademicSessionItem[]>([]);
  const [sections, setSections] = useState<SectionItem[]>([]);
  const [allStudents, setAllStudents] = useState<StudentItem[]>([]);
  const [students, setStudents] = useState<StudentItem[]>([]);
  const [quickSearch, setQuickSearch] = useState("");
  const [showSearchResults, setShowSearchResults] = useState(false);

  const [sessionId, setSessionId] = useState("");
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [studentId, setStudentId] = useState("");
  const [studentType, setStudentType] = useState("");

  const [summary, setSummary] = useState<DepositSummary | null>(null);
  const [loadingSummary, setLoadingSummary] = useState(false);
  const skipSectionResetRef = useRef<string | null>(null);

  const todayIso = new Date().toISOString().slice(0, 10);
  const [paymentDate, setPaymentDate] = useState(todayIso);
  const [depositAmount, setDepositAmount] = useState("");
  const [discountAmount, setDiscountAmount] = useState("");
  const [note, setNote] = useState("");
  const [method, setMethod] = useState<"cash" | "cheque">("cash");
  const [chequeNo, setChequeNo] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<DepositReceipt | null>(null);

  useEffect(() => {
    Promise.all([
      listAcademicSessions().catch(() => []),
      listSections().catch(() => []),
      listStudents().catch(() => []),
    ]).then(([sess, secs, allSt]) => {
      setSessions(sess);
      setSections(secs);
      setAllStudents(
        [...allSt]
          .filter((s) => s.status === "active" || !s.status)
          .sort((a, b) => a.full_name.localeCompare(b.full_name)),
      );
      const active = sess.find((s) => s.is_active) ?? sess[0];
      if (active) setSessionId(active.id);
    });
  }, []);

  const searchMatches = useMemo(() => {
    const q = quickSearch.trim().toLowerCase();
    if (!q) return [];
    return allStudents
      .filter(
        (s) =>
          s.full_name.toLowerCase().includes(q) ||
          (s.father_name || "").toLowerCase().includes(q) ||
          (s.admission_no || "").toLowerCase().includes(q) ||
          (s.phone || "").toLowerCase().includes(q),
      )
      .slice(0, 12);
  }, [allStudents, quickSearch]);

  const classSections = useMemo(
    () =>
      sections
        .filter((s) => s.class_id === classId)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [sections, classId],
  );

  useEffect(() => {
    const keepId = skipSectionResetRef.current;
    if (keepId) {
      skipSectionResetRef.current = null;
      if (sectionId) {
        listStudents(sectionId)
          .then((list) =>
            setStudents(
              [...list]
                .filter((s) => s.status === "active" || !s.status)
                .sort((a, b) => a.full_name.localeCompare(b.full_name)),
            ),
          )
          .catch(() => {});
      }
      return;
    }
    setStudentId("");
    setSummary(null);
    setStudents([]);
    if (!sectionId) return;
    listStudents(sectionId)
      .then((list) =>
        setStudents(
          [...list]
            .filter((s) => s.status === "active" || !s.status)
            .sort((a, b) => a.full_name.localeCompare(b.full_name)),
        ),
      )
      .catch(() => setStudents([]));
  }, [sectionId]);

  const loadSummary = useCallback(
    async (sid: string, sessId: string, stType?: string) => {
      if (!sid) {
        setSummary(null);
        return;
      }
      setLoadingSummary(true);
      setError(null);
      try {
        const qs = new URLSearchParams({ student_id: sid });
        if (sessId) qs.set("academic_session_id", sessId);
        if (stType) qs.set("student_type", stType);
        const res = await apiRequest<DepositSummary>(
          `/finance/student-deposit-summary?${qs.toString()}`,
        );
        setSummary(res);
        setStudentType(res.student_type || "");
        if (res.session_id) setSessionId(res.session_id);
        if (res.class_id) setClassId(res.class_id);
        if (res.section_id) {
          const nextSec = res.section_id;
          setSectionId((prev) => {
            if (prev !== nextSec) {
              skipSectionResetRef.current = res.student_id;
              return nextSec;
            }
            return prev;
          });
        }
      } catch (err) {
        setSummary(null);
        setError(err instanceof Error ? err.message : "Could not load student fee structure.");
      } finally {
        setLoadingSummary(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (studentId) {
      void loadSummary(studentId, sessionId);
    } else {
      setSummary(null);
      setStudentType("");
    }
  }, [studentId, sessionId, loadSummary]);

  const selectedStudent =
    students.find((s) => s.id === studentId) ??
    allStudents.find((s) => s.id === studentId) ??
    null;

  // Live waterfall calculation: 1. Admission -> 2. Tuition+Transport -> 3. Miscellaneous
  const depositVal = num(depositAmount);
  const discountVal = num(discountAmount);
  const totalFee = num(summary?.total_fee);
  const admTarget = num(summary?.admission_fee_target);
  const existingDiscount = num(summary?.existing_discount);
  const alreadyPaid = num(summary?.already_paid);

  const preview = useMemo(() => {
    const totalDiscount = existingDiscount + discountVal;
    const netFee = Math.max(0, totalFee - totalDiscount);
    const admCap = Math.min(admTarget, netFee);
    const ttCap = Math.max(0, netFee - admCap);

    const beforeAdm = Math.min(alreadyPaid, admCap);
    const beforeTt = Math.min(Math.max(0, alreadyPaid - admCap), ttCap);
    const beforeMisc = Math.max(0, alreadyPaid - netFee);

    const newPaid = alreadyPaid + depositVal;
    const afterAdm = Math.min(newPaid, admCap);
    const afterTt = Math.min(Math.max(0, newPaid - admCap), ttCap);
    const afterMisc = Math.max(0, newPaid - netFee);

    return {
      totalDiscount,
      netFee,
      admCap,
      ttCap,
      deltaAdm: Math.max(0, afterAdm - beforeAdm),
      deltaTt: Math.max(0, afterTt - beforeTt),
      deltaMisc: Math.max(0, afterMisc - beforeMisc),
      afterAdm,
      afterTt,
      afterMisc,
      newPaid,
      pendingAfter: Math.max(0, netFee - newPaid),
    };
  }, [totalFee, admTarget, existingDiscount, alreadyPaid, depositVal, discountVal]);

  const canSubmit =
    !!sessionId &&
    !!studentId &&
    (depositVal > 0 || discountVal > 0) &&
    (method === "cash" || depositVal <= 0 || chequeNo.trim().length > 0) &&
    !submitting;

  function resetForm() {
    setClassId("");
    setSectionId("");
    setStudentId("");
    setStudentType("");
    setQuickSearch("");
    setShowSearchResults(false);
    setSummary(null);
    setDepositAmount("");
    setDiscountAmount("");
    setPaymentDate(todayIso);
    setNote("");
    setMethod("cash");
    setChequeNo("");
    setError(null);
    setReceipt(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiRequest<DepositReceipt>("/finance/deposit", {
        method: "POST",
        body: JSON.stringify({
          student_id: studentId,
          academic_session_id: sessionId,
          amount: depositVal.toFixed(2),
          discount_amount: discountVal.toFixed(2),
          payment_date: paymentDate || todayIso,
          student_type: studentType,
          note: note.trim(),
          payment_method: method,
          cheque_no: method === "cheque" ? chequeNo.trim() : "",
          idempotency_key: `dep-${studentId.slice(0, 8)}-${Date.now()}`,
        }),
      });
      setReceipt({ ...res, student_id: res.student_id || studentId });
      setDepositAmount("");
      setDiscountAmount("");
      setNote("");
      setChequeNo("");
      await loadSummary(studentId, sessionId, studentType);
      onCollected?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to record fee deposit.");
    } finally {
      setSubmitting(false);
    }
  }

  function printReceipt() {
    if (!receipt) return;
    const cls = classes.find((c) => c.id === classId)?.name ?? "";
    const sec = sections.find((s) => s.id === sectionId)?.name ?? "";
    const fatherName = selectedStudent?.father_name || summary?.father_name || "—";
    const fullAddr =
      [selectedStudent?.address, selectedStudent?.city, selectedStudent?.state]
        .filter(Boolean)
        .join(", ") || "—";
    openLandscapeReceiptWindow({
      ...receiptBranding(schoolBranding),
      ...(schoolName ? { schoolName } : {}),
      receiptNumber: receipt.receipt_number,
      sessionName: receipt.session_name,
      paidAt: receipt.paid_at,
      studentName: receipt.student_name,
      admissionNo: receipt.admission_no,
      fatherName,
      address: fullAddr,
      className: cls,
      sectionName: sec,
      paymentMode:
        receipt.payment_method === "cheque" ? `Cheque No. ${receipt.cheque_no}` : "Cash",
      totalFee: inr(receipt.student_total_fee ?? totalFee),
      discount: num(receipt.discount_amount) > 0 ? inr(receipt.discount_amount) : undefined,
      totalPaid: inr(receipt.student_total_paid ?? receipt.amount),
      pendingFee: inr(receipt.student_pending_balance ?? 0),
      amountLabel: "Deposited Now",
      amountFormatted: inr(receipt.amount),
    });
  }

  function openStudentLedger(targetStudentId?: string) {
    const resolvedId = targetStudentId || receipt?.student_id || studentId;
    if (!resolvedId) return;
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage.setItem("scholaos_open_ledger_student_id", resolvedId);
      } catch {
        // Ignore storage restrictions
      }
      if (onOpenStudentLedger) {
        onOpenStudentLedger(resolvedId);
      } else {
        const basePath = window.location.pathname || "/workspace/admin";
        const nextUrl = `${basePath}?tab=reports&report=ledger&student_id=${encodeURIComponent(resolvedId)}`;
        window.history.replaceState(null, "", nextUrl);
        window.dispatchEvent(new CustomEvent("scholaos-tab-change", { detail: "reports" }));
      }
      window.dispatchEvent(
        new CustomEvent("scholaos-open-student-ledger", { detail: { studentId: resolvedId } }),
      );
    } else if (onOpenStudentLedger) {
      onOpenStudentLedger(resolvedId);
    }
  }

  return (
    <Card className="space-y-4">
      <div>
        <h3 className="text-sm font-semibold text-slate-900">Fee Deposit</h3>
        <p className="text-xs text-slate-500">
          Total fee is fetched automatically from the uploaded Fee Structure. Deposits allocate
          automatically: <strong>1. Admission Fee → 2. Tuition + Transport → 3. Miscellaneous</strong>{" "}
          (if total paid exceeds Total Fee).
        </p>
      </div>

      {error ? <Alert title="Deposit error">{error}</Alert> : null}
      {receipt ? (
        <Alert title="Deposit recorded" tone="success">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Receipt <strong>{receipt.receipt_number}</strong> • {receipt.student_name} •{" "}
              <strong>{inr(receipt.amount)}</strong>
              {num(receipt.discount_amount) > 0
                ? ` • Discount ${inr(receipt.discount_amount)}`
                : ""}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" size="sm" variant="secondary" onClick={printReceipt}>
                Print Receipt
              </Button>
              <Button
                type="button"
                size="sm"
                onClick={() => openStudentLedger(receipt.student_id)}
                aria-label={`Open Ledger for ${receipt.student_name}`}
              >
                <BookOpenText className="mr-1.5 h-3.5 w-3.5" />
                Open Student Ledger
                <ArrowUpRight className="ml-1 h-3.5 w-3.5" />
              </Button>
            </div>
          </div>
        </Alert>
      ) : null}

      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Quick Search Student (No manual class/section selection required) */}
        <div className="relative">
          <label className={labelCls} htmlFor="fc-quick-search">
            Quick Search Student (Name, Father Name, Adm No, or Phone)
          </label>
          <input
            id="fc-quick-search"
            type="text"
            className={fieldCls}
            value={quickSearch}
            onFocus={() => setShowSearchResults(true)}
            onChange={(e) => {
              setQuickSearch(e.target.value);
              setShowSearchResults(true);
            }}
            placeholder="Type student name, father name, admission no, or phone..."
          />
          {showSearchResults && searchMatches.length > 0 ? (
            <div className="absolute z-30 mt-1 max-h-60 w-full overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
              {searchMatches.map((s) => {
                const guard = (s.father_name || s.mother_name || "").trim();
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => {
                      setStudentId(s.id);
                      setQuickSearch(
                        `${s.full_name} (${guard ? `${guard} • ` : ""}${s.admission_no})`,
                      );
                      setShowSearchResults(false);
                    }}
                    className="flex w-full items-center justify-between border-b border-slate-100 px-3 py-2 text-left text-xs hover:bg-blue-50 last:border-b-0"
                  >
                    <span className="font-semibold text-slate-900">
                      {s.full_name}
                      {guard ? (
                        <span className="ml-1.5 font-normal text-slate-500">• {guard}</span>
                      ) : null}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {s.admission_no}
                      {s.phone ? ` • ${s.phone}` : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          ) : null}
        </div>

        {/* Optional Class / Section / Student Dropdowns */}
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className={labelCls} htmlFor="fc-session">
              Session
            </label>
            <select
              id="fc-session"
              className={fieldCls}
              value={sessionId}
              onChange={(e) => setSessionId(e.target.value)}
            >
              <option value="">Select Session</option>
              {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="fc-class">
              Class
            </label>
            <select
              id="fc-class"
              className={fieldCls}
              value={classId}
              onChange={(e) => {
                setClassId(e.target.value);
                setSectionId("");
              }}
            >
              <option value="">Select Class</option>
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="fc-section">
              Section
            </label>
            <select
              id="fc-section"
              className={fieldCls}
              value={sectionId}
              disabled={!classId}
              onChange={(e) => setSectionId(e.target.value)}
            >
              <option value="">Select Section</option>
              {classSections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={labelCls} htmlFor="fc-student">
              Student
            </label>
            <select
              id="fc-student"
              className={fieldCls}
              value={studentId}
              disabled={!sectionId}
              onChange={(e) => setStudentId(e.target.value)}
            >
              <option value="">Select Student</option>
              {students.map((s) => {
                const guard = (s.father_name || s.mother_name || "").trim();
                return (
                  <option key={s.id} value={s.id}>
                    {s.full_name} ({guard ? `${guard} • ` : ""}
                    {s.admission_no})
                  </option>
                );
              })}
            </select>
          </div>
        </div>

        {/* Auto-fetched Fee Structure Summary */}
        {loadingSummary ? (
          <p className="text-xs text-slate-500">Loading uploaded fee structure...</p>
        ) : summary ? (
          <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="text-slate-700">
                <span className="font-bold text-slate-900">{summary.student_name}</span>
                {` • ${summary.class_label} • Adm: ${summary.admission_no}`}
                {summary.father_name ? ` • Parent: ${summary.father_name}` : ""}
              </div>
              <div className="flex items-center gap-2">
                <span className="rounded bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-800">
                  {summary.source === "fee_structure"
                    ? "From Uploaded Fee Structure"
                    : summary.source === "existing_invoices"
                      ? "From Existing Invoice"
                      : "No Fee Structure Uploaded"}
                </span>
                {summary.student_type ? (
                  <span className="rounded bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                    {summary.student_type} (Auto)
                  </span>
                ) : null}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              <div className="rounded border border-slate-200 bg-white p-2">
                <p className="text-[10px] font-semibold uppercase text-slate-500">Total Fee</p>
                <p className="text-sm font-bold tabular-nums text-slate-900">
                  {inr(summary.total_fee)}
                </p>
              </div>
              <div className="rounded border border-slate-200 bg-white p-2">
                <p className="text-[10px] font-semibold uppercase text-slate-500">Admission</p>
                <p className="text-sm font-bold tabular-nums text-slate-900">
                  {inr(summary.admission_fee_target)}
                </p>
              </div>
              <div className="rounded border border-slate-200 bg-white p-2">
                <p className="text-[10px] font-semibold uppercase text-slate-500">
                  Tuition + Transport
                </p>
                <p className="text-sm font-bold tabular-nums text-slate-900">
                  {inr(summary.tuition_transport_target)}
                </p>
              </div>
              <div className="rounded border border-slate-200 bg-white p-2">
                <p className="text-[10px] font-semibold uppercase text-emerald-700">Already Paid</p>
                <p className="text-sm font-bold tabular-nums text-emerald-700">
                  {inr(summary.already_paid)}
                </p>
              </div>
              <div className="rounded border border-slate-200 bg-white p-2">
                <p className="text-[10px] font-semibold uppercase text-amber-700">Pending Balance</p>
                <p className="text-sm font-bold tabular-nums text-amber-700">
                  {inr(summary.pending_balance)}
                </p>
              </div>
            </div>
          </div>
        ) : null}

        {/* Step 2: Deposit + Discount + Auto Allocation Preview */}
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className={labelCls} htmlFor="fc-date">
                  Deposit Date
                </label>
                <input
                  id="fc-date"
                  type="date"
                  className={fieldCls}
                  value={paymentDate}
                  onChange={(e) => setPaymentDate(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className={labelCls} htmlFor="fc-deposit">
                  Deposit Amount (₹)
                </label>
                <input
                  id="fc-deposit"
                  type="number"
                  min="0"
                  step="0.01"
                  className={fieldCls}
                  value={depositAmount}
                  onChange={(e) => setDepositAmount(e.target.value)}
                  placeholder="e.g. 15000"
                />
              </div>
              <div>
                <label className={labelCls} htmlFor="fc-discount">
                  Discount (₹) — Optional
                </label>
                <input
                  id="fc-discount"
                  type="number"
                  min="0"
                  step="0.01"
                  className={fieldCls}
                  value={discountAmount}
                  onChange={(e) => setDiscountAmount(e.target.value)}
                  placeholder="e.g. 1000"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <span className={labelCls}>Payment Mode</span>
                <div className="flex h-9 items-center gap-4 text-sm">
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="radio"
                      name="fc-method"
                      checked={method === "cash"}
                      onChange={() => setMethod("cash")}
                    />
                    Cash
                  </label>
                  <label className="inline-flex items-center gap-2">
                    <input
                      type="radio"
                      name="fc-method"
                      checked={method === "cheque"}
                      onChange={() => setMethod("cheque")}
                    />
                    Cheque
                  </label>
                </div>
              </div>
              {method === "cheque" ? (
                <div>
                  <label className={labelCls} htmlFor="fc-cheque">
                    Cheque Number
                  </label>
                  <input
                    id="fc-cheque"
                    type="text"
                    maxLength={60}
                    className={fieldCls}
                    value={chequeNo}
                    onChange={(e) => setChequeNo(e.target.value)}
                    placeholder="Required for cheque"
                  />
                </div>
              ) : null}
            </div>

            <div>
              <label className={labelCls} htmlFor="fc-note">
                Note (Optional)
              </label>
              <input
                id="fc-note"
                type="text"
                maxLength={160}
                className={fieldCls}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional remark for receipt"
              />
            </div>
          </div>

          {/* Auto Allocation Waterfall Preview */}
          <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-4">
            <p className="text-xs font-bold uppercase tracking-wide text-slate-600">
              Automatic Fee Allocation Preview
            </p>
            <div className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-600">1. Admission Fee</span>
                <span className="font-semibold tabular-nums text-slate-900">
                  {inr(preview.afterAdm)}
                  {preview.deltaAdm > 0 ? (
                    <span className="ml-1.5 text-emerald-700">(+{inr(preview.deltaAdm)})</span>
                  ) : null}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">2. Tuition + Transport Fee</span>
                <span className="font-semibold tabular-nums text-slate-900">
                  {inr(preview.afterTt)}
                  {preview.deltaTt > 0 ? (
                    <span className="ml-1.5 text-emerald-700">(+{inr(preview.deltaTt)})</span>
                  ) : null}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">3. Miscellaneous (Overpayment overflow)</span>
                <span
                  className={`font-semibold tabular-nums ${
                    preview.afterMisc > 0 ? "text-blue-700" : "text-slate-400"
                  }`}
                >
                  {inr(preview.afterMisc)}
                  {preview.deltaMisc > 0 ? (
                    <span className="ml-1.5 text-blue-700">(+{inr(preview.deltaMisc)})</span>
                  ) : null}
                </span>
              </div>
              {preview.totalDiscount > 0 ? (
                <div className="flex items-center justify-between text-amber-700">
                  <span>Total Discount Applied</span>
                  <span className="font-semibold tabular-nums">− {inr(preview.totalDiscount)}</span>
                </div>
              ) : null}
            </div>
            <div className="flex items-center justify-between border-t border-slate-200 pt-2">
              <span className="text-xs font-semibold text-slate-700">
                Net Fee: {inr(preview.netFee)} • Pending After Deposit
              </span>
              <span className="text-lg font-bold tabular-nums text-slate-900">
                {inr(preview.pendingAfter)}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-3">
          <Button type="submit" disabled={!canSubmit}>
            {submitting ? "Submitting..." : "Submit Deposit"}
          </Button>
          <Button type="button" variant="secondary" onClick={resetForm}>
            Reset
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={printReceipt}
            disabled={!receipt}
            title={receipt ? "Print the last receipt" : "Submit a deposit first"}
          >
            Print Receipt
          </Button>
          {receipt ? (
            <Button
              type="button"
              variant="secondary"
              onClick={() => openStudentLedger(receipt.student_id)}
            >
              <BookOpenText className="mr-1.5 h-3.5 w-3.5" />
              Go to {receipt.student_name}&apos;s Ledger
            </Button>
          ) : null}
        </div>
      </form>
    </Card>
  );
}
