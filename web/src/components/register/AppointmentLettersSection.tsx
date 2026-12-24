"use client";

import {
  CheckCircle2,
  FileSignature,
  Lock,
  Printer,
  RefreshCw,
  Send,
  ShieldCheck,
  X,
  XCircle,
} from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card, Input, Select } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";
import {
  printLockedAppointmentLetter,
  type AppointmentLetterData,
} from "@/lib/appointment-letter-print";

interface AppointmentLetterEntry extends AppointmentLetterData {
  phone?: string;
  email?: string;
  remarks?: string;
  requested_by_name?: string;
  created_at?: string;
  approved_by_name?: string | null;
  approved_at?: string | null;
  rejection_reason?: string | null;
}

interface AppointmentLettersResponse {
  can_approve: boolean;
  next_ref_no: string;
  summary: {
    total: number;
    pending_principal: number;
    issued: number;
    rejected: number;
  };
  entries: AppointmentLetterEntry[];
}

function getTodayIso(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(
    now.getDate(),
  ).padStart(2, "0")}`;
}

export function AppointmentLettersSection() {
  const [data, setData] = useState<AppointmentLettersResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Stage 1: Draft form (no salary / legal text editable here — safe from mistakes!)
  const [salutation, setSalutation] = useState<"Mr." | "Ms." | "Mrs.">("Mr.");
  const [candidateName, setCandidateName] = useState("");
  const [relationType, setRelationType] = useState<"S/O" | "D/O" | "W/O">("S/O");
  const [guardianName, setGuardianName] = useState("");
  const [addressLine, setAddressLine] = useState("");
  const [cityStatePin, setCityStatePin] = useState("Sirsa, Haryana – 125055");
  const [designation, setDesignation] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [remarks, setRemarks] = useState("");

  // Stage 2: Principal approval modal/panel
  const [reviewing, setReviewing] = useState<AppointmentLetterEntry | null>(null);
  const [refNo, setRefNo] = useState("");
  const [issueDate, setIssueDate] = useState(getTodayIso);
  const [joiningDate, setJoiningDate] = useState(getTodayIso);
  const [monthlySalary, setMonthlySalary] = useState("");
  const [probationPeriod, setProbationPeriod] = useState("one (1) year");
  const [annualLeaves, setAnnualLeaves] = useState("11");
  const [minAttDays, setMinAttDays] = useState("24");
  const [principalName, setPrincipalName] = useState("Mr. Ugersain Dangi");
  const [rejectReason, setRejectReason] = useState("");
  const [showRejectBox, setShowRejectBox] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<AppointmentLettersResponse>("/register/appointment-letters");
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load appointment letters.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function submitDraft(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest<AppointmentLetterEntry>("/register/appointment-letters", {
        method: "POST",
        body: JSON.stringify({
          salutation,
          candidate_name: candidateName.trim(),
          relation_type: relationType,
          guardian_name: guardianName.trim(),
          address_line: addressLine.trim(),
          city_state_pin: cityStatePin.trim(),
          designation: designation.trim(),
          phone: phone.trim(),
          email: email.trim(),
          remarks: remarks.trim(),
        }),
      });
      setNotice(
        `Draft sent to Principal for ${candidateName.trim()} (${designation.trim()}). Salary & final terms will be entered and locked by the Principal.`,
      );
      setCandidateName("");
      setGuardianName("");
      setAddressLine("");
      setDesignation("");
      setPhone("");
      setEmail("");
      setRemarks("");
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to submit appointment letter draft.");
    } finally {
      setSubmitting(false);
    }
  }

  function openPrincipalReview(entry: AppointmentLetterEntry) {
    setReviewing(entry);
    setRefNo(data?.next_ref_no || `CIS/HR/${new Date().getFullYear()}/001`);
    setIssueDate(getTodayIso());
    setJoiningDate(getTodayIso());
    setMonthlySalary(entry.monthly_salary ? String(entry.monthly_salary) : "");
    setProbationPeriod(entry.probation_period || "one (1) year");
    setAnnualLeaves(String(entry.annual_leaves ?? 11));
    setMinAttDays(String(entry.min_attendance_days ?? 24));
    setPrincipalName(entry.principal_name || "Mr. Ugersain Dangi");
    setRejectReason("");
    setShowRejectBox(false);
    setError(null);
    setNotice(null);
  }

  async function handleApproveAndLock(e: React.FormEvent) {
    e.preventDefault();
    if (!reviewing) return;
    const salNum = Number(monthlySalary);
    if (!Number.isFinite(salNum) || salNum <= 0) {
      setError("Please enter a valid positive monthly salary.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const issued = await apiRequest<AppointmentLetterEntry>(
        `/register/appointment-letters/${reviewing.id}/approve`,
        {
          method: "POST",
          body: JSON.stringify({
            ref_no: refNo.trim(),
            issue_date: issueDate,
            joining_date: joiningDate,
            monthly_salary: salNum,
            probation_period: probationPeriod.trim(),
            annual_leaves: Number(annualLeaves) || 11,
            min_attendance_days: Number(minAttDays) || 24,
            principal_name: principalName.trim() || "Mr. Ugersain Dangi",
          }),
        },
      );
      setNotice(
        `Appointment Letter ${issued.ref_no} approved & permanently locked for ${issued.candidate_name}. You can now print the official A4 PDF.`,
      );
      setReviewing(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to approve appointment letter.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReject() {
    if (!reviewing) return;
    if (rejectReason.trim().length < 3) {
      setError("Please enter a reason for rejection.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      await apiRequest(`/register/appointment-letters/${reviewing.id}/reject`, {
        method: "POST",
        body: JSON.stringify({ reason: rejectReason.trim() }),
      });
      setNotice(`Appointment letter request for ${reviewing.candidate_name} rejected.`);
      setReviewing(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reject request.");
    } finally {
      setSubmitting(false);
    }
  }

  const canApprove = Boolean(data?.can_approve);
  const summary = data?.summary;

  return (
    <div className="space-y-4">
      {/* Header & Summary */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-slate-500">
            Total Letters
          </div>
          <div className="mt-1 text-2xl font-bold text-slate-900">{summary?.total ?? 0}</div>
        </Card>
        <Card className="border-amber-200 bg-amber-50/40 p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-amber-800">
            Pending Principal
          </div>
          <div className="mt-1 text-2xl font-bold text-amber-900">
            {summary?.pending_principal ?? 0}
          </div>
          <div className="text-[11px] text-amber-800/80">Awaiting salary &amp; lock</div>
        </Card>
        <Card className="border-emerald-200 bg-emerald-50/40 p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-emerald-700">
            Issued (Locked)
          </div>
          <div className="mt-1 text-2xl font-bold text-emerald-900">{summary?.issued ?? 0}</div>
          <div className="text-[11px] text-emerald-700/80">Safe from edits / misprints</div>
        </Card>
        <Card className="border-rose-200 bg-rose-50/40 p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-rose-700">
            Rejected
          </div>
          <div className="mt-1 text-2xl font-bold text-rose-900">{summary?.rejected ?? 0}</div>
        </Card>
      </div>

      {error ? <Alert title="Appointment Letter Error">{error}</Alert> : null}
      {notice ? (
        <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{notice}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-emerald-600 hover:text-emerald-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      ) : null}

      {/* Stage 1 Form — Candidate Details Only */}
      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FileSignature className="h-5 w-5 text-indigo-700" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                New Appointment Letter Request (Sent to Principal)
              </h3>
              <p className="text-xs text-slate-500">
                Enter candidate details only. Confidential <strong>Salary, Joining Date, and Ref. No.</strong> are entered strictly by the <strong>Principal / Admin</strong> — standard terms &amp; conditions stay permanently locked.
              </p>
            </div>
          </div>
          <Badge tone="blue">
            <Lock className="mr-1 inline h-3 w-3" />
            Terms Locked
          </Badge>
        </div>

        <form onSubmit={submitDraft} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Salutation *</label>
            <Select
              value={salutation}
              onChange={(e) => setSalutation(e.target.value as "Mr." | "Ms." | "Mrs.")}
            >
              <option value="Mr.">Mr.</option>
              <option value="Ms.">Ms.</option>
              <option value="Mrs.">Mrs.</option>
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Candidate Name *</label>
            <Input
              required
              placeholder="e.g. Kamaldeep Sharma"
              value={candidateName}
              onChange={(e) => setCandidateName(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Relation *</label>
            <Select
              value={relationType}
              onChange={(e) => setRelationType(e.target.value as "S/O" | "D/O" | "W/O")}
            >
              <option value="S/O">S/O</option>
              <option value="D/O">D/O</option>
              <option value="W/O">W/O</option>
            </Select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Father / Spouse Name *
            </label>
            <Input
              required
              placeholder="e.g. Mr. Deepak Sharma"
              value={guardianName}
              onChange={(e) => setGuardianName(e.target.value)}
            />
          </div>

          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Street Address *
            </label>
            <Input
              required
              placeholder="e.g. Rehmat Colony, Gali No. 3, Near New Dera"
              value={addressLine}
              onChange={(e) => setAddressLine(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              City, State &amp; PIN *
            </label>
            <Input
              required
              value={cityStatePin}
              onChange={(e) => setCityStatePin(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Post / Designation *
            </label>
            <Input
              required
              placeholder="e.g. Computer Operator, PRT English"
              value={designation}
              onChange={(e) => setDesignation(e.target.value)}
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Phone (Optional)</label>
            <Input
              placeholder="e.g. 9812345678"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">Email (Optional)</label>
            <Input
              type="email"
              placeholder="candidate@email.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-700">
              Note for Principal (Optional)
            </label>
            <Input
              placeholder="e.g. Interviewed on 23 Dec"
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
            />
          </div>
          <div className="flex items-end">
            <Button type="submit" className="w-full" disabled={submitting}>
              <Send className="mr-1.5 h-3.5 w-3.5" />
              {submitting ? "Sending..." : "Send to Principal"}
            </Button>
          </div>
        </form>
      </Card>

      {/* Stage 2 Panel — Principal Confidential Input & Lock */}
      {canApprove && reviewing ? (
        <Card className="border-2 border-indigo-500 bg-indigo-50/40 p-5">
          <div className="mb-4 flex items-start justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-indigo-700" />
              <div>
                <h3 className="text-sm font-bold text-indigo-950">
                  Principal Approval &amp; Salary Entry — {reviewing.salutation}{" "}
                  {reviewing.candidate_name}
                </h3>
                <p className="text-xs text-slate-600">
                  Post: <strong>{reviewing.designation}</strong> • {reviewing.relation_type}{" "}
                  {reviewing.guardian_name} • {reviewing.address_line}, {reviewing.city_state_pin}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setReviewing(null)}
              className="rounded p-1 text-slate-500 hover:bg-slate-200/70"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <form onSubmit={handleApproveAndLock} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-xs font-semibold text-indigo-950">
                Consolidated Salary (₹ / month) *
              </label>
              <Input
                type="number"
                required
                min="1"
                step="0.01"
                placeholder="e.g. 11000"
                value={monthlySalary}
                onChange={(e) => setMonthlySalary(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-indigo-950">
                Reporting / Joining Date *
              </label>
              <Input
                type="date"
                required
                value={joiningDate}
                onChange={(e) => setJoiningDate(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-indigo-950">
                Letter Issue Date *
              </label>
              <Input
                type="date"
                required
                value={issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-indigo-950">
                Reference No. *
              </label>
              <Input required value={refNo} onChange={(e) => setRefNo(e.target.value)} />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Probation Period
              </label>
              <Input
                value={probationPeriod}
                onChange={(e) => setProbationPeriod(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Leaves / Academic Year
              </label>
              <Input
                type="number"
                min="0"
                max="60"
                value={annualLeaves}
                onChange={(e) => setAnnualLeaves(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Min. Attendance / 4 Weeks
              </label>
              <Input
                type="number"
                min="1"
                max="28"
                value={minAttDays}
                onChange={(e) => setMinAttDays(e.target.value)}
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-700">
                Principal Signatory Name
              </label>
              <Input
                value={principalName}
                onChange={(e) => setPrincipalName(e.target.value)}
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1 sm:col-span-2 lg:col-span-4">
              <Button type="submit" disabled={submitting}>
                <Lock className="mr-1.5 h-3.5 w-3.5" />
                {submitting ? "Issuing..." : "Approve, Lock & Issue Letter"}
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setShowRejectBox((v) => !v)}
              >
                <XCircle className="mr-1.5 h-3.5 w-3.5 text-rose-600" />
                Reject
              </Button>
              <Button type="button" variant="ghost" onClick={() => setReviewing(null)}>
                Cancel
              </Button>
            </div>
          </form>

          {showRejectBox ? (
            <div className="mt-4 flex flex-wrap items-end gap-2 border-t border-indigo-200 pt-3">
              <div className="min-w-[260px] flex-1">
                <label className="mb-1 block text-xs font-medium text-rose-800">
                  Rejection Reason (Required)
                </label>
                <Input
                  placeholder="e.g. Incorrect address or pending interview verification"
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                />
              </div>
              <Button
                type="button"
                variant="secondary"
                disabled={submitting}
                onClick={() => void handleReject()}
              >
                Confirm Reject
              </Button>
            </div>
          ) : null}
        </Card>
      ) : null}

      {/* Letters Register Table */}
      <Card className="overflow-hidden p-0">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-3">
          <h3 className="text-sm font-bold text-slate-900">
            Appointment Letters Register ({data?.entries.length ?? 0})
          </h3>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                const ok = printLockedAppointmentLetter({
                  id: "test-preview",
                  status: "issued",
                  salutation: "Ms.",
                  candidate_name: "Sample Candidate",
                  relation_type: "D/O",
                  guardian_name: "Mr. Sample Guardian",
                  address_line: "Sample Address, Near Main Road",
                  city_state_pin: "Sirsa, Haryana – 125055",
                  designation: "Computer Operator",
                  ref_no: "CIS/HR/TEST/PREVIEW",
                  issue_date: getTodayIso(),
                  joining_date: getTodayIso(),
                  monthly_salary: 11000,
                  probation_period: "one (1) year",
                  annual_leaves: 11,
                  min_attendance_days: 24,
                  principal_name: "Mr. Ugersain Dangi",
                });
                if (!ok) {
                  setError("Please allow pop-ups in your browser to preview the test Appointment Letter.");
                }
              }}
            >
              <Printer className="mr-1 h-3.5 w-3.5" />
              Preview Test Letter
            </Button>
            <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading}>
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </Button>
          </div>
        </div>

        {loading ? (
          <div className="p-6 text-center text-xs text-slate-500">Loading...</div>
        ) : !data || data.entries.length === 0 ? (
          <div className="p-6 text-center text-xs text-slate-500">
            No appointment letter requests yet. Use the form above to send the first draft to the
            Principal.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/40 text-slate-600">
                  <th className="px-4 py-2.5 font-semibold">Ref. No.</th>
                  <th className="px-4 py-2.5 font-semibold">Candidate</th>
                  <th className="px-4 py-2.5 font-semibold">Post / Designation</th>
                  <th className="px-4 py-2.5 font-semibold">Salary &amp; Joining</th>
                  <th className="px-4 py-2.5 font-semibold">Status</th>
                  <th className="px-4 py-2.5 font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {data.entries.map((entry) => (
                  <tr key={entry.id} className="hover:bg-slate-50/60">
                    <td className="px-4 py-2.5 font-mono text-[11px] font-semibold text-slate-700">
                      {entry.ref_no || "Pending"}
                    </td>
                    <td className="px-4 py-2.5">
                      <div className="font-semibold text-slate-900">
                        {entry.salutation} {entry.candidate_name}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {entry.relation_type} {entry.guardian_name}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 font-medium text-slate-800">{entry.designation}</td>
                    <td className="px-4 py-2.5">
                      {entry.status === "issued" && entry.monthly_salary ? (
                        <div>
                          <div className="font-bold text-slate-900">
                            ₹{entry.monthly_salary.toLocaleString("en-IN")} / mo
                          </div>
                          <div className="text-[11px] text-slate-500">
                            Join: {entry.joining_date}
                          </div>
                        </div>
                      ) : (
                        <span className="text-[11px] text-slate-400">
                          Principal entry required
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5">
                      {entry.status === "issued" ? (
                        <Badge tone="green">
                          <Lock className="mr-1 inline h-3 w-3" />
                          Issued (Locked)
                        </Badge>
                      ) : entry.status === "rejected" ? (
                        <div>
                          <Badge tone="red">Rejected</Badge>
                          {entry.rejection_reason ? (
                            <div className="mt-0.5 max-w-[180px] text-[10px] text-rose-700">
                              {entry.rejection_reason}
                            </div>
                          ) : null}
                        </div>
                      ) : (
                        <Badge tone="amber">Pending Principal</Badge>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5">
                      {entry.status === "issued" ? (
                        <Button
                          size="sm"
                          onClick={() => {
                            const ok = printLockedAppointmentLetter(entry);
                            if (!ok) {
                              setError(
                                "Please allow pop-ups in your browser to print the A4 Appointment Letter PDF.",
                              );
                            }
                          }}
                        >
                          <Printer className="mr-1 h-3.5 w-3.5" />
                          Print / PDF
                        </Button>
                      ) : entry.status === "pending_principal" && canApprove ? (
                        <Button size="sm" onClick={() => openPrincipalReview(entry)}>
                          <ShieldCheck className="mr-1 h-3.5 w-3.5" />
                          Enter Salary &amp; Approve
                        </Button>
                      ) : (
                        <span className="text-[11px] text-slate-400">
                          {entry.status === "pending_principal"
                            ? "Awaiting Principal"
                            : "Closed"}
                        </span>
                      )}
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
