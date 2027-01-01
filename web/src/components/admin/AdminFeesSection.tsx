"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { CloudExcelFeeSyncCard } from "@/components/admin/CloudExcelFeeSyncCard";
import { FeeCollectionCounter } from "@/components/admin/FeeCollectionCounter";
import { StudentFeeLedgerPanel } from "@/components/academics/StudentFeeLedgerPanel";
import { apiRequest } from "@/lib/api-client";
import { formatInr, formatInrWords } from "@/lib/format-money";
import { notifyApprovalsChanged } from "@/lib/approvals-api";
import {
  Alert,
  Badge,
  Button,
  Card,
  Input,
  PageHeader,
  Select,
  StatCard,
} from "@/components/ui/primitives";
import { listStudents, type StudentItem } from "@/lib/phase3-api";
import {
  createClassFeeStructure,
  deleteClassFeeStructure,
  listClassFeeStructures,
  listSchoolClassesForFees,
  type ClassFeeStructureItem,
  type FeeClassOption,
  updateClassFeeStructure,
} from "@/lib/phase6-api";
import { listSchoolInvoices, listSchoolPayments } from "@/lib/redesign-api";

export function AdminFeesSection({
  onOpenStudentLedger,
}: {
  onOpenStudentLedger?: (studentId: string) => void;
} = {}) {
  const [activeFeeTab, setActiveFeeTab] = useState<
    "invoices" | "student_ledger" | "class_fee_structure" | "cloud_excel_sync"
  >("invoices");
  const [ledgerStudentId, setLedgerStudentId] = useState("");
  const [ledgerSearch, setLedgerSearch] = useState("");

  const handleOpenLedger = useCallback(
    (sid: string) => {
      if (!sid) return;
      setLedgerStudentId(sid);
      setActiveFeeTab("student_ledger");
      onOpenStudentLedger?.(sid);
    },
    [onOpenStudentLedger],
  );

  const [invoices, setInvoices] = useState<
    Array<{
      id: string;
      invoice_number: string;
      student_id: string;
      student_name: string;
      guardian_name?: string;
      father_name?: string;
      admission_no: string;
      due_date: string;
      net_amount: string;
      paid_amount: string;
      balance: string;
      status: string;
    }>
  >([]);
  const [payments, setPayments] = useState<
    Array<{
      id: string;
      receipt_number: string;
      invoice_number: string;
      student_name: string;
      guardian_name?: string;
      father_name?: string;
      amount: string;
      method: string;
      status?: string;
      paid_at: string;
    }>
  >([]);
  const [students, setStudents] = useState<StudentItem[]>([]);
  const [classes, setClasses] = useState<FeeClassOption[]>([]);
  const [feeStructures, setFeeStructures] = useState<ClassFeeStructureItem[]>([]);

  // Tab 1: Invoices & Payments filters/state
  const [search, setSearch] = useState("");
  const [invoiceStatusFilter, setInvoiceStatusFilter] = useState<
    "all" | "pending" | "partial" | "overdue" | "paid"
  >("all");
  const [receiptSearch, setReceiptSearch] = useState("");
  const [receiptMethodFilter, setReceiptMethodFilter] = useState("all");

  // Tab 2: Class Fee Structure filters, Add New form, & Edit modal
  const [structSearch, setStructSearch] = useState("");
  const [structClassFilter, setStructClassFilter] = useState("all");
  const [structTypeFilter, setStructTypeFilter] = useState("all");
  const [structMediumFilter, setStructMediumFilter] = useState("all");
  const [structSortMode, setStructSortMode] = useState<"grade" | "alpha">("grade");

  const [showAddStructure, setShowAddStructure] = useState(false);
  const [newClassId, setNewClassId] = useState("");
  const [newStudentType, setNewStudentType] = useState("New Student");
  const [newMedium, setNewMedium] = useState("English");
  const [newTotalFees, setNewTotalFees] = useState("");
  const [savingStructure, setSavingStructure] = useState(false);

  const [editingStructure, setEditingStructure] = useState<ClassFeeStructureItem | null>(null);
  const [editClassId, setEditClassId] = useState("");
  const [editStudentType, setEditStudentType] = useState("New Student");
  const [editMedium, setEditMedium] = useState("English");
  const [editTotalFees, setEditTotalFees] = useState("");

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [invs, pays, stList, clsList, fsList] = await Promise.all([
        listSchoolInvoices().catch(() => []),
        listSchoolPayments().catch(() => []),
        listStudents().catch(() => []),
        listSchoolClassesForFees().catch(() => []),
        listClassFeeStructures().catch(() => []),
      ]);
      setInvoices(invs);
      setPayments(pays);
      setStudents(stList);
      const sortedCls = [...clsList].sort(
        (a, b) => a.numeric_order - b.numeric_order || a.name.localeCompare(b.name),
      );
      setClasses(sortedCls);
      setFeeStructures(fsList);

      if (sortedCls.length > 0 && !newClassId) {
        setNewClassId(sortedCls[0].id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load fee records.");
    }
  }, [newClassId]);

  useEffect(() => {
    void load();
  }, [load]);

  const totalExpected = invoices.reduce((acc, i) => acc + Number(i.net_amount || 0), 0);
  const totalReceived = invoices.reduce((acc, i) => acc + Number(i.paid_amount || 0), 0);
  const totalPending = Math.max(0, totalExpected - totalReceived);
  const partialCount = invoices.filter(
    (i) => Number(i.paid_amount) > 0 && Number(i.balance) > 0,
  ).length;
  const todayIso = new Date().toISOString().slice(0, 10);
  const overdueCount = invoices.filter(
    (i) => Number(i.balance) > 0 && i.due_date < todayIso,
  ).length;

  async function handleCreateStructure(e: React.FormEvent) {
    e.preventDefault();
    if (!newClassId || !newTotalFees.trim()) return;
    setSavingStructure(true);
    setError(null);
    setNotice(null);
    try {
      const created = await createClassFeeStructure({
        class_id: newClassId,
        student_type: newStudentType,
        medium: newMedium,
        amount: newTotalFees.trim(),
      });
      setNewTotalFees("");
      setShowAddStructure(false);
      setNotice(
        `Added Class Fee Structure for ${created.class_name} (${created.student_type} • ${created.medium}) — ₹${created.total_fees_display}.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add Class Fee Structure.");
    } finally {
      setSavingStructure(false);
    }
  }

  function openEditStructureModal(item: ClassFeeStructureItem) {
    setEditingStructure(item);
    setEditClassId(item.class_id);
    setEditStudentType(item.student_type);
    setEditMedium(item.medium);
    setEditTotalFees(item.total_fees_display);
  }

  async function handleSaveStructureEdit(e: React.FormEvent) {
    e.preventDefault();
    if (!editingStructure || !editClassId || !editTotalFees.trim()) return;
    setSavingStructure(true);
    setError(null);
    setNotice(null);
    try {
      const updated = await updateClassFeeStructure(editingStructure.id, {
        class_id: editClassId,
        student_type: editStudentType,
        medium: editMedium,
        amount: editTotalFees.trim(),
      });
      setEditingStructure(null);
      setNotice(
        `Updated Class Fee Structure for ${updated.class_name} (${updated.student_type} • ${updated.medium}) to ₹${updated.total_fees_display}.`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update Class Fee Structure.");
    } finally {
      setSavingStructure(false);
    }
  }

  async function handleDeleteStructure(item: ClassFeeStructureItem) {
    if (
      !window.confirm(
        `Delete Class Fee Structure for ${item.class_name} (${item.student_type} • ${item.medium} — ₹${item.total_fees_display})?`,
      )
    ) {
      return;
    }
    setError(null);
    setNotice(null);
    try {
      await deleteClassFeeStructure(item.id);
      setNotice(
        `Deleted Class Fee Structure for ${item.class_name} (${item.student_type} • ${item.medium}).`,
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete Class Fee Structure.");
    }
  }

  const filteredInvoices = invoices.filter((i) => {
    const bal = Number(i.balance || 0);
    const paid = Number(i.paid_amount || 0);
    if (invoiceStatusFilter === "paid" && bal > 0) return false;
    if (invoiceStatusFilter === "pending" && bal <= 0) return false;
    if (invoiceStatusFilter === "partial" && !(paid > 0 && bal > 0)) return false;
    if (invoiceStatusFilter === "overdue" && !(bal > 0 && i.due_date < todayIso)) return false;

    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      i.student_name.toLowerCase().includes(q) ||
      (i.guardian_name ?? i.father_name ?? "").toLowerCase().includes(q) ||
      i.invoice_number.toLowerCase().includes(q) ||
      i.admission_no.toLowerCase().includes(q)
    );
  });

  const filteredPayments = payments.filter((p) => {
    if (receiptMethodFilter !== "all" && p.method !== receiptMethodFilter) return false;
    if (!receiptSearch.trim()) return true;
    const q = receiptSearch.toLowerCase();
    return (
      p.student_name.toLowerCase().includes(q) ||
      (p.guardian_name ?? p.father_name ?? "").toLowerCase().includes(q) ||
      p.receipt_number.toLowerCase().includes(q) ||
      p.invoice_number.toLowerCase().includes(q)
    );
  });

  const distinctMediums = useMemo(() => {
    const s = new Set<string>(["English", "Hindi"]);
    for (const fs of feeStructures) {
      if (fs.medium) s.add(fs.medium);
    }
    return Array.from(s).sort();
  }, [feeStructures]);

  const filteredStructures = useMemo(() => {
    const q = structSearch.trim().toLowerCase();
    const list = feeStructures.filter((fs) => {
      if (structClassFilter !== "all" && fs.class_id !== structClassFilter) return false;
      if (structTypeFilter !== "all" && fs.student_type !== structTypeFilter) return false;
      if (structMediumFilter !== "all" && fs.medium !== structMediumFilter) return false;
      if (!q) return true;
      return (
        fs.class_name.toLowerCase().includes(q) ||
        fs.student_type.toLowerCase().includes(q) ||
        fs.medium.toLowerCase().includes(q) ||
        fs.structure_id.toLowerCase().includes(q) ||
        fs.total_fees_display.includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (structSortMode === "alpha") {
        const cmp = a.class_name.localeCompare(b.class_name);
        if (cmp !== 0) return cmp;
        return a.student_type.localeCompare(b.student_type);
      }
      if (a.class_order !== b.class_order) return a.class_order - b.class_order;
      const cmp = a.class_name.localeCompare(b.class_name);
      if (cmp !== 0) return cmp;
      return a.student_type.localeCompare(b.student_type);
    });
  }, [
    feeStructures,
    structClassFilter,
    structTypeFilter,
    structMediumFilter,
    structSortMode,
    structSearch,
  ]);

  const newStudentStructCount = feeStructures.filter(
    (f) => f.student_type === "New Student",
  ).length;
  const oldStudentStructCount = feeStructures.filter(
    (f) => f.student_type === "Old Student",
  ).length;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Fee Management"
        subtitle={`Decimal-accurate student fee ledger & Class Fee Structure • ${students.length} active student(s)`}
        actions={
          activeFeeTab === "class_fee_structure" ? (
            <Button size="sm" onClick={() => setShowAddStructure((v) => !v)}>
              {showAddStructure ? "Close Form" : "+ Add New Fee Structure"}
            </Button>
          ) : (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setActiveFeeTab("class_fee_structure")}
            >
              Manage Class Fee Structure ({feeStructures.length})
            </Button>
          )
        }
      />

      {/* FEE SECTION TABS */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2.5">
        <button
          type="button"
          onClick={() => setActiveFeeTab("invoices")}
          className={`inline-flex items-center gap-2 rounded-md border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
            activeFeeTab === "invoices"
              ? "border-blue-600 bg-blue-600 text-white"
              : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          <span>Fee Collection &amp; Invoices</span>
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] tabular-nums ${
              activeFeeTab === "invoices"
                ? "bg-blue-700 text-white"
                : "bg-slate-100 text-slate-600"
            }`}
          >
            {invoices.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveFeeTab("student_ledger")}
          className={`inline-flex items-center gap-2 rounded-md border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
            activeFeeTab === "student_ledger"
              ? "border-blue-600 bg-blue-600 text-white"
              : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          <span>Student Fee Ledger</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveFeeTab("class_fee_structure")}
          className={`inline-flex items-center gap-2 rounded-md border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
            activeFeeTab === "class_fee_structure"
              ? "border-blue-600 bg-blue-600 text-white"
              : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          <span>Class Fee Structure</span>
          <span
            className={`rounded px-1.5 py-0.5 text-[10px] tabular-nums ${
              activeFeeTab === "class_fee_structure"
                ? "bg-blue-700 text-white"
                : "bg-slate-100 text-slate-600"
            }`}
          >
            {feeStructures.length}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setActiveFeeTab("cloud_excel_sync")}
          className={`inline-flex items-center gap-2 rounded-md border px-3.5 py-1.5 text-xs font-semibold transition-colors ${
            activeFeeTab === "cloud_excel_sync"
              ? "border-blue-600 bg-blue-600 text-white"
              : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
          }`}
        >
          <span>Cloud Excel Auto-Sync (Drive / OneDrive)</span>
        </button>
      </div>

      {error ? <Alert title="Finance notice">{error}</Alert> : null}
      {notice ? (
        <Alert title="Fee Management updated" tone="success">
          {notice}
        </Alert>
      ) : null}

      {activeFeeTab === "invoices" ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <StatCard label="Total Expected Fees" value={formatInr(totalExpected)} hint={formatInrWords(totalExpected) || undefined} />
            <StatCard label="Total Received Fees" value={formatInr(totalReceived)} hint={formatInrWords(totalReceived) || undefined} />
            <StatCard label="Pending Fees" value={formatInr(totalPending)} hint={formatInrWords(totalPending) || undefined} />
            <StatCard label="Partially Paid Invoices" value={partialCount} />
            <StatCard label="Overdue Invoices" value={overdueCount} />
          </div>

          <FeeCollectionCounter
            classes={classes}
            feeStructures={feeStructures}
            onCollected={() => void load()}
            onOpenStudentLedger={handleOpenLedger}
          />

          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="space-y-3 lg:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">
                  Student Fee Invoices ({filteredInvoices.length})
                </h3>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search student, guardian, adm no, or invoice..."
                    className="w-60 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                  />
                  <select
                    value={invoiceStatusFilter}
                    onChange={(e) =>
                      setInvoiceStatusFilter(
                        e.target.value as "all" | "pending" | "partial" | "overdue" | "paid",
                      )
                    }
                    className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                  >
                    <option value="all">All Invoices</option>
                    <option value="pending">Pending / Unpaid</option>
                    <option value="partial">Partially Paid</option>
                    <option value="overdue">Overdue</option>
                    <option value="paid">Fully Paid</option>
                  </select>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-3 py-2 font-semibold">Invoice #</th>
                      <th className="px-3 py-2 font-semibold">Student</th>
                      <th className="px-3 py-2 font-semibold">Guardian Name</th>
                      <th className="px-3 py-2 font-semibold">Due Date</th>
                      <th className="px-3 py-2 text-right font-semibold">Net</th>
                      <th className="px-3 py-2 text-right font-semibold">Paid</th>
                      <th className="px-3 py-2 text-right font-semibold">Pending</th>
                      <th className="px-3 py-2 font-semibold">Status</th>
                      <th className="px-3 py-2 text-right font-semibold">Ledger</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredInvoices.map((inv) => (
                      <tr key={inv.id}>
                        <td className="px-3 py-2 font-medium">{inv.invoice_number}</td>
                        <td className="px-3 py-2 font-medium text-slate-900">
                          {onOpenStudentLedger ? (
                            <button
                              type="button"
                              onClick={() => onOpenStudentLedger(inv.student_id)}
                              className="text-left font-semibold text-blue-700 hover:text-blue-900 hover:underline"
                            >
                              {inv.student_name}
                            </button>
                          ) : (
                            inv.student_name
                          )}
                          <span className="ml-1 font-mono text-[11px] font-normal text-slate-500">
                            ({inv.admission_no})
                          </span>
                        </td>
                        <td className="px-3 py-2 text-slate-600">
                          {inv.guardian_name || inv.father_name || "—"}
                        </td>
                        <td className="px-3 py-2 tabular-nums">{inv.due_date}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{inv.net_amount}</td>
                        <td className="px-3 py-2 text-right tabular-nums">{inv.paid_amount}</td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">
                          {inv.balance}
                        </td>
                        <td className="px-3 py-2">
                          <Badge tone={inv.status === "paid" ? "green" : "amber"}>
                            {inv.status}
                          </Badge>
                        </td>
                        <td className="px-3 py-2 text-right">
                          {onOpenStudentLedger ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => onOpenStudentLedger(inv.student_id)}
                            >
                              Open Ledger
                            </Button>
                          ) : (
                            "—"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>

            <Card className="space-y-3">
              <h3 className="text-sm font-semibold">
                Recent Payment Receipts ({filteredPayments.length})
              </h3>
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  type="text"
                  value={receiptSearch}
                  onChange={(e) => setReceiptSearch(e.target.value)}
                  placeholder="Search student, guardian, or receipt #..."
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                />
                <select
                  value={receiptMethodFilter}
                  onChange={(e) => setReceiptMethodFilter(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="all">All Methods</option>
                  <option value="cash">Cash</option>
                  <option value="upi">UPI</option>
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="card">Card</option>
                </select>
              </div>
              {filteredPayments.length === 0 ? (
                <p className="text-xs text-slate-500">No matching payment receipts.</p>
              ) : (
                <ul className="divide-y divide-slate-100 text-xs">
                  {filteredPayments.slice(0, 20).map((p) => {
                    const matchedStudentId =
                      invoices.find((inv) => inv.invoice_number === p.invoice_number)?.student_id ??
                      "";
                    return (
                    <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                      <div>
                        <p className="font-medium text-slate-900">
                          {onOpenStudentLedger && matchedStudentId ? (
                            <button
                              type="button"
                              onClick={() => onOpenStudentLedger(matchedStudentId)}
                              className="text-left font-semibold text-blue-700 hover:text-blue-900 hover:underline"
                            >
                              {p.student_name}
                            </button>
                          ) : (
                            p.student_name
                          )}
                          {p.guardian_name || p.father_name ? (
                            <span className="ml-1 font-normal text-slate-500">
                              ({p.guardian_name || p.father_name})
                            </span>
                          ) : null}
                        </p>
                        <p className="text-slate-500">
                          {p.receipt_number} • {p.method}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Badge tone={p.status === "voided" ? "red" : "green"}>
                          {p.status === "voided" ? "Voided" : p.amount}
                        </Badge>
                        {p.status !== "voided" ? (
                          <Button
                            size="sm"
                            variant="secondary"
                            onClick={async () => {
                              const reason = window.prompt(
                                `Reason to cancel receipt ${p.receipt_number} (${p.amount}):`,
                              );
                              if (!reason || reason.trim().length < 3) return;
                              setError(null);
                              setNotice(null);
                              try {
                                const res = await apiRequest<{ status: string; message?: string }>(
                                  `/finance/payments/${p.id}/void`,
                                  { method: "POST", body: JSON.stringify({ reason: reason.trim() }) },
                                );
                                setNotice(res.message ?? `Receipt ${p.receipt_number} voided.`);
                                notifyApprovalsChanged();
                                await load();
                              } catch (err) {
                                setError(
                                  err instanceof Error ? err.message : "Failed to void receipt.",
                                );
                              }
                            }}
                          >
                            Void
                          </Button>
                        ) : null}
                      </div>
                    </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          </div>
        </>
      ) : activeFeeTab === "student_ledger" ? (
        <div className="space-y-4">
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">Select Student for Fee Ledger</h3>
                <p className="text-xs text-slate-500">
                  Search any student by name, father name, admission no, or phone.
                </p>
              </div>
              <input
                type="text"
                value={ledgerSearch}
                onChange={(e) => setLedgerSearch(e.target.value)}
                placeholder="Search student, father, adm no, phone..."
                className="w-72 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
              />
            </div>
            <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200">
              {students
                .filter((s) => {
                  const q = ledgerSearch.trim().toLowerCase();
                  if (!q) return true;
                  return (
                    s.full_name.toLowerCase().includes(q) ||
                    (s.father_name || "").toLowerCase().includes(q) ||
                    (s.admission_no || "").toLowerCase().includes(q) ||
                    (s.phone || "").toLowerCase().includes(q)
                  );
                })
                .slice(0, 40)
                .map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setLedgerStudentId(s.id)}
                    className={`flex w-full items-center justify-between border-b border-slate-100 px-3 py-2 text-left text-xs hover:bg-blue-50 last:border-b-0 ${
                      ledgerStudentId === s.id ? "bg-blue-50 font-bold text-blue-900" : ""
                    }`}
                  >
                    <span>
                      {s.full_name}
                      {s.father_name ? (
                        <span className="ml-1.5 font-normal text-slate-500">
                          • {s.father_name}
                        </span>
                      ) : null}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      {s.admission_no}
                      {s.phone ? ` • ${s.phone}` : ""}
                    </span>
                  </button>
                ))}
            </div>
          </Card>
          {ledgerStudentId ? (
            <StudentFeeLedgerPanel key={ledgerStudentId} studentId={ledgerStudentId} />
          ) : (
            <Card>
              <p className="py-6 text-center text-xs text-slate-500">
                Select a student above to view their full fee ledger, installments &amp; WhatsApp
                reminder.
              </p>
            </Card>
          )}
        </div>
      ) : activeFeeTab === "cloud_excel_sync" ? (
        <CloudExcelFeeSyncCard onSynced={() => void load()} />
      ) : (
        /* TAB 2: CLASS FEE STRUCTURE */
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard
              label="Total Fee Structures"
              value={feeStructures.length}
              hint={`${classes.length} configured class(es)`}
            />
            <StatCard
              label="New Student Structures"
              value={newStudentStructCount}
              hint="Admission + Annual fee schedule"
            />
            <StatCard
              label="Old Student Structures"
              value={oldStudentStructCount}
              hint="Continuing student fee schedule"
            />
            <StatCard
              label="Showing Filtered"
              value={filteredStructures.length}
              hint={
                structSortMode === "grade"
                  ? "Sorted by Grade (Nursery → 10th)"
                  : "Sorted Alphabetically (10th → UKG)"
              }
            />
          </div>

          {showAddStructure ? (
            <Card className="space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    Add New Fee Structure
                  </h3>
                  <p className="text-xs text-slate-500">
                    Configure total annual/session fee for a Class, Student Type (New / Old
                    Student), and Medium.
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setShowAddStructure(false)}
                >
                  Cancel
                </Button>
              </div>
              <form
                onSubmit={handleCreateStructure}
                className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5"
              >
                <Select
                  label="Class"
                  value={newClassId}
                  onChange={(e) => setNewClassId(e.target.value)}
                >
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
                <Select
                  label="Student Type"
                  value={newStudentType}
                  onChange={(e) => setNewStudentType(e.target.value)}
                >
                  <option value="New Student">New Student</option>
                  <option value="Old Student">Old Student</option>
                </Select>
                <Select
                  label="Medium"
                  value={newMedium}
                  onChange={(e) => setNewMedium(e.target.value)}
                >
                  <option value="English">English</option>
                  <option value="Hindi">Hindi</option>
                </Select>
                <Input
                  label="Total Fees (₹)"
                  type="number"
                  min="0"
                  step="0.01"
                  value={newTotalFees}
                  onChange={(e) => setNewTotalFees(e.target.value)}
                  placeholder="e.g. 22000"
                  required
                />
                <div className="flex items-end">
                  <Button type="submit" disabled={savingStructure} className="w-full">
                    {savingStructure ? "Saving..." : "Save Fee Structure"}
                  </Button>
                </div>
              </form>
            </Card>
          ) : null}

          <Card className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Class Fee Structure ({filteredStructures.length})
                </h3>
                <p className="text-xs text-slate-500">
                  Manage class-wise fee amounts for New Students and Old Students by Medium.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  aria-label="Search class fee structure"
                  value={structSearch}
                  onChange={(e) => setStructSearch(e.target.value)}
                  placeholder="Search class, type, amount, or ID..."
                  className="w-56 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
                <select
                  aria-label="Filter fee structure by class"
                  value={structClassFilter}
                  onChange={(e) => setStructClassFilter(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="all">All Classes</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Filter fee structure by student type"
                  value={structTypeFilter}
                  onChange={(e) => setStructTypeFilter(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="all">All Student Types</option>
                  <option value="New Student">New Student</option>
                  <option value="Old Student">Old Student</option>
                </select>
                <select
                  aria-label="Filter fee structure by medium"
                  value={structMediumFilter}
                  onChange={(e) => setStructMediumFilter(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="all">All Mediums</option>
                  {distinctMediums.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <select
                  aria-label="Sort class fee structures"
                  value={structSortMode}
                  onChange={(e) => setStructSortMode(e.target.value as "grade" | "alpha")}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="grade">Sort: Grade Order (Nursery → 10th)</option>
                  <option value="alpha">Sort: Alphabetical (10th → UKG)</option>
                </select>
                <Button size="sm" onClick={() => setShowAddStructure(true)}>
                  + Add New Fee Structure
                </Button>
              </div>
            </div>

            {filteredStructures.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                No Class Fee Structures match the current filter. Click{" "}
                <strong>+ Add New Fee Structure</strong> above to add one.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-3 py-2.5 font-semibold">ID</th>
                      <th className="px-3 py-2.5 font-semibold">Class</th>
                      <th className="px-3 py-2.5 font-semibold">Student Type</th>
                      <th className="px-3 py-2.5 font-semibold">Medium</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Total Fees</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredStructures.map((fs) => (
                      <tr key={fs.id}>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500">
                          {fs.structure_id}
                        </td>
                        <td className="px-3 py-2.5 font-semibold text-slate-900">
                          {fs.class_name}
                        </td>
                        <td className="px-3 py-2.5">
                          <Badge tone={fs.student_type === "New Student" ? "blue" : "neutral"}>
                            {fs.student_type}
                          </Badge>
                        </td>
                        <td className="px-3 py-2.5 text-slate-700">
                          {fs.medium}
                        </td>
                        <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-slate-900">
                          ₹ {Number(fs.amount).toLocaleString("en-IN")}
                        </td>
                        <td className="px-3 py-2.5 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => openEditStructureModal(fs)}
                            >
                              Edit
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={() => void handleDeleteStructure(fs)}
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
      )}

      {/* EDIT CLASS FEE STRUCTURE MODAL */}
      {editingStructure ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit Class Fee Structure"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setEditingStructure(null);
          }}
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="mb-4 flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Edit Class Fee Structure
                </h3>
                <p className="font-mono text-[11px] text-slate-500">
                  ID: {editingStructure.structure_id}
                </p>
              </div>
              <Button size="sm" variant="secondary" onClick={() => setEditingStructure(null)}>
                Close
              </Button>
            </div>

            <form onSubmit={handleSaveStructureEdit} className="space-y-3">
              <Select
                label="Class"
                value={editClassId}
                onChange={(e) => setEditClassId(e.target.value)}
              >
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
              <Select
                label="Student Type"
                value={editStudentType}
                onChange={(e) => setEditStudentType(e.target.value)}
              >
                <option value="New Student">New Student</option>
                <option value="Old Student">Old Student</option>
              </Select>
              <Select
                label="Medium"
                value={editMedium}
                onChange={(e) => setEditMedium(e.target.value)}
              >
                <option value="English">English</option>
                <option value="Hindi">Hindi</option>
              </Select>
              <Input
                label="Total Fees (₹)"
                type="number"
                min="0"
                step="0.01"
                value={editTotalFees}
                onChange={(e) => setEditTotalFees(e.target.value)}
                required
              />
              <div className="flex justify-end gap-2 pt-2">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => setEditingStructure(null)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={savingStructure}>
                  {savingStructure ? "Saving..." : "Save Changes"}
                </Button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
