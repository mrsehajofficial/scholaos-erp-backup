"use client";

import { ArrowRight, Award, BookMarked, BookOpenCheck, CheckCircle2, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import React, { useEffect, useState } from "react";
import { Alert, Badge, Button, Card } from "@/components/ui/primitives";
import {
  getStudentLdpRecords,
  type StudentLdpSummaryResponse,
} from "@/lib/ldp-register-api";
import {
  getStudentRegisterRecords,
  REGISTER_INDEX_PAGES,
  type RegisterPageId,
  type StudentRegisterOverviewResponse,
} from "@/lib/register-api";
import {
  getStudentSubjectDiaryRecords,
  type StudentSubjectDiarySummaryResponse,
} from "@/lib/subject-diary-api";

const RESULT_COLS = [
  { key: "ut1", label: "UT-I" },
  { key: "ut2", label: "UT-II" },
  { key: "term1", label: "TERM-I" },
  { key: "ut3", label: "UT-III" },
  { key: "ut4", label: "UT-IV" },
  { key: "term2", label: "TERM-II" },
] as const;

export function StudentProfileRegistersCard({
  studentId,
  routeSlug,
}: {
  studentId: string;
  routeSlug: string;
}) {
  const router = useRouter();
  const [activeBook, setActiveBook] = useState<
    "record_register" | "subject_diary" | "ldp_register"
  >("record_register");
  const [data, setData] = useState<StudentRegisterOverviewResponse | null>(null);
  const [diaryData, setDiaryData] = useState<StudentSubjectDiarySummaryResponse | null>(null);
  const [ldpData, setLdpData] = useState<StudentLdpSummaryResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    Promise.all([
      getStudentRegisterRecords(studentId),
      getStudentSubjectDiaryRecords(studentId).catch(() => null),
      getStudentLdpRecords(studentId).catch(() => null),
    ])
      .then(([res, dRes, lRes]) => {
        if (!cancelled) {
          setData(res);
          setDiaryData(dRes);
          setLdpData(lRes);
        }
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
          This student is not enrolled in an active class section yet. Once enrolled, Class Record
          Registers and Subject Teacher Diaries will appear here.
        </p>
      </Card>
    );
  }

  const filledCount = REGISTER_INDEX_PAGES.filter(
    (pg) => data.register_summaries[pg.id]?.has_data,
  ).length;
  const diarySubjectsCount = (diaryData?.subjects ?? []).filter((s) => s.has_data).length;

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            {activeBook === "record_register" ? (
              <BookMarked className="h-4 w-4 text-blue-600" />
            ) : activeBook === "subject_diary" ? (
              <BookOpenCheck className="h-4 w-4 text-blue-600" />
            ) : (
              <Sparkles className="h-4 w-4 text-amber-600" />
            )}
            <h2 className="text-sm font-extrabold text-slate-900">
              Student Registers — {data.student.full_name}
            </h2>
            <Badge tone="blue">{data.section.label}</Badge>
            {activeBook === "record_register" ? (
              <Badge tone={filledCount > 0 ? "green" : "neutral"}>
                {filledCount} / {REGISTER_INDEX_PAGES.length} Record Register Pages Active
              </Badge>
            ) : activeBook === "subject_diary" ? (
              <Badge tone={diarySubjectsCount > 0 ? "green" : "neutral"}>
                {diarySubjectsCount} / {diaryData?.subjects.length ?? 0} Subject Diaries Active
              </Badge>
            ) : (
              <Badge
                tone={
                  (ldpData?.observations.length ?? 0) + (ldpData?.duties.length ?? 0) > 0
                    ? "green"
                    : "neutral"
                }
              >
                {ldpData?.observations.length ?? 0} Observations • {ldpData?.duties.length ?? 0}{" "}
                Duties
              </Badge>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {activeBook === "record_register" ? (
              <>
                Maintained by Class Incharge: <strong>{data.section.incharge_name}</strong> •
                Session {data.section.session_name} • Click any index item below to open the
                full-page register record for {data.student.full_name}.
              </>
            ) : activeBook === "subject_diary" ? (
              <>
                Subject-wise Book &amp; Notebook Checking, Class Tests (Term-I &amp; II), and
                Subject Results recorded by respective Subject Teachers for{" "}
                <strong>{data.student.full_name}</strong>.
              </>
            ) : (
              <>
                Monthly LDP Duty Allotments and 15-Mark Stage Observation scores (Entry, Intro,
                Topical Statement, Speech Body, Stage Presence, Eloquence &amp; Delivery) for{" "}
                <strong>{data.student.full_name}</strong>.
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setActiveBook("record_register")}
            className={`cursor-pointer rounded-lg border px-2.5 py-1 text-xs font-bold transition ${
              activeBook === "record_register"
                ? "border-blue-600 bg-blue-600 text-white"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            1. Record Register
          </button>
          <button
            type="button"
            onClick={() => setActiveBook("subject_diary")}
            className={`cursor-pointer rounded-lg border px-2.5 py-1 text-xs font-bold transition ${
              activeBook === "subject_diary"
                ? "border-blue-600 bg-blue-600 text-white"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            2. Subject Teacher Diary
          </button>
          <button
            type="button"
            onClick={() => setActiveBook("ldp_register")}
            className={`cursor-pointer rounded-lg border px-2.5 py-1 text-xs font-bold transition ${
              activeBook === "ldp_register"
                ? "border-blue-600 bg-blue-600 text-white"
                : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            3. LDP Observation
          </button>
        </div>
      </div>

      {activeBook === "record_register" ? (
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
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-slate-900 text-[11px] font-extrabold text-white">
                        {reg.indexNo}
                      </span>
                      <h3 className="truncate text-xs font-bold text-slate-900">{reg.title}</h3>
                    </div>
                    <Badge tone={sum.has_data ? "green" : "neutral"}>{sum.badge}</Badge>
                  </div>

                  <p className="line-clamp-2 text-xs leading-relaxed text-slate-600">
                    {sum.has_data ? (
                      <span className="inline-flex items-start gap-1 font-medium text-slate-800">
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-600" />
                        <span>{sum.summary}</span>
                      </span>
                    ) : (
                      sum.summary
                    )}
                  </p>
                </div>

                <div className="mt-3 flex justify-end border-t border-slate-100 pt-2.5">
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
      ) : activeBook === "subject_diary" ? (
        <div className="space-y-3">
          {!diaryData || diaryData.subjects.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              No subjects are allocated to {data.section.label} yet.
            </p>
          ) : (
            diaryData.subjects.map((sub) => (
              <div
                key={sub.class_subject_id}
                className="rounded-xl border border-slate-200 bg-slate-50/40 p-3.5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="text-sm font-extrabold text-slate-900">
                      {sub.subject_name}
                    </span>
                    <span className="ml-2 text-xs text-slate-500">
                      Sub. Teacher: <strong>{sub.teacher_name}</strong>
                    </span>
                  </div>
                  <Badge tone={sub.has_data ? "green" : "neutral"}>
                    {sub.has_data ? "Diary Recorded" : "No Diary Entries Yet"}
                  </Badge>
                </div>

                {sub.has_data ? (
                  <div className="grid gap-3 md:grid-cols-3 text-xs">
                    {/* Book & Notebook Checks */}
                    <div className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-1.5">
                      <div className="font-bold text-slate-800">
                        Book (B) &amp; Notebook (NB) Checks
                      </div>
                      {[...sub.notebook_term1, ...sub.notebook_term2].length === 0 ? (
                        <p className="text-slate-400">No B/NB checks recorded yet.</p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {[...sub.notebook_term1, ...sub.notebook_term2].map((c, idx) => (
                            <span
                              key={idx}
                              className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px]"
                            >
                              <strong>{c.chapter}:</strong> B {c.book} / NB {c.notebook}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Class Tests */}
                    <div className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-1.5">
                      <div className="font-bold text-slate-800">Class Tests (Term-I &amp; II)</div>
                      {[...sub.class_tests_term1, ...sub.class_tests_term2].length === 0 ? (
                        <p className="text-slate-400">No Class Test scores recorded yet.</p>
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {[...sub.class_tests_term1, ...sub.class_tests_term2].map((t, idx) => (
                            <span
                              key={idx}
                              className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px]"
                            >
                              <strong>{t.chapter}:</strong> {t.score}/{t.max_marks}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Subject Result */}
                    <div className="rounded-lg border border-slate-200 bg-white p-2.5 space-y-1.5">
                      <div className="font-bold text-slate-800">Subject Result Register</div>
                      <div className="grid grid-cols-3 gap-1">
                        {RESULT_COLS.map((rc) => {
                          const val = sub.result_scores[rc.key];
                          const mx = sub.result_max_marks[rc.key];
                          return (
                            <div
                              key={rc.key}
                              className="rounded border border-slate-100 bg-slate-50 px-1.5 py-1 text-center"
                            >
                              <div className="text-[10px] font-semibold text-slate-500">
                                {rc.label}
                              </div>
                              <div className="font-bold text-slate-900">
                                {val || "—"}
                                {val && mx ? (
                                  <span className="text-[10px] font-normal text-slate-400">
                                    /{mx}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                ) : null}
              </div>
            ))
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* Summary strip */}
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
              <div className="text-[11px] font-semibold text-slate-500">
                Stage Observations Recorded
              </div>
              <div className="mt-1 text-lg font-black text-slate-900">
                {ldpData?.observations.length ?? 0}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
              <div className="text-[11px] font-semibold text-slate-500">
                Average LDP Score (Out of 15)
              </div>
              <div className="mt-1 text-lg font-black text-blue-700">
                {ldpData?.average_score_out_of_15 != null
                  ? `${ldpData.average_score_out_of_15} / 15`
                  : "—"}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
              <div className="text-[11px] font-semibold text-slate-500">
                Star Performer Recognitions
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-lg font-black text-amber-700">
                <Award className="h-4 w-4" />
                <span>{ldpData?.star_performer_count ?? 0}</span>
              </div>
            </div>
          </div>

          {/* 15-Mark Observations Table */}
          <div className="space-y-2">
            <h3 className="text-xs font-extrabold text-slate-900">
              15-Mark Stage Observation History
            </h3>
            {!ldpData || ldpData.observations.length === 0 ? (
              <p className="rounded-xl border border-slate-200 bg-slate-50/50 py-5 text-center text-xs text-slate-500">
                No 15-mark LDP Observation entries recorded for {data.student.full_name} yet.
              </p>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200">
                <table className="w-full min-w-[780px] border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-100 text-left font-bold text-slate-800">
                      <th className="px-2.5 py-2">Date</th>
                      <th className="px-2.5 py-2">Subj</th>
                      <th className="px-2.5 py-2">LDP Task</th>
                      <th className="px-2 py-2 text-center">Entry (2)</th>
                      <th className="px-2 py-2 text-center">Intro (2)</th>
                      <th className="px-2 py-2 text-center">Topical (2)</th>
                      <th className="px-2 py-2 text-center">Body (2)</th>
                      <th className="px-2 py-2 text-center">Presence (2)</th>
                      <th className="px-2 py-2 text-center">Eloquence (2)</th>
                      <th className="px-2 py-2 text-center">Delivery (3)</th>
                      <th className="px-2.5 py-2 text-center">Total (15)</th>
                      <th className="px-2.5 py-2">Recognition</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 bg-white">
                    {ldpData.observations.map((obs, idx) => (
                      <tr key={`${obs.sheet_key}-${idx}`}>
                        <td className="px-2.5 py-2 font-semibold text-slate-800">{obs.date}</td>
                        <td className="px-2.5 py-2 text-slate-600">{obs.subject || "—"}</td>
                        <td className="px-2.5 py-2 font-bold text-slate-900">{obs.task}</td>
                        <td className="px-2 py-2 text-center">{obs.entry_on_stage}</td>
                        <td className="px-2 py-2 text-center">{obs.intro}</td>
                        <td className="px-2 py-2 text-center">{obs.topical_statement}</td>
                        <td className="px-2 py-2 text-center">{obs.body_of_talk}</td>
                        <td className="px-2 py-2 text-center">{obs.stage_presence}</td>
                        <td className="px-2 py-2 text-center">{obs.eloquence}</td>
                        <td className="px-2 py-2 text-center">{obs.delivery}</td>
                        <td className="px-2.5 py-2 text-center font-black text-blue-800">
                          {obs.total_marks} / 15
                        </td>
                        <td className="px-2.5 py-2">
                          <div className="flex flex-wrap gap-1">
                            {obs.is_star_performer ? (
                              <Badge tone="amber">Star Performer</Badge>
                            ) : null}
                            {obs.is_improving_student ? (
                              <Badge tone="green">Improving</Badge>
                            ) : null}
                            {!obs.is_star_performer && !obs.is_improving_student ? "—" : null}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Allotted Monthly Duties */}
          <div className="space-y-2">
            <h3 className="text-xs font-extrabold text-slate-900">
              Allotted Monthly LDP Roster Duties
            </h3>
            {!ldpData || ldpData.duties.length === 0 ? (
              <p className="rounded-xl border border-slate-200 bg-slate-50/50 py-4 text-center text-xs text-slate-500">
                No individual LDP duties allotted on the Monthly Roster yet.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {ldpData.duties.map((d, idx) => (
                  <span
                    key={`${d.month}-${d.date}-${d.duty}-${idx}`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-800"
                  >
                    <strong>{d.duty}</strong>
                    <span className="text-slate-400">•</span>
                    <span>
                      {d.date} ({d.month}
                      {d.subject ? ` • ${d.subject}` : ""})
                    </span>
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}
