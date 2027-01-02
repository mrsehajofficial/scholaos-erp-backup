"use client";

import { ArrowRight, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import React, { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card, PageHeader } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { getRoleWorkspaceConfig } from "@/lib/roles";

interface RecentActivitiesPayload {
  date: string;
  recent_admissions: Array<{
    id: string;
    admission_no: string;
    full_name: string;
    admission_date: string;
    status: string;
  }>;
  upcoming_examinations: Array<{
    id: string;
    name: string;
    assessment_date: string;
    max_marks: string;
    status: string;
  }>;
  finance: {
    recent_payments: Array<{
      id: string;
      receipt_number: string;
      student_name: string;
      amount: string;
      method: string;
      paid_at: string;
    }>;
  };
}

function formatInr(raw: string | number | null | undefined): string {
  const num = Number(raw ?? 0);
  if (Number.isNaN(num)) return "₹0.00";
  return `₹${num.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function RecentActivitiesSection({
  onNavigate,
}: {
  onNavigate: (tab: string) => void;
}) {
  const { user } = useAuth();
  const router = useRouter();
  const routeSlug = getRoleWorkspaceConfig(user?.primary_role).routeSlug;

  const [data, setData] = useState<RecentActivitiesPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadActivities = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const today = new Date();
      const from = new Date(today);
      from.setDate(from.getDate() - 30);
      const params = new URLSearchParams({
        target_date: today.toISOString().slice(0, 10),
        from_date: from.toISOString().slice(0, 10),
        to_date: today.toISOString().slice(0, 10),
      });
      const res = await apiRequest<RecentActivitiesPayload>(
        `/school/dashboard?${params.toString()}`,
      );
      setData(res);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load recent activities.",
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadActivities();
  }, [loadActivities]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Recent Activities"
        subtitle="Latest admissions, fee receipts, and upcoming examinations"
        actions={
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void loadActivities()}
            disabled={loading}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </Button>
        }
      />

      {error ? (
        <Alert tone="error" title="Unable to load recent activities">
          {error}
        </Alert>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
            <h3 className="text-sm font-bold tracking-tight text-slate-900">
              Recent Admissions
            </h3>
            <button
              type="button"
              onClick={() => onNavigate("students")}
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700"
            >
              <span>Directory</span>
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>
          {(data?.recent_admissions ?? []).length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              {loading ? "Loading..." : "No recent student admissions recorded."}
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {data!.recent_admissions.map((s) => (
                <li key={s.id} className="flex items-center justify-between py-2.5">
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() =>
                        router.push(`/workspace/${routeSlug}/students/${s.id}`)
                      }
                      className="truncate font-semibold text-slate-900 hover:text-blue-600 hover:underline"
                    >
                      {s.full_name}
                    </button>
                    <p className="font-mono text-[11px] text-slate-500">
                      Adm #{s.admission_no}
                    </p>
                  </div>
                  <Badge tone="neutral">{s.admission_date}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
            <h3 className="text-sm font-bold tracking-tight text-slate-900">
              Recent Fee Receipts
            </h3>
            <button
              type="button"
              onClick={() => onNavigate("fees")}
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700"
            >
              <span>Fee Ledger</span>
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>
          {(data?.finance.recent_payments ?? []).length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              {loading ? "Loading..." : "No fee receipts recorded yet."}
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {data!.finance.recent_payments.map((p) => (
                <li key={p.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <p className="font-semibold text-slate-900">{p.student_name}</p>
                    <p className="font-mono text-[11px] text-slate-500">
                      {p.receipt_number}
                    </p>
                  </div>
                  <Badge tone="green">{formatInr(p.amount)}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card className="space-y-3">
          <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
            <h3 className="text-sm font-bold tracking-tight text-slate-900">
              Upcoming Examinations
            </h3>
            <button
              type="button"
              onClick={() => onNavigate("examination")}
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:text-blue-700"
            >
              <span>Examinations</span>
              <ArrowRight className="h-3 w-3" />
            </button>
          </div>
          {(data?.upcoming_examinations ?? []).length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              {loading ? "Loading..." : "No upcoming assessments scheduled."}
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 text-xs">
              {data!.upcoming_examinations.map((ex) => (
                <li key={ex.id} className="flex items-center justify-between py-2.5">
                  <div>
                    <p className="font-semibold text-slate-900">{ex.name}</p>
                    <p className="text-[11px] text-slate-500">
                      Max Marks: {ex.max_marks}
                    </p>
                  </div>
                  <Badge tone="blue">{ex.assessment_date}</Badge>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
