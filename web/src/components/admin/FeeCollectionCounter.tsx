"use client";

import { receiptBranding, useSchoolBranding } from "@/lib/school-branding";
import { ArrowUpRight, BookOpenText } from "lucide-react";
import React, { useEffect, useMemo, useState } from "react";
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

const SESSION_MONTHS = [
  "April", "May", "June", "July", "August", "September",
  "October", "November", "December", "January", "February", "March",
];

const FEE_CATEGORIES = [
  "Admission Fee",
  "Tuition Fee",
  "Transport Fee",
  "Miscellaneous Fee",
  "Exam Fee",
  "Annual Charges",
  "Uniform / Books",
  "Other",
] as const;

interface QuickCollectReceipt {
  receipt_number: string;
  invoice_number: string;
  student_id?: string;
  student_name: string;
  admission_no: string;
  session_name: string;
  description: string;
  amount: string;
  misc_amount?: string;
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

function inr(v: number | string) {
  return `₹${Number(v || 0).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
}

export function FeeCollectionCounter({
  classes,
  feeStructures,
  schoolName,
  onCollected,
  onOpenStudentLedger,
}: {
  classes: FeeClassOption[];
  feeStructures: ClassFeeStructureItem[];
  schoolName?: string;
  onCollected?: () => void;
  onOpenStudentLedger?: (studentId: string) => void;
}) {
  const schoolBranding = useSchoolBranding();
  const [sessions, setSessions] = useState<AcademicSessionItem[]>([]);
  const [sections, setSections] = useState<SectionItem[]>([]);
  const [students, setStudents] = useState<StudentItem[]>([]);

  const [sessionId, setSessionId] = useState("");
  const [classId, setClassId] = useState("");
  const [sectionId, setSectionId] = useState("");
  const [studentId, setStudentId] = useState("");

  const [feeType, setFeeType] = useState<"monthly" | "random">("monthly");
  const [feeCategory, setFeeCategory] = useState<string>("Tuition Fee");
  const [months, setMonths] = useState<string[]>([]);
  const [monthlyRate, setMonthlyRate] = useState("");
  const [randomAmount, setRandomAmount] = useState("");
  const [miscAmount, setMiscAmount] = useState("");
  const [description, setDescription] = useState("");
  const [method, setMethod] = useState<"cash" | "cheque">("cash");
  const [chequeNo, setChequeNo] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<QuickCollectReceipt | null>(null);

  useEffect(() => {
    Promise.all([listAcademicSessions().catch(() => []), listSections().catch(() => [])]).then(
      ([sess, secs]) => {
        setSessions(sess);
        setSections(secs);
        const active = sess.find((s) => s.is_active) ?? sess[0];
        if (active) setSessionId(active.id);
      },
    );
  }, []);

  const classSections = useMemo(
    () =>
      sections
        .filter((s) => s.class_id === classId)
        .sort((a, b) => a.name.localeCompare(b.name)),
    [sections, classId],
  );

  useEffect(() => {
    setStudentId("");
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

  // Auto-suggest monthly rate from Class Fee Structure (annual ÷ 12), still editable.
  useEffect(() => {
    if (!classId) return;
    const matches = feeStructures.filter(
      (f) => f.class_id === classId && (!sessionId || f.academic_session_id === sessionId),
    );
    const pick =
      matches.find((f) => f.student_type === "Old Student") ?? matches[0] ?? null;
    setMonthlyRate(pick ? (Number(pick.amount) / 12).toFixed(0) : "");
  }, [classId, sessionId, feeStructures]);

  const selectedStudent = students.find((s) => s.id === studentId) ?? null;
  const baseTotal =
    feeType === "monthly"
      ? Number(monthlyRate || 0) * months.length
      : Number(randomAmount || 0);
  const miscAmt = Math.max(0, Number(miscAmount || 0));
  const total = baseTotal + miscAmt;

  const canSubmit =
    !!sessionId &&
    !!studentId &&
    total > 0 &&
    (method === "cash" || chequeNo.trim().length > 0) &&
    !submitting;

  function toggleMonth(m: string) {
    setMonths((prev) => (prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m]));
  }

  function resetForm() {
    setClassId("");
    setSectionId("");
    setStudentId("");
    setFeeType("monthly");
    setFeeCategory("Tuition Fee");
    setMonths([]);
    setMonthlyRate("");
    setRandomAmount("");
    setMiscAmount("");
    setDescription("");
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
      const orderedMonths = SESSION_MONTHS.filter((m) => months.includes(m));
      const trimmedDesc = description.trim();
      const resolvedDesc =
        feeCategory === "Other"
          ? trimmedDesc || "Fee Payment"
          : trimmedDesc
            ? `${feeCategory} — ${trimmedDesc}`
            : feeCategory;
      const res = await apiRequest<QuickCollectReceipt>("/finance/quick-collect", {
        method: "POST",
        body: JSON.stringify({
          student_id: studentId,
          academic_session_id: sessionId,
          fee_type: feeType,
          months: feeType === "monthly" ? orderedMonths : [],
          monthly_rate: feeType === "monthly" ? monthlyRate : null,
          amount: feeType === "random" ? (randomAmount || "0") : null,
          misc_amount: miscAmt > 0 ? miscAmt.toFixed(2) : "0.00",
          description: resolvedDesc,
          payment_method: method,
          cheque_no: method === "cheque" ? chequeNo.trim() : "",
          idempotency_key: `qc-${studentId.slice(0, 8)}-${Date.now()}`,
        }),
      });
      const submittedStudentId = studentId;
      setReceipt({ ...res, student_id: res.student_id || submittedStudentId });
      setMonths([]);
      setRandomAmount("");
      setMiscAmount("");
      setDescription("");
      setChequeNo("");
      onCollected?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit payment.");
    } finally {
      setSubmitting(false);
    }
  }

  function printReceipt() {
    if (!receipt) return;
    const cls = classes.find((c) => c.id === classId)?.name ?? "";
    const sec = sections.find((s) => s.id === sectionId)?.name ?? "";
    const fatherName = selectedStudent?.father_name || "—";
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
      description: receipt.description,
      paymentMode:
        receipt.payment_method === "cheque" ? "Cheque No. " + receipt.cheque_no : "Cash",
      totalFee: inr(receipt.student_total_fee ?? receipt.amount),
      miscFee: Number(receipt.misc_amount ?? 0) > 0 ? inr(receipt.misc_amount!) : undefined,
      totalPaid: inr(receipt.student_total_paid ?? receipt.amount),
      pendingFee: inr(receipt.student_pending_balance ?? 0),
      amountLabel: "Paid Now",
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
        <h3 className="text-sm font-semibold text-slate-900">Collect Fee</h3>
        <p className="text-xs text-slate-500">
          Pick the student, choose Monthly Fee or a Random Amount, and submit. A receipt is
          generated instantly.
        </p>
      </div>

      {error ? <Alert title="Payment failed">{error}</Alert> : null}
      {receipt ? (
        <Alert title="Payment recorded" tone="success">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Receipt <strong>{receipt.receipt_number}</strong> • {receipt.student_name} •{" "}
              <strong>{inr(receipt.amount)}</strong>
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
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className={labelCls} htmlFor="fc-session">Select Session</label>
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
            <label className={labelCls} htmlFor="fc-class">Select Class</label>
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
            <label className={labelCls} htmlFor="fc-section">Select Section</label>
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
            <label className={labelCls} htmlFor="fc-student">Select Student</label>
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
                    {s.full_name} ({guard ? `${guard} • ` : ""}{s.admission_no})
                  </option>
                );
              })}
            </select>
          </div>
        </div>

        {selectedStudent ? (
          <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
            <span className="font-semibold text-slate-900">{selectedStudent.full_name}</span>
            {` • Adm: ${selectedStudent.admission_no}`}
            {selectedStudent.father_name || selectedStudent.mother_name
              ? ` • Guardian: ${selectedStudent.father_name || selectedStudent.mother_name}`
              : ""}
            {selectedStudent.phone ? ` • ${selectedStudent.phone}` : ""}
          </div>
        ) : null}

        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-3">
            <div>
              <label className={labelCls} htmlFor="fc-category">Payment Category (Fee Head)</label>
              <select
                id="fc-category"
                className={fieldCls}
                value={feeCategory}
                onChange={(e) => setFeeCategory(e.target.value)}
              >
                {FEE_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat === "Other" ? "Other (Custom)" : cat}
                  </option>
                ))}
              </select>
            </div>
            <span className={labelCls}>Fee Type</span>
            <div className="flex gap-4 text-sm">
              <label className="inline-flex items-center gap-2">
                <input
                  type="radio"
                  name="fc-feetype"
                  checked={feeType === "monthly"}
                  onChange={() => setFeeType("monthly")}
                />
                Monthly Fee
              </label>
              <label className="inline-flex items-center gap-2">
                <input
                  type="radio"
                  name="fc-feetype"
                  checked={feeType === "random"}
                  onChange={() => setFeeType("random")}
                />
                Random Amount
              </label>
            </div>

            {feeType === "monthly" ? (
              <div className="space-y-2">
                <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-4">
                  {SESSION_MONTHS.map((m) => {
                    const on = months.includes(m);
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => toggleMonth(m)}
                        aria-pressed={on}
                        className={`rounded-md border px-2 py-1.5 text-xs font-medium ${
                          on
                            ? "border-blue-600 bg-blue-600 text-white"
                            : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        {m.slice(0, 3)}
                      </button>
                    );
                  })}
                </div>
                <div>
                  <label className={labelCls} htmlFor="fc-rate">Monthly Fee (₹ per month)</label>
                  <input
                    id="fc-rate"
                    type="number"
                    min="0"
                    step="1"
                    className={fieldCls}
                    value={monthlyRate}
                    onChange={(e) => setMonthlyRate(e.target.value)}
                    placeholder="Auto from Class Fee Structure"
                  />
                </div>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelCls} htmlFor="fc-amount">Amount (₹)</label>
                  <input
                    id="fc-amount"
                    type="number"
                    min="1"
                    step="0.01"
                    className={fieldCls}
                    value={randomAmount}
                    onChange={(e) => setRandomAmount(e.target.value)}
                    placeholder="e.g. 1500"
                  />
                </div>
                <div>
                  <label className={labelCls} htmlFor="fc-desc">
                    {feeCategory === "Other" ? "Particulars" : "Note (Optional)"}
                  </label>
                  <input
                    id="fc-desc"
                    type="text"
                    maxLength={120}
                    className={fieldCls}
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder={
                      feeCategory === "Other"
                        ? "e.g. Lab fee, Picnic, ID card"
                        : `Optional note for ${feeCategory}`
                    }
                  />
                </div>
              </div>
            )}
          </div>

          <div className="space-y-3">
            <span className={labelCls}>Payment Type</span>
            <div className="flex gap-4 text-sm">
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
            {method === "cheque" ? (
              <div>
                <label className={labelCls} htmlFor="fc-cheque">Cheque Number</label>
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

            <div>
              <label className={labelCls} htmlFor="fc-misc">Miscellaneous Amount (₹)</label>
              <input
                id="fc-misc"
                type="number"
                min="0"
                step="0.01"
                className={fieldCls}
                value={miscAmount}
                onChange={(e) => setMiscAmount(e.target.value)}
                placeholder="Round-off / extra amount (optional)"
              />
            </div>

            <div className="rounded-md border border-slate-200 bg-white px-4 py-3">
              <p className="text-xs font-medium text-slate-600">
                Category: {feeCategory === "Other" ? description.trim() || "Custom" : feeCategory}
              </p>
              <p className="text-xs text-slate-500">
                {feeType === "monthly"
                  ? `${months.length} month(s) × ${inr(monthlyRate || 0)}`
                  : `Random amount: ${inr(baseTotal)}`}
              </p>
              {miscAmt > 0 ? (
                <p className="text-xs text-slate-600">
                  Miscellaneous Amount: + {inr(miscAmt)}
                </p>
              ) : null}
              <p className="text-xl font-bold tabular-nums text-slate-900">
                Total Amount: {inr(total)}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 border-t border-slate-200 pt-3">
          <Button type="submit" disabled={!canSubmit}>
            {submitting ? "Submitting..." : "Submit Payment"}
          </Button>
          <Button type="button" variant="secondary" onClick={resetForm}>
            Reset
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={printReceipt}
            disabled={!receipt}
            title={receipt ? "Print the last receipt" : "Submit a payment first"}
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
