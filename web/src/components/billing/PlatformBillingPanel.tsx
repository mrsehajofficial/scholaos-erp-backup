"use client";

import { Banknote, FileText, RefreshCw } from "lucide-react";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card, Input, Select, StatCard } from "@/components/ui/primitives";
import {
  type BillingInvoice,
  type BillingOverview,
  type BillingPlan,
  type PlatformBillingSchool,
  createSchoolInvoice,
  formatInrAmount,
  getBillingOverview,
  getBillingPlans,
  getBillingSchools,
  getSchoolInvoices,
  markInvoicePaid,
  setSchoolSubscription,
  updateBillingPlan,
} from "@/lib/billing-api";

const STATE_TONE: Record<string, "green" | "blue" | "amber" | "red" | "neutral"> = {
  active: "green",
  trial: "blue",
  grace: "amber",
  read_only: "red",
  suspended: "red",
  legacy: "neutral",
};

const STATE_TEXT: Record<string, string> = {
  legacy: "No plan (full access)",
  read_only: "Read-only",
  grace: "Payment due",
};

export function PlatformBillingPanel() {
  const [overview, setOverview] = useState<BillingOverview | null>(null);
  const [schools, setSchools] = useState<PlatformBillingSchool[]>([]);
  const [plans, setPlans] = useState<BillingPlan[]>([]);
  const [addonPrices, setAddonPrices] = useState<Record<string, number>>({});
  const [featureLabels, setFeatureLabels] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<PlatformBillingSchool | null>(null);
  const [invoices, setInvoices] = useState<BillingInvoice[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // editor state
  const [planCode, setPlanCode] = useState("");
  const [status, setStatus] = useState("");
  const [extendMonths, setExtendMonths] = useState("");
  const [trialDays, setTrialDays] = useState("");
  const [graceDays, setGraceDays] = useState("");
  const [addons, setAddons] = useState<string[]>([]);
  const [billingEmail, setBillingEmail] = useState("");
  const [payRef, setPayRef] = useState("");

  const load = useCallback(async () => {
    try {
      const [ov, sc, pl] = await Promise.all([
        getBillingOverview(),
        getBillingSchools(),
        getBillingPlans(),
      ]);
      setOverview(ov);
      setSchools(sc.schools);
      setPlans(pl.plans);
      setAddonPrices(pl.addon_prices);
      setFeatureLabels(pl.features);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load billing data.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const open = useCallback(async (s: PlatformBillingSchool) => {
    setSelected(s);
    setPlanCode(s.plan?.code ?? "growth");
    setStatus("");
    setExtendMonths("");
    setTrialDays("");
    setGraceDays("");
    setAddons(s.addons);
    setBillingEmail(s.billing_email);
    try {
      setInvoices((await getSchoolInvoices(s.school_id)).invoices);
    } catch {
      setInvoices([]);
    }
  }, []);

  const run = useCallback(
    async (fn: () => Promise<unknown>, message: string, reopenId?: string) => {
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        await fn();
        setNotice(message);
        await load();
        if (reopenId) {
          const fresh = (await getBillingSchools()).schools.find((x) => x.school_id === reopenId);
          if (fresh) await open(fresh);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Action failed.");
      } finally {
        setBusy(false);
      }
    },
    [load, open],
  );

  const sortedSchools = useMemo(
    () => [...schools].sort((a, b) => a.name.localeCompare(b.name)),
    [schools],
  );

  function saveSubscription() {
    if (!selected) return;
    const body: Parameters<typeof setSchoolSubscription>[1] = {
      plan_code: planCode || undefined,
      addons,
      billing_email: billingEmail,
    };
    if (status) body.status = status;
    if (extendMonths) body.extend_months = Number(extendMonths);
    if (trialDays) body.trial_days = Number(trialDays);
    if (graceDays) body.grace_days = Number(graceDays);
    void run(
      () => setSchoolSubscription(selected.school_id, body),
      `Subscription saved for ${selected.name}.`,
      selected.school_id,
    );
  }

  return (
    <div className="space-y-4">
      {error ? <Alert title="Billing">{error}</Alert> : null}
      {notice ? (
        <Alert title="Billing" tone="success">
          {notice}
        </Alert>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatCard label="Monthly Recurring Revenue" value={formatInrAmount(overview?.mrr ?? 0)} />
        <StatCard label="Annual Run-Rate" value={formatInrAmount(overview?.arr ?? 0)} />
        <StatCard label="Schools" value={overview?.total_schools ?? 0} />
        <StatCard
          label="Active / Trial"
          value={`${overview?.by_state.active ?? 0} / ${overview?.by_state.trial ?? 0}`}
        />
        <StatCard
          label="Unpaid Invoices"
          value={formatInrAmount(overview?.pending_invoices_total ?? 0)}
        />
      </div>

      {overview && overview.needs_attention.length > 0 ? (
        <Alert title="Needs attention" tone="info">
          {overview.needs_attention
            .map((a) => `${a.school} (${STATE_TEXT[a.state] ?? a.state})`)
            .join(" • ")}
        </Alert>
      ) : null}

      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">Schools, Plans &amp; Billing</h2>
          <Button size="sm" variant="secondary" onClick={() => void load()}>
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Refresh</span>
          </Button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[820px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <th className="py-2 pr-3">School</th>
                <th className="py-2 pr-3">Plan</th>
                <th className="py-2 pr-3">State</th>
                <th className="py-2 pr-3">Students</th>
                <th className="py-2 pr-3">Paid / trial until</th>
                <th className="py-2 pr-3">MRR</th>
                <th className="py-2 text-right">Manage</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {sortedSchools.map((s) => (
                <tr key={s.school_id}>
                  <td className="py-2 pr-3">
                    <div className="font-medium">{s.name}</div>
                    <div className="text-xs text-slate-500">{s.slug}</div>
                  </td>
                  <td className="py-2 pr-3">{s.plan?.name ?? "—"}</td>
                  <td className="py-2 pr-3">
                    <Badge tone={STATE_TONE[s.state] ?? "neutral"}>
                      {STATE_TEXT[s.state] ?? s.state}
                    </Badge>
                  </td>
                  <td className="py-2 pr-3 tabular-nums">
                    {s.students}
                    {s.plan ? ` / ${s.plan.max_students}` : ""}
                  </td>
                  <td className="py-2 pr-3">
                    {(s.state === "trial" ? s.trial_ends_at : s.period_end)?.slice(0, 10) ?? "—"}
                  </td>
                  <td className="py-2 pr-3 tabular-nums">{formatInrAmount(s.mrr)}</td>
                  <td className="py-2 text-right">
                    <Button size="sm" variant="secondary" onClick={() => void open(s)}>
                      Manage
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {selected ? (
        <Card className="space-y-4 border-2 border-slate-300">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold">
              {selected.name} <span className="font-normal text-slate-500">({selected.slug})</span>
            </h3>
            <Button size="sm" variant="ghost" onClick={() => setSelected(null)}>
              Close
            </Button>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <Select label="Plan" value={planCode} onChange={(e) => setPlanCode(e.target.value)}>
              {plans.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.name} — {formatInrAmount(p.monthly_price_inr)}/mo • {p.max_students} students
                </option>
              ))}
            </Select>
            <Select label="Set status" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="">Keep ({selected.status ?? "none"})</option>
              <option value="trial">Trial</option>
              <option value="active">Active</option>
              <option value="past_due">Past due</option>
              <option value="suspended">Suspended</option>
              <option value="cancelled">Cancelled</option>
            </Select>
            <Input
              label="Billing e-mail"
              value={billingEmail}
              onChange={(e) => setBillingEmail(e.target.value)}
            />
            <Input
              label="Extend paid period (months)"
              type="number"
              min={1}
              value={extendMonths}
              onChange={(e) => setExtendMonths(e.target.value)}
            />
            <Input
              label="Restart trial (days)"
              type="number"
              min={0}
              value={trialDays}
              onChange={(e) => setTrialDays(e.target.value)}
            />
            <Input
              label="Grace days after due date"
              type="number"
              min={0}
              value={graceDays}
              onChange={(e) => setGraceDays(e.target.value)}
            />
          </div>

          <div className="flex flex-wrap gap-3 text-xs">
            {Object.entries(addonPrices).map(([code, price]) => (
              <label key={code} className="flex cursor-pointer items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={addons.includes(code)}
                  onChange={(e) =>
                    setAddons((cur) =>
                      e.target.checked ? [...cur, code] : cur.filter((x) => x !== code),
                    )
                  }
                />
                <span>
                  {featureLabels[code] ?? code} (+{formatInrAmount(price)}/mo)
                </span>
              </label>
            ))}
          </div>

          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={saveSubscription}>
              Save Subscription
            </Button>
            <Button
              variant="secondary"
              disabled={busy || !selected.has_subscription}
              onClick={() =>
                void run(
                  () => createSchoolInvoice(selected.school_id, { months: 1 }),
                  "Invoice created (plan + add-ons + 18% GST).",
                  selected.school_id,
                )
              }
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Create 1-month Invoice</span>
            </Button>
            <Button
              variant="secondary"
              disabled={busy || !selected.has_subscription}
              onClick={() =>
                void run(
                  () => createSchoolInvoice(selected.school_id, { months: 12 }),
                  "Annual invoice created.",
                  selected.school_id,
                )
              }
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Create 12-month Invoice</span>
            </Button>
          </div>

          {invoices.length > 0 ? (
            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <Input
                  label="Payment reference (UTR / cheque no.)"
                  value={payRef}
                  onChange={(e) => setPayRef(e.target.value)}
                />
              </div>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 uppercase text-slate-500">
                    <th className="py-1.5 pr-3">Invoice</th>
                    <th className="py-1.5 pr-3">Period</th>
                    <th className="py-1.5 pr-3">Total</th>
                    <th className="py-1.5 pr-3">Status</th>
                    <th className="py-1.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((i) => (
                    <tr key={i.id} className="border-b border-slate-100">
                      <td className="py-1.5 pr-3 font-semibold">{i.invoice_no}</td>
                      <td className="py-1.5 pr-3">
                        {i.period_start} → {i.period_end}
                      </td>
                      <td className="py-1.5 pr-3">{formatInrAmount(i.total)}</td>
                      <td className="py-1.5 pr-3">
                        <Badge tone={i.status === "paid" ? "green" : "amber"}>{i.status}</Badge>
                      </td>
                      <td className="py-1.5 text-right">
                        {i.status === "pending" ? (
                          <Button
                            size="sm"
                            disabled={busy}
                            onClick={() =>
                              void run(
                                () => markInvoicePaid(i.id, "bank_transfer", payRef.trim()),
                                `Payment recorded for ${i.invoice_no}; subscription extended.`,
                                selected.school_id,
                              )
                            }
                          >
                            <Banknote className="h-3.5 w-3.5" />
                            <span>Mark Paid</span>
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </Card>
      ) : null}

      <Card className="space-y-3">
        <h2 className="text-base font-bold">Plans &amp; Pricing</h2>
        <p className="text-xs text-slate-500">
          Prices apply to future invoices. Features switch on/off for every school on that plan.
        </p>
        <div className="grid gap-3 lg:grid-cols-3">
          {plans.map((p) => (
            <PlanEditor
              key={p.id}
              plan={p}
              featureLabels={featureLabels}
              onSave={(body) =>
                void run(() => updateBillingPlan(p.id, body), `${p.name} plan updated.`)
              }
            />
          ))}
        </div>
      </Card>
    </div>
  );
}

function PlanEditor({
  plan,
  featureLabels,
  onSave,
}: {
  plan: BillingPlan;
  featureLabels: Record<string, string>;
  onSave: (body: { monthly_price_inr: string; max_students: number; features: string[] }) => void;
}) {
  const [price, setPrice] = useState(plan.monthly_price_inr);
  const [maxStudents, setMaxStudents] = useState(String(plan.max_students));
  const [features, setFeatures] = useState<string[]>(plan.features);
  return (
    <div className="space-y-2 rounded-xl border border-slate-200 p-3">
      <p className="text-sm font-extrabold">{plan.name}</p>
      <Input
        label="Price / month (₹)"
        type="number"
        value={price}
        onChange={(e) => setPrice(e.target.value)}
      />
      <Input
        label="Student limit"
        type="number"
        value={maxStudents}
        onChange={(e) => setMaxStudents(e.target.value)}
      />
      <div className="space-y-1 text-xs">
        {Object.entries(featureLabels).map(([code, label]) => (
          <label key={code} className="flex cursor-pointer items-center gap-1.5">
            <input
              type="checkbox"
              checked={features.includes(code)}
              onChange={(e) =>
                setFeatures((cur) =>
                  e.target.checked ? [...cur, code] : cur.filter((x) => x !== code),
                )
              }
            />
            <span>{label}</span>
          </label>
        ))}
      </div>
      <Button
        size="sm"
        onClick={() =>
          onSave({ monthly_price_inr: price, max_students: Number(maxStudents), features })
        }
      >
        Save {plan.name}
      </Button>
    </div>
  );
}
