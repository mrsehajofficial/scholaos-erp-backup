"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";
import { type SubjectItem, listSubjects } from "@/lib/erp-api";
import { type SectionItem, listSections } from "@/lib/phase3-api";
import {
  type AssessmentItem,
  type GroupedSectionExam,
  batchDeleteAssessments,
  batchTransitionAssessments,
  deleteAssessment,
  groupAssessmentsIntoExaminations,
  listAssessments,
  transitionAssessmentStatus,
} from "@/lib/phase4-api";

interface AssessmentTypeItem {
  id: string;
  code: string;
  name: string;
}

export function ExamControllerWorkspace({ roleSlug }: { roleSlug: string }) {
  const [assessments, setAssessments] = useState<AssessmentItem[]>([]);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [sections, setSections] = useState<SectionItem[]>([]);
  const [types, setTypes] = useState<AssessmentTypeItem[]>([]);
  const [expandedGroupKey, setExpandedGroupKey] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [sectionFilter, setSectionFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const [list, subList, secList, typeList] = await Promise.all([
        listAssessments(),
        listSubjects().catch(() => []),
        listSections().catch(() => []),
        apiRequest<AssessmentTypeItem[]>("/examinations/assessment-types").catch(() => []),
      ]);
      setAssessments(list);
      setSubjects(subList);
      setSections(secList);
      setTypes(typeList);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load examinations.");
    }
  }, []);

  useEffect(() => {
    void refresh();
    const onChanged = () => {
      void refresh();
    };
    window.addEventListener("scholaos-assessments-changed", onChanged);
    return () => window.removeEventListener("scholaos-assessments-changed", onChanged);
  }, [refresh]);

  const subjectById = useMemo(
    () => new Map(subjects.map((s) => [s.id, s.name])),
    [subjects],
  );
  const sectionById = useMemo(
    () => new Map(sections.map((s) => [s.id, `${s.class_name} - ${s.name}`])),
    [sections],
  );
  const typeById = useMemo(
    () => new Map(types.map((t) => [t.id, t])),
    [types],
  );

  const groupedExams = useMemo(
    () => groupAssessmentsIntoExaminations(assessments, subjectById, sectionById, typeById),
    [assessments, subjectById, sectionById, typeById],
  );

  const filteredGroupedExams = useMemo(() => {
    const q = search.trim().toLowerCase();
    return groupedExams.filter((g) => {
      if (sectionFilter !== "all" && g.section_id !== sectionFilter) return false;
      if (statusFilter !== "all" && g.overall_status !== statusFilter) return false;
      if (!q) return true;
      return (
        g.name.toLowerCase().includes(q) ||
        g.section_label.toLowerCase().includes(q) ||
        g.category_name.toLowerCase().includes(q) ||
        g.subject_names.some((sn) => sn.toLowerCase().includes(q))
      );
    });
  }, [groupedExams, search, sectionFilter, statusFilter]);

  async function handleBatchAction(
    group: GroupedSectionExam,
    action: "submit" | "review" | "approve" | "publish",
  ) {
    const eligibleStage =
      action === "submit"
        ? "draft"
        : action === "review"
          ? "submitted"
          : action === "approve"
            ? "reviewed"
            : "approved";
    const targetIds = group.assessments
      .filter((a) => a.status === eligibleStage)
      .map((a) => a.id);
    if (targetIds.length === 0) return;

    setBusyKey(group.group_key);
    setError(null);
    setNotice(null);
    try {
      const updated = await batchTransitionAssessments(targetIds, action);
      setNotice(
        `Examination "${group.name}" (${group.section_label}): transitioned ${updated.length} subject paper(s) via ${action}.`,
      );
      await refresh();
      window.dispatchEvent(new CustomEvent("scholaos-assessments-changed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Workflow action rejected.");
    } finally {
      setBusyKey(null);
    }
  }

  async function handleBatchDelete(group: GroupedSectionExam) {
    if (
      !window.confirm(
        `Delete examination "${group.name}" for ${group.section_label} across all ${group.assessments.length} subject(s)?`,
      )
    ) {
      return;
    }
    setBusyKey(group.group_key);
    setError(null);
    setNotice(null);
    try {
      const ids = group.assessments.map((a) => a.id);
      const res = await batchDeleteAssessments(ids);
      setNotice(
        `Deleted examination "${group.name}" (${group.section_label}, ${res.deleted_count} subject papers removed).`,
      );
      await refresh();
      window.dispatchEvent(new CustomEvent("scholaos-assessments-changed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete examination.");
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSinglePaperAction(
    a: AssessmentItem,
    action: "submit" | "review" | "approve" | "publish",
  ) {
    setBusyKey(a.id);
    setError(null);
    setNotice(null);
    try {
      const updated = await transitionAssessmentStatus(a.id, action);
      setNotice(
        `Paper "${updated.name}" (${subjectById.get(updated.subject_id) ?? "Subject"}) transitioned to ${updated.status}.`,
      );
      await refresh();
      window.dispatchEvent(new CustomEvent("scholaos-assessments-changed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Workflow action rejected.");
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSinglePaperDelete(a: AssessmentItem) {
    setBusyKey(a.id);
    setError(null);
    setNotice(null);
    try {
      await deleteAssessment(a.id);
      setNotice(
        `Removed subject paper "${subjectById.get(a.subject_id) ?? "Subject"}" from "${a.name}".`,
      );
      await refresh();
      window.dispatchEvent(new CustomEvent("scholaos-assessments-changed"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to delete subject paper.");
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="space-y-6">
      {error ? <Alert title="Examination workflow error">{error}</Alert> : null}
      {notice ? (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm text-emerald-900">
          {notice}
        </div>
      ) : null}

      <div className="grid gap-4 md:grid-cols-4">
        <Card className="space-y-1">
          <p className="text-xs font-medium uppercase text-slate-500">Total Examinations</p>
          <p className="text-2xl font-bold tabular-nums">{groupedExams.length}</p>
          <p className="text-[11px] text-slate-500">{assessments.length} subject papers</p>
        </Card>
        <Card className="space-y-1">
          <p className="text-xs font-medium uppercase text-slate-500">Pending Review</p>
          <p className="text-2xl font-bold tabular-nums">
            {groupedExams.filter((g) => g.overall_status === "submitted").length}
          </p>
        </Card>
        <Card className="space-y-1">
          <p className="text-xs font-medium uppercase text-slate-500">Approved</p>
          <p className="text-2xl font-bold tabular-nums">
            {groupedExams.filter((g) => g.overall_status === "approved").length}
          </p>
        </Card>
        <Card className="space-y-1">
          <p className="text-xs font-medium uppercase text-slate-500">Published</p>
          <p className="text-2xl font-bold tabular-nums">
            {groupedExams.filter((g) => g.overall_status === "published").length}
          </p>
        </Card>
      </div>

      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold">Examination Approval &amp; Publication Pipeline</h2>
            <p className="text-xs text-slate-500">
              Multi-subject examination workflow: Draft → Submitted → Reviewed → Approved → Published ({roleSlug}).
            </p>
          </div>
          <Badge>Immutable When Published</Badge>
        </div>

        {groupedExams.length > 0 ? (
          <div className="grid gap-2 sm:grid-cols-3">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search exam name, class/section, or subject..."
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
            />
            <select
              value={sectionFilter}
              onChange={(e) => setSectionFilter(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
            >
              <option value="all">All Classes &amp; Sections</option>
              {sections.map((sec) => (
                <option key={sec.id} value={sec.id}>
                  {sec.class_name} - {sec.name}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
            >
              <option value="all">All Workflow Statuses</option>
              <option value="draft">Draft</option>
              <option value="submitted">Submitted</option>
              <option value="reviewed">Reviewed</option>
              <option value="approved">Approved</option>
              <option value="published">Published</option>
              <option value="mixed">Mixed</option>
            </select>
          </div>
        ) : null}

        {groupedExams.length === 0 ? (
          <p className="text-sm text-slate-500">
            No examinations scheduled yet. Use the Schedule Multi-Subject Examination form below to create an exam across all subjects of a class.
          </p>
        ) : filteredGroupedExams.length === 0 ? (
          <p className="py-4 text-center text-xs text-slate-500">
            No examinations match the selected search or workflow filter.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 uppercase text-slate-500">
                  <th className="py-2 pr-3">Examination</th>
                  <th className="py-2 pr-3">Class / Section</th>
                  <th className="py-2 pr-3">Subjects Covered</th>
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Max / Pass</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Workflow Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredGroupedExams.map((group) => {
                  const isExpanded = expandedGroupKey === group.group_key;
                  const isBusy = busyKey === group.group_key;
                  return (
                    <React.Fragment key={group.group_key}>
                      <tr>
                        <td className="py-2.5 pr-3">
                          <div className="font-semibold text-slate-900">
                            {group.name}
                          </div>
                          <div className="text-[11px] text-slate-500">{group.category_name}</div>
                        </td>
                        <td className="py-2.5 pr-3 font-medium">{group.section_label}</td>
                        <td className="py-2.5 pr-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <Badge tone="blue">{group.assessments.length} Subjects</Badge>
                            <span
                              className="max-w-xs truncate text-slate-600"
                              title={group.subject_names.join(", ")}
                            >
                              {group.subject_names.join(", ")}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedGroupKey(isExpanded ? null : group.group_key)
                              }
                              className="text-[11px] font-semibold text-blue-600 hover:underline"
                            >
                              {isExpanded ? "Hide papers" : "Papers"}
                            </button>
                          </div>
                        </td>
                        <td className="py-2.5 pr-3 tabular-nums">{group.assessment_date}</td>
                        <td className="py-2.5 pr-3 tabular-nums">
                          {group.max_marks} / {group.passing_marks}
                        </td>
                        <td className="py-2.5 pr-3">
                          <Badge
                            tone={
                              group.overall_status === "published"
                                ? "green"
                                : group.overall_status === "mixed"
                                  ? "amber"
                                  : "neutral"
                            }
                          >
                            {group.overall_status}
                          </Badge>
                        </td>
                        <td className="py-2.5">
                          {group.overall_status === "published" ? (
                            <span className="text-slate-400">Published / Locked</span>
                          ) : (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {group.next_action === "submit" ? (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => void handleBatchAction(group, "submit")}
                                >
                                  Submit All
                                </Button>
                              ) : group.next_action === "review" ? (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => void handleBatchAction(group, "review")}
                                >
                                  Review All
                                </Button>
                              ) : group.next_action === "approve" ? (
                                <Button
                                  variant="secondary"
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => void handleBatchAction(group, "approve")}
                                >
                                  Approve All
                                </Button>
                              ) : group.next_action === "publish" ? (
                                <Button
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => void handleBatchAction(group, "publish")}
                                >
                                  Publish Results
                                </Button>
                              ) : null}
                              {!group.assessments.some((a) => a.status === "published") ? (
                                <Button
                                  variant="danger"
                                  size="sm"
                                  disabled={isBusy}
                                  onClick={() => void handleBatchDelete(group)}
                                >
                                  Delete
                                </Button>
                              ) : null}
                            </div>
                          )}
                        </td>
                      </tr>
                      {isExpanded ? (
                        <tr className="bg-slate-50/70">
                          <td colSpan={7} className="px-4 py-3">
                            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                              {group.assessments.map((paper) => (
                                <div
                                  key={paper.id}
                                  className="flex items-center justify-between rounded-md border border-slate-200 bg-white px-3 py-2"
                                >
                                  <div>
                                    <p className="font-semibold text-slate-900">
                                      {subjectById.get(paper.subject_id) ?? "Subject"}
                                    </p>
                                    <p className="text-[11px] text-slate-500">
                                      Status: {paper.status}
                                    </p>
                                  </div>
                                  {paper.status === "published" ? (
                                    <span className="text-[11px] text-slate-400">Locked</span>
                                  ) : (
                                    <div className="flex items-center gap-1">
                                      {paper.status === "draft" ? (
                                        <Button
                                          size="sm"
                                          variant="secondary"
                                          disabled={busyKey === paper.id}
                                          onClick={() =>
                                            void handleSinglePaperAction(paper, "submit")
                                          }
                                        >
                                          Submit
                                        </Button>
                                      ) : paper.status === "submitted" ? (
                                        <Button
                                          size="sm"
                                          variant="secondary"
                                          disabled={busyKey === paper.id}
                                          onClick={() =>
                                            void handleSinglePaperAction(paper, "review")
                                          }
                                        >
                                          Review
                                        </Button>
                                      ) : paper.status === "reviewed" ? (
                                        <Button
                                          size="sm"
                                          variant="secondary"
                                          disabled={busyKey === paper.id}
                                          onClick={() =>
                                            void handleSinglePaperAction(paper, "approve")
                                          }
                                        >
                                          Approve
                                        </Button>
                                      ) : paper.status === "approved" ? (
                                        <Button
                                          size="sm"
                                          disabled={busyKey === paper.id}
                                          onClick={() =>
                                            void handleSinglePaperAction(paper, "publish")
                                          }
                                        >
                                          Publish
                                        </Button>
                                      ) : null}
                                      <Button
                                        size="sm"
                                        variant="danger"
                                        disabled={busyKey === paper.id}
                                        onClick={() => void handleSinglePaperDelete(paper)}
                                      >
                                        ×
                                      </Button>
                                    </div>
                                  )}
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
