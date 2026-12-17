import { apiRequest } from "@/lib/api-client";

export type BehaviourEvaluationType =
  | "exemplary"
  | "improving"
  | "satisfactory"
  | "needs_improvement"
  | "concern";

export interface BehaviourCategoryOption {
  key: string;
  label: string;
}

export interface BehaviourSectionOption {
  id: string;
  class_id: string;
  class_name: string;
  name: string;
  label: string;
}

export interface BehaviourClassOption {
  id: string;
  name: string;
  numeric_order: number;
}

export interface BehaviourTrajectoryPoint {
  label: string;
  date: string;
  score: number;
  delta?: number;
  evaluation_type?: string;
  title?: string;
}

export interface BehaviourCategoryStat {
  category: string;
  label: string;
  count: number;
  average_rating: number;
}

export interface BehaviourStudentSummary {
  student_id: string;
  admission_no: string;
  full_name: string;
  guardian_name?: string;
  roll_number: number | null;
  section_id: string;
  class_id: string;
  section_label: string;
  baseline_score: number;
  current_score: number;
  net_delta: number;
  trend_direction: "improving" | "steady" | "declining";
  total_records: number;
  positive_count: number;
  concern_count: number;
  last_evaluation_label: string | null;
  last_observed_date: string | null;
}

export interface BehaviourRecordItem {
  id: string;
  student_id?: string;
  student_name?: string;
  guardian_name?: string;
  admission_no?: string;
  section_label?: string;
  observed_date: string;
  category: string;
  category_label: string;
  evaluation_type: BehaviourEvaluationType;
  evaluation_label: string;
  rating: number;
  score_delta: number;
  score_after: number;
  title: string;
  remarks: string;
  recorded_by_name: string;
  approval_status?: "pending" | "approved" | "rejected";
  can_delete?: boolean;
}

export interface BehaviourOverviewResponse {
  can_record: boolean;
  baseline_score: number;
  categories: BehaviourCategoryOption[];
  available_classes: BehaviourClassOption[];
  available_sections: BehaviourSectionOption[];
  summary: {
    average_score: number;
    net_growth_delta: number;
    total_students: number;
    evaluated_students: number;
    improving_students_count: number;
    total_entries: number;
    positive_entries_count: number;
    concern_entries_count: number;
  };
  trend_series: BehaviourTrajectoryPoint[];
  category_breakdown: BehaviourCategoryStat[];
  student_summaries: BehaviourStudentSummary[];
  recent_records: BehaviourRecordItem[];
}

export const BEHAVIOUR_EVALUATION_OPTIONS: Array<{
  value: BehaviourEvaluationType;
  label: string;
  shortLabel: string;
  deltaLabel: string;
  defaultDelta: number;
  tone: "green" | "blue" | "neutral" | "amber" | "red";
}> = [
  {
    value: "exemplary",
    label: "Exemplary Conduct",
    shortLabel: "Exemplary",
    deltaLabel: "+5 pts",
    defaultDelta: 5,
    tone: "green",
  },
  {
    value: "improving",
    label: "Positive Improvement",
    shortLabel: "Improving",
    deltaLabel: "+3 pts",
    defaultDelta: 3,
    tone: "blue",
  },
  {
    value: "satisfactory",
    label: "Consistent & Satisfactory",
    shortLabel: "Satisfactory",
    deltaLabel: "+1 pt",
    defaultDelta: 1,
    tone: "neutral",
  },
  {
    value: "needs_improvement",
    label: "Needs Improvement",
    shortLabel: "Needs Attention",
    deltaLabel: "-3 pts",
    defaultDelta: -3,
    tone: "amber",
  },
  {
    value: "concern",
    label: "Disciplinary Concern",
    shortLabel: "Concern",
    deltaLabel: "-6 pts",
    defaultDelta: -6,
    tone: "red",
  },
];

export async function getBehaviourOverview(params?: {
  class_id?: string;
  section_id?: string;
  student_id?: string;
  category?: string;
}): Promise<BehaviourOverviewResponse> {
  const sp = new URLSearchParams();
  if (params?.class_id && params.class_id !== "all") sp.set("class_id", params.class_id);
  if (params?.section_id && params.section_id !== "all") sp.set("section_id", params.section_id);
  if (params?.student_id) sp.set("student_id", params.student_id);
  if (params?.category && params.category !== "all") sp.set("category", params.category);
  const qs = sp.toString();
  return apiRequest<BehaviourOverviewResponse>(
    `/academics/behaviour/overview${qs ? `?${qs}` : ""}`,
  );
}

export async function createBehaviourRecord(payload: {
  student_id: string;
  section_id?: string | null;
  observed_date?: string;
  category: string;
  evaluation_type: BehaviourEvaluationType;
  score_delta?: number;
  title?: string;
  remarks?: string;
}) {
  return apiRequest<{ id: string; approval_status?: "pending" | "approved" }>(
    "/academics/behaviour",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export async function batchCreateBehaviourRecords(payload: {
  section_id: string;
  observed_date?: string;
  entries: Array<{
    student_id: string;
    evaluation_type: BehaviourEvaluationType;
    category: string;
    remarks?: string;
    title?: string;
  }>;
}) {
  return apiRequest<{
    recorded_count: number;
    observed_date: string;
    approval_status?: "pending" | "approved";
  }>(
    "/academics/behaviour/batch",
    {
      method: "POST",
      body: JSON.stringify(payload),
    },
  );
}

export async function deleteBehaviourRecord(recordId: string) {
  return apiRequest<{ deleted: boolean; id: string }>(`/academics/behaviour/${recordId}`, {
    method: "DELETE",
  });
}
