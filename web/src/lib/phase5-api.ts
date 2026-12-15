import { apiRequest } from "@/lib/api-client";

export interface StudentHistoryPoint {
  assessment_id: string;
  name: string;
  subject: string;
  date: string;
  status: string;
  marks_obtained: number | null;
  max_marks: number;
  normalized_pct: number | null;
  difficulty_level: string;
}

export interface StudentIntelligenceOverview {
  student_id: string;
  student_name: string;
  sample_size: number;
  missing_or_absent_count: number;
  insufficient_data: boolean;
  overall_percentage: number | null;
  difficulty_adjusted_percentage: number | null;
  consistency_std_dev: number | null;
  improvement_percentage: number | null;
  trend: "improving" | "declining" | "steady" | "insufficient_data";
  attendance_percentage: number | null;
  calculation_explanation: string;
  history: StudentHistoryPoint[];
  subject_comparison: Array<{
    subject: string;
    assessments_count: number;
    average_pct: number;
    latest_pct: number;
  }>;
  topic_mastery: Array<{
    topic: string;
    average_pct: number;
    status: "strength" | "gap" | "developing";
  }>;
}

export interface ClassAnalyticsOverview {
  section_id: string;
  sample_size: number;
  class_average: number | null;
  median: number | null;
  highest: number | null;
  lowest: number | null;
  pass_percentage: number | null;
  students_needing_support_count: number;
  distribution: Record<string, number>;
}

export async function getStudentIntelligence(
  studentId: string,
): Promise<StudentIntelligenceOverview> {
  return apiRequest<StudentIntelligenceOverview>(
    `/analytics/students/${studentId}/overview`,
  );
}

export async function getClassAnalytics(
  sectionId: string,
): Promise<ClassAnalyticsOverview> {
  return apiRequest<ClassAnalyticsOverview>(
    `/analytics/classes/${sectionId}/overview`,
  );
}

export async function downloadStudentReportCardPdf(
  studentId: string,
  filename = `report_card_${studentId}.pdf`,
): Promise<void> {
  const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL ?? "/api/v1";
  const res = await fetch(`${baseUrl}/report-cards/students/${studentId}/download`, {
    credentials: "include",
  });
  if (!res.ok) {
    throw new Error(`Failed to download report card (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
