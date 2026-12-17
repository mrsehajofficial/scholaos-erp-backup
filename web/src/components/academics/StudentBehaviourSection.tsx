"use client";

import {
  ArrowUpRight,
  Check,
  ExternalLink,
  Plus,
  Search,
  Sparkles,
  Trash2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { BehaviourTrajectoryChart } from "@/components/academics/BehaviourTrajectoryChart";
import { BarChartCard } from "@/components/charts/Charts";
import {
  Alert,
  Badge,
  Button,
  Card,
  Input,
  PageHeader,
  Select,
  StatCard,
} from "@/components/ui/primitives";
import { useAuth } from "@/lib/auth-context";
import {
  BEHAVIOUR_EVALUATION_OPTIONS,
  type BehaviourEvaluationType,
  type BehaviourOverviewResponse,
  batchCreateBehaviourRecords,
  createBehaviourRecord,
  deleteBehaviourRecord,
  getBehaviourOverview,
} from "@/lib/behaviour-api";
import { getRoleWorkspaceConfig } from "@/lib/roles";

export function StudentBehaviourSection({
  roleMode = "admin",
}: {
  roleMode?: "admin" | "teacher" | "student";
}) {
  const { user } = useAuth();
  const router = useRouter();
  const routeSlug = getRoleWorkspaceConfig(user?.primary_role).routeSlug;

  const [overview, setOverview] = useState<BehaviourOverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedClassId, setSelectedClassId] = useState("all");
  const [selectedSectionId, setSelectedSectionId] = useState("all");
  const [selectedStudentFilter, setSelectedStudentFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [trendFilter, setTrendFilter] = useState<"all" | "improving" | "declining" | "steady">(
    "all",
  );
  const [search, setSearch] = useState("");
  const [activeTab, setActiveTab] = useState<"roster" | "log">("roster");

  // Batch Roster Quick-Marking State
  const [batchCategory, setBatchCategory] = useState("classroom_conduct");
  const [batchObservedDate, setBatchObservedDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  );
  const [draftMarks, setDraftMarks] = useState<
    Record<string, { evaluation_type: BehaviourEvaluationType; remarks: string }>
  >({});
  const [savingBatch, setSavingBatch] = useState(false);

  // Single Observation Modal / Drawer
  const [singleStudentId, setSingleStudentId] = useState("");
  const [singleCategory, setSingleCategory] = useState("classroom_conduct");
  const [singleEvalType, setSingleEvalType] = useState<BehaviourEvaluationType>("improving");
  const [singleTitle, setSingleTitle] = useState("");
  const [singleRemarks, setSingleRemarks] = useState("");
  const [singleDate, setSingleDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [savingSingle, setSavingSingle] = useState(false);
  const [showSingleForm, setShowSingleForm] = useState(false);

  const [notice, setNotice] = useState<string | null>(null);
  const [noticeTone, setNoticeTone] = useState<"success" | "info">("success");
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getBehaviourOverview({
        class_id: selectedClassId !== "all" ? selectedClassId : undefined,
        section_id: selectedSectionId !== "all" ? selectedSectionId : undefined,
        student_id: selectedStudentFilter || undefined,
        category: categoryFilter !== "all" ? categoryFilter : undefined,
      });
      setOverview(res);
      if (!singleStudentId && res.student_summaries.length > 0) {
        setSingleStudentId(res.student_summaries[0].student_id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load behaviour analytics.");
    } finally {
      setLoading(false);
    }
  }, [selectedClassId, selectedSectionId, selectedStudentFilter, categoryFilter, singleStudentId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const sectionsForClass = useMemo(() => {
    if (!overview) return [];
    if (selectedClassId === "all") return overview.available_sections;
    return overview.available_sections.filter((s) => s.class_id === selectedClassId);
  }, [overview, selectedClassId]);

  const filteredRoster = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (overview?.student_summaries ?? []).filter((st) => {
      if (trendFilter !== "all" && st.trend_direction !== trendFilter) return false;
      if (!q) return true;
      return (
        st.full_name.toLowerCase().includes(q) ||
        (st.guardian_name ?? "").toLowerCase().includes(q) ||
        st.admission_no.toLowerCase().includes(q) ||
        st.section_label.toLowerCase().includes(q)
      );
    });
  }, [overview, trendFilter, search]);

  const openStudent360 = (studentId: string) => {
    router.push(`/workspace/${routeSlug}/students/${studentId}`);
  };

  const draftEntriesCount = Object.keys(draftMarks).length;

  const handleSaveBatch = async () => {
    if (!overview || draftEntriesCount === 0) return;
    setSavingBatch(true);
    setError(null);
    setNotice(null);
    try {
      // Group draft entries by student's section_id so batch works even across "All Sections"
      const studentSecMap = new Map(
        overview.student_summaries.map((s) => [s.student_id, s.section_id]),
      );
      const groupedBySec = new Map<
        string,
        Array<{
          student_id: string;
          evaluation_type: BehaviourEvaluationType;
          category: string;
          remarks: string;
        }>
      >();

      for (const [stId, mark] of Object.entries(draftMarks)) {
        const secId =
          selectedSectionId !== "all" ? selectedSectionId : studentSecMap.get(stId) ?? "";
        if (!secId) continue;
        const arr = groupedBySec.get(secId) ?? [];
        arr.push({
          student_id: stId,
          evaluation_type: mark.evaluation_type,
          category: batchCategory,
          remarks: mark.remarks,
        });
        groupedBySec.set(secId, arr);
      }

      let totalSaved = 0;
      let isPending = false;
      for (const [secId, entries] of groupedBySec.entries()) {
        const res = await batchCreateBehaviourRecords({
          section_id: secId,
          observed_date: batchObservedDate,
          entries,
        });
        totalSaved += res.recorded_count;
        if (res.approval_status === "pending") isPending = true;
      }

      setDraftMarks({});
      if (isPending) {
        setNoticeTone("info");
        setNotice(
          `Sent ${totalSaved} behaviour observation(s) to Administrator for approval. Graphs update once approved.`,
        );
      } else {
        setNoticeTone("success");
        setNotice(`Recorded ${totalSaved} behaviour observation(s) and updated progression graphs.`);
      }
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save batch behaviour marks.");
    } finally {
      setSavingBatch(false);
    }
  };

  const handleSaveSingle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!singleStudentId) return;
    setSavingSingle(true);
    setError(null);
    setNotice(null);
    try {
      const res = await createBehaviourRecord({
        student_id: singleStudentId,
        observed_date: singleDate,
        category: singleCategory,
        evaluation_type: singleEvalType,
        title: singleTitle,
        remarks: singleRemarks,
      });
      setSingleTitle("");
      setSingleRemarks("");
      setShowSingleForm(false);
      if (res.approval_status === "pending") {
        setNoticeTone("info");
        setNotice(
          "Sent behaviour observation to Administrator for approval. Conduct trajectory updates once approved.",
        );
      } else {
        setNoticeTone("success");
        setNotice("Recorded student behaviour observation and updated conduct trajectory.");
      }
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to record behaviour observation.");
    } finally {
      setSavingSingle(false);
    }
  };

  const handleDeleteRecord = async (recordId: string) => {
    setError(null);
    setNotice(null);
    try {
      await deleteBehaviourRecord(recordId);
      setNotice("Removed behaviour observation and recalculated conduct score.");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete behaviour observation.");
    }
  };

  const categoryChartData = useMemo(
    () =>
      (overview?.category_breakdown ?? [])
        .filter((c) => c.count > 0)
        .map((c) => ({
          label: c.label.split("&")[0].trim(),
          value: c.count,
        })),
    [overview],
  );

  const canRecord = Boolean(overview?.can_record) && roleMode !== "student";

  return (
    <div className="space-y-5">
      <PageHeader
        title={
          roleMode === "student"
            ? "My Behaviour & Conduct Growth"
            : "Student Behaviour & Conduct Analytics"
        }
        subtitle={
          roleMode === "student"
            ? "Track your classroom conduct score, positive commendations, and improvement progression over time"
            : "Evaluate student conduct, recognize positive improvement, and monitor upward behaviour progression across classes"
        }
        actions={
          canRecord ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="sm"
                variant={showSingleForm ? "secondary" : "primary"}
                onClick={() => setShowSingleForm((v) => !v)}
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                {showSingleForm ? "Close Entry Form" : "Log Individual Observation"}
              </Button>
            </div>
          ) : null
        }
      />

      {error ? <Alert title="Behaviour Action Required">{error}</Alert> : null}
      {notice ? (
        <Alert
          title={noticeTone === "info" ? "Awaiting Admin Approval" : "Behaviour Updated"}
          tone={noticeTone}
        >
          {notice}
        </Alert>
      ) : null}

      {/* Individual Observation Form Drawer */}
      {canRecord && showSingleForm && overview ? (
        <Card className="space-y-4 border-blue-200">
          <div className="border-b border-slate-200 pb-2.5">
            <h3 className="text-sm font-semibold text-slate-900">
              Record Detailed Behaviour Observation
            </h3>
            <p className="text-xs text-slate-500">
              Positive evaluations (Exemplary +5, Improving +3, Satisfactory +1) raise the
              student&apos;s conduct curve upward.
            </p>
          </div>
          <form onSubmit={handleSaveSingle} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Select
              label="Student"
              value={singleStudentId}
              onChange={(e) => setSingleStudentId(e.target.value)}
            >
              {overview.student_summaries.map((s) => (
                <option key={s.student_id} value={s.student_id}>
                  {s.full_name} ({s.guardian_name ? `${s.guardian_name} • ` : ""}{s.admission_no} • {s.section_label})
                </option>
              ))}
            </Select>
            <Select
              label="Conduct Category"
              value={singleCategory}
              onChange={(e) => setSingleCategory(e.target.value)}
            >
              {overview.categories.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </Select>
            <Select
              label="Evaluation & Score Impact"
              value={singleEvalType}
              onChange={(e) => setSingleEvalType(e.target.value as BehaviourEvaluationType)}
            >
              {BEHAVIOUR_EVALUATION_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label} ({opt.deltaLabel})
                </option>
              ))}
            </Select>
            <Input
              label="Observation Date"
              type="date"
              value={singleDate}
              onChange={(e) => setSingleDate(e.target.value)}
              required
            />
            <div className="sm:col-span-2">
              <Input
                label="Observation Title (Optional)"
                value={singleTitle}
                onChange={(e) => setSingleTitle(e.target.value)}
                placeholder="e.g. Notable improvement in classroom focus and teamwork"
              />
            </div>
            <div className="sm:col-span-2">
              <Input
                label="Teacher / Administrator Remarks"
                value={singleRemarks}
                onChange={(e) => setSingleRemarks(e.target.value)}
                placeholder="Specific constructive feedback or commendation note"
              />
            </div>
            <div className="flex justify-end gap-2 sm:col-span-2 lg:col-span-4">
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setShowSingleForm(false)}
              >
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={savingSingle || !singleStudentId}>
                {savingSingle ? "Recording..." : "Save Behaviour Record"}
              </Button>
            </div>
          </form>
        </Card>
      ) : null}

      {/* Scope Filters (Admin & Teacher) */}
      {roleMode !== "student" && overview ? (
        <Card className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Select
            label="Filter by Class"
            value={selectedClassId}
            onChange={(e) => {
              setSelectedClassId(e.target.value);
              setSelectedSectionId("all");
              setSelectedStudentFilter("");
            }}
          >
            <option value="all">All Classes</option>
            {overview.available_classes.map((c) => (
              <option key={c.id} value={c.id}>
                Class {c.name}
              </option>
            ))}
          </Select>
          <Select
            label="Filter by Section"
            value={selectedSectionId}
            onChange={(e) => {
              setSelectedSectionId(e.target.value);
              setSelectedStudentFilter("");
            }}
          >
            <option value="all">All Sections</option>
            {sectionsForClass.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </Select>
          <Select
            label="Focus Individual Student Graph"
            value={selectedStudentFilter}
            onChange={(e) => setSelectedStudentFilter(e.target.value)}
          >
            <option value="">Cohort Average Progression</option>
            {overview.student_summaries.map((s) => (
              <option key={s.student_id} value={s.student_id}>
                {s.full_name} ({s.guardian_name ? `${s.guardian_name} • ` : ""}{s.admission_no}) — Score {s.current_score}/100
              </option>
            ))}
          </Select>
          <Select
            label="Conduct Category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            <option value="all">All Conduct Categories</option>
            {overview.categories.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </Select>
        </Card>
      ) : null}

      {/* Summary KPIs */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard
          label={roleMode === "student" ? "Current Conduct Score" : "Average Conduct Score"}
          value={`${overview?.summary.average_score ?? 75} / 100`}
          hint={`Baseline 75 • Net change: ${
            (overview?.summary.net_growth_delta ?? 0) >= 0
              ? `+${overview?.summary.net_growth_delta ?? 0}`
              : overview?.summary.net_growth_delta
          } pts`}
        />
        <StatCard
          label={roleMode === "student" ? "Improvement Momentum" : "Improving Students"}
          value={
            roleMode === "student"
              ? (overview?.summary.net_growth_delta ?? 0) > 0
                ? "Improving"
                : (overview?.summary.net_growth_delta ?? 0) < 0
                  ? "Needs Focus"
                  : "Steady"
              : (overview?.summary.improving_students_count ?? 0)
          }
          hint={
            roleMode === "student"
              ? "Increases with positive conduct evaluations"
              : `Out of ${overview?.summary.evaluated_students ?? 0} evaluated students`
          }
        />
        <StatCard
          label="Positive & Improving Marks"
          value={overview?.summary.positive_entries_count ?? 0}
          hint="Exemplary, improving, and satisfactory entries"
        />
        <StatCard
          label="Attention & Warnings"
          value={overview?.summary.concern_entries_count ?? 0}
          hint="Entries requiring follow-up support"
        />
      </div>

      {/* Behaviour Progression Graph (Increasing When Improving) + Category Breakdown */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <BehaviourTrajectoryChart
            title={
              selectedStudentFilter && overview
                ? `Behaviour Improvement Trajectory — ${
                    overview.student_summaries.find((s) => s.student_id === selectedStudentFilter)
                      ?.full_name ?? "Selected Student"
                  }`
                : roleMode === "student"
                  ? "My Behaviour & Conduct Progression"
                  : "Class Behaviour & Improvement Progression"
            }
            subtitle="Starts at Baseline 75 and climbs upward as positive conduct and improvements are recorded"
            points={overview?.trend_series ?? []}
            baseline={overview?.baseline_score ?? 75}
            currentScore={overview?.summary.average_score ?? 75}
            netDelta={overview?.summary.net_growth_delta ?? 0}
          />
        </div>
        <div className="lg:col-span-4">
          <BarChartCard
            title="Observations by Category"
            subtitle="Recorded evaluations across conduct pillars"
            data={categoryChartData}
            color="#2563eb"
            emptyMessage="No category observations recorded yet."
          />
        </div>
      </div>

      {/* Roster Quick-Mark & Chronological Conduct Log */}
      {roleMode !== "student" ? (
        <Card className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={() => setActiveTab("roster")}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  activeTab === "roster"
                    ? "bg-blue-600 text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Mark Student Behaviour ({filteredRoster.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("log")}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  activeTab === "log"
                    ? "bg-blue-600 text-white"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                Observation History ({overview?.recent_records.length ?? 0})
              </button>
            </div>

            {activeTab === "roster" ? (
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Search student, guardian, or adm no..."
                      className="w-56 rounded-md border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs"
                    />
                </div>
                <select
                  aria-label="Filter by behaviour trend"
                  value={trendFilter}
                  onChange={(e) =>
                    setTrendFilter(
                      e.target.value as "all" | "improving" | "declining" | "steady",
                    )
                  }
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="all">All Trends</option>
                  <option value="improving">Improving Students</option>
                  <option value="steady">Steady Baseline</option>
                  <option value="declining">Needs Support</option>
                </select>
              </div>
            ) : null}
          </div>

          {activeTab === "roster" ? (
            <>
              {canRecord ? (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700">
                      <Sparkles className="h-3.5 w-3.5 text-blue-600" />
                      Quick-Mark Defaults:
                    </span>
                    <select
                      aria-label="Batch conduct category"
                      value={batchCategory}
                      onChange={(e) => setBatchCategory(e.target.value)}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs"
                    >
                      {(overview?.categories ?? []).map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="date"
                      aria-label="Batch observation date"
                      value={batchObservedDate}
                      onChange={(e) => setBatchObservedDate(e.target.value)}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs"
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    {draftEntriesCount > 0 ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => setDraftMarks({})}
                        disabled={savingBatch}
                      >
                        Clear ({draftEntriesCount})
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      disabled={draftEntriesCount === 0 || savingBatch}
                      onClick={() => void handleSaveBatch()}
                    >
                      <Check className="mr-1.5 h-3.5 w-3.5" />
                      {savingBatch
                        ? "Saving..."
                        : draftEntriesCount > 0
                          ? `Save ${draftEntriesCount} Behaviour Mark(s)`
                          : "Select Marks Below to Save"}
                    </Button>
                  </div>
                </div>
              ) : null}

              {loading ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  Loading student behaviour roster...
                </p>
              ) : filteredRoster.length === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  No students match the selected class, section, or trend filter.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                        <th className="px-3 py-2.5 font-semibold">Student</th>
                        <th className="px-3 py-2.5 font-semibold">Class &amp; Section</th>
                        <th className="px-3 py-2.5 font-semibold">Conduct Score &amp; Trend</th>
                        {canRecord ? (
                          <th className="px-3 py-2.5 font-semibold">
                            Mark Today&apos;s Behaviour
                          </th>
                        ) : null}
                        {canRecord ? (
                          <th className="px-3 py-2.5 font-semibold">Remark (Optional)</th>
                        ) : null}
                        <th className="px-3 py-2.5 text-right font-semibold">View Profile</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {filteredRoster.map((st) => {
                        const draft = draftMarks[st.student_id];
                        return (
                          <tr key={st.student_id} className="hover:bg-slate-50/60">
                            <td className="px-3 py-2.5">
                              <button
                                type="button"
                                onClick={() => openStudent360(st.student_id)}
                                className="font-semibold text-slate-900 hover:text-blue-600 hover:underline"
                              >
                                {st.full_name}
                              </button>
                              <div className="text-[11px] text-slate-500">
                                {st.guardian_name ? `Guardian: ${st.guardian_name} • ` : ""}
                                Adm: {st.admission_no}
                                {st.roll_number ? ` • Roll #${st.roll_number}` : ""}
                              </div>
                            </td>
                            <td className="px-3 py-2.5 text-slate-600">{st.section_label}</td>
                            <td className="px-3 py-2.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-bold tabular-nums text-slate-900">
                                  {st.current_score}/100
                                </span>
                                {st.net_delta > 0 ? (
                                  <Badge tone="green">
                                    <ArrowUpRight className="mr-0.5 h-3 w-3" />+{st.net_delta}{" "}
                                    Improving
                                  </Badge>
                                ) : st.net_delta < 0 ? (
                                  <Badge tone="amber">{st.net_delta} Needs Support</Badge>
                                ) : (
                                  <Badge tone="neutral">Steady</Badge>
                                )}
                              </div>
                              <div className="mt-0.5 text-[10px] text-slate-400">
                                {st.total_records > 0
                                  ? `${st.positive_count} positive • ${st.concern_count} warnings`
                                  : "Baseline (No entries yet)"}
                              </div>
                            </td>
                            {canRecord ? (
                              <td className="px-3 py-2.5">
                                <div className="flex flex-wrap gap-1">
                                  {BEHAVIOUR_EVALUATION_OPTIONS.map((opt) => {
                                    const picked = draft?.evaluation_type === opt.value;
                                    return (
                                      <button
                                        key={opt.value}
                                        type="button"
                                        onClick={() =>
                                          setDraftMarks((prev) => {
                                            const next = { ...prev };
                                            if (next[st.student_id]?.evaluation_type === opt.value) {
                                              delete next[st.student_id];
                                            } else {
                                              next[st.student_id] = {
                                                evaluation_type: opt.value,
                                                remarks: next[st.student_id]?.remarks ?? "",
                                              };
                                            }
                                            return next;
                                          })
                                        }
                                        className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                                          picked
                                            ? opt.defaultDelta > 0
                                              ? "border-emerald-600 bg-emerald-600 text-white"
                                              : "border-amber-600 bg-amber-600 text-white"
                                            : "border-slate-200 bg-white text-slate-700 hover:border-blue-300 hover:bg-slate-50"
                                        }`}
                                      >
                                        {opt.shortLabel} ({opt.deltaLabel})
                                      </button>
                                    );
                                  })}
                                </div>
                              </td>
                            ) : null}
                            {canRecord ? (
                              <td className="px-3 py-2.5">
                                <input
                                  type="text"
                                  disabled={!draft}
                                  value={draft?.remarks ?? ""}
                                  onChange={(e) =>
                                    setDraftMarks((prev) => ({
                                      ...prev,
                                      [st.student_id]: {
                                        evaluation_type:
                                          prev[st.student_id]?.evaluation_type ?? "improving",
                                        remarks: e.target.value,
                                      },
                                    }))
                                  }
                                  placeholder={draft ? "Add note..." : "Pick rating first"}
                                  className="w-40 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs disabled:bg-slate-50 disabled:text-slate-400"
                                />
                              </td>
                            ) : null}
                            <td className="px-3 py-2.5 text-right">
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => openStudent360(st.student_id)}
                              >
                                <ExternalLink className="mr-1 h-3 w-3" />
                                View Profile
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          ) : (
            /* Chronological Observation Log */
            <div className="overflow-x-auto">
              {(overview?.recent_records.length ?? 0) === 0 ? (
                <p className="py-8 text-center text-xs text-slate-500">
                  No behaviour observations recorded yet.
                </p>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="px-3 py-2.5 font-semibold">Date</th>
                      <th className="px-3 py-2.5 font-semibold">Student</th>
                      <th className="px-3 py-2.5 font-semibold">Category</th>
                      <th className="px-3 py-2.5 font-semibold">Evaluation</th>
                      <th className="px-3 py-2.5 font-semibold">Score After</th>
                      <th className="px-3 py-2.5 font-semibold">Observation &amp; Remarks</th>
                      <th className="px-3 py-2.5 font-semibold">Status</th>
                      <th className="px-3 py-2.5 font-semibold">Recorded By</th>
                      <th className="px-3 py-2.5 text-right font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {(overview?.recent_records ?? []).map((rec) => (
                      <tr key={rec.id} className="hover:bg-slate-50/60">
                        <td className="px-3 py-2.5 whitespace-nowrap tabular-nums text-slate-600">
                          {rec.observed_date}
                        </td>
                        <td className="px-3 py-2.5">
                          {rec.student_id ? (
                            <button
                              type="button"
                              onClick={() => openStudent360(rec.student_id!)}
                              className="font-semibold text-slate-900 hover:text-blue-600 hover:underline"
                            >
                              {rec.student_name}
                            </button>
                          ) : (
                            <span className="font-semibold text-slate-900">
                              {rec.student_name}
                            </span>
                          )}
                          <div className="text-[11px] text-slate-500">
                            {rec.guardian_name ? `Guardian: ${rec.guardian_name} • ` : ""}
                            {rec.section_label}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-slate-700">{rec.category_label}</td>
                        <td className="px-3 py-2.5">
                          <Badge
                            tone={
                              rec.score_delta >= 4
                                ? "green"
                                : rec.score_delta > 0
                                  ? "blue"
                                  : rec.score_delta <= -5
                                    ? "red"
                                    : "amber"
                            }
                          >
                            {rec.evaluation_label} (
                            {rec.score_delta > 0 ? `+${rec.score_delta}` : rec.score_delta})
                          </Badge>
                        </td>
                        <td className="px-3 py-2.5 font-bold tabular-nums text-slate-900">
                          {rec.score_after} / 100
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-medium text-slate-800">{rec.title}</p>
                          {rec.remarks ? (
                            <p className="text-[11px] text-slate-500">{rec.remarks}</p>
                          ) : null}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          {rec.approval_status === "pending" ? (
                            <Badge tone="amber">Awaiting Admin Approval</Badge>
                          ) : rec.approval_status === "rejected" ? (
                            <Badge tone="red">Rejected</Badge>
                          ) : (
                            <Badge tone="green">Approved</Badge>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">{rec.recorded_by_name}</td>
                        <td className="px-3 py-2.5 text-right">
                          {rec.can_delete ? (
                            <button
                              type="button"
                              title="Delete observation"
                              onClick={() => void handleDeleteRecord(rec.id)}
                              className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              Remove
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </Card>
      ) : (
        /* Student Self View: Chronological Commendations & Conduct Observations */
        <Card className="space-y-3">
          <h3 className="text-sm font-semibold text-slate-900">
            Recorded Conduct Observations ({overview?.recent_records.length ?? 0})
          </h3>
          {(overview?.recent_records.length ?? 0) === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              No conduct observations have been logged for your profile yet.
            </p>
          ) : (
            <div className="divide-y divide-slate-200">
              {(overview?.recent_records ?? []).map((rec) => (
                <div
                  key={rec.id}
                  className="flex flex-wrap items-start justify-between gap-3 py-3 text-xs"
                >
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-900">{rec.title}</span>
                      <Badge tone={rec.score_delta > 0 ? "green" : "amber"}>
                        {rec.evaluation_label} (
                        {rec.score_delta > 0 ? `+${rec.score_delta}` : rec.score_delta})
                      </Badge>
                      <span className="text-slate-400">•</span>
                      <span className="text-slate-500">{rec.category_label}</span>
                    </div>
                    {rec.remarks ? <p className="text-slate-600">{rec.remarks}</p> : null}
                    <p className="text-[11px] text-slate-400">
                      Observed on {rec.observed_date} by {rec.recorded_by_name}
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="font-bold tabular-nums text-slate-900">
                      Score: {rec.score_after}/100
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
