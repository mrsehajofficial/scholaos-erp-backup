"use client";

import { CheckCircle2, Circle } from "lucide-react";
import React, { useEffect, useState } from "react";
import { Card } from "@/components/ui/primitives";
import { getOnboardingChecklist, type OnboardingChecklistData } from "@/lib/billing-api";

/** Go-live checklist shown on the admin dashboard until every step is done. */
export function OnboardingChecklist({ onNavigate }: { onNavigate: (tab: string) => void }) {
  const [data, setData] = useState<OnboardingChecklistData | null>(null);

  useEffect(() => {
    getOnboardingChecklist()
      .then(setData)
      .catch(() => setData(null));
  }, []);

  if (!data || data.percent >= 100) return null;
  return (
    <Card className="space-y-3 border-blue-200 bg-blue-50/40">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-extrabold text-slate-900">Get your school ready</h3>
          <p className="text-xs text-slate-600">
            {data.completed} of {data.total} steps done — finish these to go live.
          </p>
        </div>
        <span className="text-lg font-extrabold text-blue-700">{data.percent}%</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-white">
        <div className="h-full bg-blue-600 transition-all" style={{ width: `${data.percent}%` }} />
      </div>
      <ul className="grid gap-1.5 sm:grid-cols-2">
        {data.steps.map((s) => (
          <li key={s.id}>
            <button
              type="button"
              onClick={() => onNavigate(s.tab)}
              className={`flex w-full cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-left text-xs transition ${
                s.done
                  ? "border-emerald-200 bg-emerald-50/60 text-emerald-900"
                  : s.id === data.next_step
                    ? "border-blue-300 bg-white shadow-xs"
                    : "border-slate-200 bg-white/70 hover:bg-white"
              }`}
            >
              {s.done ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
              ) : (
                <Circle className="mt-0.5 h-4 w-4 shrink-0 text-slate-300" />
              )}
              <span>
                <span className="block font-bold">{s.title}</span>
                <span className="text-slate-500">{s.hint}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </Card>
  );
}
