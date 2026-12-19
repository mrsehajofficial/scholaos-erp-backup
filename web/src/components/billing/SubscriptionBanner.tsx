"use client";

import { AlertTriangle, Info, X } from "lucide-react";
import React, { useEffect, useState } from "react";
import { getMySubscription, type MySubscription } from "@/lib/billing-api";
import { useAuth } from "@/lib/auth-context";

const TONE: Record<string, string> = {
  info: "border-blue-200 bg-blue-50 text-blue-900",
  warning: "border-amber-200 bg-amber-50 text-amber-900",
  danger: "border-rose-200 bg-rose-50 text-rose-900",
};

/** Trial / payment-overdue / read-only / suspended notice shown above every school page. */
export function SubscriptionBanner() {
  const { user } = useAuth();
  const [sub, setSub] = useState<MySubscription | null>(null);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!user || user.is_platform_admin || !user.school_id) return;
    getMySubscription()
      .then(setSub)
      .catch(() => setSub(null));
  }, [user]);

  if (!sub?.banner || dismissed) return null;
  const { level, message } = sub.banner;
  const isAdmin = user?.primary_role === "school_admin";
  return (
    <div
      role="status"
      className={`mb-4 flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${TONE[level]} print:hidden`}
    >
      {level === "info" ? (
        <Info className="mt-0.5 h-4 w-4 shrink-0" />
      ) : (
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      )}
      <p className="flex-1">
        <strong>{message}</strong>
        {level !== "info" && !isAdmin ? " Please ask your school administrator." : ""}
      </p>
      {level === "info" ? (
        <button
          type="button"
          aria-label="Dismiss"
          onClick={() => setDismissed(true)}
          className="cursor-pointer rounded p-0.5 hover:bg-black/5"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      ) : null}
    </div>
  );
}
