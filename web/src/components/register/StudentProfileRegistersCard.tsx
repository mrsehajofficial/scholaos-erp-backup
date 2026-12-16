"use client";

import { ArrowRight, BookMarked, CheckCircle2 } from "lucide-react";
import { useRouter } from "next/navigation";
import React, { useEffect, useState } from "react";
import { Alert, Badge, Button, Card } from "@/components/ui/primitives";
import {
  getStudentRegisterRecords,
  REGISTER_INDEX_PAGES,
  type RegisterPageId,
  type StudentRegisterOverviewResponse,
} from "@/lib/register-api";

export function StudentProfileRegistersCard({
  studentId,
  routeSlug,
}: {
  studentId: string;
  routeSlug: string;
}) {
  const router = useRouter();
  const [data, setData] = useState<StudentRegisterOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    getStudentRegisterRecords(studentId)
      .then((res) => {
        if (!cancelled) setData(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : "Could not load student class register details.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [studentId]);

  const openStudentRegister = (registerId: RegisterPageId) => {
    router.push(`/workspace/${routeSlug}/students/${studentId}/registers/${registerId}`);
  };

  if (loading) {
    return (
      <Card>
        <p className="text-xs text-slate-500">Loading student Class Register records...</p>
      </Card>
    );
  }

  if (error) {
    return (
      <Alert tone="error" title="Could not load Class Registers">
        {error}
      </Alert>
    );
  }

  if (!data || !data.enrolled || !data.section) {
    return (
      <Card className="space-y-1.5">
        <div className="flex items-center gap-2">
          <BookMarked className="h-4 w-4 text-slate-400" />
          <h2 className="text-sm font-bold text-slate-900">Class Record Registers</h2>
        </div>
        <p className="text-xs text-slate-500">
          This student is not enrolled in an active class section yet. Once enrolled, all 14 Class
          Record Registers will appear here.
        </p>
      </Card>
    );
  }

  const filledCount = REGISTER_INDEX_PAGES.filter(
    (pg) => data.register_summaries[pg.id]?.has_data,
  ).length;

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <BookMarked className="h-4 w-4 text-blue-600" />
            <h2 className="text-sm font-extrabold text-slate-900">
              Student Registers — {data.student.full_name}
            </h2>
            <Badge tone="blue">{data.section.label}</Badge>
            <Badge tone={filledCount > 0 ? "green" : "neutral"}>
              {filledCount} / {REGISTER_INDEX_PAGES.length} Record Register Pages Active
            </Badge>
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Maintained by Class Incharge: <strong>{data.section.incharge_name}</strong> • Session{" "}
            {data.section.session_name} • Click any index item below to open the full-page register
            record for {data.student.full_name}.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="rounded-lg border border-blue-600 bg-blue-600 px-2.5 py-1 text-xs font-bold text-white">
            1. Record Register
          </span>
          <span className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-400">
            2. Subject Teacher Diary (Later)
          </span>
          <span className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-400">
            3. LDP Observation (Later)
          </span>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {REGISTER_INDEX_PAGES.map((reg) => {
          const sum = data.register_summaries[reg.id] ?? {
            has_data: false,
            badge: "No Entry",
            summary: "No record saved yet.",
            entries_count: 0,
          };
          return (
            <div
              key={reg.id}
              className={`flex flex-col justify-between rounded-xl border p-3.5 transition-all ${
                sum.has_data
                  ? "border-slate-200 bg-white shadow-2xs hover:border-blue-300"
                  : "border-slate-200/75 bg-slate-50/60 hover:border-slate-300"
              }`}
            >
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-slate-900 text-[11px] font-extrabold text-white">
                      {reg.indexNo}
                    </span>
                    <h3 className="truncate text-xs font-bold text-slate-900">{reg.title}</h3>
                  </div>
                  <Badge tone={sum.has_data ? "green" : "neutral"}>{sum.badge}</Badge>
                </div>

                <p className="line-clamp-2 text-xs leading-relaxed text-slate-600">
                  {sum.has_data ? (
                    <span className="inline-flex items-start gap-1 text-slate-800 font-medium">
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      <span>{sum.summary}</span>
                    </span>
                  ) : (
                    sum.summary
                  )}
                </p>
              </div>

              <div className="mt-3 pt-2.5 border-t border-slate-100 flex justify-end">
                <Button
                  type="button"
                  size="sm"
                  variant={sum.has_data ? "primary" : "secondary"}
                  onClick={() => openStudentRegister(reg.id)}
                  className="w-full justify-between"
                >
                  <span>Open {reg.shortTitle}</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </Button>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
