import { apiRequest } from "@/lib/api-client";

export type LdpPageType = "duty_roster" | "observation";

export interface LdpDutyRowMeta {
  duty: string;
  defaultAll?: boolean;
  pairedHint?: boolean;
}

/** Exact 19 printed Duty rows on the physical Monthly LDP Duty Roster sheet. */
export const LDP_DUTY_ROWS: LdpDutyRowMeta[] = [
  { duty: "Anchoring" },
  { duty: "Prayer", defaultAll: true },
  { duty: "Mantras With Meaning", defaultAll: true },
  { duty: "Pledge", defaultAll: true },
  { duty: "School Pledge" },
  { duty: "Oath For Student" },
  { duty: "Preamble" },
  { duty: "Thought" },
  { duty: "Self Intro." },
  { duty: "Conversation", pairedHint: true },
  { duty: "Poem" },
  { duty: "Story" },
  { duty: "Manifestation" },
  { duty: "Summary Of Chp." },
  { duty: "Daily Routine" },
  { duty: "Subject Quiz" },
  { duty: "Officer Like Qualities" },
  { duty: "Description" },
  { duty: "Mastering The Concept" },
];

export const LDP_SUBJECT_CYCLE = ["Eng.", "Sci.", "Maths", "S.St."] as const;

export const LDP_MONTH_PRESETS = [
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
  "January",
  "February",
  "March",
] as const;

export type LdpRubricKey =
  | "entry_on_stage"
  | "intro"
  | "topical_statement"
  | "body_of_talk"
  | "stage_presence"
  | "eloquence"
  | "delivery";

export interface LdpRubricColumnMeta {
  key: LdpRubricKey;
  label: string;
  shortLabel: string;
  maxMarks: number;
}

/** Exact 7 stage rubric pillars totaling 15 marks (2+2+2+2+2+2+3 = 15). */
export const LDP_RUBRIC_COLUMNS: LdpRubricColumnMeta[] = [
  { key: "entry_on_stage", label: "Entry On Stage", shortLabel: "Entry On Stage", maxMarks: 2 },
  { key: "intro", label: "Intro", shortLabel: "Intro", maxMarks: 2 },
  {
    key: "topical_statement",
    label: "Topical Statement",
    shortLabel: "Topical Statement",
    maxMarks: 2,
  },
  {
    key: "body_of_talk",
    label: "Body Of Talk/Speech",
    shortLabel: "Body of Talk / Speech",
    maxMarks: 2,
  },
  { key: "stage_presence", label: "Stage Presence", shortLabel: "Stage Presence", maxMarks: 2 },
  { key: "eloquence", label: "Eloquence", shortLabel: "Eloquence", maxMarks: 2 },
  {
    key: "delivery",
    label: "Performance/Delivery",
    shortLabel: "Performance / Delivery",
    maxMarks: 3,
  },
];

export const MAX_LDP_DUTY_COLUMNS = 25;

export interface LdpDutyColumn {
  id: string;
  subject: string;
  date: string;
  teacher_id?: string;
  teacher_name?: string;
}

export interface LdpTeacherItem {
  teacher_id: string;
  full_name: string;
  employee_code: string;
  designation: string;
}

export interface LdpObservationRow {
  id: string;
  roll_no: string;
  student_id?: string;
  name: string;
  task: string;
  is_absent?: boolean;
  replacement_student_id?: string;
  replacement_name?: string;
  remark?: string;
  entry_on_stage: string;
  intro: string;
  topical_statement: string;
  body_of_talk: string;
  stage_presence: string;
  eloquence: string;
  delivery: string;
}

export interface LdpSectionSummary {
  section_id: string;
  class_id: string;
  class_name: string;
  section_name: string;
  label: string;
  incharge_name: string;
  ldp_teacher_name: string;
  student_count: number;
  duty_sheets_count: number;
  observation_sheets_count: number;
  can_edit: boolean;
}

export interface LdpSectionsResponse {
  active_session: {
    id: string;
    name: string;
    start_date: string;
    end_date: string;
  };
  is_inspector: boolean;
  sections: LdpSectionSummary[];
}

export interface LdpStudentItem {
  sr_no: number;
  student_id: string;
  admission_no: string;
  roll_number: number | null;
  full_name: string;
  display_name: string;
  father_name: string;
  phone: string;
}

export interface LdpSavedSheet {
  id: string;
  section_id: string;
  page_type: LdpPageType;
  sheet_key: string;
  title: string;
  sheet_date: string | null;
  month_label: string;
  columns_json: unknown[];
  entries_json: Record<string, unknown>;
  meta_json: Record<string, unknown>;
  updated_at: string | null;
}

export interface LdpWorkspaceResponse {
  active_session: {
    id: string;
    name: string;
    start_date: string;
    end_date: string;
  };
  section: {
    section_id: string;
    class_id: string;
    class_name: string;
    section_name: string;
    label: string;
    incharge_name: string;
    ldp_teacher_name: string;
    can_edit: boolean;
    is_inspector: boolean;
  };
  students: LdpStudentItem[];
  teachers?: LdpTeacherItem[];
  duty_sheets: LdpSavedSheet[];
  observation_sheets: LdpSavedSheet[];
}

export interface StudentLdpSummaryResponse {
  enrolled: boolean;
  section_label?: string;
  student_name?: string;
  average_score_out_of_15?: number | null;
  star_performer_count?: number;
  observations: Array<{
    sheet_key: string;
    date: string;
    subject: string;
    task: string;
    entry_on_stage: string;
    intro: string;
    topical_statement: string;
    body_of_talk: string;
    stage_presence: string;
    eloquence: string;
    delivery: string;
    total_marks: number;
    max_marks: number;
    is_star_performer: boolean;
    is_improving_student: boolean;
  }>;
  duties: Array<{
    month: string;
    date: string;
    subject: string;
    duty: string;
  }>;
}

export function buildDefaultDutyColumns(count = 12): LdpDutyColumn[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `col-${idx + 1}`,
    subject: LDP_SUBJECT_CYCLE[idx % LDP_SUBJECT_CYCLE.length],
    date: "",
  }));
}

export function buildDefaultDutyCells(
  columns: LdpDutyColumn[],
): Record<string, Record<string, string>> {
  const cells: Record<string, Record<string, string>> = {};
  for (const row of LDP_DUTY_ROWS) {
    const colMap: Record<string, string> = {};
    for (const col of columns) {
      colMap[col.id] = row.defaultAll ? "All" : "";
    }
    cells[row.duty] = colMap;
  }
  return cells;
}

export function computeLdpRowTotal(
  row: Partial<Record<LdpRubricKey, string | number | undefined>>,
): number | null {
  let hasAny = false;
  let sum = 0;
  for (const col of LDP_RUBRIC_COLUMNS) {
    const raw = String(row[col.key] ?? "").trim();
    if (!raw) continue;
    const val = Number(raw);
    if (!Number.isFinite(val) || val < 0) continue;
    hasAny = true;
    sum += Math.min(val, col.maxMarks);
  }
  if (!hasAny) return null;
  return Math.round(sum * 100) / 100;
}

export function slugifyLdpSheetKey(raw: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "sheet-1";
}

export function listLdpSections(): Promise<LdpSectionsResponse> {
  return apiRequest<LdpSectionsResponse>("/register/ldp/sections");
}

export function getLdpSectionWorkspace(sectionId: string): Promise<LdpWorkspaceResponse> {
  return apiRequest<LdpWorkspaceResponse>(
    `/register/ldp/sections/${encodeURIComponent(sectionId)}/workspace`,
  );
}

export function saveLdpSheet(
  sectionId: string,
  pageType: LdpPageType,
  sheetKey: string,
  payload: {
    title: string;
    sheet_date?: string | null;
    month_label?: string;
    columns_json: unknown[];
    entries_json: Record<string, unknown>;
    meta_json: Record<string, unknown>;
  },
): Promise<LdpSavedSheet> {
  return apiRequest<LdpSavedSheet>(
    `/register/ldp/sections/${encodeURIComponent(sectionId)}/sheets/${encodeURIComponent(pageType)}/${encodeURIComponent(sheetKey)}`,
    {
      method: "PUT",
      body: JSON.stringify(payload),
    },
  );
}

export function deleteLdpSheet(
  sectionId: string,
  pageType: LdpPageType,
  sheetKey: string,
): Promise<{ deleted: boolean; page_type: string; sheet_key: string }> {
  return apiRequest<{ deleted: boolean; page_type: string; sheet_key: string }>(
    `/register/ldp/sections/${encodeURIComponent(sectionId)}/sheets/${encodeURIComponent(pageType)}/${encodeURIComponent(sheetKey)}`,
    {
      method: "DELETE",
    },
  );
}

export function getStudentLdpRecords(studentId: string): Promise<StudentLdpSummaryResponse> {
  return apiRequest<StudentLdpSummaryResponse>(
    `/register/ldp/students/${encodeURIComponent(studentId)}`,
  );
}
