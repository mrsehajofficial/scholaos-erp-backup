"use client";

import React, { useEffect, useState } from "react";
import { Alert, Badge, Card } from "@/components/ui/primitives";
import { formatInrAmount, getMySubscription, type MySubscription } from "@/lib/billing-api";

const STATE_LABEL: Record<string, { text: string; tone: "green" | "blue" | "amber" | "red" }> = {
  trial: { text: "Free trial", tone: "blue" },
  active: { text: "Active", tone: "green" },
  grace: { text: "Payment due", tone: "amber" },
  read_only: { text: "Read-only", tone: "red" },
  suspended: { text: "Suspended", tone: "red" },
};

export function SubscriptionCard() {
  const [sub, setSub] = useState<MySubscription | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getMySubscription()
      .then(setSub)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "Could not load plan."));
  }, []);

  if (error) return <Alert title="Subscription">{error}</Alert>;
  if (!sub) return null;
  if (!sub.has_subscription) return null;
  const st = STATE_LABEL[sub.state] ?? STATE_LABEL.active;
  const max = sub.usage.max_students ?? 0;
  const pct = max > 0 ? Math.min(100, Math.round((sub.usage.students / max) * 100)) : 0;

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-slate-900">Subscription &amp; Billing</h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Your plan, usage and invoices. To change plan or pay, contact School OS billing.
          </p>
        </div>
        <Badge tone={st.tone}>{st.text}</Badge>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-slate-200 p-3">
          <p className="text-[11px] font-semibold uppercase text-slate-500">Plan</p>
          <p className="text-lg font-bold text-slate-900">{sub.plan?.name}</p>
          <p className="text-xs text-slate-500">
            {formatInrAmount(sub.monthly_amount ?? 0)} / month
            {sub.addons && sub.addons.length ? ` (incl. ${sub.addons.length} add-on)` : ""}
          </p>
        </div>
        <div className="rounded-lg border border-slate-200 p-3">
          <p className="text-[11px] font-semibold uppercase text-slate-500">
            {sub.state === "trial" ? "Trial ends" : "Renews / paid until"}
          </p>
          <p className="text-lg font-bold text-slate-900">
            {(sub.state === "trial" ? sub.trial_ends_at : sub.period_end)?.slice(0, 10) ?? "—"}
          </p>
        </div>
        <div className="rounded-lg border border-slate-200 p-3">
          <p className="text-[11px] font-semibold uppercase text-slate-500">Students</p>
          <p className="text-lg font-bold text-slate-900">
            {sub.usage.students} / {max || "∞"}
          </p>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100">
            <div
              className={`h-full ${pct >= 100 ? "bg-rose-500" : pct >= 90 ? "bg-amber-500" : "bg-blue-600"}`}
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {Object.entries(sub.feature_labels).map(([code, label]) => (
          <Badge key={code} tone={sub.features.includes(code) ? "green" : "neutral"}>
            {label}
            {sub.features.includes(code) ? "" : " — not in plan"}
          </Badge>
        ))}
      </div>

      {sub.invoices.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
                <th className="py-1.5 pr-3">Invoice</th>
                <th className="py-1.5 pr-3">Period</th>
                <th className="py-1.5 pr-3">Total (incl. GST)</th>
                <th className="py-1.5 pr-3">Due</th>
                <th className="py-1.5">Status</th>
              </tr>
            </thead>
            <tbody>
              {sub.invoices.map((i) => (
                <tr key={i.id} className="border-b border-slate-100">
                  <td className="py-1.5 pr-3 font-semibold">{i.invoice_no}</td>
                  <td className="py-1.5 pr-3">
                    {i.period_start ?? "—"} → {i.period_end ?? "—"}
                  </td>
                  <td className="py-1.5 pr-3">{formatInrAmount(i.total)}</td>
                  <td className="py-1.5 pr-3">{i.due_date ?? "—"}</td>
                  <td className="py-1.5">
                    <Badge tone={i.status === "paid" ? "green" : i.status === "void" ? "neutral" : "amber"}>
                      {i.status}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </Card>
  );
}
