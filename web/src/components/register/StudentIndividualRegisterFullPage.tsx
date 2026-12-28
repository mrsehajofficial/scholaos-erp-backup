"use client";

import {
  ArrowLeft,
  BookMarked,
  Check,
  ExternalLink,
  Phone,
  Plus,
  Printer,
  Trash2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import React, { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card, PageHeader } from "@/components/ui/primitives";
import { useAuth } from "@/lib/auth-context";
import {
  BAG_CHECK_COLUMNS,
  createStudentProgressNote,
  deleteStudentProgressNote,
  getStudentRegisterRecords,
  INDIVIDUAL_PROGRESS_READY_POINTS,
  LDP_SKILL_COLUMNS,
  type ProgressTone,
  REGISTER_INDEX_PAGES,
  type StudentRegisterOverviewResponse,
  type StudentRegisterSheetEntry,
  WORK_DISCIPLINE_COLUMNS,
} from "@/lib/register-api";
import { getRoleWorkspaceConfig } from "@/lib/roles";

function CheckStatusBadge({ value }: { value: string | undefined }) {
  if (value === "yes") return <Badge tone="green">✓ Yes / Complete</Badge>;
  if (value === "half") return <Badge tone="blue">½ Half (0.5)</Badge>;
  if (value === "no") return <Badge tone="red">✗ No / Incomplete</Badge>;
  if (value === "pending") return <Badge tone="amber">? Pending</Badge>;
  return <span className="text-xs text-slate-400">Not marked</span>;
}

function RankLabel({ rank }: { rank: number | null | undefined }) {
  if (rank === 1) return <Badge tone="amber">1st Position</Badge>;
  if (rank === 2) return <Badge tone="neutral">2nd Position</Badge>;
  if (rank === 3) return <Badge tone="amber">3rd Position</Badge>;
  return null;
}

export function StudentIndividualRegisterFullPage({
  studentId,
  registerId,
}: {
  studentId: string;
  registerId: string;
}) {
  const { user } = useAuth();
  const router = useRouter();
  const roleCfg = getRoleWorkspaceConfig(user?.primary_role);
  const routeSlug = roleCfg.routeSlug;

  const [data, setData] = useState<StudentRegisterOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Quick note form state when viewing Individual Progress Report as Section Incharge
  const [entryDate, setEntryDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [tone, setTone] = useState<ProgressTone>("good");
  const [selectedPoints, setSelectedPoints] = useState<string[]>([]);
  const [remarks, setRemarks] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  const [noteNotice, setNoteNotice] = useState<string | null>(null);

  const registerMeta =
    REGISTER_INDEX_PAGES.find((p) => p.id === registerId) ?? REGISTER_INDEX_PAGES[0];

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getStudentRegisterRecords(studentId);
      setData(res);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not load student register record.",
      );
    } finally {
      setLoading(false);
    }
  }, [studentId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const canOpenClassRegister = roleCfg.navItems.some((n) => n.id === "registers");

  const handleAddProgressNote = async () => {
    if (!data?.section?.can_edit) return;
    if (selectedPoints.length === 0 && !remarks.trim()) {
      setError("Please tap at least one progress point or write a short remark.");
      return;
    }
    setSavingNote(true);
    setError(null);
    setNoteNotice(null);
    try {
      await createStudentProgressNote(data.section.section_id, {
        student_id: data.student.student_id,
        entry_date: entryDate,
        tone,
        highlights: selectedPoints,
        remarks: remarks.trim(),
      });
      setSelectedPoints([]);
      setRemarks("");
      setNoteNotice("Saved progress note!");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save progress note.");
    } finally {
      setSavingNote(false);
    }
  };

  const handleDeleteProgressNote = async (noteId: string) => {
    if (!data?.section?.can_edit) return;
    setError(null);
    try {
      await deleteStudentProgressNote(data.section.section_id, noteId);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete progress note.");
    }
  };

  if (loading) {
    return (
      <Card>
        <p className="text-sm text-slate-600">Loading student register page...</p>
      </Card>
    );
  }

  if (error && !data) {
    return (
      <div className="space-y-4">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => router.push(`/workspace/${routeSlug}/students/${studentId}`)}
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Student Profile
        </Button>
        <Alert tone="error" title="Could not load register">
          {error}
        </Alert>
      </div>
    );
  }

  if (!data || !data.enrolled || !data.section) {
    return (
      <div className="space-y-4">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => router.push(`/workspace/${routeSlug}/students/${studentId}`)}
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Student Profile
        </Button>
        <Card>
          <p className="text-sm text-slate-600">
            This student is not currently enrolled in an active section.
          </p>
        </Card>
      </div>
    );
  }

  const { student, section } = data;
  const phone = student.profile.father_phone || student.profile.mother_phone;

  const renderChecklistSheets = (
    sheets: StudentRegisterSheetEntry[],
    fixedCols?: ReadonlyArray<{ id: string; label: string }>,
  ) => {
    if (sheets.length === 0) {
      return (
        <Card className="py-8 text-center">
          <p className="text-xs text-slate-500">
            No {registerMeta.title} sheets have been saved in this class register yet.
          </p>
        </Card>
      );
    }
    return (
      <div className="space-y-4">
        {sheets.map((sh) => {
          const ent = sh.student_entry as {
            absent?: boolean;
            cells?: Record<string, string>;
          };
          const cols =
            fixedCols ??
            ((sh.columns_json as Array<{ id: string; label: string }>) || []);
          const cells = ent?.cells ?? {};
          return (
            <Card key={sh.id} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
                <div className="flex items-center gap-2">
                  <span className="rounded-md bg-slate-900 px-2.5 py-0.5 text-xs font-bold text-white">
                    {sh.title}
                  </span>
                  {ent?.absent ? (
                    <Badge tone="red">Marked Absent (AB)</Badge>
                  ) : (
                    <Badge tone="blue">
                      {Object.values(cells).filter((v) => v === "yes").length} / {cols.length} ✓
                    </Badge>
                  )}
                </div>
                <span className="text-[11px] text-slate-500">
                  Recorded by {sh.updated_by_name}
                </span>
              </div>

              {ent?.absent ? (
                <p className="text-xs font-medium text-slate-600">
                  {student.full_name} was marked Absent on this checking date.
                </p>
              ) : (
                <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {cols.map((col) => (
                    <div
                      key={col.id}
                      className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2 text-xs"
                    >
                      <span className="font-semibold text-slate-800">{col.label}</span>
                      <CheckStatusBadge value={cells[col.id]} />
                    </div>
                  ))}
                </div>
              )}
            </Card>
          );
        })}
      </div>
    );
  };

  const renderMarksSheets = (sheets: StudentRegisterSheetEntry[], showDateCol: boolean) => {
    if (sheets.length === 0) {
      return (
        <Card className="py-8 text-center">
          <p className="text-xs text-slate-500">
            No {registerMeta.title} marks have been saved in this class register yet.
          </p>
        </Card>
      );
    }
    return (
      <div className="space-y-4">
        {sheets.map((sh) => {
          const cols =
            (sh.columns_json as Array<{
              id: string;
              label: string;
              date?: string;
              max_marks: number;
            }>) || [];
          const marks =
            (sh.student_entry?.marks as Record<string, string> | undefined) ?? {};
          let totalObt = 0;
          let totalMax = 0;
          let anyNum = false;
          for (const c of cols) {
            const raw = (marks[c.id] ?? "").trim();
            const n = Number(raw);
            if (raw && raw.toUpperCase() !== "AB" && !Number.isNaN(n)) {
              totalObt += n;
              totalMax += Number(c.max_marks) || 0;
              anyNum = true;
            }
          }
          const pct = anyNum && totalMax > 0 ? ((totalObt / totalMax) * 100).toFixed(1) : null;

          return (
            <Card key={sh.id} className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
                <div className="flex items-center gap-2">
                  <span className="rounded-md bg-slate-900 px-2.5 py-0.5 text-xs font-bold text-white">
                    {sh.title}
                  </span>
                  {anyNum ? (
                    <Badge tone="green">
                      Total: {Number(totalObt.toFixed(2))} / {totalMax}
                      {pct ? ` (${pct}%)` : ""}
                    </Badge>
                  ) : null}
                </div>
                <span className="text-[11px] text-slate-500">
                  Recorded by {sh.updated_by_name}
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-3 py-2 font-bold">Subject / Topic</th>
                      {showDateCol ? <th className="px-3 py-2 font-bold">Date</th> : null}
                      <th className="px-3 py-2 text-right font-bold">Marks Obtained</th>
                      <th className="px-3 py-2 text-right font-bold">Max Marks</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {cols.map((c) => {
                      const val = marks[c.id] ?? "";
                      return (
                        <tr key={c.id}>
                          <td className="px-3 py-2 font-semibold text-slate-900">{c.label}</td>
                          {showDateCol ? (
                            <td className="px-3 py-2 text-slate-500">{c.date || "—"}</td>
                          ) : null}
                          <td className="px-3 py-2 text-right font-bold text-slate-900">
                            {val || "—"}
                          </td>
                          <td className="px-3 py-2 text-right text-slate-500">{c.max_marks}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          );
        })}
      </div>
    );
  };

  return (
    <div className="space-y-4 print:space-y-2">
      {/* Top Navigation & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => router.push(`/workspace/${routeSlug}/students/${studentId}`)}
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to {student.full_name}&apos;s Profile
        </Button>

        <div className="flex flex-wrap items-center gap-2">
          {canOpenClassRegister ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() =>
                router.push(
                  `/workspace/${routeSlug}?tab=registers&book=record_register&page=${registerMeta.id}`,
                )
              }
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Open in Class Record Register
            </Button>
          ) : null}
          <Button type="button" variant="secondary" size="sm" onClick={() => window.print()}>
            <Printer className="h-3.5 w-3.5" />
            Print Student Register
          </Button>
        </div>
      </div>

      {/* Header Banner */}
      <PageHeader
        title={`${registerMeta.indexNo}. ${registerMeta.title} — ${student.full_name}`}
        subtitle={`${section.label} • Roll No: ${student.roll_number ?? student.sr_no} • Adm No: ${student.admission_no} • Class Incharge: ${section.incharge_name} • Session ${section.session_name}`}
        actions={
          phone ? (
            <a
              href={`tel:${phone}`}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100 print:hidden"
            >
              <Phone className="h-3.5 w-3.5" />
              {phone}
            </a>
          ) : undefined
        }
      />

      {/* Register Switcher Dropdown across all Registers for this student */}
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <label
          htmlFor="student-register-switcher"
          className="text-xs font-semibold text-slate-600"
        >
          Register:
        </label>
        <select
          id="student-register-switcher"
          value={registerMeta.id}
          onChange={(e) =>
            router.push(`/workspace/${routeSlug}/students/${studentId}/registers/${e.target.value}`)
          }
          className="h-9 min-w-[240px] rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-900 shadow-xs focus:border-blue-600 focus:outline-none"
        >
          {REGISTER_INDEX_PAGES.map((pg) => {
            const hasData = Boolean(data.register_summaries[pg.id]?.has_data);
            return (
              <option key={pg.id} value={pg.id}>
                {pg.indexNo}. {pg.title}
                {hasData ? " •" : ""}
              </option>
            );
          })}
        </select>
      </div>

      {error ? (
        <Alert tone="error" title="Please check">
          {error}
        </Alert>
      ) : null}
      {noteNotice ? (
        <Alert tone="success" title="Saved">
          {noteNotice}
        </Alert>
      ) : null}

      {/* =====================================================================
       * REGISTER 1: STUDENT PROFILE
       * ===================================================================== */}
      {registerMeta.id === "student_profile" ? (
        <Card className="space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
            <div className="flex items-center gap-2">
              <BookMarked className="h-4 w-4 text-blue-600" />
              <h3 className="text-sm font-bold text-slate-900">
                Saved Student Profile Register Details
              </h3>
            </div>
            <Badge tone="green">
              {data.register_summaries.student_profile?.badge ?? "Active"}
            </Badge>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 text-xs">
            {[
              ["Register Sr. No.", String(student.sr_no)],
              ["Roll Number", String(student.roll_number ?? student.sr_no)],
              ["Admission No.", student.admission_no],
              ["Student Full Name", student.full_name],
              ["Class & Section", section.label],
              ["Date of Birth (DOB)", student.profile.dob || "—"],
              ["Father's Name", student.profile.father_name || "—"],
              ["Father Contact No.", student.profile.father_phone || "—"],
              ["Mother's Name", student.profile.mother_name || "—"],
              ["Mother Contact No.", student.profile.mother_phone || "—"],
              ["Address / Village", student.profile.address || "—"],
              ["House", student.profile.house || "—"],
              ["Category", student.profile.category || "—"],
              ["Sibling Record", student.profile.sibling_record || "—"],
            ].map(([lbl, val]) => (
              <div
                key={lbl}
                className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 space-y-0.5"
              >
                <p className="text-[11px] font-semibold text-slate-500">{lbl}</p>
                <p className="text-sm font-bold text-slate-900">{val}</p>
              </div>
            ))}
          </div>
        </Card>
      ) : null}

      {/* =====================================================================
       * REGISTERS 2, 4, 11: BOOKSET, BAG CHECKING, WORK & DISCIPLINE
       * ===================================================================== */}
      {registerMeta.id === "bookset"
        ? renderChecklistSheets(data.sheets_by_page.bookset)
        : null}
      {registerMeta.id === "bag_checking"
        ? renderChecklistSheets(data.sheets_by_page.bag_checking, BAG_CHECK_COLUMNS)
        : null}
      {registerMeta.id === "work_discipline"
        ? renderChecklistSheets(data.sheets_by_page.work_discipline, WORK_DISCIPLINE_COLUMNS)
        : null}

      {/* =====================================================================
       * REGISTER 3: BOOK & NOTEBOOK CHECKING
       * ===================================================================== */}
      {registerMeta.id === "notebook_checking" ? (
        data.sheets_by_page.notebook_checking.length === 0 ? (
          <Card className="py-8 text-center">
            <p className="text-xs text-slate-500">
              No Book &amp; Notebook Checking sheets saved in this class register yet.
            </p>
          </Card>
        ) : (
          <div className="space-y-4">
            {data.sheets_by_page.notebook_checking.map((sh) => {
              const subjects = (sh.columns_json as string[]) || [];
              const ent = sh.student_entry as {
                absent?: boolean;
                cells?: Record<string, { book?: string; notebook?: string }>;
              };
              return (
                <Card key={sh.id} className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
                    <span className="rounded-md bg-slate-900 px-2.5 py-0.5 text-xs font-bold text-white">
                      Month: {sh.title}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      Recorded by {sh.updated_by_name}
                    </span>
                  </div>

                  {ent?.absent ? (
                    <Badge tone="red">Marked Absent (AB)</Badge>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                            <th className="px-3 py-2 font-bold">Subject</th>
                            <th className="px-3 py-2 font-bold">Book Status</th>
                            <th className="px-3 py-2 font-bold">Notebook Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {subjects.map((subj) => (
                            <tr key={subj}>
                              <td className="px-3 py-2 font-semibold text-slate-900">{subj}</td>
                              <td className="px-3 py-2">
                                <CheckStatusBadge value={ent?.cells?.[subj]?.book} />
                              </td>
                              <td className="px-3 py-2">
                                <CheckStatusBadge value={ent?.cells?.[subj]?.notebook} />
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </Card>
              );
            })}
          </div>
        )
      ) : null}

      {/* =====================================================================
       * REGISTERS 5, 8, 10: READING, LESSON SUMMARY, ORAL / FOUNDATION
       * ===================================================================== */}
      {registerMeta.id === "reading_assessment"
        ? renderMarksSheets(data.sheets_by_page.reading_assessment, false)
        : null}
      {registerMeta.id === "lesson_summary"
        ? renderMarksSheets(data.sheets_by_page.lesson_summary, true)
        : null}
      {registerMeta.id === "foundation_assessment"
        ? renderMarksSheets(data.sheets_by_page.foundation_assessment, false)
        : null}

      {/* =====================================================================
       * REGISTERS 6 & 7: EXAM RESULTS (Term 1 & Term 2)
       * ===================================================================== */}
      {(registerMeta.id === "exam_results" ||
        registerMeta.id === "exam_results_term2") ? (
        <div className="space-y-4">
          {data.sheets_by_page[registerMeta.id].map((sh) => {
            const layout =
              (sh.meta_json?.exam_layout as "unit_test" | "sa_term") || "unit_test";
            const cols =
              (sh.columns_json as Array<{
                id: string;
                label: string;
                date?: string;
                max_marks: number;
              }>) || [];
            const ent = sh.student_entry as {
              marks?: Record<string, string>;
              sa_marks?: Record<string, { written?: string; oral?: string }>;
              extra?: Record<string, string>;
            };
            const sc = sh.computed.student_score;
            const mx = sh.computed.max_marks ?? 0;
            const pct =
              sc !== null && sc !== undefined && mx > 0 ? ((sc / mx) * 100).toFixed(1) : null;

            return (
              <Card key={sh.id} className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-slate-900 px-2.5 py-0.5 text-xs font-bold text-white">
                      {sh.title}
                    </span>
                    {sc !== null && sc !== undefined ? (
                      <Badge tone="green">
                        Total: {sc} / {mx} {pct ? `(${pct}%)` : ""}
                      </Badge>
                    ) : null}
                    <RankLabel rank={sh.computed.student_rank} />
                  </div>
                  <span className="text-[11px] text-slate-500">
                    Recorded by {sh.updated_by_name}
                  </span>
                </div>

                {layout === "unit_test" ? (
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                        <th className="px-3 py-2 font-bold">Subject</th>
                        <th className="px-3 py-2 font-bold">Exam Date</th>
                        <th className="px-3 py-2 text-right font-bold">Marks Obtained</th>
                        <th className="px-3 py-2 text-right font-bold">Max Marks</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {cols.map((c) => (
                        <tr key={c.id}>
                          <td className="px-3 py-2 font-semibold text-slate-900">{c.label}</td>
                          <td className="px-3 py-2 text-slate-500">{c.date || "—"}</td>
                          <td className="px-3 py-2 text-right font-bold text-slate-900">
                            {ent?.marks?.[c.id] || "—"}
                          </td>
                          <td className="px-3 py-2 text-right text-slate-500">{c.max_marks}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <div className="space-y-3">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                          <th className="px-3 py-2 font-bold">Subject</th>
                          <th className="px-3 py-2 text-right font-bold">Written (80)</th>
                          <th className="px-3 py-2 text-right font-bold">Oral / IA (20)</th>
                          <th className="px-3 py-2 text-right font-bold">Total (100)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {cols.map((c) => {
                          const w = ent?.sa_marks?.[c.id]?.written ?? "";
                          const o = ent?.sa_marks?.[c.id]?.oral ?? "";
                          const wn = Number(w);
                          const on = Number(o);
                          const sum =
                            (!Number.isNaN(wn) && w ? wn : 0) +
                            (!Number.isNaN(on) && o ? on : 0);
                          return (
                            <tr key={c.id}>
                              <td className="px-3 py-2 font-semibold text-slate-900">{c.label}</td>
                              <td className="px-3 py-2 text-right">{w || "—"}</td>
                              <td className="px-3 py-2 text-right">{o || "—"}</td>
                              <td className="px-3 py-2 text-right font-extrabold text-emerald-800">
                                {w || o ? sum : "—"}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {ent?.extra ? (
                      <div className="flex flex-wrap gap-2 text-xs">
                        {[
                          ["G.K.", ent.extra.gk],
                          ["Computer", ent.extra.comp],
                          ["Foundation Eng", ent.extra.f_eng],
                          ["Foundation Math", ent.extra.f_math],
                          ["Foundation Sci", ent.extra.f_sci],
                          ["Foundation S.St", ent.extra.f_sst],
                        ]
                          .filter(([, v]) => v)
                          .map(([k, v]) => (
                            <span
                              key={k}
                              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-semibold text-slate-800"
                            >
                              {k}: <strong>{v}</strong>
                            </span>
                          ))}
                      </div>
                    ) : null}
                  </div>
                )}
              </Card>
            );
          })}

          {data.erp_exam_snapshots.map((snap) => (
            <Card key={snap.snapshot_key} className="space-y-3 border-blue-200/80 bg-blue-50/20">
              <div className="flex items-center justify-between border-b border-blue-200/70 pb-2">
                <div className="flex items-center gap-2">
                  <Badge tone="blue">Synced from ERP Examinations</Badge>
                  <h3 className="text-sm font-bold text-slate-900">{snap.title}</h3>
                </div>
              </div>
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-600">
                    <th className="px-3 py-1.5 font-bold">Subject</th>
                    <th className="px-3 py-1.5 font-bold">Date</th>
                    <th className="px-3 py-1.5 text-right font-bold">Marks</th>
                    <th className="px-3 py-1.5 text-right font-bold">Max Marks</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {snap.subjects.map((s) => (
                    <tr key={s.id}>
                      <td className="px-3 py-1.5 font-semibold text-slate-900">{s.label}</td>
                      <td className="px-3 py-1.5 text-slate-500">{s.date}</td>
                      <td className="px-3 py-1.5 text-right font-bold text-slate-900">
                        {snap.marks[s.id] ?? "—"}
                      </td>
                      <td className="px-3 py-1.5 text-right text-slate-500">{s.max_marks}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ))}

          {data.sheets_by_page[registerMeta.id].length === 0 &&
          (registerMeta.id !== "exam_results" || data.erp_exam_snapshots.length === 0) ? (
            <Card className="py-8 text-center">
              <p className="text-xs text-slate-500">
                No {registerMeta.title} marks have been recorded for {student.full_name} yet.
              </p>
            </Card>
          ) : null}
        </div>
      ) : null}

      {/* =====================================================================
       * REGISTER 7: LDP PERFORMANCE (All 19 Skills)
       * ===================================================================== */}
      {registerMeta.id === "ldp_performance" ? (
        data.sheets_by_page.ldp_performance.length === 0 ? (
          <Card className="py-8 text-center">
            <p className="text-xs text-slate-500">
              No LDP Performance sheets saved in this class register yet.
            </p>
          </Card>
        ) : (
          <div className="space-y-4">
            {data.sheets_by_page.ldp_performance.map((sh) => {
              const cells =
                (sh.student_entry?.cells as Record<string, string> | undefined) ?? {};
              return (
                <Card key={sh.id} className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2.5">
                    <div className="flex items-center gap-2">
                      <span className="rounded-md bg-slate-900 px-2.5 py-0.5 text-xs font-bold text-white">
                        Month: {sh.title}
                      </span>
                      {sh.computed.student_score !== null &&
                      sh.computed.student_score !== undefined ? (
                        <Badge tone="green">
                          Score: {sh.computed.student_score} / {LDP_SKILL_COLUMNS.length}
                        </Badge>
                      ) : null}
                      <RankLabel rank={sh.computed.student_rank} />
                    </div>
                    <span className="text-[11px] text-slate-500">
                      Recorded by {sh.updated_by_name}
                    </span>
                  </div>

                  <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {LDP_SKILL_COLUMNS.map((sk) => (
                      <div
                        key={sk.id}
                        className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2 text-xs"
                      >
                        <span className="font-semibold text-slate-800">{sk.label}</span>
                        <CheckStatusBadge value={cells[sk.id]} />
                      </div>
                    ))}
                  </div>
                </Card>
              );
            })}
          </div>
        )
      ) : null}

      {/* =====================================================================
       * REGISTER 9: HAPPY CALLING RECORD
       * ===================================================================== */}
      {registerMeta.id === "happy_calling" ? (
        <Card className="space-y-3">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
            <h3 className="text-sm font-bold text-slate-900">
              Parent Feedback Call History ({student.full_name})
            </h3>
            <span className="text-xs text-slate-500">
              Father: {student.profile.father_name || "—"} • Phone: {phone || "—"}
            </span>
          </div>
          {data.sheets_by_page.happy_calling.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              No Happy Calling entries saved in this class register yet.
            </p>
          ) : (
            <>
              <div className="space-y-2.5 sm:hidden">
                {data.sheets_by_page.happy_calling.map((sh) => {
                  const rem = String(sh.student_entry?.remark ?? "").trim();
                  const callDate = String(sh.student_entry?.call_date ?? "").trim();
                  return (
                    <div
                      key={sh.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-3 space-y-1.5 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5">
                          <span className="rounded bg-slate-900 px-2 py-0.5 font-bold text-white">
                            {sh.title}
                          </span>
                          {callDate ? (
                            <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 font-semibold text-blue-800">
                              {callDate}
                            </span>
                          ) : null}
                        </div>
                        <span className="text-[11px] text-slate-500">by {sh.updated_by_name}</span>
                      </div>
                      <p className="font-semibold text-slate-900">
                        {rem || <span className="text-slate-400">No remark entered</span>}
                      </p>
                    </div>
                  );
                })}
              </div>

              <table className="hidden sm:table w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="px-3 py-2 font-bold">Month</th>
                    <th className="px-3 py-2 font-bold">Call Date</th>
                    <th className="px-3 py-2 font-bold">Parent Feedback / Call Remark</th>
                    <th className="px-3 py-2 font-bold">Recorded By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.sheets_by_page.happy_calling.map((sh) => {
                    const rem = String(sh.student_entry?.remark ?? "").trim();
                    const callDate = String(sh.student_entry?.call_date ?? "").trim();
                    return (
                      <tr key={sh.id}>
                        <td className="px-3 py-2.5 font-bold text-slate-900">{sh.title}</td>
                        <td className="px-3 py-2.5 font-semibold text-blue-800 tabular-nums">
                          {callDate || <span className="text-slate-400">—</span>}
                        </td>
                        <td className="px-3 py-2.5 font-medium text-slate-800">
                          {rem || <span className="text-slate-400">No remark entered</span>}
                        </td>
                        <td className="px-3 py-2.5 text-slate-500">{sh.updated_by_name}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          )}
        </Card>
      ) : null}

      {/* =====================================================================
       * REGISTER 12: INDIVIDUAL PROGRESS REPORT (Physical Register Page 277)
       * ===================================================================== */}
      {registerMeta.id === "individual_progress" ? (
        <div className="space-y-4">
          <Card className="bg-amber-50/40 border-amber-200/80 space-y-2">
            <h3 className="text-sm font-extrabold text-slate-900">
              Individual Progress Report — {student.full_name}
            </h3>
            <div className="grid gap-2 text-xs text-slate-700 sm:grid-cols-3">
              <div>
                <span className="text-slate-500">Father&apos;s Name: </span>
                <strong>{student.profile.father_name || "—"}</strong>
              </div>
              <div>
                <span className="text-slate-500">Mother&apos;s Name: </span>
                <strong>{student.profile.mother_name || "—"}</strong>
              </div>
              <div>
                <span className="text-slate-500">Contact &amp; Address: </span>
                <strong>
                  {[phone, student.profile.address].filter(Boolean).join(" • ") || "—"}
                </strong>
              </div>
            </div>
          </Card>

          {section.can_edit ? (
            <Card className="space-y-3 print:hidden">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-bold text-slate-900">
                  Add New Progress Observation for {student.full_name}
                </p>
                <div className="flex items-center gap-2">
                  <select
                    value={tone}
                    onChange={(e) => setTone(e.target.value as ProgressTone)}
                    className="h-8 rounded-lg border border-slate-200 px-2 text-xs font-semibold"
                  >
                    <option value="good">Doing Very Well</option>
                    <option value="improving">Improving</option>
                    <option value="attention">Needs More Attention</option>
                  </select>
                  <input
                    type="date"
                    value={entryDate}
                    onChange={(e) => setEntryDate(e.target.value)}
                    className="h-8 rounded-lg border border-slate-200 px-2 text-xs"
                  />
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {INDIVIDUAL_PROGRESS_READY_POINTS.map((pt) => {
                  const chosen = selectedPoints.includes(pt);
                  return (
                    <button
                      key={pt}
                      type="button"
                      onClick={() =>
                        setSelectedPoints((prev) =>
                          prev.includes(pt) ? prev.filter((x) => x !== pt) : [...prev, pt],
                        )
                      }
                      className={`inline-flex cursor-pointer items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium ${
                        chosen
                          ? "border-emerald-600 bg-emerald-50 font-semibold text-emerald-900"
                          : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-white"
                      }`}
                    >
                      {chosen ? (
                        <Check className="h-3 w-3 text-emerald-600" />
                      ) : (
                        <Plus className="h-3 w-3 text-slate-400" />
                      )}
                      {pt}
                    </button>
                  );
                })}
              </div>
              <textarea
                rows={2}
                value={remarks}
                onChange={(e) => setRemarks(e.target.value)}
                placeholder="Write extra remark (English or Hindi)..."
                className="w-full rounded-lg border border-slate-200 p-2.5 text-xs focus:border-blue-600 focus:outline-none"
              />
              <div className="flex justify-end">
                <Button
                  type="button"
                  onClick={() => void handleAddProgressNote()}
                  disabled={savingNote}
                  className="!bg-emerald-600 !border-emerald-600 hover:!bg-emerald-700"
                >
                  <Check className="h-4 w-4" />
                  {savingNote ? "Saving..." : "Save Progress Note"}
                </Button>
              </div>
            </Card>
          ) : null}

          <Card className="space-y-3">
            <h4 className="text-sm font-bold text-slate-900">
              Recorded Progress Timeline ({data.progress_notes.length})
            </h4>
            {data.progress_notes.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                No individual progress notes saved for {student.full_name} yet.
              </p>
            ) : (
              <div className="space-y-3">
                {data.progress_notes.map((nt) => (
                  <div
                    key={nt.id}
                    className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="rounded bg-slate-900 px-2 py-0.5 text-xs font-bold text-white">
                          {nt.entry_date}
                        </span>
                        <Badge
                          tone={
                            nt.tone === "good"
                              ? "green"
                              : nt.tone === "attention"
                                ? "amber"
                                : "blue"
                          }
                        >
                          {nt.tone === "good"
                            ? "Doing Very Well"
                            : nt.tone === "attention"
                              ? "Needs More Attention"
                              : "Improving"}
                        </Badge>
                        <span className="text-[11px] text-slate-500">
                          by {nt.recorded_by_name}
                        </span>
                      </div>
                      {section.can_edit ? (
                        <button
                          type="button"
                          onClick={() => void handleDeleteProgressNote(nt.id)}
                          className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-rose-600 hover:underline print:hidden"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Delete
                        </button>
                      ) : null}
                    </div>
                    {nt.highlights.length > 0 ? (
                      <ul className="space-y-1 text-xs text-slate-800">
                        {nt.highlights.map((h) => (
                          <li key={h} className="flex items-start gap-1.5">
                            <span className="font-bold text-emerald-600">→</span>
                            <span>{h}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                    {nt.remarks ? (
                      <p className="rounded-lg border border-slate-200 bg-white p-2.5 text-xs text-slate-800">
                        {nt.remarks}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      ) : null}

      {/* =====================================================================
       * REGISTER 13: MONTHLY ATTENDANCE (WORKING DAYS APRIL–MARCH)
       * ===================================================================== */}
      {registerMeta.id === "monthly_attendance" ? (
        <Card className="space-y-3">
          <div className="flex items-center justify-between border-b border-slate-200 pb-2.5">
            <h3 className="text-sm font-bold text-slate-900">
              Monthly Working Days Attendance Record ({section.session_name})
            </h3>
            <Badge tone="blue">
              {data.register_summaries.monthly_attendance?.summary ?? "Synced"}
            </Badge>
          </div>
          {(() => {
            const latestSheet =
              data.sheets_by_page.monthly_attendance[
                data.sheets_by_page.monthly_attendance.length - 1
              ];
            const ovWd =
              (latestSheet?.meta_json?.working_days as Record<string, string> | undefined) ?? {};
            const ovSt = (latestSheet?.student_entry as Record<string, string> | undefined) ?? {};
            let sumWd = 0;
            let sumSt = 0;

            return (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-3 py-2 font-bold">Month</th>
                      <th className="px-3 py-2 text-right font-bold">Total Class Working Days</th>
                      <th className="px-3 py-2 text-right font-bold">
                        {student.full_name}&apos;s Working Days
                      </th>
                      <th className="px-3 py-2 text-right font-bold">Monthly %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.erp_monthly_attendance.months.map((m) => {
                      const wdRaw =
                        ovWd[m] !== undefined
                          ? ovWd[m]
                          : data.erp_monthly_attendance.working_days[m] !== undefined
                            ? String(data.erp_monthly_attendance.working_days[m])
                            : "";
                      const stRaw =
                        ovSt[m] !== undefined
                          ? ovSt[m]
                          : data.erp_monthly_attendance.student_days[m] !== undefined
                            ? String(data.erp_monthly_attendance.student_days[m])
                            : "";
                      const wdNum = Number(wdRaw);
                      const stNum = Number(stRaw);
                      if (wdRaw && !Number.isNaN(wdNum)) sumWd += wdNum;
                      if (stRaw && !Number.isNaN(stNum)) sumSt += stNum;
                      const mPct =
                        wdRaw && stRaw && wdNum > 0 ? ((stNum / wdNum) * 100).toFixed(1) : null;
                      return (
                        <tr key={m}>
                          <td className="px-3 py-2 font-semibold text-slate-900">{m}</td>
                          <td className="px-3 py-2 text-right text-slate-600">{wdRaw || "—"}</td>
                          <td className="px-3 py-2 text-right font-bold text-slate-900">
                            {stRaw || "—"}
                          </td>
                          <td className="px-3 py-2 text-right font-semibold text-emerald-700">
                            {mPct ? `${mPct}%` : "—"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-300 bg-slate-50 font-extrabold text-slate-900">
                      <td className="px-3 py-2.5">Full Session Total</td>
                      <td className="px-3 py-2.5 text-right">{sumWd || "—"}</td>
                      <td className="px-3 py-2.5 text-right">{sumSt || "—"}</td>
                      <td className="px-3 py-2.5 text-right text-emerald-800">
                        {sumWd > 0 ? `${((sumSt / sumWd) * 100).toFixed(1)}%` : "—"}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            );
          })()}
        </Card>
      ) : null}

      {/* =====================================================================
       * REGISTER 14: PTM (PARENT TEACHER MEETING) RECORD
       * ===================================================================== */}
      {registerMeta.id === "ptm_record" ? (
        <Card className="space-y-3">
          <h3 className="border-b border-slate-200 pb-2.5 text-sm font-bold text-slate-900">
            Parent-Teacher Meeting (PTM) History — {student.full_name}
          </h3>
          {data.sheets_by_page.ptm_record.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              No PTM records have been saved in this class register yet.
            </p>
          ) : (
            <>
              <div className="space-y-2.5 sm:hidden">
                {data.sheets_by_page.ptm_record.map((sh) => {
                  const ent = sh.student_entry as {
                    attended?: boolean;
                    relation?: string;
                    attendee_name?: string;
                    feedback?: string;
                    remarks?: string;
                  };
                  return (
                    <div
                      key={sh.id}
                      className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2 text-xs"
                    >
                      <div className="flex items-center justify-between">
                        <span className="rounded bg-slate-900 px-2 py-0.5 font-bold text-white">
                          {sh.title}
                        </span>
                        {ent?.attended ? (
                          <Badge tone="green">✓ Attended</Badge>
                        ) : (
                          <Badge tone="neutral">Not Attended</Badge>
                        )}
                      </div>
                      <div>
                        <span className="text-slate-500">Who Attended: </span>
                        <strong className="text-slate-900">
                          {[ent?.attendee_name, ent?.relation ? `(${ent.relation})` : ""]
                            .filter(Boolean)
                            .join(" ") || "—"}
                        </strong>
                      </div>
                      {ent?.feedback ? (
                        <div>
                          <span className="text-slate-500">Parent Feedback: </span>
                          <span className="font-medium text-slate-900">{ent.feedback}</span>
                        </div>
                      ) : null}
                      {ent?.remarks ? (
                        <div>
                          <span className="text-slate-500">Teacher Remarks: </span>
                          <span className="text-slate-800">{ent.remarks}</span>
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              <div className="hidden sm:block overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-3 py-2 font-bold">Meeting Date</th>
                      <th className="px-3 py-2 font-bold">Attended?</th>
                      <th className="px-3 py-2 font-bold">Who Attended</th>
                      <th className="px-3 py-2 font-bold">Parent Feedback</th>
                      <th className="px-3 py-2 font-bold">Teacher Remarks</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {data.sheets_by_page.ptm_record.map((sh) => {
                      const ent = sh.student_entry as {
                        attended?: boolean;
                        relation?: string;
                        attendee_name?: string;
                        feedback?: string;
                        remarks?: string;
                      };
                      return (
                        <tr key={sh.id}>
                          <td className="px-3 py-2.5 font-bold text-slate-900">{sh.title}</td>
                          <td className="px-3 py-2.5">
                            {ent?.attended ? (
                              <Badge tone="green">✓ Attended</Badge>
                            ) : (
                              <Badge tone="neutral">Not Attended</Badge>
                            )}
                          </td>
                          <td className="px-3 py-2.5 font-semibold text-slate-800">
                            {[ent?.attendee_name, ent?.relation ? `(${ent.relation})` : ""]
                              .filter(Boolean)
                              .join(" ") || "—"}
                          </td>
                          <td className="px-3 py-2.5 text-slate-800">{ent?.feedback || "—"}</td>
                          <td className="px-3 py-2.5 text-slate-700">{ent?.remarks || "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      ) : null}
    </div>
  );
}
