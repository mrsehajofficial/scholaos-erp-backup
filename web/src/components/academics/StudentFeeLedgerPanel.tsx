"use client";

import { AlertTriangle, CheckCircle2, MessageCircle, Save } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card, Input, StatCard } from "@/components/ui/primitives";
import { ApiError, apiRequest } from "@/lib/api-client";

interface StudentFeeLedgerData {
  student_id: string;
  student_name: string;
  admission_no: string;
  father_name: string;
  phone: string;
  class_label: string;
  station: string;
  admission_fee: number;
  tuition_fee: number;
  transport_fee: number;
  misc_fee: number;
  total_fees: number;
  discount: number;
  net_payable: number;
  first_installment: number;
  second_installment: number;
  first_due_date: string;
  paid_1st: number;
  paid_1st_date: string;
  paid_2nd: number;
  paid_2nd_date: string;
  total_paid: number;
  balance: number;
  inst1_pending: number;
  inst2_pending: number;
  inst1_overdue: boolean;
  is_pending: boolean;
  notes: string;
  updated_at?: string | null;
  updated_by?: string;
  last_reminder_at?: string | null;
  last_reminder_status?: string;
  today: string;
}

export function StudentFeeLedgerPanel({ studentId }: { studentId: string }) {
  const [ledger, setLedger] = useState<StudentFeeLedgerData | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState<1 | 2 | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Editable fields
  const [station, setStation] = useState("");
  const [admission, setAdmission] = useState("0");
  const [tuition, setTuition] = useState("0");
  const [transport, setTransport] = useState("0");
  const [misc, setMisc] = useState("0");
  const [discount, setDiscount] = useState("0");
  const [paid1st, setPaid1st] = useState("0");
  const [paid1stDate, setPaid1stDate] = useState("");
  const [paid2nd, setPaid2nd] = useState("0");
  const [paid2ndDate, setPaid2ndDate] = useState("");
  const [notes, setNotes] = useState("");

  const syncForm = useCallback((d: StudentFeeLedgerData) => {
    setStation(d.station || "");
    setAdmission(String(d.admission_fee ?? 0));
    setTuition(String(d.tuition_fee ?? 0));
    setTransport(String(d.transport_fee ?? 0));
    setMisc(String(d.misc_fee ?? 0));
    setDiscount(String(d.discount ?? 0));
    setPaid1st(String(d.paid_1st ?? 0));
    setPaid1stDate(d.paid_1st_date || "");
    setPaid2nd(String(d.paid_2nd ?? 0));
    setPaid2ndDate(d.paid_2nd_date || "");
    setNotes(d.notes || "");
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLedger(null);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<StudentFeeLedgerData>(
        `/academics/students/${studentId}/fee-ledger`,
      );
      setLedger(res);
      syncForm(res);
    } catch (err) {
      if (err instanceof ApiError) {
        setError(
          `HTTP ${err.status} (${err.title}): ${err.message || "No details returned by server."}`,
        );
      } else {
        setError(err instanceof Error && err.message ? err.message : "Failed to load fee ledger.");
      }
    } finally {
      setLoading(false);
    }
  }, [studentId, syncForm]);

  useEffect(() => {
    void load();
  }, [load]);

  const n = (v: string) => {
    const x = Number(v);
    return Number.isFinite(x) && x >= 0 ? x : 0;
  };
  const totalFees = n(admission) + n(tuition) + n(transport) + n(misc);
  const netPayable = Math.max(0, totalFees - n(discount));
  const inst1 = Math.round((netPayable / 2) * 100) / 100;
  const inst2 = Math.round((netPayable - inst1) * 100) / 100;
  const totalPaid = n(paid1st) + n(paid2nd);
  const balance = Math.max(0, Math.round((netPayable - totalPaid) * 100) / 100);
  const inst1Pending = Math.max(0, Math.round((inst1 - n(paid1st)) * 100) / 100);
  const inst2Pending = Math.max(0, Math.round((inst2 - n(paid2nd)) * 100) / 100);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<StudentFeeLedgerData>(
        `/academics/students/${studentId}/fee-ledger`,
        {
          method: "PUT",
          body: JSON.stringify({
            station: station.trim(),
            admission_fee: n(admission),
            tuition_fee: n(tuition),
            transport_fee: n(transport),
            misc_fee: n(misc),
            discount: n(discount),
            paid_1st: n(paid1st),
            paid_1st_date: paid1stDate,
            paid_2nd: n(paid2nd),
            paid_2nd_date: paid2ndDate,
            notes: notes.trim(),
          }),
        },
      );
      setLedger(res);
      syncForm(res);
      setNotice("Student fee ledger saved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save fee ledger.");
    } finally {
      setSaving(false);
    }
  }

  async function handleRemind(instNo: 1 | 2) {
    setSending(instNo);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<
        StudentFeeLedgerData & { reminder_dispatch?: { status: string; to_phone: string } }
      >(`/academics/students/${studentId}/fee-ledger/remind`, {
        method: "POST",
        body: JSON.stringify({ installment_no: instNo }),
      });
      setLedger(res);
      setNotice(
        `WhatsApp reminder sent for Installment ${instNo} (${res.reminder_dispatch?.status ?? "sent"}) to ${res.reminder_dispatch?.to_phone ?? res.phone}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to send WhatsApp reminder.");
    } finally {
      setSending(null);
    }
  }

  if (loading && !ledger) {
    return <Card className="p-4 text-xs text-slate-500">Loading student fee ledger...</Card>;
  }
  if (!ledger) {
    return (
      <Card className="space-y-3 p-4">
        <Alert title="Student Fee Ledger Failed to Load">
          {error || "Could not load fee ledger data from server."}
        </Alert>
        <div>
          <Button type="button" size="sm" variant="secondary" onClick={() => void load()}>
            Retry
          </Button>
        </div>
      </Card>
    );
  }

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-200 pb-3">
        <div>
          <h3 className="text-sm font-extrabold text-slate-900">
            Student Fee Ledger — {ledger.student_name}
          </h3>
          <p className="text-xs text-slate-500">
            Class: <strong>{ledger.class_label}</strong> • Station:{" "}
            <strong>{station || "—"}</strong> • Parent: {ledger.father_name || "—"} (
            {ledger.phone || "No phone"})
          </p>
        </div>
        {ledger.inst1_overdue ? (
          <Badge tone="red">
            <span className="inline-flex items-center gap-1">
              <AlertTriangle className="h-3.5 w-3.5" />
              1st Installment Overdue (Past 30 Apr)
            </span>
          </Badge>
        ) : balance > 0 ? (
          <Badge tone="amber">Balance Pending: ₹{balance.toFixed(2)}</Badge>
        ) : netPayable > 0 ? (
          <Badge tone="green">
            <span className="inline-flex items-center gap-1">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Fully Paid ✓
            </span>
          </Badge>
        ) : null}
      </div>

      {error ? <Alert title="Fee Ledger">{error}</Alert> : null}
      {notice ? (
        <Alert title="Fee Ledger" tone="success">
          {notice}
        </Alert>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Total Fees" value={`₹${totalFees.toFixed(2)}`} />
        <StatCard label="Discount" value={`₹${n(discount).toFixed(2)}`} />
        <StatCard label="Net Payable" value={`₹${netPayable.toFixed(2)}`} />
        <StatCard
          label="Balance Due"
          value={`₹${balance.toFixed(2)}`}
          hint={`Paid ₹${totalPaid.toFixed(2)}`}
        />
      </div>

      <form onSubmit={handleSave} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Input
            label="Class (Auto-fetched)"
            value={ledger.class_label}
            disabled
            readOnly
          />
          <Input
            label="Station / Village"
            value={station}
            onChange={(e) => setStation(e.target.value)}
            placeholder="e.g. Sirsa / Ellenabad"
          />
          <Input
            label="Notes (Optional)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Any concession or remark..."
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-extrabold uppercase tracking-wide text-slate-600">
              Fee Heads Breakdown (Locked)
            </p>
            <span className="text-[11px] font-medium text-slate-500">
              Auto-calculated from uploaded Fee Structure, Fee Deposits &amp; Discounts
            </span>
          </div>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <Input
              label="1. Admission (₹)"
              type="number"
              min="0"
              step="0.01"
              value={admission}
              disabled
              readOnly
            />
            <Input
              label="2. Tuition (₹)"
              type="number"
              min="0"
              step="0.01"
              value={tuition}
              disabled
              readOnly
            />
            <Input
              label="3. Transport (₹)"
              type="number"
              min="0"
              step="0.01"
              value={transport}
              disabled
              readOnly
            />
            <Input
              label="4. Miscellaneous (₹)"
              type="number"
              min="0"
              step="0.01"
              value={misc}
              disabled
              readOnly
            />
            <Input
              label="5. Discount (₹)"
              type="number"
              min="0"
              step="0.01"
              value={discount}
              disabled
              readOnly
            />
          </div>
          <div className="mt-3 flex flex-wrap items-center gap-4 border-t border-slate-200 pt-2.5 text-xs">
            <span>
              Total Fees: <strong>₹{totalFees.toFixed(2)}</strong>
            </span>
            <span>− Discount: <strong>₹{n(discount).toFixed(2)}</strong></span>
            <span className="text-sm font-black text-blue-700">
              = Net Payable: ₹{netPayable.toFixed(2)}
            </span>
          </div>
        </div>

        {/* 2 Equal Installments */}
        <div className="grid gap-3 md:grid-cols-2">
          <div
            className={`space-y-2.5 rounded-lg border p-3.5 ${
              ledger.inst1_overdue
                ? "border-rose-300 bg-rose-50/50"
                : inst1Pending === 0 && inst1 > 0
                  ? "border-emerald-200 bg-emerald-50/40"
                  : "border-slate-200 bg-white"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-extrabold text-slate-900">1st Installment (50%)</p>
                <p className="text-[11px] text-slate-500">
                  Due before <strong>30 April ({ledger.first_due_date})</strong>
                </p>
              </div>
              <p className="text-base font-black text-slate-900">₹{inst1.toFixed(2)}</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Input
                label="Paid Amount (₹)"
                type="number"
                value={paid1st}
                disabled
                readOnly
              />
              <Input
                label="Paid Date"
                type="date"
                value={paid1stDate}
                disabled
                readOnly
              />
            </div>
            <p className="text-[10px] font-medium text-slate-400">
              Locked — auto-synced from recorded payment receipts.
            </p>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Badge tone={inst1Pending > 0 ? (ledger.inst1_overdue ? "red" : "amber") : "green"}>
                {inst1Pending > 0 ? `Pending: ₹${inst1Pending.toFixed(2)}` : "Paid ✓"}
              </Badge>
              {inst1Pending > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={sending !== null}
                  onClick={() => void handleRemind(1)}
                >
                  <MessageCircle className="h-3.5 w-3.5 text-emerald-600" />
                  <span>
                    {sending === 1 ? "Sending..." : "Send WhatsApp Reminder"}
                  </span>
                </Button>
              ) : null}
            </div>
          </div>

          <div
            className={`space-y-2.5 rounded-lg border p-3.5 ${
              inst2Pending === 0 && inst2 > 0
                ? "border-emerald-200 bg-emerald-50/40"
                : "border-slate-200 bg-white"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-extrabold text-slate-900">2nd Installment (50%)</p>
                <p className="text-[11px] text-slate-500">Remaining half of Net Payable</p>
              </div>
              <p className="text-base font-black text-slate-900">₹{inst2.toFixed(2)}</p>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Input
                label="Paid Amount (₹)"
                type="number"
                value={paid2nd}
                disabled
                readOnly
              />
              <Input
                label="Paid Date"
                type="date"
                value={paid2ndDate}
                disabled
                readOnly
              />
            </div>
            <p className="text-[10px] font-medium text-slate-400">
              Locked — auto-synced from recorded payment receipts.
            </p>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Badge tone={inst2Pending > 0 ? "amber" : "green"}>
                {inst2Pending > 0 ? `Pending: ₹${inst2Pending.toFixed(2)}` : "Paid ✓"}
              </Badge>
              {inst2Pending > 0 ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={sending !== null}
                  onClick={() => void handleRemind(2)}
                >
                  <MessageCircle className="h-3.5 w-3.5 text-emerald-600" />
                  <span>
                    {sending === 2 ? "Sending..." : "Send WhatsApp Reminder"}
                  </span>
                </Button>
              ) : null}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2">
          <Button type="submit" disabled={saving}>
            <Save className="h-3.5 w-3.5" />
            <span>{saving ? "Saving..." : "Save Fee Ledger"}</span>
          </Button>
        </div>
      </form>
    </Card>
  );
}
