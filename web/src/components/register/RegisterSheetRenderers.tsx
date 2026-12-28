"use client";

import {
  Check,
  ChevronDown,
  ChevronUp,
  Phone,
  Plus,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import React, { useState } from "react";
import { Badge, Button } from "@/components/ui/primitives";
import {
  BAG_CHECK_COLUMNS,
  type ErpExamSnapshot,
  HAPPY_CALLING_QUICK_CHIPS,
  LDP_SKILL_COLUMNS,
  PTM_FEEDBACK_CHIPS,
  PTM_RELATIONS,
  type RegisterRosterStudent,
  type RegisterStudentProfileFields,
  WORK_DISCIPLINE_COLUMNS,
} from "@/lib/register-api";

export type CheckValue = "" | "yes" | "no" | "pending" | "half";

function currentMonthName(): string {
  const names = [
    "January",
    "February",
    "March",
    "April",
    "May",
    "June",
    "July",
    "August",
    "September",
    "October",
    "November",
    "December",
  ];
  return names[new Date().getMonth()] ?? "April";
}

function RankBadge({ rank }: { rank: number | null }) {
  if (rank === 1) {
    return (
      <span className="inline-flex items-center rounded-md border border-amber-300 bg-amber-100 px-2 py-0.5 text-[11px] font-extrabold text-amber-900">
        1st
      </span>
    );
  }
  if (rank === 2) {
    return (
      <span className="inline-flex items-center rounded-md border border-slate-300 bg-slate-200 px-2 py-0.5 text-[11px] font-extrabold text-slate-800">
        2nd
      </span>
    );
  }
  if (rank === 3) {
    return (
      <span className="inline-flex items-center rounded-md border border-orange-300 bg-orange-100 px-2 py-0.5 text-[11px] font-extrabold text-orange-900">
        3rd
      </span>
    );
  }
  return <span className="text-xs text-slate-400">—</span>;
}

function computeTopThreeRanks(
  scoresByStudent: Record<string, number | null>,
): Record<string, number | null> {
  const uniquePositive = Array.from(
    new Set(
      Object.values(scoresByStudent).filter(
        (v): v is number => v !== null && !Number.isNaN(v) && v > 0,
      ),
    ),
  ).sort((a, b) => b - a);

  const out: Record<string, number | null> = {};
  for (const [sid, val] of Object.entries(scoresByStudent)) {
    if (val === null || val <= 0) {
      out[sid] = null;
      continue;
    }
    const idx = uniquePositive.indexOf(val);
    out[sid] = idx >= 0 && idx < 3 ? idx + 1 : null;
  }
  return out;
}

function nextCheckValue(
  current: CheckValue,
  allowPending = false,
  allowHalf = false,
): CheckValue {
  const order: CheckValue[] = allowHalf
    ? ["yes", "half", "no", ""]
    : allowPending
      ? ["yes", "no", "pending", ""]
      : ["yes", "no", ""];
  const idx = order.indexOf(current);
  return order[(idx + 1) % order.length];
}

function CheckButton({
  value,
  disabled,
  allowPending = false,
  allowHalf = false,
  label,
  onChange,
}: {
  value: CheckValue;
  disabled?: boolean;
  allowPending?: boolean;
  allowHalf?: boolean;
  label?: string;
  onChange: (next: CheckValue) => void;
}) {
  const cycle = () => {
    if (disabled) return;
    onChange(nextCheckValue(value, allowPending, allowHalf));
  };

  let style = "border-slate-200 bg-white text-slate-400 hover:border-slate-300 hover:bg-slate-50";
  let symbol = "•";
  if (value === "yes") {
    style = "border-emerald-500 bg-emerald-50 text-emerald-800 font-extrabold";
    symbol = "✓";
  } else if (value === "no") {
    style = "border-rose-400 bg-rose-50 text-rose-700 font-extrabold";
    symbol = "✗";
  } else if (value === "pending") {
    style = "border-amber-400 bg-amber-50 text-amber-800 font-extrabold";
    symbol = "?";
  } else if (value === "half") {
    style = "border-blue-400 bg-blue-50 text-blue-800 font-extrabold";
    symbol = "½";
  }

  if (label) {
    return (
      <button
        type="button"
        disabled={disabled}
        onClick={cycle}
        className={`flex min-h-[42px] w-full cursor-pointer select-none items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-all disabled:cursor-default ${style}`}
      >
        <span className="truncate font-semibold">{label}</span>
        <span className="shrink-0 text-sm font-extrabold">{symbol}</span>
      </button>
    );
  }

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={cycle}
      className={`inline-flex h-9 min-w-[38px] cursor-pointer select-none items-center justify-center rounded-lg border text-sm transition-all disabled:cursor-default ${style}`}
    >
      {symbol}
    </button>
  );
}

/* ============================================================================
 * PAGE 1: STUDENT PROFILE (100% Read-Only — Synced from ERP Admission Records)
 * ============================================================================ */
export function StudentProfileSheetEditor({
  roster,
  entries,
}: {
  roster: RegisterRosterStudent[];
  entries: Record<string, Partial<RegisterStudentProfileFields>>;
}) {
  const [expandedId, setExpandedId] = useState<string>(() => roster[0]?.student_id ?? "");

  const getVal = (
    st: RegisterRosterStudent,
    field: keyof RegisterStudentProfileFields,
  ): string => {
    const ov = entries[st.student_id];
    if (ov && ov[field] !== undefined && String(ov[field]).trim() !== "") {
      return String(ov[field]);
    }
    return st.profile[field] ?? "";
  };

  const profileFields: Array<[keyof RegisterStudentProfileFields, string]> = [
    ["dob", "Date of Birth (DOB)"],
    ["father_name", "Father's Name"],
    ["father_phone", "Father Contact"],
    ["mother_name", "Mother's Name"],
    ["mother_phone", "Mother Contact"],
    ["address", "Address / Village"],
    ["house", "House"],
    ["category", "Category"],
    ["sibling_record", "Sibling Record"],
  ];

  return (
    <>
      {/* MOBILE VIEW: Clean Read-Only Student Profile Cards */}
      <div className="space-y-2.5 md:hidden">
        {roster.map((st) => {
          const isOpen = expandedId === st.student_id;
          const phone = getVal(st, "father_phone") || getVal(st, "mother_phone");
          const father = getVal(st, "father_name");
          return (
            <div
              key={st.student_id}
              className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xs"
            >
              <button
                type="button"
                onClick={() => setExpandedId(isOpen ? "" : st.student_id)}
                className="flex w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-3 text-left"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-extrabold text-slate-900">
                    {st.sr_no}. {st.full_name}
                  </p>
                  <p className="truncate text-xs text-slate-500">
                    Roll: {st.roll_number ?? st.sr_no}
                    {father ? ` • Father: ${father}` : ""}
                    {phone ? ` • ${phone}` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="text-[11px] font-semibold text-blue-600">
                    {isOpen ? "Hide" : "Details"}
                  </span>
                  {isOpen ? (
                    <ChevronUp className="h-4 w-4 text-slate-500" />
                  ) : (
                    <ChevronDown className="h-4 w-4 text-slate-500" />
                  )}
                </div>
              </button>

              {isOpen ? (
                <div className="grid grid-cols-2 gap-2 border-t border-slate-100 bg-slate-50/70 p-3 text-xs">
                  {profileFields.map(([field, lbl]) => {
                    const val = getVal(st, field);
                    const isPhone = field.includes("phone") && Boolean(val);
                    return (
                      <div
                        key={field}
                        className={`rounded-lg border border-slate-200/80 bg-white p-2.5 ${
                          field === "address" || field === "sibling_record" ? "col-span-2" : ""
                        }`}
                      >
                        <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">
                          {lbl}
                        </p>
                        {isPhone ? (
                          <a
                            href={`tel:${val}`}
                            className="mt-0.5 inline-flex items-center gap-1 font-bold text-emerald-700 hover:underline"
                          >
                            <Phone className="h-3 w-3" />
                            {val}
                          </a>
                        ) : (
                          <p className="mt-0.5 font-semibold text-slate-900">{val || "—"}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {/* DESKTOP VIEW: Clean Read-Only Register Table */}
      <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-[1060px] w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-100/90 text-[11px] font-bold uppercase tracking-wide text-slate-700">
              <th className="sticky left-0 z-10 bg-slate-100 px-3 py-2.5 w-12">Sr.</th>
              <th className="sticky left-12 z-10 bg-slate-100 px-3 py-2.5 min-w-[165px] border-r border-slate-200">
                Student Name
              </th>
              <th className="px-3 py-2.5 min-w-[105px]">DOB</th>
              <th className="px-3 py-2.5 min-w-[135px]">Father&apos;s Name</th>
              <th className="px-3 py-2.5 min-w-[125px]">Father Contact</th>
              <th className="px-3 py-2.5 min-w-[135px]">Mother&apos;s Name</th>
              <th className="px-3 py-2.5 min-w-[125px]">Mother Contact</th>
              <th className="px-3 py-2.5 min-w-[155px]">Address / Village</th>
              <th className="px-3 py-2.5 min-w-[85px]">House</th>
              <th className="px-3 py-2.5 min-w-[85px]">Category</th>
              <th className="px-3 py-2.5 min-w-[150px]">Sibling Record</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {roster.map((st) => (
              <tr key={st.student_id} className="hover:bg-slate-50/70">
                <td className="sticky left-0 z-10 bg-white px-3 py-2.5 font-bold text-slate-500">
                  {st.sr_no}.
                </td>
                <td className="sticky left-12 z-10 bg-white px-3 py-2.5 font-semibold text-slate-900 border-r border-slate-200">
                  <div>{st.full_name}</div>
                  <div className="text-[10px] font-normal text-slate-400">
                    Roll: {st.roll_number ?? st.sr_no} • {st.admission_no}
                  </div>
                </td>
                {profileFields.map(([field]) => {
                  const val = getVal(st, field);
                  return (
                    <td key={field} className="px-3 py-2.5 text-slate-800 font-medium">
                      {val || <span className="text-slate-400">—</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

/* ============================================================================
 * PAGES 2, 4, 11: CHECKLISTS (Bookset, Bag Checking, Work & Discipline)
 * ============================================================================ */
export interface ChecklistRowData {
  absent?: boolean;
  cells?: Record<string, CheckValue>;
}

export function ChecklistSheetEditor({
  mode,
  roster,
  columns,
  entries,
  canEdit,
  onChangeColumns,
  onChangeEntries,
}: {
  mode: "bookset" | "bag_checking" | "work_discipline";
  roster: RegisterRosterStudent[];
  columns: Array<{ id: string; label: string }>;
  entries: Record<string, ChecklistRowData>;
  canEdit: boolean;
  onChangeColumns?: (cols: Array<{ id: string; label: string }>) => void;
  onChangeEntries: (next: Record<string, ChecklistRowData>) => void;
}) {
  const [newColName, setNewColName] = useState("");
  const [expandedId, setExpandedId] = useState<string>(() => roster[0]?.student_id ?? "");
  const allowPending = mode === "bookset";
  const allowCustomCols = mode === "bookset";

  const activeColumns =
    mode === "bag_checking"
      ? [...BAG_CHECK_COLUMNS]
      : mode === "work_discipline"
        ? [...WORK_DISCIPLINE_COLUMNS]
        : columns;

  const setCell = (studentId: string, colId: string, nextVal: CheckValue) => {
    if (!canEdit) return;
    const prev = entries[studentId] ?? {};
    onChangeEntries({
      ...entries,
      [studentId]: {
        ...prev,
        cells: { ...(prev.cells ?? {}), [colId]: nextVal },
      },
    });
  };

  const toggleAbsent = (studentId: string) => {
    if (!canEdit) return;
    const prev = entries[studentId] ?? {};
    onChangeEntries({
      ...entries,
      [studentId]: {
        ...prev,
        absent: !prev.absent,
      },
    });
  };

  const markAllYes = () => {
    if (!canEdit) return;
    const next: Record<string, ChecklistRowData> = { ...entries };
    for (const st of roster) {
      const prev = next[st.student_id] ?? {};
      if (prev.absent) continue;
      const cells: Record<string, CheckValue> = { ...(prev.cells ?? {}) };
      for (const col of activeColumns) {
        cells[col.id] = "yes";
      }
      next[st.student_id] = { ...prev, cells };
    }
    onChangeEntries(next);
  };

  const markColumnAllYes = (colId: string) => {
    if (!canEdit) return;
    const next: Record<string, ChecklistRowData> = { ...entries };
    for (const st of roster) {
      const prev = next[st.student_id] ?? {};
      if (prev.absent) continue;
      next[st.student_id] = {
        ...prev,
        cells: { ...(prev.cells ?? {}), [colId]: "yes" },
      };
    }
    onChangeEntries(next);
  };

  const markStudentAllYes = (studentId: string) => {
    if (!canEdit) return;
    const prev = entries[studentId] ?? {};
    const cells: Record<string, CheckValue> = { ...(prev.cells ?? {}) };
    for (const col of activeColumns) {
      cells[col.id] = "yes";
    }
    onChangeEntries({
      ...entries,
      [studentId]: { ...prev, absent: false, cells },
    });
  };

  const addBookColumn = () => {
    if (!canEdit || !onChangeColumns || !newColName.trim()) return;
    const label = newColName.trim();
    const id = `book_${Date.now()}`;
    onChangeColumns([...activeColumns, { id, label }]);
    setNewColName("");
  };

  const removeBookColumn = (colId: string) => {
    if (!canEdit || !onChangeColumns || activeColumns.length <= 1) return;
    onChangeColumns(activeColumns.filter((c) => c.id !== colId));
  };

  return (
    <div className="space-y-3">
      {canEdit ? (
        <div className="flex flex-col gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/60 p-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={markAllYes}
              className="w-full sm:w-auto !h-10 sm:!h-8"
            >
              <Check className="h-4 w-4 text-emerald-600" />
              Mark Entire Class ✓
            </Button>
            <span className="text-[11px] text-slate-600">
              Tap once to mark everyone ✓, then tap exceptions only.
            </span>
          </div>

          {allowCustomCols ? (
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={newColName}
                onChange={(e) => setNewColName(e.target.value)}
                placeholder="Add book name..."
                className="h-10 sm:h-8 flex-1 sm:w-40 rounded-lg border border-slate-200 bg-white px-2.5 text-base sm:text-xs focus:border-blue-600 focus:outline-none"
              />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="!h-10 sm:!h-8"
                onClick={addBookColumn}
              >
                <Plus className="h-3.5 w-3.5" />
                Add Book
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* MOBILE VIEW: Thumb-Friendly Expandable Student Cards with 2-Col Item Chips */}
      <div className="space-y-2 md:hidden">
        {roster.map((st) => {
          const row = entries[st.student_id] ?? {};
          const isAbsent = Boolean(row.absent);
          const cells = row.cells ?? {};
          const yesCount = activeColumns.filter((c) => cells[c.id] === "yes").length;
          const noCount = activeColumns.filter((c) => cells[c.id] === "no").length;
          const isOpen = expandedId === st.student_id;

          return (
            <div
              key={st.student_id}
              className={`overflow-hidden rounded-xl border bg-white ${
                isAbsent
                  ? "border-slate-200 bg-slate-50 opacity-80"
                  : noCount > 0
                    ? "border-rose-200"
                    : "border-slate-200"
              }`}
            >
              <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => setExpandedId(isOpen ? "" : st.student_id)}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-extrabold text-slate-900">
                      {st.sr_no}. {st.full_name}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                      {isAbsent ? (
                        <Badge tone="neutral">ABSENT</Badge>
                      ) : noCount > 0 ? (
                        <Badge tone="red">
                          {noCount} ✗ Missing • {yesCount}/{activeColumns.length} ✓
                        </Badge>
                      ) : yesCount > 0 ? (
                        <Badge tone="green">
                          {yesCount}/{activeColumns.length} ✓ Complete
                        </Badge>
                      ) : (
                        <span className="text-[11px] text-slate-400">Tap to check items</span>
                      )}
                    </div>
                  </div>
                  {isOpen ? (
                    <ChevronUp className="h-4 w-4 shrink-0 text-slate-400" />
                  ) : (
                    <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                  )}
                </button>

                {canEdit ? (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => markStudentAllYes(st.student_id)}
                      className="h-9 cursor-pointer rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 text-xs font-extrabold text-emerald-800 active:bg-emerald-100"
                    >
                      All ✓
                    </button>
                    <button
                      type="button"
                      onClick={() => toggleAbsent(st.student_id)}
                      className={`h-9 cursor-pointer rounded-lg border px-2.5 text-xs font-extrabold ${
                        isAbsent
                          ? "border-slate-800 bg-slate-800 text-white"
                          : "border-slate-200 bg-slate-50 text-slate-600"
                      }`}
                    >
                      AB
                    </button>
                  </div>
                ) : null}
              </div>

              {isOpen && !isAbsent ? (
                <div className="grid grid-cols-2 gap-1.5 border-t border-slate-100 bg-slate-50/70 p-2.5">
                  {activeColumns.map((col) => (
                    <CheckButton
                      key={col.id}
                      label={col.label}
                      value={cells[col.id] ?? ""}
                      disabled={!canEdit}
                      allowPending={allowPending}
                      onChange={(next) => setCell(st.student_id, col.id, next)}
                    />
                  ))}
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {/* DESKTOP VIEW: Full Table */}
      <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-100/95 text-[11px] font-bold text-slate-700">
              <th className="sticky left-0 z-10 bg-slate-100 px-2.5 py-2.5 w-10">Sr.</th>
              <th className="sticky left-10 z-10 bg-slate-100 px-3 py-2.5 min-w-[165px] border-r border-slate-200">
                Student Name
              </th>
              <th className="px-2 py-2.5 text-center w-20 border-r border-slate-200">Row Action</th>
              {activeColumns.map((col) => (
                <th key={col.id} className="px-2 py-2 text-center min-w-[84px]">
                  <div className="flex flex-col items-center gap-1">
                    <div className="flex items-center gap-1">
                      <span className="leading-tight">{col.label}</span>
                      {canEdit && allowCustomCols && activeColumns.length > 1 ? (
                        <button
                          type="button"
                          onClick={() => removeBookColumn(col.id)}
                          className="cursor-pointer text-slate-400 hover:text-rose-600"
                          title="Remove column"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      ) : null}
                    </div>
                    {canEdit ? (
                      <button
                        type="button"
                        onClick={() => markColumnAllYes(col.id)}
                        className="cursor-pointer rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 border border-emerald-200 hover:bg-emerald-50"
                      >
                        All ✓
                      </button>
                    ) : null}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {roster.map((st) => {
              const row = entries[st.student_id] ?? {};
              const isAbsent = Boolean(row.absent);
              return (
                <tr
                  key={st.student_id}
                  className={isAbsent ? "bg-slate-100/70 opacity-75" : "hover:bg-slate-50/70"}
                >
                  <td className="sticky left-0 z-10 bg-white px-2.5 py-2 font-bold text-slate-500">
                    {st.sr_no}.
                  </td>
                  <td className="sticky left-10 z-10 bg-white px-3 py-2 font-semibold text-slate-900 border-r border-slate-200">
                    {st.full_name}
                    {isAbsent ? (
                      <span className="ml-1.5 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-bold text-slate-700">
                        ABSENT
                      </span>
                    ) : null}
                  </td>
                  <td className="px-2 py-1.5 text-center border-r border-slate-200">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => markStudentAllYes(st.student_id)}
                        className="cursor-pointer rounded border border-emerald-200 bg-emerald-50 px-1.5 py-1 text-[10px] font-bold text-emerald-700 hover:bg-emerald-100 disabled:opacity-50"
                        title="Mark all ✓ for this student"
                      >
                        ✓
                      </button>
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => toggleAbsent(st.student_id)}
                        className={`cursor-pointer rounded border px-1.5 py-1 text-[10px] font-bold disabled:opacity-50 ${
                          isAbsent
                            ? "border-slate-700 bg-slate-800 text-white"
                            : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                        }`}
                        title="Mark Absent"
                      >
                        AB
                      </button>
                    </div>
                  </td>
                  {activeColumns.map((col) => (
                    <td key={col.id} className="px-2 py-1.5 text-center">
                      {isAbsent ? (
                        <span className="text-[11px] font-bold text-slate-400">AB</span>
                      ) : (
                        <CheckButton
                          value={row.cells?.[col.id] ?? ""}
                          disabled={!canEdit}
                          allowPending={allowPending}
                          onChange={(next) => setCell(st.student_id, col.id, next)}
                        />
                      )}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ============================================================================
 * PAGE 3: BOOK & NOTEBOOK CHECKING (Mobile Single-Subject Fast View + Desktop Table)
 * ============================================================================ */
export interface NotebookCheckRowData {
  absent?: boolean;
  cells?: Record<string, { book?: CheckValue; notebook?: CheckValue }>;
}

export function NotebookCheckingSheetEditor({
  roster,
  subjects,
  entries,
  canEdit,
  onChangeSubjects,
  onChangeEntries,
}: {
  roster: RegisterRosterStudent[];
  subjects: string[];
  entries: Record<string, NotebookCheckRowData>;
  canEdit: boolean;
  onChangeSubjects: (next: string[]) => void;
  onChangeEntries: (next: Record<string, NotebookCheckRowData>) => void;
}) {
  const [newSubj, setNewSubj] = useState("");
  const [mobileSubject, setMobileSubject] = useState<string>(() => subjects[0] ?? "");

  const activeMobileSubject = subjects.includes(mobileSubject)
    ? mobileSubject
    : (subjects[0] ?? "");

  const setSubCell = (
    studentId: string,
    subj: string,
    kind: "book" | "notebook",
    val: CheckValue,
  ) => {
    if (!canEdit) return;
    const prev = entries[studentId] ?? {};
    const prevSubj = prev.cells?.[subj] ?? {};
    onChangeEntries({
      ...entries,
      [studentId]: {
        ...prev,
        cells: {
          ...(prev.cells ?? {}),
          [subj]: { ...prevSubj, [kind]: val },
        },
      },
    });
  };

  const toggleAbsent = (studentId: string) => {
    if (!canEdit) return;
    const prev = entries[studentId] ?? {};
    onChangeEntries({
      ...entries,
      [studentId]: { ...prev, absent: !prev.absent },
    });
  };

  const markSubjectAllComplete = (subj: string) => {
    if (!canEdit || !subj) return;
    const next: Record<string, NotebookCheckRowData> = { ...entries };
    for (const st of roster) {
      const prev = next[st.student_id] ?? {};
      if (prev.absent) continue;
      next[st.student_id] = {
        ...prev,
        cells: {
          ...(prev.cells ?? {}),
          [subj]: { book: "yes", notebook: "yes" },
        },
      };
    }
    onChangeEntries(next);
  };

  const markAllComplete = () => {
    if (!canEdit) return;
    const next: Record<string, NotebookCheckRowData> = { ...entries };
    for (const st of roster) {
      const prev = next[st.student_id] ?? {};
      if (prev.absent) continue;
      const cells: Record<string, { book?: CheckValue; notebook?: CheckValue }> = {
        ...(prev.cells ?? {}),
      };
      for (const subj of subjects) {
        cells[subj] = { book: "yes", notebook: "yes" };
      }
      next[st.student_id] = { ...prev, cells };
    }
    onChangeEntries(next);
  };

  const addSubject = () => {
    const clean = newSubj.trim();
    if (!canEdit || !clean || subjects.includes(clean)) return;
    onChangeSubjects([...subjects, clean]);
    setMobileSubject(clean);
    setNewSubj("");
  };

  return (
    <div className="space-y-3">
      {canEdit ? (
        <div className="flex flex-col gap-2 rounded-xl border border-emerald-200/80 bg-emerald-50/60 p-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={markAllComplete}
            className="w-full sm:w-auto !h-10 sm:!h-8"
          >
            <Check className="h-4 w-4 text-emerald-600" />
            Mark All Books &amp; Notebooks ✓
          </Button>
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={newSubj}
              onChange={(e) => setNewSubj(e.target.value)}
              placeholder="Add subject (e.g. Hindi Gr)..."
              className="h-10 sm:h-8 flex-1 sm:w-44 rounded-lg border border-slate-200 bg-white px-2.5 text-base sm:text-xs focus:border-blue-600 focus:outline-none"
            />
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="!h-10 sm:!h-8"
              onClick={addSubject}
            >
              <Plus className="h-3.5 w-3.5" />
              Add
            </Button>
          </div>
        </div>
      ) : null}

      {/* MOBILE VIEW: Tap Subject Pill -> Check Book & Notebook down 1 vertical student list! */}
      <div className="space-y-2.5 md:hidden">
        <div className="rounded-xl border border-slate-200 bg-white p-2.5 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">
              1. Tap Subject to Check:
            </span>
            {canEdit && activeMobileSubject ? (
              <button
                type="button"
                onClick={() => markSubjectAllComplete(activeMobileSubject)}
                className="cursor-pointer rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-xs font-bold text-emerald-800"
              >
                Mark {activeMobileSubject} All ✓
              </button>
            ) : null}
          </div>
          <select
            aria-label="Select Subject"
            value={activeMobileSubject}
            onChange={(e) => setMobileSubject(e.target.value)}
            className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900 focus:border-blue-600 focus:outline-none"
          >
            {subjects.map((subj) => (
              <option key={subj} value={subj}>
                {subj}
              </option>
            ))}
          </select>
        </div>

        {activeMobileSubject ? (
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
            {roster.map((st) => {
              const row = entries[st.student_id] ?? {};
              const isAbsent = Boolean(row.absent);
              const pair = row.cells?.[activeMobileSubject] ?? {};
              return (
                <div
                  key={st.student_id}
                  className={`flex items-center justify-between gap-2 px-3 py-2.5 ${
                    isAbsent ? "bg-slate-50 opacity-75" : ""
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-slate-900">
                      {st.sr_no}. {st.full_name}
                    </p>
                    <p className="text-[11px] text-slate-500">{activeMobileSubject}</p>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {!isAbsent ? (
                      <>
                        <div className="w-20">
                          <CheckButton
                            label="Book"
                            value={pair.book ?? ""}
                            disabled={!canEdit}
                            onChange={(v) =>
                              setSubCell(st.student_id, activeMobileSubject, "book", v)
                            }
                          />
                        </div>
                        <div className="w-20">
                          <CheckButton
                            label="N.B."
                            value={pair.notebook ?? ""}
                            disabled={!canEdit}
                            onChange={(v) =>
                              setSubCell(st.student_id, activeMobileSubject, "notebook", v)
                            }
                          />
                        </div>
                      </>
                    ) : (
                      <Badge tone="neutral">ABSENT</Badge>
                    )}
                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={() => toggleAbsent(st.student_id)}
                      className={`h-[42px] cursor-pointer rounded-xl border px-2.5 text-xs font-extrabold ${
                        isAbsent
                          ? "border-slate-800 bg-slate-800 text-white"
                          : "border-slate-200 bg-slate-50 text-slate-600"
                      }`}
                    >
                      AB
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </div>

      {/* DESKTOP VIEW: Full Table */}
      <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-100 text-[11px] font-bold text-slate-800">
              <th rowSpan={2} className="sticky left-0 z-10 bg-slate-100 px-2.5 py-2 w-10">
                Sr.
              </th>
              <th
                rowSpan={2}
                className="sticky left-10 z-10 bg-slate-100 px-3 py-2 min-w-[165px] border-r border-slate-200"
              >
                Student Name
              </th>
              <th rowSpan={2} className="px-2 py-2 text-center w-14 border-r border-slate-200">
                Absent
              </th>
              {subjects.map((subj) => (
                <th
                  key={subj}
                  colSpan={2}
                  className="border-r border-slate-200 px-2 py-1.5 text-center"
                >
                  <div className="inline-flex items-center gap-1">
                    <span>{subj}</span>
                    {canEdit && subjects.length > 1 ? (
                      <button
                        type="button"
                        onClick={() => onChangeSubjects(subjects.filter((s) => s !== subj))}
                        className="cursor-pointer text-slate-400 hover:text-rose-600"
                        title="Remove subject"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    ) : null}
                  </div>
                </th>
              ))}
            </tr>
            <tr className="border-b border-slate-200 bg-slate-50 text-[10px] font-semibold text-slate-600">
              {subjects.map((subj) => (
                <React.Fragment key={`${subj}-sub`}>
                  <th className="px-1.5 py-1 text-center">Book</th>
                  <th className="border-r border-slate-200 px-1.5 py-1 text-center">N.B.</th>
                </React.Fragment>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {roster.map((st) => {
              const row = entries[st.student_id] ?? {};
              const isAbsent = Boolean(row.absent);
              return (
                <tr
                  key={st.student_id}
                  className={isAbsent ? "bg-slate-100/70 opacity-75" : "hover:bg-slate-50/70"}
                >
                  <td className="sticky left-0 z-10 bg-white px-2.5 py-2 font-bold text-slate-500">
                    {st.sr_no}.
                  </td>
                  <td className="sticky left-10 z-10 bg-white px-3 py-2 font-semibold text-slate-900 border-r border-slate-200">
                    {st.full_name}
                  </td>
                  <td className="px-2 py-1.5 text-center border-r border-slate-200">
                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={() => toggleAbsent(st.student_id)}
                      className={`cursor-pointer rounded border px-2 py-1 text-[10px] font-bold ${
                        isAbsent
                          ? "border-slate-800 bg-slate-800 text-white"
                          : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                      }`}
                    >
                      AB
                    </button>
                  </td>
                  {subjects.map((subj) => (
                    <React.Fragment key={`${st.student_id}-${subj}`}>
                      <td className="px-1.5 py-1.5 text-center">
                        {isAbsent ? (
                          <span className="text-[10px] font-bold text-slate-400">ab</span>
                        ) : (
                          <CheckButton
                            value={row.cells?.[subj]?.book ?? ""}
                            disabled={!canEdit}
                            onChange={(v) => setSubCell(st.student_id, subj, "book", v)}
                          />
                        )}
                      </td>
                      <td className="border-r border-slate-200 px-1.5 py-1.5 text-center">
                        {isAbsent ? (
                          <span className="text-[10px] font-bold text-slate-400">ab</span>
                        ) : (
                          <CheckButton
                            value={row.cells?.[subj]?.notebook ?? ""}
                            disabled={!canEdit}
                            onChange={(v) => setSubCell(st.student_id, subj, "notebook", v)}
                          />
                        )}
                      </td>
                    </React.Fragment>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ============================================================================
 * PAGE 7: LDP PERFORMANCE (Mobile Student Cards / Skill Filter + Desktop Table)
 * ============================================================================ */
export function LdpPerformanceSheetEditor({
  roster,
  entries,
  canEdit,
  onChangeEntries,
}: {
  roster: RegisterRosterStudent[];
  entries: Record<string, { cells?: Record<string, CheckValue> }>;
  canEdit: boolean;
  onChangeEntries: (next: Record<string, { cells?: Record<string, CheckValue> }>) => void;
}) {
  const [expandedId, setExpandedId] = useState<string>(() => roster[0]?.student_id ?? "");
  const [mobileMode, setMobileMode] = useState<"student" | "skill">("student");
  const [selectedSkillId, setSelectedSkillId] = useState<string>(LDP_SKILL_COLUMNS[0].id);

  const scoresByStudent: Record<string, number | null> = {};
  for (const st of roster) {
    const cells = entries[st.student_id]?.cells ?? {};
    let total = 0;
    let anyMarked = false;
    for (const col of LDP_SKILL_COLUMNS) {
      const v = cells[col.id];
      if (v === "yes") {
        total += 1;
        anyMarked = true;
      } else if (v === "half") {
        total += 0.5;
        anyMarked = true;
      } else if (v === "no") {
        anyMarked = true;
      }
    }
    scoresByStudent[st.student_id] = anyMarked ? total : null;
  }
  const ranks = computeTopThreeRanks(scoresByStudent);

  const setSkill = (studentId: string, skillId: string, val: CheckValue) => {
    if (!canEdit) return;
    const prev = entries[studentId] ?? {};
    onChangeEntries({
      ...entries,
      [studentId]: {
        cells: { ...(prev.cells ?? {}), [skillId]: val },
      },
    });
  };

  const markStudentAllYes = (studentId: string) => {
    if (!canEdit) return;
    const cells: Record<string, CheckValue> = {};
    for (const col of LDP_SKILL_COLUMNS) cells[col.id] = "yes";
    onChangeEntries({ ...entries, [studentId]: { cells } });
  };

  const markAllYes = () => {
    if (!canEdit) return;
    const next: Record<string, { cells?: Record<string, CheckValue> }> = {};
    for (const st of roster) {
      const cells: Record<string, CheckValue> = {};
      for (const col of LDP_SKILL_COLUMNS) {
        cells[col.id] = "yes";
      }
      next[st.student_id] = { cells };
    }
    onChangeEntries(next);
  };

  const activeSkillMeta =
    LDP_SKILL_COLUMNS.find((c) => c.id === selectedSkillId) ?? LDP_SKILL_COLUMNS[0];

  // Whole-class totals & averages per skill and overall
  const skillStats: Record<string, { sum: number; cnt: number }> = {};
  for (const col of LDP_SKILL_COLUMNS) skillStats[col.id] = { sum: 0, cnt: 0 };
  let overallSum = 0;
  let overallMarkedCount = 0;
  for (const st of roster) {
    const cells = entries[st.student_id]?.cells ?? {};
    for (const col of LDP_SKILL_COLUMNS) {
      const v = cells[col.id];
      if (v === "yes") {
        skillStats[col.id].sum += 1;
        skillStats[col.id].cnt += 1;
      } else if (v === "half") {
        skillStats[col.id].sum += 0.5;
        skillStats[col.id].cnt += 1;
      } else if (v === "no") {
        skillStats[col.id].cnt += 1;
      }
    }
    const sc = scoresByStudent[st.student_id];
    if (sc !== null) {
      overallSum += sc;
      overallMarkedCount += 1;
    }
  }
  const classAvgScore = overallMarkedCount > 0 ? overallSum / overallMarkedCount : null;
  const classAvgPct =
    classAvgScore !== null && LDP_SKILL_COLUMNS.length > 0
      ? (classAvgScore / LDP_SKILL_COLUMNS.length) * 100
      : null;

  return (
    <div className="space-y-3">
      {/* Whole-Class Average Summary (Mobile & Desktop) */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-extrabold text-indigo-950">Whole Class Average:</span>
          <Badge tone={classAvgScore !== null ? "blue" : "neutral"}>
            {classAvgScore !== null
              ? `${classAvgScore.toFixed(1)} / ${LDP_SKILL_COLUMNS.length} (${classAvgPct?.toFixed(1)}%)`
              : "No entries yet"}
          </Badge>
        </div>
        <span className="font-semibold text-indigo-900">
          {overallMarkedCount} / {roster.length} students marked
        </span>
      </div>

      {canEdit ? (
        <div className="flex flex-col gap-2 rounded-xl border border-blue-200/80 bg-blue-50/50 p-3 text-xs sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-blue-950">Tap Legend:</span>
            <span className="rounded border border-emerald-400 bg-emerald-50 px-2 py-0.5 font-bold text-emerald-700">
              ✓ = 1
            </span>
            <span className="rounded border border-blue-400 bg-blue-50 px-2 py-0.5 font-bold text-blue-800">
              ½ = 0.5
            </span>
            <span className="rounded border border-rose-300 bg-rose-50 px-2 py-0.5 font-bold text-rose-700">
              ✗ = 0
            </span>
          </div>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={markAllYes}
            className="w-full sm:w-auto !h-10 sm:!h-8"
          >
            <Check className="h-3.5 w-3.5 text-emerald-600" />
            Mark Entire Class ✓
          </Button>
        </div>
      ) : null}

      {/* MOBILE VIEW: Fill by Student OR Fill by Skill */}
      <div className="space-y-2.5 md:hidden">
        <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-slate-200 bg-white p-1.5">
          <button
            type="button"
            onClick={() => setMobileMode("student")}
            className={`h-9 cursor-pointer rounded-lg text-xs font-bold ${
              mobileMode === "student"
                ? "bg-blue-600 text-white"
                : "bg-slate-50 text-slate-700"
            }`}
          >
            Fill by Student
          </button>
          <button
            type="button"
            onClick={() => setMobileMode("skill")}
            className={`h-9 cursor-pointer rounded-lg text-xs font-bold ${
              mobileMode === "skill"
                ? "bg-blue-600 text-white"
                : "bg-slate-50 text-slate-700"
            }`}
          >
            Fill by Skill (Fast)
          </button>
        </div>

        {mobileMode === "skill" ? (
          <div className="space-y-2.5">
            <select
              aria-label="Select LDP Skill"
              value={selectedSkillId}
              onChange={(e) => setSelectedSkillId(e.target.value)}
              className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-base font-bold text-slate-900"
            >
              {LDP_SKILL_COLUMNS.map((sk, idx) => (
                <option key={sk.id} value={sk.id}>
                  Skill {idx + 1}: {sk.label}
                </option>
              ))}
            </select>

            <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
              {roster.map((st) => {
                const cur = entries[st.student_id]?.cells?.[activeSkillMeta.id] ?? "";
                return (
                  <div
                    key={st.student_id}
                    className="flex items-center justify-between gap-2 px-3 py-2.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-slate-900">
                        {st.sr_no}. {st.full_name}
                      </p>
                      <p className="text-[11px] text-slate-500">{activeSkillMeta.label}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {(
                        [
                          ["yes", "✓ 1", "border-emerald-500 bg-emerald-50 text-emerald-800"],
                          ["half", "½", "border-blue-500 bg-blue-50 text-blue-800"],
                          ["no", "✗ 0", "border-rose-400 bg-rose-50 text-rose-700"],
                        ] as const
                      ).map(([val, txt, activeCls]) => (
                        <button
                          key={val}
                          type="button"
                          disabled={!canEdit}
                          onClick={() =>
                            setSkill(st.student_id, activeSkillMeta.id, cur === val ? "" : val)
                          }
                          className={`h-10 min-w-[46px] cursor-pointer rounded-lg border px-2 text-xs font-extrabold ${
                            cur === val
                              ? activeCls
                              : "border-slate-200 bg-slate-50 text-slate-500"
                          }`}
                        >
                          {txt}
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {roster.map((st) => {
              const cells = entries[st.student_id]?.cells ?? {};
              const score = scoresByStudent[st.student_id];
              const rank = ranks[st.student_id];
              const isOpen = expandedId === st.student_id;
              return (
                <div
                  key={st.student_id}
                  className="overflow-hidden rounded-xl border border-slate-200 bg-white"
                >
                  <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                    <button
                      type="button"
                      onClick={() => setExpandedId(isOpen ? "" : st.student_id)}
                      className="flex min-w-0 flex-1 cursor-pointer items-center justify-between gap-2 text-left"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-extrabold text-slate-900">
                          {st.sr_no}. {st.full_name}
                        </p>
                        <div className="mt-0.5 flex items-center gap-1.5">
                          <Badge tone={score !== null ? "blue" : "neutral"}>
                            Score: {score !== null ? score : 0} / {LDP_SKILL_COLUMNS.length}
                          </Badge>
                          {rank ? <RankBadge rank={rank} /> : null}
                        </div>
                      </div>
                      {isOpen ? (
                        <ChevronUp className="h-4 w-4 shrink-0 text-slate-400" />
                      ) : (
                        <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
                      )}
                    </button>
                    {canEdit ? (
                      <button
                        type="button"
                        onClick={() => markStudentAllYes(st.student_id)}
                        className="h-9 shrink-0 cursor-pointer rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 text-xs font-extrabold text-emerald-800"
                      >
                        All ✓
                      </button>
                    ) : null}
                  </div>

                  {isOpen ? (
                    <div className="grid grid-cols-2 gap-1.5 border-t border-slate-100 bg-slate-50/70 p-2.5">
                      {LDP_SKILL_COLUMNS.map((col) => (
                        <CheckButton
                          key={col.id}
                          label={col.label}
                          value={cells[col.id] ?? ""}
                          disabled={!canEdit}
                          allowHalf={true}
                          onChange={(v) => setSkill(st.student_id, col.id, v)}
                        />
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* DESKTOP VIEW: Full 19-Column Table */}
      <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-100 text-[11px] font-bold text-slate-700">
              <th className="sticky left-0 z-10 bg-slate-100 px-2.5 py-2.5 w-10">Sr.</th>
              <th className="sticky left-10 z-10 bg-slate-100 px-3 py-2.5 min-w-[160px] border-r border-slate-200">
                Student Name
              </th>
              {LDP_SKILL_COLUMNS.map((col) => (
                <th key={col.id} className="px-1.5 py-2 text-center min-w-[74px] leading-tight">
                  {col.label}
                </th>
              ))}
              <th className="border-l border-slate-200 bg-slate-200/60 px-2.5 py-2 text-center min-w-[68px]">
                Total ({LDP_SKILL_COLUMNS.length})
              </th>
              <th className="bg-amber-50 px-2.5 py-2 text-center min-w-[64px]">Rank</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {roster.map((st) => {
              const cells = entries[st.student_id]?.cells ?? {};
              const score = scoresByStudent[st.student_id];
              return (
                <tr key={st.student_id} className="hover:bg-slate-50/70">
                  <td className="sticky left-0 z-10 bg-white px-2.5 py-2 font-bold text-slate-500">
                    {st.sr_no}.
                  </td>
                  <td className="sticky left-10 z-10 bg-white px-3 py-2 font-semibold text-slate-900 border-r border-slate-200">
                    {st.full_name}
                  </td>
                  {LDP_SKILL_COLUMNS.map((col) => (
                    <td key={col.id} className="px-1.5 py-1.5 text-center">
                      <CheckButton
                        value={cells[col.id] ?? ""}
                        disabled={!canEdit}
                        allowHalf={true}
                        onChange={(v) => setSkill(st.student_id, col.id, v)}
                      />
                    </td>
                  ))}
                  <td className="border-l border-slate-200 bg-slate-50 px-2.5 py-2 text-center font-extrabold text-slate-900">
                    {score !== null ? score : "—"}
                  </td>
                  <td className="bg-amber-50/40 px-2.5 py-2 text-center">
                    <RankBadge rank={ranks[st.student_id] ?? null} />
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-slate-300 bg-slate-100 text-[11px] font-bold text-slate-900">
              <td
                colSpan={2}
                className="sticky left-0 z-10 border-r border-slate-200 bg-slate-100 px-3 py-2 text-right uppercase tracking-wide text-slate-700"
              >
                Class Total
              </td>
              {LDP_SKILL_COLUMNS.map((col) => {
                const s = skillStats[col.id];
                return (
                  <td key={`${col.id}-tot`} className="px-1.5 py-1.5 text-center tabular-nums">
                    {s.cnt > 0 ? Number(s.sum.toFixed(1)) : "—"}
                  </td>
                );
              })}
              <td className="border-l border-slate-200 bg-slate-200/70 px-2.5 py-1.5 text-center font-extrabold tabular-nums">
                {overallMarkedCount > 0 ? Number(overallSum.toFixed(1)) : "—"}
              </td>
              <td className="bg-amber-50/40 px-2.5 py-1.5 text-center text-slate-400">—</td>
            </tr>
            <tr className="border-t border-slate-200 bg-blue-50/70 text-[11px] font-bold text-blue-950">
              <td
                colSpan={2}
                className="sticky left-0 z-10 border-r border-slate-200 bg-blue-50 px-3 py-2 text-right uppercase tracking-wide text-blue-900"
              >
                Class Average
              </td>
              {LDP_SKILL_COLUMNS.map((col) => {
                const s = skillStats[col.id];
                return (
                  <td key={`${col.id}-avg`} className="px-1.5 py-1.5 text-center tabular-nums">
                    {s.cnt > 0 ? `${Math.round((s.sum / s.cnt) * 100)}%` : "—"}
                  </td>
                );
              })}
              <td className="border-l border-slate-200 bg-blue-100 px-2.5 py-1.5 text-center font-extrabold text-blue-900 tabular-nums">
                {classAvgScore !== null ? `${classAvgScore.toFixed(1)}/${LDP_SKILL_COLUMNS.length}` : "—"}
              </td>
              <td className="bg-blue-100/70 px-2.5 py-1.5 text-center font-extrabold text-blue-900 tabular-nums">
                {classAvgPct !== null ? `${classAvgPct.toFixed(1)}%` : "—"}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}

/* ============================================================================
 * PAGES 5, 8, 10: MARKS SHEETS (Mobile Subject-Pill Numeric Keypad + Desktop Table)
 * ============================================================================ */
export interface MarksColumnDef {
  id: string;
  label: string;
  date?: string;
  max_marks: number;
}

export function MarksAssessmentSheetEditor({
  showDatePerColumn,
  lockMaxMarks,
  fixedMaxMarks,
  roster,
  columns,
  entries,
  canEdit,
  onChangeColumns,
  onChangeEntries,
}: {
  showDatePerColumn?: boolean;
  lockMaxMarks?: boolean;
  fixedMaxMarks?: number;
  roster: RegisterRosterStudent[];
  columns: MarksColumnDef[];
  entries: Record<string, { marks?: Record<string, string> }>;
  canEdit: boolean;
  onChangeColumns: (next: MarksColumnDef[]) => void;
  onChangeEntries: (next: Record<string, { marks?: Record<string, string> }>) => void;
}) {
  const [newLabel, setNewLabel] = useState("");
  const [newDate, setNewDate] = useState("");
  const [newMax, setNewMax] = useState(String(fixedMaxMarks ?? 20));
  const [mobileColId, setMobileColId] = useState<string>(() => columns[0]?.id ?? "all");
  const [markWarning, setMarkWarning] = useState<string | null>(null);

  const activeMobileCol =
    mobileColId === "all"
      ? null
      : (columns.find((c) => c.id === mobileColId) ?? columns[0] ?? null);

  const setMark = (studentId: string, colId: string, val: string) => {
    if (!canEdit) return;
    const col = columns.find((c) => c.id === colId);
    const maxAllowed = lockMaxMarks && fixedMaxMarks ? fixedMaxMarks : Number(col?.max_marks) || 0;
    const trimmed = val.trim();
    if (trimmed && trimmed.toUpperCase() !== "AB") {
      const isPartialAb = "AB".startsWith(trimmed.toUpperCase());
      if (!isPartialAb) {
        const num = Number(trimmed);
        if (Number.isNaN(num) || num < 0) {
          setMarkWarning("Please enter a valid non-negative number or AB.");
          return;
        }
        if (maxAllowed > 0 && num > maxAllowed) {
          setMarkWarning(
            `Marks cannot exceed Max ${maxAllowed} for ${col?.label ?? "this subject"}.`,
          );
          return;
        }
      }
    }
    setMarkWarning(null);
    const prev = entries[studentId]?.marks ?? {};
    onChangeEntries({
      ...entries,
      [studentId]: {
        marks: { ...prev, [colId]: val },
      },
    });
  };

  const updateColMeta = (colId: string, patch: Partial<MarksColumnDef>) => {
    if (!canEdit) return;
    onChangeColumns(columns.map((c) => (c.id === colId ? { ...c, ...patch } : c)));
  };

  const addColumn = () => {
    if (!canEdit || !newLabel.trim()) return;
    const parsedMax = lockMaxMarks && fixedMaxMarks
      ? fixedMaxMarks
      : Number(newMax) > 0
        ? Number(newMax)
        : 20;
    const id = `col_${Date.now()}`;
    onChangeColumns([
      ...columns,
      {
        id,
        label: newLabel.trim(),
        date: newDate.trim(),
        max_marks: parsedMax,
      },
    ]);
    setMobileColId(id);
    setNewLabel("");
    setNewDate("");
  };

  const maxTotal = columns.reduce((acc, c) => acc + (Number(c.max_marks) || 0), 0);

  return (
    <div className="space-y-3">
      {markWarning ? (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700"
        >
          {markWarning}
        </div>
      ) : null}
      {canEdit ? (
        <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <span className="font-medium text-slate-600">
            Enter marks (e.g. <strong>18.5</strong>) or tap <strong>AB</strong> if Absent.
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {showDatePerColumn ? (
              <input
                type="text"
                value={newDate}
                onChange={(e) => setNewDate(e.target.value)}
                placeholder="Date (21-10)"
                className="h-10 sm:h-8 w-28 rounded-lg border border-slate-200 bg-white px-2.5 text-base sm:text-xs"
              />
            ) : null}
            <input
              type="text"
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="New Subject..."
              className="h-10 sm:h-8 flex-1 sm:w-36 rounded-lg border border-slate-200 bg-white px-2.5 text-base sm:text-xs"
            />
            <input
              type="number"
              inputMode="numeric"
              disabled={lockMaxMarks}
              value={lockMaxMarks && fixedMaxMarks ? fixedMaxMarks : newMax}
              onChange={(e) => setNewMax(e.target.value)}
              placeholder="Max"
              className="h-10 sm:h-8 w-20 rounded-lg border border-slate-200 bg-white px-2 text-base sm:text-xs disabled:bg-slate-100 disabled:text-slate-600"
            />
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="!h-10 sm:!h-8"
              onClick={addColumn}
            >
              <Plus className="h-3.5 w-3.5" />
              Add
            </Button>
          </div>
        </div>
      ) : null}

      {/* MOBILE VIEW: Tap Subject Pill -> Enter Marks Down 1 Fast Vertical List with Number Keypad */}
      <div className="space-y-2.5 md:hidden">
        <div className="rounded-xl border border-slate-200 bg-white p-2.5 space-y-2">
          <span className="block text-[11px] font-bold uppercase tracking-wide text-slate-500">
            Tap Subject to Enter Marks:
          </span>
          <select
            aria-label="Select Subject"
            value={mobileColId}
            onChange={(e) => setMobileColId(e.target.value)}
            className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900 focus:border-blue-600 focus:outline-none"
          >
            {columns.map((col) => (
              <option key={col.id} value={col.id}>
                {col.label} (Max {col.max_marks})
              </option>
            ))}
            <option value="all">All Totals</option>
          </select>

          {activeMobileCol && canEdit ? (
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-2 text-xs">
              <span className="font-semibold text-slate-600">
                Max Marks for {activeMobileCol.label}:
              </span>
              <input
                type="number"
                inputMode="numeric"
                disabled={lockMaxMarks}
                value={lockMaxMarks && fixedMaxMarks ? fixedMaxMarks : activeMobileCol.max_marks}
                onChange={(e) =>
                  updateColMeta(activeMobileCol.id, { max_marks: Number(e.target.value) || 0 })
                }
                className="h-9 w-20 rounded-lg border border-slate-200 px-2 text-center text-base font-bold disabled:bg-slate-100 disabled:text-slate-600"
              />
              {showDatePerColumn ? (
                <input
                  type="text"
                  value={activeMobileCol.date ?? ""}
                  placeholder="Date (e.g. 21-10)"
                  onChange={(e) => updateColMeta(activeMobileCol.id, { date: e.target.value })}
                  className="h-9 w-28 rounded-lg border border-slate-200 px-2 text-base"
                />
              ) : null}
            </div>
          ) : null}
        </div>

        {activeMobileCol ? (
          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
            {roster.map((st) => {
              const val = entries[st.student_id]?.marks?.[activeMobileCol.id] ?? "";
              const isAb = val.trim().toUpperCase() === "AB";
              const numVal = Number(val.trim());
              const isOverMax =
                !isAb &&
                val.trim() !== "" &&
                !Number.isNaN(numVal) &&
                activeMobileCol.max_marks > 0 &&
                numVal > activeMobileCol.max_marks;
              return (
                <div
                  key={st.student_id}
                  className="flex items-center justify-between gap-2 px-3 py-2.5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-slate-900">
                      {st.sr_no}. {st.full_name}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Out of {activeMobileCol.max_marks}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <input
                      type="text"
                      inputMode="decimal"
                      disabled={!canEdit}
                      value={val}
                      placeholder="Marks"
                      onChange={(e) => setMark(st.student_id, activeMobileCol.id, e.target.value)}
                      className={`h-10 w-24 rounded-xl border px-2.5 text-center text-base font-bold focus:border-blue-600 focus:outline-none ${
                        isAb || isOverMax
                          ? "border-rose-400 bg-rose-50 text-rose-700"
                          : "border-slate-300 bg-white text-slate-900"
                      }`}
                    />
                    {canEdit ? (
                      <button
                        type="button"
                        onClick={() =>
                          setMark(st.student_id, activeMobileCol.id, isAb ? "" : "AB")
                        }
                        className={`h-10 cursor-pointer rounded-xl border px-3 text-xs font-extrabold ${
                          isAb
                            ? "border-rose-600 bg-rose-600 text-white"
                            : "border-slate-200 bg-slate-50 text-slate-600"
                        }`}
                      >
                        AB
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          /* All Subjects Summary Cards on Mobile */
          <div className="space-y-2">
            {roster.map((st) => {
              const marks = entries[st.student_id]?.marks ?? {};
              let sum = 0;
              let hasNum = false;
              for (const col of columns) {
                const raw = (marks[col.id] ?? "").trim();
                const n = Number(raw);
                if (raw && raw.toUpperCase() !== "AB" && !Number.isNaN(n)) {
                  sum += n;
                  hasNum = true;
                }
              }
              const pct = hasNum && maxTotal > 0 ? ((sum / maxTotal) * 100).toFixed(1) : null;
              return (
                <div
                  key={st.student_id}
                  className="rounded-xl border border-slate-200 bg-white p-3 space-y-2"
                >
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-extrabold text-slate-900">
                      {st.sr_no}. {st.full_name}
                    </p>
                    <Badge tone={hasNum ? "green" : "neutral"}>
                      {hasNum ? `${Number(sum.toFixed(2))}/${maxTotal} (${pct}%)` : "No marks"}
                    </Badge>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {columns.map((col) => (
                      <div key={col.id} className="space-y-0.5">
                        <label className="block text-[11px] font-semibold text-slate-500">
                          {col.label} ({col.max_marks})
                        </label>
                        <input
                          type="text"
                          inputMode="decimal"
                          disabled={!canEdit}
                          value={marks[col.id] ?? ""}
                          placeholder="—"
                          onChange={(e) => setMark(st.student_id, col.id, e.target.value)}
                          className="h-9 w-full rounded-lg border border-slate-200 px-2.5 text-base font-bold"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* DESKTOP VIEW: Full Table */}
      <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-100 text-[11px] font-bold text-slate-700">
              <th className="sticky left-0 z-10 bg-slate-100 px-2.5 py-2.5 w-10">Sr.</th>
              <th className="sticky left-10 z-10 bg-slate-100 px-3 py-2.5 min-w-[165px] border-r border-slate-200">
                Student Name
              </th>
              {columns.map((col) => (
                <th key={col.id} className="px-2 py-2 text-center min-w-[105px]">
                  <div className="space-y-1">
                    <div className="flex items-center justify-center gap-1">
                      <span>{col.label}</span>
                      {canEdit && columns.length > 1 ? (
                        <button
                          type="button"
                          onClick={() => onChangeColumns(columns.filter((c) => c.id !== col.id))}
                          className="cursor-pointer text-slate-400 hover:text-rose-600"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      ) : null}
                    </div>
                    {showDatePerColumn ? (
                      <input
                        type="text"
                        disabled={!canEdit}
                        value={col.date ?? ""}
                        placeholder="Date"
                        onChange={(e) => updateColMeta(col.id, { date: e.target.value })}
                        className="h-6 w-20 rounded border border-slate-200 bg-white px-1.5 text-center text-[10px] font-normal"
                      />
                    ) : null}
                    <div className="flex items-center justify-center gap-1 text-[10px] font-normal text-slate-500">
                      <span>Max:</span>
                      <input
                        type="number"
                        disabled={!canEdit || lockMaxMarks}
                        value={lockMaxMarks && fixedMaxMarks ? fixedMaxMarks : col.max_marks}
                        onChange={(e) =>
                          updateColMeta(col.id, { max_marks: Number(e.target.value) || 0 })
                        }
                        className="h-6 w-14 rounded border border-slate-200 bg-white px-1 text-center text-[10px] font-semibold text-slate-700 disabled:bg-slate-100 disabled:text-slate-600"
                      />
                    </div>
                  </div>
                </th>
              ))}
              <th className="border-l border-slate-200 bg-slate-200/60 px-2.5 py-2 text-center min-w-[80px]">
                Total ({maxTotal})
              </th>
              <th className="bg-blue-50/70 px-2.5 py-2 text-center min-w-[70px]">%</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {roster.map((st) => {
              const marks = entries[st.student_id]?.marks ?? {};
              let sum = 0;
              let hasNumeric = false;
              for (const col of columns) {
                const raw = String(marks[col.id] ?? "").trim();
                if (!raw || raw.toUpperCase() === "AB") continue;
                const n = Number(raw);
                if (!Number.isNaN(n)) {
                  sum += n;
                  hasNumeric = true;
                }
              }
              const pct = hasNumeric && maxTotal > 0 ? ((sum / maxTotal) * 100).toFixed(1) : null;

              return (
                <tr key={st.student_id} className="hover:bg-slate-50/70">
                  <td className="sticky left-0 z-10 bg-white px-2.5 py-2 font-bold text-slate-500">
                    {st.sr_no}.
                  </td>
                  <td className="sticky left-10 z-10 bg-white px-3 py-2 font-semibold text-slate-900 border-r border-slate-200">
                    {st.full_name}
                  </td>
                  {columns.map((col) => {
                    const val = marks[col.id] ?? "";
                    const isAb = val.trim().toUpperCase() === "AB";
                    const numVal = Number(val.trim());
                    const isOverMax =
                      !isAb &&
                      val.trim() !== "" &&
                      !Number.isNaN(numVal) &&
                      col.max_marks > 0 &&
                      numVal > col.max_marks;
                    return (
                      <td key={col.id} className="px-2 py-1.5 text-center">
                        <input
                          type="text"
                          disabled={!canEdit}
                          value={val}
                          placeholder="—"
                          title={
                            isOverMax
                              ? `Exceeds max marks (${col.max_marks})`
                              : `Max ${col.max_marks}`
                          }
                          onChange={(e) => setMark(st.student_id, col.id, e.target.value)}
                          className={`h-8 w-20 rounded-md border px-2 text-center text-xs font-semibold focus:border-blue-600 focus:outline-none disabled:bg-slate-50 ${
                            isAb || isOverMax
                              ? "border-rose-400 bg-rose-50 text-rose-700"
                              : "border-slate-200 bg-white text-slate-900"
                          }`}
                        />
                      </td>
                    );
                  })}
                  <td className="border-l border-slate-200 bg-slate-50 px-2.5 py-2 text-center font-extrabold text-slate-900">
                    {hasNumeric ? Number(sum.toFixed(2)) : "—"}
                  </td>
                  <td className="bg-blue-50/30 px-2.5 py-2 text-center font-bold text-blue-800">
                    {pct ? `${pct}%` : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
          {(() => {
            const colSums: Record<string, number> = {};
            const colCounts: Record<string, number> = {};
            let grandTotalSum = 0;
            let grandTotalCount = 0;
            let pctSum = 0;
            let pctCount = 0;

            for (const col of columns) {
              colSums[col.id] = 0;
              colCounts[col.id] = 0;
            }
            for (const st of roster) {
              const marks = entries[st.student_id]?.marks ?? {};
              let stSum = 0;
              let stHasNumeric = false;
              for (const col of columns) {
                const raw = String(marks[col.id] ?? "").trim();
                if (!raw || raw.toUpperCase() === "AB") continue;
                const n = Number(raw);
                if (!Number.isNaN(n)) {
                  colSums[col.id] += n;
                  colCounts[col.id] += 1;
                  stSum += n;
                  stHasNumeric = true;
                }
              }
              if (stHasNumeric) {
                grandTotalSum += stSum;
                grandTotalCount += 1;
                if (maxTotal > 0) {
                  pctSum += (stSum / maxTotal) * 100;
                  pctCount += 1;
                }
              }
            }

            return (
              <tfoot>
                <tr className="border-t-2 border-slate-300 bg-slate-100 text-[11px] font-bold text-slate-900">
                  <td
                    colSpan={2}
                    className="sticky left-0 z-10 border-r border-slate-200 bg-slate-100 px-3 py-2 text-right uppercase tracking-wide text-slate-700"
                  >
                    Class Total
                  </td>
                  {columns.map((col) => (
                    <td key={`${col.id}-tot`} className="px-2 py-2 text-center tabular-nums">
                      {colCounts[col.id] > 0 ? Number(colSums[col.id].toFixed(2)) : "—"}
                    </td>
                  ))}
                  <td className="border-l border-slate-200 bg-slate-200/70 px-2.5 py-2 text-center font-extrabold tabular-nums">
                    {grandTotalCount > 0 ? Number(grandTotalSum.toFixed(2)) : "—"}
                  </td>
                  <td className="bg-blue-50/70 px-2.5 py-2 text-center text-slate-400">—</td>
                </tr>
                <tr className="border-t border-slate-200 bg-blue-50/60 text-[11px] font-bold text-blue-950">
                  <td
                    colSpan={2}
                    className="sticky left-0 z-10 border-r border-slate-200 bg-blue-50 px-3 py-2 text-right uppercase tracking-wide text-blue-900"
                  >
                    Class Average
                  </td>
                  {columns.map((col) => (
                    <td key={`${col.id}-avg`} className="px-2 py-2 text-center tabular-nums">
                      {colCounts[col.id] > 0 ? (
                        <span>
                          {(colSums[col.id] / colCounts[col.id]).toFixed(1)}
                          <span className="ml-1 text-[10px] font-normal text-slate-500">
                            (n={colCounts[col.id]})
                          </span>
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                  ))}
                  <td className="border-l border-slate-200 bg-blue-100/70 px-2.5 py-2 text-center font-extrabold tabular-nums">
                    {grandTotalCount > 0 ? (grandTotalSum / grandTotalCount).toFixed(1) : "—"}
                  </td>
                  <td className="bg-blue-100 px-2.5 py-2 text-center font-extrabold text-blue-900 tabular-nums">
                    {pctCount > 0 ? `${(pctSum / pctCount).toFixed(1)}%` : "—"}
                  </td>
                </tr>
              </tfoot>
            );
          })()}
        </table>
      </div>
    </div>
  );
}

/* ============================================================================
 * PAGE 6: EXAM RESULTS (Unit Test Mode + SA Term 80+20 Mode + Mobile Subject Pills)
 * ============================================================================ */
export function ExamResultsSheetEditor({
  roster,
  columns,
  entries,
  meta,
  erpSnapshots,
  canEdit,
  onChangeColumns,
  onChangeEntries,
  onChangeMeta,
}: {
  roster: RegisterRosterStudent[];
  columns: MarksColumnDef[];
  entries: Record<
    string,
    {
      marks?: Record<string, string>;
      sa_marks?: Record<string, { written?: string; oral?: string }>;
      extra?: Record<string, string>;
    }
  >;
  meta: Record<string, unknown>;
  erpSnapshots: ErpExamSnapshot[];
  canEdit: boolean;
  onChangeColumns: (next: MarksColumnDef[]) => void;
  onChangeEntries: (
    next: Record<
      string,
      {
        marks?: Record<string, string>;
        sa_marks?: Record<string, { written?: string; oral?: string }>;
        extra?: Record<string, string>;
      }
    >,
  ) => void;
  onChangeMeta: (next: Record<string, unknown>) => void;
}) {
  const layout = (meta.exam_layout as "unit_test" | "sa_term") || "unit_test";
  const [mobileSaTab, setMobileSaTab] = useState<string>(() => columns[0]?.id ?? "extra");
  const [newSaSubject, setNewSaSubject] = useState("");

  const addSaSubject = () => {
    const label = newSaSubject.trim();
    if (!canEdit || !label) return;
    if (columns.some((c) => c.label.trim().toLowerCase() === label.toLowerCase())) {
      setNewSaSubject("");
      return;
    }
    const id = `subj_${Date.now()}`;
    onChangeColumns([...columns, { id, label, date: "", max_marks: 100 }]);
    setMobileSaTab(id);
    setNewSaSubject("");
  };

  const applyErpSnapshot = (snap: ErpExamSnapshot) => {
    if (!canEdit) return;
    onChangeMeta({ ...meta, exam_layout: "unit_test", imported_from: snap.title });
    onChangeColumns(
      snap.subjects.map((s) => ({
        id: s.id,
        label: s.label,
        date: s.date,
        max_marks: s.max_marks,
      })),
    );
    const nextEntries: typeof entries = { ...entries };
    for (const st of roster) {
      const m = snap.student_marks[st.student_id] ?? {};
      nextEntries[st.student_id] = {
        ...(nextEntries[st.student_id] ?? {}),
        marks: { ...m },
      };
    }
    onChangeEntries(nextEntries);
  };

  const totalsByStudent: Record<string, number | null> = {};
  const maxPossible =
    layout === "unit_test"
      ? columns.reduce((acc, c) => acc + (Number(c.max_marks) || 0), 0)
      : columns.length * 100;

  for (const st of roster) {
    const row = entries[st.student_id] ?? {};
    let sum = 0;
    let hasAny = false;
    if (layout === "unit_test") {
      for (const col of columns) {
        const raw = (row.marks?.[col.id] ?? "").trim();
        if (!raw || raw.toUpperCase() === "AB") continue;
        const n = Number(raw);
        if (!Number.isNaN(n)) {
          sum += n;
          hasAny = true;
        }
      }
    } else {
      for (const col of columns) {
        const wRaw = (row.sa_marks?.[col.id]?.written ?? "").trim();
        const oRaw = (row.sa_marks?.[col.id]?.oral ?? "").trim();
        const w = Number(wRaw);
        const o = Number(oRaw);
        if (wRaw && wRaw.toUpperCase() !== "AB" && !Number.isNaN(w)) {
          sum += w;
          hasAny = true;
        }
        if (oRaw && oRaw.toUpperCase() !== "AB" && !Number.isNaN(o)) {
          sum += o;
          hasAny = true;
        }
      }
    }
    totalsByStudent[st.student_id] = hasAny ? Number(sum.toFixed(2)) : null;
  }

  const ranks = computeTopThreeRanks(totalsByStudent);

  const setSaPart = (
    studentId: string,
    colId: string,
    part: "written" | "oral",
    val: string,
  ) => {
    if (!canEdit) return;
    const trimmed = val.trim();
    const maxAllowed = part === "written" ? 80 : 20;
    if (trimmed && trimmed.toUpperCase() !== "AB") {
      const isPartialAb = "AB".startsWith(trimmed.toUpperCase());
      if (!isPartialAb) {
        const num = Number(trimmed);
        if (Number.isNaN(num) || num < 0 || num > maxAllowed) {
          return;
        }
      }
    }
    const prev = entries[studentId] ?? {};
    const prevCol = prev.sa_marks?.[colId] ?? {};
    onChangeEntries({
      ...entries,
      [studentId]: {
        ...prev,
        sa_marks: {
          ...(prev.sa_marks ?? {}),
          [colId]: { ...prevCol, [part]: val },
        },
      },
    });
  };

  const setExtra = (studentId: string, key: string, val: string) => {
    if (!canEdit) return;
    if (key === "foundation") {
      const trimmed = val.trim();
      if (trimmed && trimmed.toUpperCase() !== "AB") {
        const isPartialAb = "AB".startsWith(trimmed.toUpperCase());
        if (!isPartialAb) {
          const num = Number(trimmed);
          if (Number.isNaN(num) || num < 0 || num > 100) {
            return;
          }
        }
      }
    }
    const prev = entries[studentId] ?? {};
    onChangeEntries({
      ...entries,
      [studentId]: {
        ...prev,
        extra: { ...(prev.extra ?? {}), [key]: val },
      },
    });
  };

  const activeSaSubject =
    mobileSaTab === "extra"
      ? null
      : (columns.find((c) => c.id === mobileSaTab) ?? columns[0] ?? null);

  return (
    <div className="space-y-3">
      {/* Layout Switcher + ERP Auto-Fill Banner */}
      <div className="flex flex-col gap-2.5 rounded-xl border border-blue-200/80 bg-blue-50/50 p-3 text-xs sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap sm:items-center sm:gap-2">
          <button
            type="button"
            disabled={!canEdit}
            onClick={() => onChangeMeta({ ...meta, exam_layout: "unit_test" })}
            className={`min-h-[38px] cursor-pointer rounded-lg border px-3 py-1.5 font-bold ${
              layout === "unit_test"
                ? "border-blue-600 bg-blue-600 text-white"
                : "border-slate-200 bg-white text-slate-700"
            }`}
          >
            Unit Test Format
          </button>
          <button
            type="button"
            disabled={!canEdit}
            onClick={() => onChangeMeta({ ...meta, exam_layout: "sa_term" })}
            className={`min-h-[38px] cursor-pointer rounded-lg border px-3 py-1.5 font-bold ${
              layout === "sa_term"
                ? "border-blue-600 bg-blue-600 text-white"
                : "border-slate-200 bg-white text-slate-700"
            }`}
          >
            Term / SA (80+20)
          </button>
        </div>

        {canEdit && layout === "sa_term" ? (
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={newSaSubject}
              onChange={(e) => setNewSaSubject(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addSaSubject();
                }
              }}
              placeholder="Add subject (e.g. English)..."
              className="h-9 w-48 rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
            />
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="!h-9"
              onClick={addSaSubject}
            >
              <Plus className="h-3.5 w-3.5" />
              Add Subject
            </Button>
          </div>
        ) : null}

        {canEdit && erpSnapshots.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="inline-flex items-center gap-1 font-bold text-blue-900">
              <Sparkles className="h-3.5 w-3.5 text-blue-600" />
              ERP Auto-Fill:
            </span>
            {erpSnapshots.map((snap) => (
              <Button
                key={snap.snapshot_key}
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => applyErpSnapshot(snap)}
              >
                Load {snap.title}
              </Button>
            ))}
          </div>
        ) : null}
      </div>

      {layout === "unit_test" ? (
        <div className="space-y-2">
          <MarksAssessmentSheetEditor
            showDatePerColumn={true}
            roster={roster}
            columns={columns}
            entries={entries}
            canEdit={canEdit}
            onChangeColumns={onChangeColumns}
            onChangeEntries={(nextMarks) => {
              const merged: typeof entries = { ...entries };
              for (const [sid, obj] of Object.entries(nextMarks)) {
                merged[sid] = { ...(merged[sid] ?? {}), marks: obj.marks };
              }
              onChangeEntries(merged);
            }}
          />
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs">
            <span className="font-bold text-amber-950">Auto Class Toppers:</span>
            {roster
              .filter((s) => ranks[s.student_id] !== null)
              .sort((a, b) => (ranks[a.student_id] ?? 9) - (ranks[b.student_id] ?? 9))
              .map((s) => (
                <span
                  key={s.student_id}
                  className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-white px-2.5 py-1 font-semibold text-slate-800"
                >
                  <RankBadge rank={ranks[s.student_id]} />
                  {s.full_name} ({totalsByStudent[s.student_id]}/{maxPossible})
                </span>
              ))}
            {Object.values(ranks).every((r) => r === null) ? (
              <span className="text-slate-500">
                1st, 2nd, and 3rd positions calculate automatically.
              </span>
            ) : null}
          </div>
        </div>
      ) : (
        <>
          {/* MOBILE SA-1 VIEW: Tap Subject -> Enter Written (80) & Oral (20) cleanly */}
          <div className="space-y-2.5 md:hidden">
            <div className="rounded-xl border border-slate-200 bg-white p-2.5 space-y-2">
              <span className="block text-[11px] font-bold uppercase tracking-wide text-slate-500">
                Select Subject to Enter (80 + 20) Marks:
              </span>
              <select
                aria-label="Select Subject"
                value={mobileSaTab}
                onChange={(e) => setMobileSaTab(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900 focus:border-blue-600 focus:outline-none"
              >
                {columns.map((col) => (
                  <option key={col.id} value={col.id}>
                    {col.label}
                  </option>
                ))}
                <option value="extra">G.K. / Foundation / Rank</option>
              </select>
            </div>

            {activeSaSubject ? (
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
                {roster.map((st) => {
                  const row = entries[st.student_id] ?? {};
                  const w = row.sa_marks?.[activeSaSubject.id]?.written ?? "";
                  const o = row.sa_marks?.[activeSaSubject.id]?.oral ?? "";
                  const wn = Number(w);
                  const on = Number(o);
                  const hasSub =
                    (w.trim() && !Number.isNaN(wn)) || (o.trim() && !Number.isNaN(on));
                  const subSum =
                    (w.trim() && !Number.isNaN(wn) ? wn : 0) +
                    (o.trim() && !Number.isNaN(on) ? on : 0);
                  return (
                    <div key={st.student_id} className="space-y-2 px-3 py-2.5">
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-bold text-slate-900">
                          {st.sr_no}. {st.full_name}
                        </p>
                        <Badge tone={hasSub ? "green" : "neutral"}>
                          {activeSaSubject.label}: {hasSub ? `${subSum} / 100` : "—"}
                        </Badge>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500">
                            Written (80)
                          </label>
                          <input
                            type="text"
                            inputMode="decimal"
                            disabled={!canEdit}
                            value={w}
                            placeholder="Out of 80"
                            onChange={(e) =>
                              setSaPart(st.student_id, activeSaSubject.id, "written", e.target.value)
                            }
                            className="h-10 w-full rounded-lg border border-slate-300 px-2.5 text-base font-bold"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-500">
                            Oral / IA (20)
                          </label>
                          <input
                            type="text"
                            inputMode="decimal"
                            disabled={!canEdit}
                            value={o}
                            placeholder="Out of 20"
                            onChange={(e) =>
                              setSaPart(st.student_id, activeSaSubject.id, "oral", e.target.value)
                            }
                            className="h-10 w-full rounded-lg border border-slate-300 px-2.5 text-base font-bold"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="space-y-2">
                {roster.map((st) => {
                  const row = entries[st.student_id] ?? {};
                  const tot = totalsByStudent[st.student_id];
                  const pct =
                    tot !== null && maxPossible > 0
                      ? ((tot / maxPossible) * 100).toFixed(1)
                      : null;
                  return (
                    <div
                      key={st.student_id}
                      className="rounded-xl border border-slate-200 bg-white p-3 space-y-2.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-extrabold text-slate-900">
                          {st.sr_no}. {st.full_name}
                        </p>
                        <div className="flex items-center gap-1.5">
                          <Badge tone={tot !== null ? "green" : "neutral"}>
                            Total: {tot ?? "—"}/{maxPossible} {pct ? `(${pct}%)` : ""}
                          </Badge>
                          <RankBadge rank={ranks[st.student_id] ?? null} />
                        </div>
                      </div>
                      <div className="grid grid-cols-3 gap-2">
                        {(
                          [
                            ["gk", "G.K."],
                            ["comp", "Computer"],
                            ["foundation", "Foundation (100)"],
                          ] as const
                        ).map(([k, lbl]) => (
                          <div key={k}>
                            <label className="block text-[10px] font-bold text-slate-500">
                              {lbl}
                            </label>
                            <input
                              type="text"
                              disabled={!canEdit}
                              value={row.extra?.[k] ?? ""}
                              placeholder={k === "foundation" ? "0–100" : "—"}
                              onChange={(e) => setExtra(st.student_id, k, e.target.value)}
                              className="h-9 w-full rounded-lg border border-slate-200 px-2 text-base font-semibold"
                            />
                          </div>
                        ))}
                      </div>
                      {(() => {
                        const fRaw = (row.extra?.foundation ?? "").trim();
                        const fNum = Number(fRaw);
                        const hasF = Boolean(fRaw && fRaw.toUpperCase() !== "AB" && !Number.isNaN(fNum));
                        return hasF ? (
                          <div className="flex justify-end">
                            <Badge tone="blue">Foundation %: {fNum.toFixed(1)}%</Badge>
                          </div>
                        ) : null;
                      })()}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* DESKTOP SA-1 TABLE */}
          <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-100 text-[11px] font-bold text-slate-800">
                  <th rowSpan={2} className="sticky left-0 z-10 bg-slate-100 px-2.5 py-2 w-10">
                    Sr.
                  </th>
                  <th
                    rowSpan={2}
                    className="sticky left-10 z-10 bg-slate-100 px-3 py-2 min-w-[160px] border-r border-slate-200"
                  >
                    Student Name
                  </th>
                  {columns.map((col) => (
                    <th
                      key={col.id}
                      colSpan={3}
                      className="border-r border-slate-200 px-2 py-1.5 text-center"
                    >
                      <div className="flex items-center justify-center gap-1">
                        <span>{col.label}</span>
                        {canEdit && columns.length > 1 ? (
                          <button
                            type="button"
                            title={`Remove ${col.label}`}
                            onClick={() => onChangeColumns(columns.filter((c) => c.id !== col.id))}
                            className="cursor-pointer text-slate-400 hover:text-rose-600"
                          >
                            <X className="h-3 w-3" />
                          </button>
                        ) : null}
                      </div>
                    </th>
                  ))}
                  <th rowSpan={2} className="border-r border-slate-200 px-2 py-1.5 text-center">
                    G.K.
                  </th>
                  <th rowSpan={2} className="border-r border-slate-200 px-2 py-1.5 text-center">
                    Comp.
                  </th>
                  <th
                    rowSpan={2}
                    className="bg-slate-200/70 px-2.5 py-1.5 text-center min-w-[74px]"
                  >
                    Total ({maxPossible})
                  </th>
                  <th rowSpan={2} className="bg-blue-50 px-2 py-1.5 text-center min-w-[64px]">
                    %
                  </th>
                  <th rowSpan={2} className="bg-amber-50 px-2 py-1.5 text-center min-w-[60px]">
                    Rank
                  </th>
                  <th colSpan={2} className="border-l border-slate-200 px-2 py-1.5 text-center">
                    Foundation
                  </th>
                </tr>
                <tr className="border-b border-slate-200 bg-slate-50 text-[10px] font-semibold text-slate-600">
                  {columns.map((col) => (
                    <React.Fragment key={`${col.id}-sa`}>
                      <th className="px-1 py-1 text-center">(80)</th>
                      <th className="px-1 py-1 text-center">(20)</th>
                      <th className="border-r border-slate-200 bg-emerald-50/50 px-1.5 py-1 text-center font-bold text-emerald-800">
                        (100)
                      </th>
                    </React.Fragment>
                  ))}
                  <th className="border-l border-slate-200 px-2 py-1 text-center">(100)</th>
                  <th className="bg-indigo-50/70 px-2 py-1 text-center font-bold text-indigo-800">
                    Found. %
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {roster.map((st) => {
                  const row = entries[st.student_id] ?? {};
                  const tot = totalsByStudent[st.student_id];
                  const pct =
                    tot !== null && maxPossible > 0
                      ? ((tot / maxPossible) * 100).toFixed(1)
                      : null;
                  return (
                    <tr key={st.student_id} className="hover:bg-slate-50/70">
                      <td className="sticky left-0 z-10 bg-white px-2.5 py-2 font-bold text-slate-500">
                        {st.sr_no}.
                      </td>
                      <td className="sticky left-10 z-10 bg-white px-3 py-2 font-semibold text-slate-900 border-r border-slate-200">
                        {st.full_name}
                      </td>
                      {columns.map((col) => {
                        const w = row.sa_marks?.[col.id]?.written ?? "";
                        const o = row.sa_marks?.[col.id]?.oral ?? "";
                        const wn = Number(w);
                        const on = Number(o);
                        const hasSub =
                          (w.trim() && w.toUpperCase() !== "AB" && !Number.isNaN(wn)) ||
                          (o.trim() && o.toUpperCase() !== "AB" && !Number.isNaN(on));
                        const subSum =
                          (w.trim() && !Number.isNaN(wn) ? wn : 0) +
                          (o.trim() && !Number.isNaN(on) ? on : 0);
                        return (
                          <React.Fragment key={`${st.student_id}-${col.id}`}>
                            <td className="px-1 py-1 text-center">
                              <input
                                type="text"
                                disabled={!canEdit}
                                value={w}
                                placeholder="—"
                                onChange={(e) =>
                                  setSaPart(st.student_id, col.id, "written", e.target.value)
                                }
                                className="h-7 w-12 rounded border border-slate-200 text-center text-xs"
                              />
                            </td>
                            <td className="px-1 py-1 text-center">
                              <input
                                type="text"
                                disabled={!canEdit}
                                value={o}
                                placeholder="—"
                                onChange={(e) =>
                                  setSaPart(st.student_id, col.id, "oral", e.target.value)
                                }
                                className="h-7 w-11 rounded border border-slate-200 text-center text-xs"
                              />
                            </td>
                            <td className="border-r border-slate-200 bg-emerald-50/40 px-1.5 py-1 text-center font-bold text-emerald-900">
                              {w.trim().toUpperCase() === "AB" ? "AB" : hasSub ? subSum : "—"}
                            </td>
                          </React.Fragment>
                        );
                      })}
                      {(["gk", "comp"] as const).map((k) => (
                        <td key={k} className="border-r border-slate-200 px-1 py-1 text-center">
                          <input
                            type="text"
                            disabled={!canEdit}
                            value={row.extra?.[k] ?? ""}
                            placeholder="Grade/Mk"
                            onChange={(e) => setExtra(st.student_id, k, e.target.value)}
                            className="h-7 w-14 rounded border border-slate-200 text-center text-xs"
                          />
                        </td>
                      ))}
                      <td className="bg-slate-50 px-2 py-1.5 text-center font-extrabold text-slate-900">
                        {tot !== null ? tot : "—"}
                      </td>
                      <td className="bg-blue-50/30 px-2 py-1.5 text-center font-bold text-blue-800">
                        {pct ? `${pct}%` : "—"}
                      </td>
                      <td className="bg-amber-50/40 px-2 py-1.5 text-center">
                        <RankBadge rank={ranks[st.student_id] ?? null} />
                      </td>
                      {(() => {
                        const fRaw = (row.extra?.foundation ?? "").trim();
                        const fNum = Number(fRaw);
                        const isAb = fRaw.toUpperCase() === "AB";
                        const hasF = Boolean(fRaw && !isAb && !Number.isNaN(fNum));
                        return (
                          <>
                            <td className="border-l border-slate-200 px-1 py-1 text-center">
                              <input
                                type="text"
                                disabled={!canEdit}
                                value={row.extra?.foundation ?? ""}
                                placeholder="0–100"
                                title="Foundation marks out of 100"
                                onChange={(e) =>
                                  setExtra(st.student_id, "foundation", e.target.value)
                                }
                                className={`h-7 w-16 rounded border text-center text-xs font-semibold ${
                                  isAb
                                    ? "border-rose-300 bg-rose-50 text-rose-700"
                                    : "border-slate-200"
                                }`}
                              />
                            </td>
                            <td className="bg-indigo-50/40 px-2 py-1.5 text-center font-bold text-indigo-800 tabular-nums">
                              {isAb ? "AB" : hasF ? `${fNum.toFixed(1)}%` : "—"}
                            </td>
                          </>
                        );
                      })()}
                    </tr>
                  );
                })}
              </tbody>
              {(() => {
                const subStats: Record<
                  string,
                  { wSum: number; wCnt: number; oSum: number; oCnt: number; tSum: number; tCnt: number }
                > = {};
                for (const col of columns) {
                  subStats[col.id] = { wSum: 0, wCnt: 0, oSum: 0, oCnt: 0, tSum: 0, tCnt: 0 };
                }
                const extraStats: Record<string, { sum: number; cnt: number }> = {
                  gk: { sum: 0, cnt: 0 },
                  comp: { sum: 0, cnt: 0 },
                  foundation: { sum: 0, cnt: 0 },
                };
                let grandSum = 0;
                let grandCnt = 0;
                let pctSum = 0;
                let pctCnt = 0;

                for (const st of roster) {
                  const row = entries[st.student_id] ?? {};
                  for (const col of columns) {
                    const w = String(row.sa_marks?.[col.id]?.written ?? "");
                    const o = String(row.sa_marks?.[col.id]?.oral ?? "");
                    const wNum = Number(w);
                    const oNum = Number(o);
                    const hasW = Boolean(w.trim() && w.toUpperCase() !== "AB" && !Number.isNaN(wNum));
                    const hasO = Boolean(o.trim() && o.toUpperCase() !== "AB" && !Number.isNaN(oNum));
                    if (hasW) {
                      subStats[col.id].wSum += wNum;
                      subStats[col.id].wCnt += 1;
                    }
                    if (hasO) {
                      subStats[col.id].oSum += oNum;
                      subStats[col.id].oCnt += 1;
                    }
                    if (hasW || hasO) {
                      subStats[col.id].tSum += (hasW ? wNum : 0) + (hasO ? oNum : 0);
                      subStats[col.id].tCnt += 1;
                    }
                  }
                  for (const k of ["gk", "comp", "foundation"] as const) {
                    const raw = String(row.extra?.[k] ?? "").trim();
                    const n = Number(raw);
                    if (raw && raw.toUpperCase() !== "AB" && !Number.isNaN(n)) {
                      extraStats[k].sum += n;
                      extraStats[k].cnt += 1;
                    }
                  }
                  const tot = totalsByStudent[st.student_id];
                  if (tot !== null && tot !== undefined) {
                    grandSum += tot;
                    grandCnt += 1;
                    if (maxPossible > 0) {
                      pctSum += (tot / maxPossible) * 100;
                      pctCnt += 1;
                    }
                  }
                }

                return (
                  <tfoot>
                    <tr className="border-t-2 border-slate-300 bg-slate-100 text-[11px] font-bold text-slate-900">
                      <td
                        colSpan={2}
                        className="sticky left-0 z-10 border-r border-slate-200 bg-slate-100 px-3 py-2 text-right uppercase tracking-wide text-slate-700"
                      >
                        Class Total
                      </td>
                      {columns.map((col) => {
                        const s = subStats[col.id];
                        return (
                          <React.Fragment key={`${col.id}-sa-tot`}>
                            <td className="px-1 py-1.5 text-center tabular-nums">
                              {s.wCnt > 0 ? Number(s.wSum.toFixed(1)) : "—"}
                            </td>
                            <td className="px-1 py-1.5 text-center tabular-nums">
                              {s.oCnt > 0 ? Number(s.oSum.toFixed(1)) : "—"}
                            </td>
                            <td className="border-r border-slate-200 bg-emerald-50/70 px-1.5 py-1.5 text-center font-extrabold text-emerald-950 tabular-nums">
                              {s.tCnt > 0 ? Number(s.tSum.toFixed(1)) : "—"}
                            </td>
                          </React.Fragment>
                        );
                      })}
                      {(["gk", "comp"] as const).map((k) => (
                        <td key={`${k}-tot`} className="border-r border-slate-200 px-1 py-1.5 text-center tabular-nums">
                          {extraStats[k].cnt > 0 ? Number(extraStats[k].sum.toFixed(1)) : "—"}
                        </td>
                      ))}
                      <td className="bg-slate-200/70 px-2 py-1.5 text-center font-extrabold tabular-nums">
                        {grandCnt > 0 ? Number(grandSum.toFixed(1)) : "—"}
                      </td>
                      <td className="bg-blue-50/70 px-2 py-1.5 text-center text-slate-400">—</td>
                      <td className="bg-amber-50/40 px-2 py-1.5 text-center text-slate-400">—</td>
                      <td className="border-l border-slate-200 px-1 py-1.5 text-center tabular-nums">
                        {extraStats.foundation.cnt > 0
                          ? Number(extraStats.foundation.sum.toFixed(1))
                          : "—"}
                      </td>
                      <td className="bg-indigo-50/60 px-2 py-1.5 text-center text-slate-400">—</td>
                    </tr>
                    <tr className="border-t border-slate-200 bg-blue-50/60 text-[11px] font-bold text-blue-950">
                      <td
                        colSpan={2}
                        className="sticky left-0 z-10 border-r border-slate-200 bg-blue-50 px-3 py-2 text-right uppercase tracking-wide text-blue-900"
                      >
                        Class Average
                      </td>
                      {columns.map((col) => {
                        const s = subStats[col.id];
                        return (
                          <React.Fragment key={`${col.id}-sa-avg`}>
                            <td className="px-1 py-1.5 text-center tabular-nums">
                              {s.wCnt > 0 ? (s.wSum / s.wCnt).toFixed(1) : "—"}
                            </td>
                            <td className="px-1 py-1.5 text-center tabular-nums">
                              {s.oCnt > 0 ? (s.oSum / s.oCnt).toFixed(1) : "—"}
                            </td>
                            <td className="border-r border-slate-200 bg-emerald-100/60 px-1.5 py-1.5 text-center font-extrabold text-emerald-950 tabular-nums">
                              {s.tCnt > 0 ? (s.tSum / s.tCnt).toFixed(1) : "—"}
                            </td>
                          </React.Fragment>
                        );
                      })}
                      {(["gk", "comp"] as const).map((k) => (
                        <td key={`${k}-avg`} className="border-r border-slate-200 px-1 py-1.5 text-center tabular-nums">
                          {extraStats[k].cnt > 0 ? (extraStats[k].sum / extraStats[k].cnt).toFixed(1) : "—"}
                        </td>
                      ))}
                      <td className="bg-blue-100/70 px-2 py-1.5 text-center font-extrabold tabular-nums">
                        {grandCnt > 0 ? (grandSum / grandCnt).toFixed(1) : "—"}
                      </td>
                      <td className="bg-blue-100 px-2 py-1.5 text-center font-extrabold text-blue-900 tabular-nums">
                        {pctCnt > 0 ? `${(pctSum / pctCnt).toFixed(1)}%` : "—"}
                      </td>
                      <td className="bg-amber-50/40 px-2 py-1.5 text-center text-slate-400">—</td>
                      <td className="border-l border-slate-200 px-1 py-1.5 text-center tabular-nums">
                        {extraStats.foundation.cnt > 0
                          ? (extraStats.foundation.sum / extraStats.foundation.cnt).toFixed(1)
                          : "—"}
                      </td>
                      <td className="bg-indigo-100/70 px-2 py-1.5 text-center font-extrabold text-indigo-900 tabular-nums">
                        {extraStats.foundation.cnt > 0
                          ? `${(extraStats.foundation.sum / extraStats.foundation.cnt).toFixed(1)}%`
                          : "—"}
                      </td>
                    </tr>
                  </tfoot>
                );
              })()}
            </table>
          </div>
        </>
      )}
    </div>
  );
}

/* ============================================================================
 * PAGE 9: HAPPY CALLING RECORD (Mobile Call-First Cards + Desktop Table)
 * ============================================================================ */
export function HappyCallingSheetEditor({
  roster,
  entries,
  canEdit,
  onChangeEntries,
}: {
  roster: RegisterRosterStudent[];
  entries: Record<string, { remark?: string; call_date?: string }>;
  canEdit: boolean;
  onChangeEntries: (next: Record<string, { remark?: string; call_date?: string }>) => void;
}) {
  const setRemark = (studentId: string, remark: string) => {
    if (!canEdit) return;
    const prev = entries[studentId] ?? {};
    onChangeEntries({
      ...entries,
      [studentId]: { ...prev, remark },
    });
  };

  const setCallDate = (studentId: string, call_date: string) => {
    if (!canEdit) return;
    const prev = entries[studentId] ?? {};
    onChangeEntries({
      ...entries,
      [studentId]: { ...prev, call_date },
    });
  };

  return (
    <>
      {/* MOBILE VIEW: Built for Calling Parents Directly from Phone */}
      <div className="space-y-2.5 md:hidden">
        {roster.map((st) => {
          const val = entries[st.student_id]?.remark ?? "";
          const callDate = entries[st.student_id]?.call_date ?? "";
          const phone = st.profile.father_phone || st.profile.mother_phone;
          return (
            <div
              key={st.student_id}
              className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-extrabold text-slate-900">
                    {st.sr_no}. {st.full_name}
                  </p>
                  {st.profile.father_name ? (
                    <p className="truncate text-xs text-slate-500">
                      Father: {st.profile.father_name}
                    </p>
                  ) : null}
                </div>
                {phone ? (
                  <a
                    href={`tel:${phone}`}
                    className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 text-xs font-extrabold text-emerald-800 active:bg-emerald-100"
                  >
                    <Phone className="h-4 w-4" />
                    Call {phone}
                  </a>
                ) : (
                  <span className="text-xs text-slate-400">No phone</span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <label className="shrink-0 text-[11px] font-bold text-slate-600">
                  Call Date:
                </label>
                <input
                  type="date"
                  required={Boolean(val.trim())}
                  disabled={!canEdit}
                  value={callDate}
                  aria-label={`Call date for ${st.full_name}`}
                  onChange={(e) => setCallDate(st.student_id, e.target.value)}
                  className={`h-9 flex-1 rounded-lg border px-2.5 text-xs font-semibold text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50 ${
                    val.trim() && !callDate.trim()
                      ? "border-rose-400 bg-rose-50/50"
                      : "border-slate-200 bg-white"
                  }`}
                />
              </div>

              {canEdit ? (
                <div className="flex flex-wrap gap-1.5">
                  {HAPPY_CALLING_QUICK_CHIPS.map((chip) => {
                    const active = val === chip;
                    return (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => setRemark(st.student_id, chip)}
                        className={`min-h-[36px] cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-bold transition-all ${
                          active
                            ? "border-blue-600 bg-blue-600 text-white"
                            : "border-slate-200 bg-slate-50 text-slate-700"
                        }`}
                      >
                        {chip}
                      </button>
                    );
                  })}
                </div>
              ) : null}

              <input
                type="text"
                disabled={!canEdit}
                value={val}
                onChange={(e) => setRemark(st.student_id, e.target.value)}
                placeholder="Write parent call feedback..."
                className="h-10 w-full rounded-xl border border-slate-200 px-3 text-base text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50"
              />
            </div>
          );
        })}
      </div>

      {/* DESKTOP VIEW: Table */}
      <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-[820px] w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-100 text-[11px] font-bold uppercase tracking-wide text-slate-700">
              <th className="px-3 py-2.5 w-12">Sr.</th>
              <th className="px-3 py-2.5 w-48">Student &amp; Parent</th>
              <th className="px-3 py-2.5 w-36">Call Date</th>
              <th className="px-3 py-2.5 w-40">Phone Number</th>
              <th className="px-3 py-2.5">Tap Quick Remark or Type Parent Feedback</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {roster.map((st) => {
              const val = entries[st.student_id]?.remark ?? "";
              const callDate = entries[st.student_id]?.call_date ?? "";
              const phone = st.profile.father_phone || st.profile.mother_phone;
              return (
                <tr key={st.student_id} className="hover:bg-slate-50/60">
                  <td className="px-3 py-2.5 font-bold text-slate-500">{st.sr_no}.</td>
                  <td className="px-3 py-2.5">
                    <p className="font-bold text-slate-900">{st.full_name}</p>
                    {st.profile.father_name ? (
                      <p className="text-[11px] text-slate-500">
                        Father: {st.profile.father_name}
                      </p>
                    ) : null}
                  </td>
                  <td className="px-3 py-2.5">
                    <input
                      type="date"
                      required={Boolean(val.trim())}
                      disabled={!canEdit}
                      value={callDate}
                      aria-label={`Call date for ${st.full_name}`}
                      onChange={(e) => setCallDate(st.student_id, e.target.value)}
                      className={`h-8 w-full rounded-lg border px-2 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50 ${
                        val.trim() && !callDate.trim()
                          ? "border-rose-400 bg-rose-50/50"
                          : "border-slate-200 bg-white"
                      }`}
                    />
                  </td>
                  <td className="px-3 py-2.5">
                    {phone ? (
                      <a
                        href={`tel:${phone}`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                      >
                        <Phone className="h-3.5 w-3.5" />
                        {phone}
                      </a>
                    ) : (
                      <span className="text-slate-400">No phone saved</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 space-y-2">
                    {canEdit ? (
                      <div className="flex flex-wrap gap-1.5">
                        {HAPPY_CALLING_QUICK_CHIPS.map((chip) => {
                          const active = val === chip;
                          return (
                            <button
                              key={chip}
                              type="button"
                              onClick={() => setRemark(st.student_id, chip)}
                              className={`cursor-pointer rounded-md border px-2 py-1 text-[11px] font-semibold transition-all ${
                                active
                                  ? "border-blue-600 bg-blue-600 text-white"
                                  : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-white"
                              }`}
                            >
                              {chip}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={val}
                      onChange={(e) => setRemark(st.student_id, e.target.value)}
                      placeholder="Write parent call feedback..."
                      className="h-8 w-full rounded-lg border border-slate-200 px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50"
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

/* ============================================================================
 * PAGE 13: MONTHLY ATTENDANCE (Mobile Month-Focus View + Desktop 12-Month Table)
 * ============================================================================ */
export function MonthlyAttendanceSheetEditor({
  roster,
  erpAttendance,
  entries,
  meta,
  canEdit,
  onChangeEntries,
  onChangeMeta,
}: {
  roster: RegisterRosterStudent[];
  erpAttendance: {
    months: string[];
    working_days: Record<string, number>;
    student_present_days: Record<string, Record<string, number>>;
  };
  entries: Record<string, Record<string, string>>;
  meta: Record<string, unknown>;
  canEdit: boolean;
  onChangeEntries: (next: Record<string, Record<string, string>>) => void;
  onChangeMeta: (next: Record<string, unknown>) => void;
}) {
  const months = erpAttendance.months;
  const [mobileMonth, setMobileMonth] = useState<string>(() => {
    const cur = currentMonthName();
    return months.includes(cur) ? cur : (months[0] ?? "April");
  });

  const workingDaysOverride = (meta.working_days as Record<string, string> | undefined) ?? {};

  const getWorkingDay = (m: string): string => {
    if (workingDaysOverride[m] !== undefined) return workingDaysOverride[m];
    const erpVal = erpAttendance.working_days[m];
    return erpVal !== undefined ? String(erpVal) : "";
  };

  const setWorkingDay = (m: string, val: string) => {
    if (!canEdit) return;
    onChangeMeta({
      ...meta,
      working_days: { ...workingDaysOverride, [m]: val },
    });
  };

  const getStudentDays = (studentId: string, m: string): string => {
    if (entries[studentId]?.[m] !== undefined) return entries[studentId][m];
    const erpVal = erpAttendance.student_present_days[studentId]?.[m];
    return erpVal !== undefined ? String(erpVal) : "";
  };

  const setStudentDays = (studentId: string, m: string, val: string) => {
    if (!canEdit) return;
    onChangeEntries({
      ...entries,
      [studentId]: {
        ...(entries[studentId] ?? {}),
        [m]: val,
      },
    });
  };

  const resetToErp = () => {
    if (!canEdit) return;
    onChangeMeta({ ...meta, working_days: {} });
    onChangeEntries({});
  };

  const totalWorkingYear = months.reduce((acc, m) => {
    const n = Number(getWorkingDay(m));
    return acc + (!Number.isNaN(n) && n > 0 ? n : 0);
  }, 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 rounded-xl border border-blue-200/80 bg-blue-50/50 p-3 text-xs sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2 text-slate-700">
          <Badge tone="blue">Auto-Synced with ERP Attendance</Badge>
          <span>You can adjust working days for any month manually.</span>
        </div>
        {canEdit ? (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            onClick={resetToErp}
            className="w-full sm:w-auto !h-10 sm:!h-8"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset to ERP Counts
          </Button>
        ) : null}
      </div>

      {/* MOBILE VIEW: Select Month Pill -> Enter Total Working Days & Student Days in 1 Clean Column */}
      <div className="space-y-2.5 md:hidden">
        <div className="rounded-xl border border-slate-200 bg-white p-2.5 space-y-2.5">
          <select
            aria-label="Select Month"
            value={mobileMonth}
            onChange={(e) => setMobileMonth(e.target.value)}
            className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900 focus:border-blue-600 focus:outline-none"
          >
            {months.map((m) => (
              <option key={m} value={m}>
                {m}
                {getWorkingDay(m) ? " •" : ""}
              </option>
            ))}
          </select>

          <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2.5">
            <div>
              <p className="text-xs font-extrabold text-amber-950">
                Total Working Days ({mobileMonth})
              </p>
              <p className="text-[11px] text-amber-800">Year total: {totalWorkingYear || 0} days</p>
            </div>
            <input
              type="text"
              inputMode="decimal"
              disabled={!canEdit}
              value={getWorkingDay(mobileMonth)}
              placeholder="Days"
              onChange={(e) => setWorkingDay(mobileMonth, e.target.value)}
              className="h-10 w-20 rounded-xl border border-amber-400 bg-white text-center text-base font-extrabold text-amber-950 focus:border-blue-600 focus:outline-none"
            />
          </div>
        </div>

        <div className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
          {roster.map((st) => {
            let studentSum = 0;
            let hasAny = false;
            for (const m of months) {
              const raw = getStudentDays(st.student_id, m).trim();
              const n = Number(raw);
              if (raw && !Number.isNaN(n)) {
                studentSum += n;
                hasAny = true;
              }
            }
            const pct =
              hasAny && totalWorkingYear > 0
                ? ((studentSum / totalWorkingYear) * 100).toFixed(0)
                : null;
            return (
              <div
                key={st.student_id}
                className="flex items-center justify-between gap-2 px-3 py-2.5"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-slate-900">
                    {st.sr_no}. {st.full_name}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Year Total: {hasAny ? Number(studentSum.toFixed(1)) : 0}/
                    {totalWorkingYear || 0} {pct ? `(${pct}%)` : ""}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="text-xs font-semibold text-slate-500">
                    {mobileMonth.slice(0, 3)}:
                  </span>
                  <input
                    type="text"
                    inputMode="decimal"
                    disabled={!canEdit}
                    value={getStudentDays(st.student_id, mobileMonth)}
                    placeholder="—"
                    onChange={(e) => setStudentDays(st.student_id, mobileMonth, e.target.value)}
                    className="h-10 w-20 rounded-xl border border-slate-300 bg-white text-center text-base font-bold text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* DESKTOP VIEW: Full 12-Month Table */}
      <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-100 text-[11px] font-bold text-slate-800">
              <th className="sticky left-0 z-10 bg-slate-100 px-2.5 py-2.5 w-10">Sr.</th>
              <th className="sticky left-10 z-10 bg-slate-100 px-3 py-2.5 min-w-[165px] border-r border-slate-200">
                Student Name
              </th>
              {months.map((m) => (
                <th key={m} className="px-1.5 py-2 text-center min-w-[70px]">
                  {m.slice(0, 3)}
                </th>
              ))}
              <th className="border-l border-slate-200 bg-slate-200/70 px-2.5 py-2 text-center min-w-[78px]">
                Year Total
              </th>
              <th className="bg-emerald-50 px-2.5 py-2 text-center min-w-[65px]">%</th>
            </tr>
            <tr className="border-b-2 border-slate-300 bg-amber-50/70 text-[11px] font-bold text-amber-950">
              <th className="sticky left-0 z-10 bg-amber-50 px-2.5 py-2">—</th>
              <th className="sticky left-10 z-10 bg-amber-50 px-3 py-2 border-r border-slate-200">
                No. of Working Days →
              </th>
              {months.map((m) => (
                <th key={`${m}-wd`} className="px-1.5 py-1.5 text-center">
                  <input
                    type="text"
                    disabled={!canEdit}
                    value={getWorkingDay(m)}
                    placeholder="—"
                    onChange={(e) => setWorkingDay(m, e.target.value)}
                    className="h-7 w-14 rounded border border-amber-300 bg-white text-center text-xs font-extrabold text-amber-950 focus:border-blue-600 focus:outline-none disabled:bg-amber-50/50"
                  />
                </th>
              ))}
              <th className="border-l border-slate-200 bg-amber-100/70 px-2.5 py-2 text-center font-extrabold">
                {totalWorkingYear || "—"}
              </th>
              <th className="bg-amber-50 px-2.5 py-2 text-center">100%</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {roster.map((st) => {
              let studentSum = 0;
              let hasAny = false;
              for (const m of months) {
                const raw = getStudentDays(st.student_id, m).trim();
                const n = Number(raw);
                if (raw && !Number.isNaN(n)) {
                  studentSum += n;
                  hasAny = true;
                }
              }
              const pct =
                hasAny && totalWorkingYear > 0
                  ? ((studentSum / totalWorkingYear) * 100).toFixed(1)
                  : null;

              return (
                <tr key={st.student_id} className="hover:bg-slate-50/70">
                  <td className="sticky left-0 z-10 bg-white px-2.5 py-2 font-bold text-slate-500">
                    {st.sr_no}.
                  </td>
                  <td className="sticky left-10 z-10 bg-white px-3 py-2 font-semibold text-slate-900 border-r border-slate-200">
                    {st.full_name}
                  </td>
                  {months.map((m) => (
                    <td key={`${st.student_id}-${m}`} className="px-1.5 py-1.5 text-center">
                      <input
                        type="text"
                        disabled={!canEdit}
                        value={getStudentDays(st.student_id, m)}
                        placeholder="—"
                        onChange={(e) => setStudentDays(st.student_id, m, e.target.value)}
                        className="h-7 w-14 rounded border border-slate-200 bg-white text-center text-xs font-semibold text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50"
                      />
                    </td>
                  ))}
                  <td className="border-l border-slate-200 bg-slate-50 px-2.5 py-2 text-center font-extrabold text-slate-900">
                    {hasAny ? Number(studentSum.toFixed(1)) : "—"}
                  </td>
                  <td className="bg-emerald-50/30 px-2.5 py-2 text-center font-bold text-emerald-800">
                    {pct ? `${pct}%` : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ============================================================================
 * PAGE 14: PTM RECORD (Mobile Vertical Cards + Desktop Table)
 * ============================================================================ */
export interface PtmRowData {
  attended?: boolean;
  relation?: string;
  attendee_name?: string;
  feedback?: string;
  remarks?: string;
}

export function PtmRecordSheetEditor({
  roster,
  entries,
  canEdit,
  onChangeEntries,
}: {
  roster: RegisterRosterStudent[];
  entries: Record<string, PtmRowData>;
  canEdit: boolean;
  onChangeEntries: (next: Record<string, PtmRowData>) => void;
}) {
  const patchRow = (studentId: string, patch: Partial<PtmRowData>) => {
    if (!canEdit) return;
    const prev = entries[studentId] ?? {};
    onChangeEntries({
      ...entries,
      [studentId]: { ...prev, ...patch },
    });
  };

  const selectRelation = (st: RegisterRosterStudent, rel: string) => {
    if (!canEdit) return;
    const prev = entries[st.student_id] ?? {};
    let autoName = prev.attendee_name ?? "";
    if (rel === "Father" && st.profile.father_name) {
      autoName = st.profile.father_name;
    } else if (rel === "Mother" && st.profile.mother_name) {
      autoName = st.profile.mother_name;
    }
    patchRow(st.student_id, {
      attended: true,
      relation: rel,
      attendee_name: autoName,
    });
  };

  return (
    <>
      {/* MOBILE VIEW: Zero-Horizontal-Scroll PTM Student Cards */}
      <div className="space-y-2.5 md:hidden">
        {roster.map((st) => {
          const row = entries[st.student_id] ?? {};
          const attendedVal = row.attended;
          const isYes = attendedVal === true;
          const isNo = attendedVal === false;
          return (
            <div
              key={st.student_id}
              className={`rounded-xl border p-3.5 space-y-2.5 ${
                isYes
                  ? "border-emerald-300 bg-white"
                  : isNo
                    ? "border-rose-300 bg-rose-50/30"
                    : "border-slate-200 bg-white"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-extrabold text-slate-900">
                    {st.sr_no}. {st.full_name}
                  </p>
                  <p className="truncate text-xs text-slate-500">
                    F: {st.profile.father_name || "—"} • M: {st.profile.mother_name || "—"}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() => patchRow(st.student_id, { attended: true })}
                    className={`h-10 cursor-pointer rounded-xl border px-3 text-xs font-extrabold transition-all ${
                      isYes
                        ? "border-emerald-600 bg-emerald-600 text-white"
                        : "border-slate-200 bg-slate-50 text-slate-600"
                    }`}
                  >
                    Yes
                  </button>
                  <button
                    type="button"
                    disabled={!canEdit}
                    onClick={() => patchRow(st.student_id, { attended: false })}
                    className={`h-10 cursor-pointer rounded-xl border px-3 text-xs font-extrabold transition-all ${
                      isNo
                        ? "border-rose-600 bg-rose-600 text-white"
                        : "border-slate-200 bg-slate-50 text-slate-600"
                    }`}
                  >
                    No
                  </button>
                </div>
              </div>

              {canEdit ? (
                <div className="space-y-1.5">
                  <p className="text-[11px] font-bold text-slate-500">
                    Who Came? (Tap to auto-fill parent name):
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {PTM_RELATIONS.map((rel) => {
                      const active = row.relation === rel;
                      return (
                        <button
                          key={rel}
                          type="button"
                          onClick={() => selectRelation(st, rel)}
                          className={`min-h-[34px] cursor-pointer rounded-lg border px-2.5 py-1 text-xs font-bold ${
                            active
                              ? "border-blue-600 bg-blue-600 text-white"
                              : "border-slate-200 bg-slate-50 text-slate-700"
                          }`}
                        >
                          {rel}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ) : null}

              <input
                type="text"
                disabled={!canEdit}
                value={row.attendee_name ?? ""}
                onChange={(e) =>
                  patchRow(st.student_id, {
                    attended: true,
                    attendee_name: e.target.value,
                  })
                }
                placeholder="Name of person who attended..."
                className="h-10 w-full rounded-xl border border-slate-200 px-3 text-base text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50"
              />

              {canEdit ? (
                <div className="flex flex-wrap gap-1.5">
                  {PTM_FEEDBACK_CHIPS.map((fb) => (
                    <button
                      key={fb}
                      type="button"
                      onClick={() => patchRow(st.student_id, { attended: true, feedback: fb })}
                      className={`min-h-[34px] cursor-pointer rounded-lg border px-2.5 py-1 text-xs font-bold ${
                        row.feedback === fb
                          ? "border-emerald-600 bg-emerald-600 text-white"
                          : "border-slate-200 bg-slate-50 text-slate-700"
                      }`}
                    >
                      {fb}
                    </button>
                  ))}
                </div>
              ) : null}

              <input
                type="text"
                disabled={!canEdit}
                value={row.feedback ?? ""}
                onChange={(e) => patchRow(st.student_id, { feedback: e.target.value })}
                placeholder="Parent Feedback (English or Hindi)..."
                className="h-10 w-full rounded-xl border border-slate-200 px-3 text-base text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50"
              />

              <input
                type="text"
                disabled={!canEdit}
                value={row.remarks ?? ""}
                onChange={(e) => patchRow(st.student_id, { remarks: e.target.value })}
                placeholder="Teacher Remarks (e.g. Change seat / Handwriting)..."
                className="h-10 w-full rounded-xl border border-slate-200 px-3 text-base text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50"
              />
            </div>
          );
        })}
      </div>

      {/* DESKTOP VIEW: Full Table */}
      <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-[1040px] w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-100 text-[11px] font-bold uppercase tracking-wide text-slate-700">
              <th className="px-3 py-2.5 w-11">Sr.</th>
              <th className="px-3 py-2.5 w-44">Student Name</th>
              <th className="px-2.5 py-2.5 w-24 text-center">Attended?</th>
              <th className="px-3 py-2.5 w-72">Who Attended (Relation &amp; Name)</th>
              <th className="px-3 py-2.5 w-64">Parent Feedback</th>
              <th className="px-3 py-2.5">Teacher Remarks / Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {roster.map((st) => {
              const row = entries[st.student_id] ?? {};
              const attendedVal = row.attended;
              const isYes = attendedVal === true;
              const isNo = attendedVal === false;
              return (
                <tr
                  key={st.student_id}
                  className={`align-top ${isNo ? "bg-rose-50/30" : "hover:bg-slate-50/60"}`}
                >
                  <td className="px-3 py-3 font-bold text-slate-500">{st.sr_no}.</td>
                  <td className="px-3 py-3">
                    <p className="font-bold text-slate-900">{st.full_name}</p>
                    <p className="text-[11px] text-slate-500">
                      F: {st.profile.father_name || "—"} • M: {st.profile.mother_name || "—"}
                    </p>
                  </td>
                  <td className="px-2.5 py-3 text-center">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => patchRow(st.student_id, { attended: true })}
                        className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-bold transition-all ${
                          isYes
                            ? "border-emerald-600 bg-emerald-600 text-white"
                            : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                        }`}
                      >
                        Yes
                      </button>
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => patchRow(st.student_id, { attended: false })}
                        className={`cursor-pointer rounded-lg border px-2.5 py-1.5 text-xs font-bold transition-all ${
                          isNo
                            ? "border-rose-600 bg-rose-600 text-white"
                            : "border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100"
                        }`}
                      >
                        No
                      </button>
                    </div>
                  </td>
                  <td className="px-3 py-2.5 space-y-1.5">
                    {canEdit ? (
                      <div className="flex flex-wrap gap-1">
                        {PTM_RELATIONS.map((rel) => {
                          const active = row.relation === rel;
                          return (
                            <button
                              key={rel}
                              type="button"
                              onClick={() => selectRelation(st, rel)}
                              className={`cursor-pointer rounded border px-2 py-0.5 text-[11px] font-semibold ${
                                active
                                  ? "border-blue-600 bg-blue-600 text-white"
                                  : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-white"
                              }`}
                            >
                              {rel}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={row.attendee_name ?? ""}
                      onChange={(e) =>
                        patchRow(st.student_id, {
                          attended: true,
                          attendee_name: e.target.value,
                        })
                      }
                      placeholder="Name of person who came..."
                      className="h-8 w-full rounded-lg border border-slate-200 px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50"
                    />
                  </td>
                  <td className="px-3 py-2.5 space-y-1.5">
                    {canEdit ? (
                      <div className="flex flex-wrap gap-1">
                        {PTM_FEEDBACK_CHIPS.map((fb) => (
                          <button
                            key={fb}
                            type="button"
                            onClick={() =>
                              patchRow(st.student_id, { attended: true, feedback: fb })
                            }
                            className={`cursor-pointer rounded border px-2 py-0.5 text-[10px] font-semibold ${
                              row.feedback === fb
                                ? "border-emerald-600 bg-emerald-600 text-white"
                                : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-white"
                            }`}
                          >
                            {fb}
                          </button>
                        ))}
                      </div>
                    ) : null}
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={row.feedback ?? ""}
                      onChange={(e) => patchRow(st.student_id, { feedback: e.target.value })}
                      placeholder="Feedback (English or Hindi)..."
                      className="h-8 w-full rounded-lg border border-slate-200 px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50"
                    />
                  </td>
                  <td className="px-3 py-2.5">
                    <input
                      type="text"
                      disabled={!canEdit}
                      value={row.remarks ?? ""}
                      onChange={(e) => patchRow(st.student_id, { remarks: e.target.value })}
                      placeholder="Remarks (e.g. Change seat / Sports / Handwriting)..."
                      className="h-8 w-full rounded-lg border border-slate-200 px-2.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50"
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
