"use client";

import {
  ArrowRight,
  Award,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Download,
  Lock,
  Phone,
  Plus,
  Printer,
  RefreshCw,
  Save,
  Sparkles,
  Trash2,
  Wand2,
} from "lucide-react";
import React, { useCallback, useEffect, useId, useMemo, useState } from "react";
import { LdpDutyDispatchPanel } from "@/components/register/LdpDutyDispatchPanel";
import { Alert, Badge, Button, Card, Input } from "@/components/ui/primitives";
import { printLdpDutyRosterPdf } from "@/lib/ldp-duty-print";
import {
  buildDefaultDutyCells,
  buildDefaultDutyColumns,
  computeLdpRowTotal,
  deleteLdpSheet,
  getLdpSectionWorkspace,
  LDP_DUTY_ROWS,
  LDP_MONTH_PRESETS,
  LDP_RUBRIC_COLUMNS,
  LDP_SUBJECT_CYCLE,
  MAX_LDP_DUTY_COLUMNS,
  type LdpDutyColumn,
  type LdpObservationRow,
  type LdpPageType,
  type LdpRubricKey,
  type LdpSavedSheet,
  type LdpSectionSummary,
  type LdpStudentItem,
  type LdpWorkspaceResponse,
  listLdpSections,
  saveLdpSheet,
  slugifyLdpSheetKey,
} from "@/lib/ldp-register-api";

const STAGE_OBSERVATION_TASKS = LDP_DUTY_ROWS.filter((r) => !r.defaultAll).map((r) => r.duty);

function makeEmptyObservationRow(index: number, task = ""): LdpObservationRow {
  return {
    id: `obs-row-${index}-${Math.random().toString(36).slice(2, 7)}`,
    roll_no: "",
    student_id: "",
    name: "",
    task,
    is_absent: false,
    replacement_student_id: "",
    replacement_name: "",
    remark: "",
    entry_on_stage: "",
    intro: "",
    topical_statement: "",
    body_of_talk: "",
    stage_presence: "",
    eloquence: "",
    delivery: "",
  };
}

function buildDefaultObservationRows(): LdpObservationRow[] {
  return STAGE_OBSERVATION_TASKS.map((task, idx) => makeEmptyObservationRow(idx + 1, task));
}

function formatShortPaperDate(isoOrRaw: string): string {
  const trimmed = isoOrRaw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [yyyy, mm, dd] = trimmed.split("-");
    return `${Number(dd)}/${Number(mm)}/${yyyy.slice(2)}`;
  }
  return trimmed;
}

function normalizeDutyColumnsFromSaved(rawCols: unknown[]): LdpDutyColumn[] {
  if (!Array.isArray(rawCols) || rawCols.length === 0) {
    return buildDefaultDutyColumns(MAX_LDP_DUTY_COLUMNS);
  }
  return rawCols.slice(0, MAX_LDP_DUTY_COLUMNS).map((c, idx) => {
    const obj = (c && typeof c === "object" ? c : {}) as Record<string, unknown>;
    return {
      id: String(obj.id || `col-${idx + 1}`),
      subject: String(obj.subject ?? LDP_SUBJECT_CYCLE[idx % LDP_SUBJECT_CYCLE.length]),
      date: String(obj.date ?? ""),
      teacher_id: obj.teacher_id ? String(obj.teacher_id) : "",
      teacher_name: obj.teacher_name ? String(obj.teacher_name) : "",
    };
  });
}

function normalizeDutyCellsFromSaved(
  entriesJson: Record<string, unknown>,
  columns: LdpDutyColumn[],
): Record<string, Record<string, string>> {
  const defaults = buildDefaultDutyCells(columns);
  const savedCells =
    entriesJson && typeof entriesJson.cells === "object" && entriesJson.cells !== null
      ? (entriesJson.cells as Record<string, unknown>)
      : {};

  for (const row of LDP_DUTY_ROWS) {
    const savedRow = savedCells[row.duty];
    if (savedRow && typeof savedRow === "object") {
      for (const col of columns) {
        const val = (savedRow as Record<string, unknown>)[col.id];
        if (typeof val === "string") {
          defaults[row.duty][col.id] = val;
        }
      }
    }
  }
  return defaults;
}

function normalizeObservationRowsFromSaved(entriesJson: Record<string, unknown>): LdpObservationRow[] {
  const rawRows = Array.isArray(entriesJson?.rows) ? entriesJson.rows : [];
  if (rawRows.length === 0) return buildDefaultObservationRows();
  return rawRows.map((item, idx) => {
    const r = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
    return {
      id: String(r.id || `obs-row-${idx + 1}`),
      roll_no: String(r.roll_no ?? ""),
      student_id: String(r.student_id ?? ""),
      name: String(r.name ?? ""),
      task: String(r.task ?? ""),
      is_absent: Boolean(r.is_absent),
      replacement_student_id: String(r.replacement_student_id ?? ""),
      replacement_name: String(r.replacement_name ?? ""),
      remark: String(r.remark ?? ""),
      entry_on_stage: String(r.entry_on_stage ?? ""),
      intro: String(r.intro ?? ""),
      topical_statement: String(r.topical_statement ?? ""),
      body_of_talk: String(r.body_of_talk ?? ""),
      stage_presence: String(r.stage_presence ?? ""),
      eloquence: String(r.eloquence ?? ""),
      delivery: String(r.delivery ?? ""),
    };
  });
}

export function LdpObservationRegisterSection() {
  const datalistId = useId();
  const taskDatalistId = useId();

  const [sectionsLoading, setSectionsLoading] = useState(true);
  const [sectionsError, setSectionsError] = useState<string | null>(null);
  const [sections, setSections] = useState<LdpSectionSummary[]>([]);
  const [isInspector, setIsInspector] = useState(false);
  const [sessionName, setSessionName] = useState("");

  const [classFilter, setClassFilter] = useState("ALL");
  const [selectedSectionId, setSelectedSectionId] = useState("");

  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [workspace, setWorkspace] = useState<LdpWorkspaceResponse | null>(null);

  const [activeTab, setActiveTab] = useState<LdpPageType>("duty_roster");
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // --- Sheet Type 1: Monthly Duty Roster state ---
  const [activeDutyKey, setActiveDutyKey] = useState<string>("april-may");
  const [dutyMonthLabel, setDutyMonthLabel] = useState<string>(() => {
    const names = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December",
    ];
    return names[new Date().getMonth()] ?? "April";
  });
  const [dutyColumns, setDutyColumns] = useState<LdpDutyColumn[]>(() =>
    buildDefaultDutyColumns(MAX_LDP_DUTY_COLUMNS),
  );
  const [dutyCells, setDutyCells] = useState<Record<string, Record<string, string>>>(() =>
    buildDefaultDutyCells(buildDefaultDutyColumns(MAX_LDP_DUTY_COLUMNS)),
  );
  const [newMonthPreset, setNewMonthPreset] = useState<string>(() => {
    const names = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December",
    ];
    return names[new Date().getMonth()] ?? "April";
  });

  // --- Sheet Type 2: Dated 15-Mark LDP Observation state ---
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [activeObsKey, setActiveObsKey] = useState<string>(() => `obs-${todayIso}`);
  const [obsIsoDate, setObsIsoDate] = useState<string>(todayIso);
  const [obsDateDisplay, setObsDateDisplay] = useState<string>(() => formatShortPaperDate(todayIso));
  const [obsSubject, setObsSubject] = useState<string>("Eng.");
  const [obsFromRoster, setObsFromRoster] = useState<boolean>(false);
  const [obsRows, setObsRows] = useState<LdpObservationRow[]>(() => buildDefaultObservationRows());
  const [starPerformer, setStarPerformer] = useState<string>("");
  const [improvingStudent, setImprovingStudent] = useState<string>("");
  const [classInchargeSign, setClassInchargeSign] = useState<string>("");
  const [coordinatorSign, setCoordinatorSign] = useState<string>("");
  const [principalSign, setPrincipalSign] = useState<string>("");
  const [newObsDateInput, setNewObsDateInput] = useState<string>(todayIso);

  const hydrateDutySheet = useCallback((sheet: LdpSavedSheet | undefined, fallbackMonth = "December") => {
    if (!sheet) {
      const cols = buildDefaultDutyColumns(MAX_LDP_DUTY_COLUMNS);
      setActiveDutyKey(slugifyLdpSheetKey(fallbackMonth));
      setDutyMonthLabel(fallbackMonth);
      setDutyColumns(cols);
      setDutyCells(buildDefaultDutyCells(cols));
      return;
    }
    const cols = normalizeDutyColumnsFromSaved(sheet.columns_json);
    setActiveDutyKey(sheet.sheet_key);
    setDutyMonthLabel(sheet.month_label || sheet.title || fallbackMonth);
    setDutyColumns(cols);
    setDutyCells(normalizeDutyCellsFromSaved(sheet.entries_json, cols));
  }, []);

  const hydrateObservationSheet = useCallback(
    (sheet: LdpSavedSheet | undefined, defaultIncharge: string, fallbackIso: string) => {
      if (!sheet) {
        setActiveObsKey(`obs-${slugifyLdpSheetKey(fallbackIso)}`);
        setObsIsoDate(/^\d{4}-\d{2}-\d{2}$/.test(fallbackIso) ? fallbackIso : "");
        setObsDateDisplay(formatShortPaperDate(fallbackIso));
        setObsSubject("Eng.");
        setObsFromRoster(false);
        setObsRows(buildDefaultObservationRows());
        setStarPerformer("");
        setImprovingStudent("");
        setClassInchargeSign(defaultIncharge !== "—" ? defaultIncharge : "");
        setCoordinatorSign("");
        setPrincipalSign("");
        return;
      }
      const meta = (sheet.meta_json || {}) as Record<string, unknown>;
      const iso = sheet.sheet_date || "";
      setActiveObsKey(sheet.sheet_key);
      setObsIsoDate(iso);
      setObsDateDisplay(
        String(meta.date_label || (iso ? formatShortPaperDate(iso) : sheet.title || "")),
      );
      setObsSubject(String(meta.subject_label || "Eng."));
      setObsFromRoster(Boolean(meta.from_roster));
      setObsRows(
        normalizeObservationRowsFromSaved(sheet.entries_json).flatMap((row) => {
          const isConv = row.task.trim().toLowerCase() === "conversation";
          const parts = (row.name || "")
            .split(",")
            .map((p) => p.trim())
            .filter(Boolean);
          if (isConv && parts.length > 1) {
            const rollParts = (row.roll_no || "")
              .split(",")
              .map((r) => r.trim())
              .filter(Boolean);
            return parts.map((nm, pIdx) => ({
              ...row,
              id: `${row.id}-pair-${pIdx + 1}`,
              task: `Conversation (${pIdx + 1})`,
              name: nm,
              roll_no: rollParts[pIdx] || row.roll_no,
              student_id: pIdx === 0 ? row.student_id : "",
            }));
          }
          return [row];
        }),
      );
      setStarPerformer(String(meta.star_performer ?? ""));
      setImprovingStudent(String(meta.improving_student ?? ""));
      setClassInchargeSign(
        String(meta.class_incharge ?? (defaultIncharge !== "—" ? defaultIncharge : "")),
      );
      setCoordinatorSign(String(meta.coordinator ?? ""));
      setPrincipalSign(String(meta.principal ?? ""));
    },
    [],
  );

  // Load accessible sections on mount
  useEffect(() => {
    let cancelled = false;
    setSectionsLoading(true);
    setSectionsError(null);
    listLdpSections()
      .then((res) => {
        if (cancelled) return;
        setSections(res.sections);
        setIsInspector(res.is_inspector);
        setSessionName(res.active_session.name);
        if (res.sections.length > 0) {
          setSelectedSectionId(res.sections[0].section_id);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setSectionsError(
            err instanceof Error ? err.message : "Could not load LDP Register sections.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setSectionsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadWorkspace = useCallback(
    async (secId: string) => {
      if (!secId) return;
      setWorkspaceLoading(true);
      setWorkspaceError(null);
      setSaveNotice(null);
      setActionError(null);
      try {
        const ws = await getLdpSectionWorkspace(secId);
        setWorkspace(ws);
        hydrateDutySheet(
          ws.duty_sheets[0],
          [
            "January", "February", "March", "April", "May", "June",
            "July", "August", "September", "October", "November", "December",
          ][new Date().getMonth()] ?? "April",
        );
        hydrateObservationSheet(ws.observation_sheets[0], ws.section.incharge_name, todayIso);
      } catch (err) {
        setWorkspaceError(
          err instanceof Error ? err.message : "Could not load section LDP Register workspace.",
        );
      } finally {
        setWorkspaceLoading(false);
      }
    },
    [hydrateDutySheet, hydrateObservationSheet, todayIso],
  );

  useEffect(() => {
    if (selectedSectionId) {
      void loadWorkspace(selectedSectionId);
    }
  }, [selectedSectionId, loadWorkspace]);

  const classOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const s of sections) {
      if (!seen.has(s.class_name)) {
        seen.add(s.class_name);
        out.push(s.class_name);
      }
    }
    return out;
  }, [sections]);

  const filteredSections = useMemo(() => {
    if (classFilter === "ALL") return sections;
    return sections.filter((s) => s.class_name === classFilter);
  }, [sections, classFilter]);

  const studentByDisplayLower = useMemo(() => {
    const map = new Map<string, LdpStudentItem>();
    for (const st of workspace?.students ?? []) {
      map.set(st.display_name.toLowerCase(), st);
      if (!map.has(st.full_name.toLowerCase())) {
        map.set(st.full_name.toLowerCase(), st);
      }
    }
    return map;
  }, [workspace?.students]);

  const canEdit = Boolean(workspace?.section.can_edit);

  // --- Duty Roster handlers ---
  const handleSelectSavedDutySheet = (sheetKey: string) => {
    const found = workspace?.duty_sheets.find((s) => s.sheet_key === sheetKey);
    if (found) {
      hydrateDutySheet(found);
      setSaveNotice(null);
      setActionError(null);
    }
  };

  const handleCreateNewMonthSheet = () => {
    const label = newMonthPreset.trim() || "New Month";
    const key = slugifyLdpSheetKey(label);
    const existing = workspace?.duty_sheets.find((s) => s.sheet_key === key);
    if (existing) {
      hydrateDutySheet(existing);
      return;
    }
    const cols = buildDefaultDutyColumns(MAX_LDP_DUTY_COLUMNS);
    setActiveDutyKey(key);
    setDutyMonthLabel(label);
    setDutyColumns(cols);
    setDutyCells(buildDefaultDutyCells(cols));
    setSaveNotice(null);
  };

  const handleAddDutyColumn = () => {
    if (dutyColumns.length >= MAX_LDP_DUTY_COLUMNS) {
      setActionError(
        `Maximum ${MAX_LDP_DUTY_COLUMNS} columns allowed per month on the LDP Duty Roster.`,
      );
      return;
    }
    const nextIdx = dutyColumns.length;
    const newCol: LdpDutyColumn = {
      id: `col-${nextIdx + 1}-${Date.now().toString(36).slice(-3)}`,
      subject: LDP_SUBJECT_CYCLE[nextIdx % LDP_SUBJECT_CYCLE.length],
      date: "",
      teacher_id: "",
      teacher_name: "",
    };
    setDutyColumns((prev) => [...prev, newCol]);
    setDutyCells((prev) => {
      const next: Record<string, Record<string, string>> = {};
      for (const row of LDP_DUTY_ROWS) {
        next[row.duty] = {
          ...(prev[row.duty] || {}),
          [newCol.id]: row.defaultAll ? "All" : "",
        };
      }
      return next;
    });
  };

  const handleUpdateDutyColumn = (
    colId: string,
    field: "subject" | "date" | "teacher_id",
    value: string,
  ) => {
    if (field === "teacher_id") {
      const tName =
        workspace?.teachers?.find((t) => t.teacher_id === value)?.full_name ?? "";
      setDutyColumns((prev) =>
        prev.map((c) =>
          c.id === colId ? { ...c, teacher_id: value, teacher_name: tName } : c,
        ),
      );
      return;
    }
    setDutyColumns((prev) =>
      prev.map((c) => (c.id === colId ? { ...c, [field]: value } : c)),
    );
  };

  const handleUpdateDutyCell = (duty: string, colId: string, value: string) => {
    const incomingParts = value
      .split(",")
      .map((p) => p.trim())
      .filter((p) => {
        const low = p.toLowerCase();
        return Boolean(p) && low !== "all" && low !== "teacher" && !low.startsWith("teacher:");
      });

    // Check duplicate inside same paired cell (e.g. Student 1 == Student 2)
    const seenInCell = new Set<string>();
    for (const p of incomingParts) {
      const low = p.toLowerCase();
      if (seenInCell.has(low)) {
        setActionError(`${p} is already selected in ${duty} on this day.`);
        return;
      }
      seenInCell.add(low);
    }

    // Check duplicate across other duty rows in the same day (column)
    for (const row of LDP_DUTY_ROWS) {
      if (row.duty === duty) continue;
      const otherRaw = (dutyCells[row.duty]?.[colId] ?? "").trim();
      if (!otherRaw) continue;
      const otherParts = otherRaw
        .split(",")
        .map((p) => p.trim().toLowerCase())
        .filter((low) => Boolean(low) && low !== "all" && low !== "teacher" && !low.startsWith("teacher:"));
      for (const p of incomingParts) {
        if (otherParts.includes(p.toLowerCase())) {
          setActionError(
            `${p} is already assigned to "${row.duty}" on this day. A student cannot repeat on the same day.`,
          );
          return;
        }
      }
    }

    setActionError(null);
    setDutyCells((prev) => ({
      ...prev,
      [duty]: {
        ...(prev[duty] || {}),
        [colId]: value,
      },
    }));
  };

  const handleAutoRotateDutyRoster = () => {
    const roster = workspace?.students ?? [];
    if (roster.length === 0) return;
    let cursor = 0;
    const nextStudentName = () => {
      const st = roster[cursor % roster.length];
      cursor += 1;
      return st.display_name;
    };

    setDutyCells((prev) => {
      const next: Record<string, Record<string, string>> = {};
      for (const r of LDP_DUTY_ROWS) {
        next[r.duty] = { ...(prev[r.duty] || {}) };
      }
      // Fill columns that have a date entered, or the first 4 columns if no dates entered yet
      const targetCols = dutyColumns.some((c) => c.date.trim())
        ? dutyColumns.filter((c) => c.date.trim())
        : dutyColumns.slice(0, 4);

      for (const col of targetCols) {
        for (const r of LDP_DUTY_ROWS) {
          if (r.defaultAll) {
            next[r.duty][col.id] = "All";
          } else if (!next[r.duty][col.id]?.trim()) {
            next[r.duty][col.id] = r.pairedHint
              ? `${nextStudentName()}, ${nextStudentName()}`
              : nextStudentName();
          }
        }
      }
      return next;
    });
  };

  const resolveStudentMetaFromCell = useCallback(
    (cellValue: string): { roll_no: string; student_id: string } => {
      const raw = cellValue.trim();
      if (!raw) return { roll_no: "", student_id: "" };
      const exact = studentByDisplayLower.get(raw.toLowerCase());
      if (exact) {
        return {
          roll_no: String(exact.roll_number ?? exact.sr_no),
          student_id: exact.student_id,
        };
      }
      // Handle paired students like "Divya, Evva"
      const parts = raw
        .split(",")
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length > 1) {
        const rolls: string[] = [];
        for (const p of parts) {
          const st = studentByDisplayLower.get(p.toLowerCase());
          if (st) rolls.push(String(st.roll_number ?? st.sr_no));
        }
        return { roll_no: rolls.join(", "), student_id: "" };
      }
      return { roll_no: "", student_id: "" };
    },
    [studentByDisplayLower],
  );

  // Transfer a dated column from Monthly Duty Roster directly into the 15-mark Observation Sheet!
  const handleOpenObservationFromColumn = (col: LdpDutyColumn, colIndex: number) => {
    const dateLabel = col.date.trim() || `Col-${colIndex + 1}`;
    const key = `obs-${slugifyLdpSheetKey(`${dutyMonthLabel}-${dateLabel}-${col.subject}`)}`;
    const existingSaved = workspace?.observation_sheets.find((s) => s.sheet_key === key);
    if (existingSaved) {
      hydrateObservationSheet(existingSaved, workspace?.section.incharge_name ?? "—", todayIso);
      setActiveTab("observation");
      return;
    }

    const transferredRows: LdpObservationRow[] = [];
    let rowIdx = 1;
    for (const duty of STAGE_OBSERVATION_TASKS) {
      const assignedName = (dutyCells[duty]?.[col.id] ?? "").trim();
      if (duty === "Conversation" && assignedName.includes(",")) {
        const pair = assignedName
          .split(",")
          .map((p) => p.trim())
          .filter(Boolean);
        pair.forEach((person, pIdx) => {
          const { roll_no, student_id } = resolveStudentMetaFromCell(person);
          transferredRows.push({
            ...makeEmptyObservationRow(rowIdx, `Conversation (${pIdx + 1})`),
            roll_no: roll_no || String(rowIdx),
            student_id,
            name: person,
          });
          rowIdx += 1;
        });
      } else {
        const { roll_no, student_id } = resolveStudentMetaFromCell(assignedName);
        transferredRows.push({
          ...makeEmptyObservationRow(rowIdx, duty),
          roll_no: roll_no || String(rowIdx),
          student_id,
          name: assignedName,
        });
        rowIdx += 1;
      }
    }

    setActiveObsKey(key);
    setObsIsoDate("");
    setObsDateDisplay(dateLabel);
    setObsSubject(col.subject || "Eng.");
    setObsFromRoster(true);
    setObsRows(transferredRows);
    setStarPerformer("");
    setImprovingStudent("");
    setClassInchargeSign(
      workspace?.section.incharge_name && workspace.section.incharge_name !== "—"
        ? workspace.section.incharge_name
        : "",
    );
    setCoordinatorSign("");
    setPrincipalSign("");
    setActiveTab("observation");
    setSaveNotice(
      `Loaded performers from Duty Roster (${dateLabel} • ${col.subject}) into LDP Observation sheet.`,
    );
  };

  // --- Observation Sheet handlers ---
  const handleSelectSavedObsSheet = (sheetKey: string) => {
    const found = workspace?.observation_sheets.find((s) => s.sheet_key === sheetKey);
    if (found) {
      hydrateObservationSheet(found, workspace?.section.incharge_name ?? "—", todayIso);
      setSaveNotice(null);
      setActionError(null);
    }
  };

  const handleCreateDatedObservationSheet = () => {
    const iso = newObsDateInput.trim() || todayIso;
    const key = `obs-${slugifyLdpSheetKey(iso)}`;
    const existing = workspace?.observation_sheets.find((s) => s.sheet_key === key);
    if (existing) {
      hydrateObservationSheet(existing, workspace?.section.incharge_name ?? "—", iso);
      return;
    }
    hydrateObservationSheet(undefined, workspace?.section.incharge_name ?? "—", iso);
  };

  const handleUpdateObsRow = (
    rowId: string,
    field: keyof LdpObservationRow,
    value: string,
  ) => {
    setObsRows((prev) =>
      prev.map((r) => {
        if (r.id !== rowId) return r;
        const updated: LdpObservationRow = { ...r, [field]: value };
        if (field === "name") {
          const meta = resolveStudentMetaFromCell(value);
          if (meta.student_id) updated.student_id = meta.student_id;
          if (meta.roll_no && !r.roll_no.trim()) updated.roll_no = meta.roll_no;
        }
        if (field === "replacement_name") {
          const meta = resolveStudentMetaFromCell(value);
          updated.replacement_student_id = meta.student_id || "";
        }
        return updated;
      }),
    );
  };

  const handleToggleObsAbsent = (rowId: string) => {
    setObsRows((prev) =>
      prev.map((r) => {
        if (r.id !== rowId) return r;
        const nextAbsent = !r.is_absent;
        return {
          ...r,
          is_absent: nextAbsent,
          replacement_student_id: nextAbsent ? r.replacement_student_id : "",
          replacement_name: nextAbsent ? r.replacement_name : "",
        };
      }),
    );
  };

  const handleUpdateRubricScore = (rowId: string, key: LdpRubricKey, maxMarks: number, raw: string) => {
    if (raw !== "") {
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0) return;
      if (n > maxMarks) raw = String(maxMarks);
    }
    handleUpdateObsRow(rowId, key, raw);
  };

  const handleAutoPickStarPerformer = () => {
    let bestScore = -1;
    let winners: string[] = [];
    for (const r of obsRows) {
      const nm = r.name.trim();
      const tot = computeLdpRowTotal(r);
      if (!nm || tot === null) continue;
      if (tot > bestScore) {
        bestScore = tot;
        winners = [nm];
      } else if (tot === bestScore && !winners.includes(nm)) {
        winners.push(nm);
      }
    }
    if (winners.length > 0) {
      setStarPerformer(winners.join(", "));
    }
  };

  // --- Save & Delete ---
  const handleSaveCurrentSheet = async () => {
    if (!workspace) return;
    setSaving(true);
    setSaveNotice(null);
    setActionError(null);
    try {
      const secId = workspace.section.section_id;
      if (activeTab === "duty_roster") {
        // Require at least one Teacher On Duty for every date column that has a date filled
        const missingTeacherCols = dutyColumns.filter(
          (c) => Boolean(c.date.trim()) && !Boolean((c.teacher_name || c.teacher_id || "").trim()),
        );
        if (missingTeacherCols.length > 0) {
          const labels = missingTeacherCols.map((c) => c.date.trim()).join(", ");
          setActionError(
            `Assign at least one Teacher On Duty for every dated column before saving (missing teacher on: ${labels}).`,
          );
          setSaving(false);
          return;
        }

        // Require at least one Teacher assigned inside an LDP task row for every dated column
        const missingTaskTeacherCols = dutyColumns.filter((c) => {
          if (!c.date.trim()) return false;
          return !LDP_DUTY_ROWS.some((r) => {
            const v = (dutyCells[r.duty]?.[c.id] ?? "").trim();
            return v
              .split(",")
              .map((p) => p.trim())
              .some((p) => p.startsWith("Teacher:") && p.slice("Teacher:".length).trim().length > 0);
          });
        });
        if (missingTaskTeacherCols.length > 0) {
          const labels = missingTaskTeacherCols.map((c) => c.date.trim()).join(", ");
          setActionError(
            `Select "Teacher" in at least one LDP task row for every dated column before saving (missing on: ${labels}).`,
          );
          setSaving(false);
          return;
        }

        // Block duplicate students within the same day (column)
        const dupErrors: string[] = [];
        for (const c of dutyColumns) {
          if (!c.date.trim()) continue;
          const seen = new Set<string>();
          const dups: string[] = [];
          for (const r of LDP_DUTY_ROWS) {
            const raw = (dutyCells[r.duty]?.[c.id] ?? "").trim();
            if (!raw) continue;
            for (const part of raw.split(",").map((p) => p.trim()).filter(Boolean)) {
              const low = part.toLowerCase();
              if (low === "all" || low === "teacher" || low.startsWith("teacher:")) continue;
              if (seen.has(low) && !dups.includes(part)) {
                dups.push(part);
              }
              seen.add(low);
            }
          }
          if (dups.length > 0) {
            dupErrors.push(`${c.date.trim()} (${dups.join(", ")})`);
          }
        }
        if (dupErrors.length > 0) {
          setActionError(
            `A student cannot be repeated on the same day. Remove duplicates in: ${dupErrors.join("; ")}.`,
          );
          setSaving(false);
          return;
        }
        const key = slugifyLdpSheetKey(activeDutyKey || dutyMonthLabel);
        const saved = await saveLdpSheet(secId, "duty_roster", key, {
          title: `LDP Duty Roster — ${dutyMonthLabel}`,
          sheet_date: null,
          month_label: dutyMonthLabel,
          columns_json: dutyColumns.slice(0, MAX_LDP_DUTY_COLUMNS),
          entries_json: { cells: dutyCells },
          meta_json: { class_label: workspace.section.label },
        });
        setActiveDutyKey(saved.sheet_key);
        setWorkspace((prev) => {
          if (!prev) return prev;
          const others = prev.duty_sheets.filter((s) => s.sheet_key !== saved.sheet_key);
          return { ...prev, duty_sheets: [saved, ...others] };
        });
        setSaveNotice(`Saved Monthly LDP Duty Roster (${dutyMonthLabel}).`);
      } else {
        const presentRemarks = obsRows.filter((r) => {
          const rm = (r.remark ?? "").trim();
          if (!rm) return false;
          if (!r.is_absent) return true;
          const hasRepl = Boolean(
            (r.replacement_student_id ?? "").trim() || (r.replacement_name ?? "").trim(),
          );
          return hasRepl && rm.toLowerCase() !== "absent for assigned duty";
        }).length;
        if (presentRemarks < 4) {
          setActionError(
            `Please enter at least 4 remarks for present students before submitting the LDP observation mark sheet (currently ${presentRemarks}/4 filled).`,
          );
          setSaving(false);
          return;
        }
        const key = slugifyLdpSheetKey(activeObsKey || `obs-${obsDateDisplay || todayIso}`);
        const validIso = /^\d{4}-\d{2}-\d{2}$/.test(obsIsoDate) ? obsIsoDate : null;
        const saved = await saveLdpSheet(secId, "observation", key, {
          title: `LDP Observation — ${obsDateDisplay || validIso || "Sheet"}`,
          sheet_date: validIso,
          month_label: "",
          columns_json: LDP_RUBRIC_COLUMNS,
          entries_json: { rows: obsRows },
          meta_json: {
            date_label: obsDateDisplay,
            subject_label: obsSubject,
            from_roster: obsFromRoster,
            star_performer: starPerformer,
            improving_student: improvingStudent,
            class_incharge: classInchargeSign,
            coordinator: coordinatorSign,
            principal: principalSign,
          },
        });
        setActiveObsKey(saved.sheet_key);
        setWorkspace((prev) => {
          if (!prev) return prev;
          const others = prev.observation_sheets.filter((s) => s.sheet_key !== saved.sheet_key);
          return { ...prev, observation_sheets: [saved, ...others] };
        });
        setSaveNotice(`Saved LDP Observation Sheet (${obsDateDisplay || validIso}).`);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not save LDP Register sheet.");
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCurrentSheet = async () => {
    if (!workspace) return;
    const secId = workspace.section.section_id;
    const key = activeTab === "duty_roster" ? activeDutyKey : activeObsKey;
    const isSaved =
      activeTab === "duty_roster"
        ? workspace.duty_sheets.some((s) => s.sheet_key === key)
        : workspace.observation_sheets.some((s) => s.sheet_key === key);
    if (!isSaved) return;

    setSaving(true);
    setActionError(null);
    try {
      await deleteLdpSheet(secId, activeTab, key);
      const refreshed = await getLdpSectionWorkspace(secId);
      setWorkspace(refreshed);
      if (activeTab === "duty_roster") {
        hydrateDutySheet(
          refreshed.duty_sheets[0],
          [
            "January", "February", "March", "April", "May", "June",
            "July", "August", "September", "October", "November", "December",
          ][new Date().getMonth()] ?? "April",
        );
      } else {
        hydrateObservationSheet(
          refreshed.observation_sheets[0],
          refreshed.section.incharge_name,
          todayIso,
        );
      }
      setSaveNotice("Deleted register sheet.");
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not delete sheet.");
    } finally {
      setSaving(false);
    }
  };

  if (sectionsLoading) {
    return (
      <Card>
        <p className="text-xs text-slate-500">Loading LDP Observation Register...</p>
      </Card>
    );
  }

  if (sectionsError) {
    return (
      <Alert tone="error" title="Could not load LDP Observation Register">
        {sectionsError}
      </Alert>
    );
  }

  if (sections.length === 0) {
    return (
      <Card className="py-8 text-center space-y-2">
        <Sparkles className="mx-auto h-7 w-7 text-slate-400" />
        <h3 className="text-sm font-extrabold text-slate-900">
          No Class Sections Assigned for LDP Observation
        </h3>
        <p className="mx-auto max-w-md text-xs text-slate-500">
          Once you are assigned as Class Incharge or Subject Teacher for a class section, its
          Monthly LDP Duty Roster and 15-Mark Stage Observation Register will open here.
        </p>
      </Card>
    );
  }

  const currentDutySaved = Boolean(
    workspace?.duty_sheets.some((s) => s.sheet_key === activeDutyKey),
  );
  const currentObsSaved = Boolean(
    workspace?.observation_sheets.some((s) => s.sheet_key === activeObsKey),
  );

  return (
    <div className="min-w-0 max-w-full space-y-4">
      <LdpDutyDispatchPanel />
      {/* Datalists for fast student & task autocomplete */}
      <datalist id={datalistId}>
        <option value="All" />
        {(workspace?.students ?? []).map((st) => (
          <option
            key={st.student_id}
            value={st.display_name}
            label={`${st.display_name} (${st.admission_no})`}
          />
        ))}
      </datalist>
      <datalist id={taskDatalistId}>
        {LDP_DUTY_ROWS.map((r) => (
          <option key={r.duty} value={r.duty} />
        ))}
      </datalist>

      {/* Top Section & Register Mode Bar */}
      <Card className="space-y-3 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-100 text-amber-800">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-extrabold text-slate-900">
                  LDP Observation Register
                </h2>
                {sessionName ? <Badge tone="blue">Session {sessionName}</Badge> : null}
                {workspace ? (
                  <Badge tone="green">{workspace.students.length} Students</Badge>
                ) : null}
              </div>
              {workspace ? (
                <p className="text-xs text-slate-500">
                  Class: <strong>{workspace.section.label}</strong> • Class Incharge:{" "}
                  <strong>{workspace.section.incharge_name}</strong> • LDP Teacher:{" "}
                  <strong>{workspace.section.ldp_teacher_name}</strong>
                </p>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isInspector && classOptions.length > 1 ? (
              <select
                aria-label="Filter Class"
                value={classFilter}
                onChange={(e) => {
                  const nextCls = e.target.value;
                  setClassFilter(nextCls);
                  const list =
                    nextCls === "ALL"
                      ? sections
                      : sections.filter((s) => s.class_name === nextCls);
                  if (list.length > 0 && !list.some((s) => s.section_id === selectedSectionId)) {
                    setSelectedSectionId(list[0].section_id);
                  }
                }}
                className="rounded-lg border border-slate-300 bg-white py-1.5 pr-8 pl-2.5 text-xs font-semibold text-slate-800"
              >
                <option value="ALL">All Classes ({sections.length})</option>
                {classOptions.map((clsName) => (
                  <option key={clsName} value={clsName}>
                    Class {clsName}
                  </option>
                ))}
              </select>
            ) : null}

            <select
              aria-label="Select Section"
              value={selectedSectionId}
              onChange={(e) => setSelectedSectionId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white py-1.5 pr-8 pl-2.5 text-xs font-bold text-slate-900"
            >
              {filteredSections.map((sec) => (
                <option key={sec.section_id} value={sec.section_id}>
                  {sec.label} ({sec.student_count} stu)
                </option>
              ))}
            </select>

            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => window.print()}
            >
              <Printer className="mr-1.5 h-3.5 w-3.5" />
              Print Sheet
            </Button>

            {canEdit ? (
              <Button
                type="button"
                size="sm"
                onClick={() => void handleSaveCurrentSheet()}
                disabled={saving || workspaceLoading}
              >
                <Save className="mr-1.5 h-3.5 w-3.5" />
                {saving ? "Saving..." : "Save Sheet"}
              </Button>
            ) : null}
          </div>
        </div>

        {/* Two Physical Register Page Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-3">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setActiveTab("duty_roster")}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                activeTab === "duty_roster"
                  ? "border-blue-600 bg-blue-600 text-white shadow-2xs"
                  : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
              }`}
            >
              <Calendar className="h-3.5 w-3.5" />
              <span>1. Monthly LDP Duty Roster (19 Duties)</span>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] ${
                  activeTab === "duty_roster"
                    ? "bg-white/20 text-white"
                    : "bg-slate-200 text-slate-700"
                }`}
              >
                {workspace?.duty_sheets.length ?? 0}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("observation")}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-bold transition ${
                activeTab === "observation"
                  ? "border-blue-600 bg-blue-600 text-white shadow-2xs"
                  : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
              }`}
            >
              <ClipboardList className="h-3.5 w-3.5" />
              <span>2. LDP Observation Sheet (15 Marks)</span>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] ${
                  activeTab === "observation"
                    ? "bg-white/20 text-white"
                    : "bg-slate-200 text-slate-700"
                }`}
              >
                {workspace?.observation_sheets.length ?? 0}
              </span>
            </button>
          </div>

          <p className="text-[11px] text-slate-500">
            {activeTab === "duty_roster"
              ? "Tip: Enter dates at top and click 'Observe →' on any column to open its 15-mark Stage Observation sheet."
              : "Scores auto-sum out of 15 (2+2+2+2+2+2+3). Supports half-marks like 0.5, 1.5, 2.5."}
          </p>
        </div>
      </Card>

      {saveNotice ? (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-900 print:hidden">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          <span>{saveNotice}</span>
        </div>
      ) : null}

      {actionError ? (
        <Alert tone="error" title="Action Failed">
          {actionError}
        </Alert>
      ) : null}

      {workspaceError ? (
        <Alert tone="error" title="Workspace Error">
          {workspaceError}
        </Alert>
      ) : null}

      {workspaceLoading || !workspace ? (
        <Card>
          <p className="text-xs text-slate-500">Loading section register pages...</p>
        </Card>
      ) : activeTab === "duty_roster" ? (
        /* =====================================================================
           SHEET TYPE 1: MONTHLY LDP DUTY ROSTER (19 DUTIES × SUBJECT/DATE COLS)
           ===================================================================== */
        <div className="space-y-3">
          {/* Month Sheet Selector & Smart Controls */}
          <Card className="flex flex-wrap items-center justify-between gap-2 py-2.5 print:hidden">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold text-slate-600">Month Sheets:</span>
              {workspace.duty_sheets.map((sh) => (
                <button
                  key={sh.sheet_key}
                  type="button"
                  onClick={() => handleSelectSavedDutySheet(sh.sheet_key)}
                  className={`cursor-pointer rounded-lg border px-2.5 py-1 text-xs font-bold transition ${
                    sh.sheet_key === activeDutyKey
                      ? "border-slate-900 bg-slate-900 text-white"
                      : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {sh.month_label || sh.title}
                </button>
              ))}
              {!currentDutySaved ? (
                <Badge tone="amber">Draft: {dutyMonthLabel}</Badge>
              ) : null}
            </div>

            {canEdit ? (
              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  aria-label="Select Month Preset"
                  value={newMonthPreset}
                  onChange={(e) => {
                    const m = e.target.value;
                    setNewMonthPreset(m);
                    setDutyMonthLabel(m);
                  }}
                  className="rounded-lg border border-slate-300 bg-white py-1 pr-7 pl-2 text-xs font-semibold text-slate-800"
                >
                  {LDP_MONTH_PRESETS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={handleCreateNewMonthSheet}
                >
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  New Month Sheet
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={handleAutoRotateDutyRoster}
                  title="Automatically rotate enrolled students across empty duty cells"
                >
                  <Wand2 className="mr-1 h-3.5 w-3.5" />
                  Auto-Rotate Roster
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={handleAddDutyColumn}
                  disabled={dutyColumns.length >= MAX_LDP_DUTY_COLUMNS}
                  title={`Maximum ${MAX_LDP_DUTY_COLUMNS} columns per month`}
                >
                  <Plus className="mr-1 h-3.5 w-3.5" />
                  Add Date Col ({dutyColumns.length}/{MAX_LDP_DUTY_COLUMNS})
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const ok = printLdpDutyRosterPdf({
                      classLabel: workspace.section.label,
                      monthLabel: dutyMonthLabel,
                      inchargeName: workspace.section.incharge_name,
                      ldpTeacherName: workspace.section.ldp_teacher_name,
                      columns: dutyColumns,
                      cells: dutyCells,
                    });
                    if (!ok) {
                      setActionError("Please allow pop-ups in your browser to download the LDP Duty PDF.");
                    }
                  }}
                >
                  <Download className="mr-1 h-3.5 w-3.5" />
                  Download PDF
                </Button>
                {currentDutySaved ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => void handleDeleteCurrentSheet()}
                    disabled={saving}
                  >
                    <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                  </Button>
                ) : null}
              </div>
            ) : null}
          </Card>

          {/* Physical Register Paper Sheet: Monthly Duty Roster */}
          <div className="min-w-0 max-w-full overflow-hidden rounded-xl border-2 border-slate-800 bg-white p-4 shadow-xs">
            {/* Authentic Paper Header: Class:- ... Month:- ... */}
            <div className="mb-3 flex flex-wrap items-baseline justify-between gap-4 border-b-2 border-slate-800 pb-2">
              <div className="text-sm font-extrabold tracking-wide text-slate-900">
                Class:-{" "}
                <span className="underline decoration-dotted underline-offset-4">
                  {workspace.section.label}
                </span>
              </div>
              <div className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
                <span>Month:-</span>
                <input
                  type="text"
                  aria-label="Month Label"
                  value={dutyMonthLabel}
                  disabled={!canEdit}
                  onChange={(e) => setDutyMonthLabel(e.target.value)}
                  placeholder="Select month"
                  className="w-40 border-b border-dashed border-slate-600 bg-transparent px-1 py-0.5 text-sm font-bold text-blue-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="w-full overflow-x-auto pb-1">
              <table
                style={{
                  width: `${228 + dutyColumns.length * 168}px`,
                  minWidth: "100%",
                }}
                className="table-fixed border-separate border-spacing-0 border-t border-l border-slate-800 text-xs"
              >
                <colgroup>
                  <col style={{ width: "228px" }} />
                  {dutyColumns.map((col) => (
                    <col key={col.id} style={{ width: "168px" }} />
                  ))}
                </colgroup>
                <thead>
                  {/* Row 1: Subject | Eng. | Sci. | Maths | S.St. ... */}
                  <tr className="bg-slate-100">
                    <th className="w-[228px] border-r-2 border-b border-slate-800 bg-slate-100 px-3 py-2 text-left text-xs font-extrabold normal-case tracking-normal text-slate-900 sm:sticky sm:left-0 sm:z-10">
                      Subject
                    </th>
                    {dutyColumns.map((col) => (
                      <th
                        key={col.id}
                        className="w-[168px] border-r border-b border-slate-800 bg-slate-100 p-1.5 text-center text-xs font-bold normal-case tracking-normal text-slate-900"
                      >
                        <input
                          type="text"
                          size={1}
                          value={col.subject}
                          disabled={!canEdit}
                          onChange={(e) =>
                            handleUpdateDutyColumn(col.id, "subject", e.target.value)
                          }
                          aria-label={`Subject ${col.id}`}
                          className="block w-full min-w-0 rounded bg-transparent px-1.5 py-0.5 text-center text-xs font-extrabold text-slate-900 focus:bg-white focus:outline-none"
                        />
                      </th>
                    ))}
                  </tr>

                  {/* Row 2: Duties / Date | 24/4 | 25/4 ... + Observe -> trigger */}
                  <tr className="bg-slate-50">
                    <th className="w-[228px] border-r-2 border-b border-slate-800 bg-slate-50 px-3 py-2 text-left align-middle text-xs font-extrabold normal-case tracking-normal text-slate-900 sm:sticky sm:left-0 sm:z-10">
                      Duties / Date
                    </th>
                    {dutyColumns.map((col, idx) => {
                      const rawDt = (col.date || "").trim();
                      const toIso = (val: string) => {
                        if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
                        const m = val.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
                        if (m) {
                          return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
                        }
                        return "";
                      };
                      return (
                        <th
                          key={col.id}
                          className="w-[168px] border-r border-b border-slate-800 bg-slate-50 p-1.5 text-center align-top normal-case tracking-normal"
                        >
                          <div className="flex flex-col items-stretch gap-1.5">
                            <input
                              type="date"
                              value={toIso(rawDt)}
                              disabled={!canEdit}
                              onChange={(e) => handleUpdateDutyColumn(col.id, "date", e.target.value)}
                              aria-label={`Date column ${idx + 1}`}
                              className="block h-7 w-full min-w-0 rounded border border-slate-300 bg-white px-1.5 text-center text-[11px] font-bold text-blue-900 focus:border-blue-600 focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => handleOpenObservationFromColumn(col, idx)}
                              className="inline-flex h-6 w-full cursor-pointer items-center justify-center gap-1 rounded border border-blue-200 bg-blue-50 px-2 text-[11px] font-bold text-blue-700 transition hover:border-blue-300 hover:bg-blue-100 print:hidden"
                              title="Open 15-Mark LDP Observation sheet for this date & subject"
                            >
                              <span>Observe</span>
                              <ArrowRight className="h-3 w-3 shrink-0" />
                            </button>
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                  {/* Row 3: Teacher On Duty (required — at least 1 teacher per day) */}
                  <tr className="bg-indigo-50/70">
                    <th className="w-[228px] border-r-2 border-b-2 border-slate-800 bg-indigo-50 px-3 py-2 text-left align-middle text-xs font-extrabold normal-case tracking-normal text-indigo-950 sm:sticky sm:left-0 sm:z-10">
                      Teacher On Duty *
                    </th>
                    {dutyColumns.map((col, idx) => {
                      const hasDate = Boolean(col.date.trim());
                      const missing = hasDate && !col.teacher_id && !col.teacher_name;
                      return (
                        <th
                          key={`t-${col.id}`}
                          className={`w-[168px] border-r border-b-2 border-slate-800 p-1.5 text-center align-middle normal-case tracking-normal ${
                            missing ? "bg-rose-50" : "bg-indigo-50/60"
                          }`}
                        >
                          <select
                            aria-label={`Teacher On Duty column ${idx + 1}`}
                            value={col.teacher_id || ""}
                            disabled={!canEdit}
                            onChange={(e) =>
                              handleUpdateDutyColumn(col.id, "teacher_id", e.target.value)
                            }
                            className={`block h-7 w-full min-w-0 rounded border bg-white px-1.5 text-[11px] font-semibold focus:outline-none ${
                              missing
                                ? "border-rose-400 text-rose-800 ring-1 ring-rose-300"
                                : "border-indigo-200 text-indigo-950 focus:border-indigo-500"
                            }`}
                          >
                            <option value="">
                              {missing ? "Required: Select teacher" : "Select teacher..."}
                            </option>
                            {(workspace.teachers ?? []).map((t) => (
                              <option key={t.teacher_id} value={t.teacher_id}>
                                {t.full_name}
                              </option>
                            ))}
                          </select>
                        </th>
                      );
                    })}
                  </tr>
                </thead>

                <tbody>
                  {LDP_DUTY_ROWS.map((row) => (
                    <tr
                      key={row.duty}
                      className={row.defaultAll ? "bg-slate-50" : "group bg-white hover:bg-blue-50/40"}
                    >
                      <td
                        className={`w-[228px] border-r-2 border-b border-slate-800 px-3 py-1.5 font-bold text-slate-900 sm:sticky sm:left-0 sm:z-10 ${
                          row.defaultAll ? "bg-slate-50" : "bg-white group-hover:bg-blue-50"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="whitespace-nowrap">{row.duty}</span>
                          {row.pairedHint ? (
                            <span className="shrink-0 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 print:hidden">
                              Pair
                            </span>
                          ) : null}
                        </div>
                      </td>
                      {dutyColumns.map((col, idx) => {
                        const cellVal = dutyCells[row.duty]?.[col.id] ?? "";
                        const rosterStudents = workspace?.students ?? [];
                        const knownNames = new Set(rosterStudents.map((s) => s.display_name));
                        const allTeachers = workspace?.teachers ?? [];
                        const isTeacherVal = (v: string) => {
                          const t = v.trim();
                          return t === "Teacher" || t.startsWith("Teacher:");
                        };
                        const extractTeacherName = (v: string) => {
                          const t = v.trim();
                          return t.startsWith("Teacher:") ? t.slice("Teacher:".length).trim() : "";
                        };

                        if (row.pairedHint) {
                          const parts = cellVal
                            .split(",")
                            .map((p) => p.trim());
                          const firstVal = parts[0] ?? "";
                          const secondVal = parts[1] ?? "";
                          const updatePair = (p1: string, p2: string) => {
                            const combined = [p1.trim(), p2.trim()].filter(Boolean).join(", ");
                            handleUpdateDutyCell(row.duty, col.id, combined);
                          };
                          const renderPairSlot = (
                            slotVal: string,
                            slotNum: 1 | 2,
                            onUpdate: (next: string) => void,
                          ) => {
                            const slotIsTeacher = isTeacherVal(slotVal);
                            const slotTeacherName = extractTeacherName(slotVal);
                            return (
                              <div className="flex flex-col gap-0.5">
                                <select
                                  value={slotIsTeacher ? "Teacher" : slotVal}
                                  disabled={!canEdit}
                                  aria-label={`${row.duty} student ${slotNum} column ${idx + 1}`}
                                  onChange={(e) => {
                                    const picked = e.target.value;
                                    if (picked === "Teacher") {
                                      onUpdate("Teacher");
                                    } else {
                                      onUpdate(picked);
                                    }
                                  }}
                                  className={`block h-6 w-full min-w-0 rounded border px-1 text-[11px] font-medium focus:border-blue-600 focus:outline-none disabled:bg-slate-50 ${
                                    slotIsTeacher
                                      ? "border-indigo-300 bg-indigo-50/70 text-indigo-950"
                                      : "border-slate-200 bg-white text-slate-900"
                                  }`}
                                >
                                  <option value="">Student {slotNum}...</option>
                                  <option value="Teacher">Teacher</option>
                                  {slotVal && !slotIsTeacher && !knownNames.has(slotVal) ? (
                                    <option value={slotVal}>{slotVal}</option>
                                  ) : null}
                                  {rosterStudents.map((st) => (
                                    <option key={st.student_id} value={st.display_name}>
                                      {st.display_name}
                                    </option>
                                  ))}
                                </select>
                                {slotIsTeacher ? (
                                  <select
                                    value={slotTeacherName}
                                    disabled={!canEdit}
                                    aria-label={`${row.duty} teacher ${slotNum} column ${idx + 1}`}
                                    onChange={(e) => {
                                      const tn = e.target.value.trim();
                                      onUpdate(tn ? `Teacher: ${tn}` : "Teacher");
                                    }}
                                    className="block h-6 w-full min-w-0 rounded border border-indigo-300 bg-white px-1 text-[11px] font-semibold text-indigo-900 focus:border-indigo-600 focus:outline-none disabled:bg-slate-50"
                                  >
                                    <option value="">Select teacher...</option>
                                    {allTeachers.map((t) => (
                                      <option key={t.teacher_id} value={t.full_name}>
                                        {t.full_name}
                                      </option>
                                    ))}
                                  </select>
                                ) : null}
                              </div>
                            );
                          };
                          return (
                            <td
                              key={col.id}
                              className="w-[168px] border-r border-b border-slate-800 p-1"
                            >
                              <div className="flex flex-col gap-1">
                                {renderPairSlot(firstVal, 1, (v) => updatePair(v, secondVal))}
                                {renderPairSlot(secondVal, 2, (v) => updatePair(firstVal, v))}
                              </div>
                            </td>
                          );
                        }

                        const cellIsTeacher = isTeacherVal(cellVal);
                        const cellTeacherName = extractTeacherName(cellVal);
                        const isDefaultAllValue =
                          Boolean(row.defaultAll) && cellVal.trim().toLowerCase() === "all";
                        const hasLegacyValue =
                          Boolean(cellVal.trim()) &&
                          !cellIsTeacher &&
                          cellVal.trim().toLowerCase() !== "all" &&
                          !knownNames.has(cellVal);

                        return (
                          <td
                            key={col.id}
                            className="w-[168px] border-r border-b border-slate-800 p-1 align-top"
                          >
                            <div className="flex flex-col gap-1">
                              <select
                                value={cellIsTeacher ? "Teacher" : cellVal}
                                title={cellVal || undefined}
                                disabled={!canEdit}
                                onChange={(e) => {
                                  const picked = e.target.value;
                                  handleUpdateDutyCell(row.duty, col.id, picked);
                                }}
                                aria-label={`${row.duty} column ${idx + 1}`}
                                className={`block h-7 w-full min-w-0 rounded border px-1.5 text-xs focus:border-blue-600 focus:outline-none disabled:bg-slate-50 ${
                                  cellIsTeacher
                                    ? "border-indigo-300 bg-indigo-50/70 font-semibold text-indigo-950"
                                    : isDefaultAllValue
                                      ? "border-slate-200 bg-white font-extrabold tracking-wide text-slate-700"
                                      : cellVal
                                        ? "border-slate-200 bg-white font-semibold text-slate-900"
                                        : "border-slate-200 bg-white text-slate-400"
                                }`}
                              >
                                {row.defaultAll ? (
                                  <option value="All">All</option>
                                ) : (
                                  <option value="">Select student...</option>
                                )}
                                <option value="Teacher">Teacher</option>
                                {hasLegacyValue ? (
                                  <option value={cellVal}>{cellVal}</option>
                                ) : null}
                                {rosterStudents.map((st) => (
                                  <option key={st.student_id} value={st.display_name}>
                                    {st.display_name}
                                  </option>
                                ))}
                              </select>
                              {cellIsTeacher ? (
                                <select
                                  value={cellTeacherName}
                                  disabled={!canEdit}
                                  aria-label={`${row.duty} select teacher column ${idx + 1}`}
                                  onChange={(e) => {
                                    const tn = e.target.value.trim();
                                    handleUpdateDutyCell(
                                      row.duty,
                                      col.id,
                                      tn ? `Teacher: ${tn}` : "Teacher",
                                    );
                                  }}
                                  className="block h-7 w-full min-w-0 rounded border border-indigo-300 bg-white px-1.5 text-[11px] font-semibold text-indigo-900 focus:border-indigo-600 focus:outline-none disabled:bg-slate-50"
                                >
                                  <option value="">Select teacher...</option>
                                  {allTeachers.map((t) => (
                                    <option key={t.teacher_id} value={t.full_name}>
                                      {t.full_name}
                                    </option>
                                  ))}
                                </select>
                              ) : null}
                            </div>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        /* =====================================================================
           SHEET TYPE 2: DATED 15-MARK LDP OBSERVATION RUBRIC SHEET
           ===================================================================== */
        <div className="space-y-3">
          {/* Saved Observation Sheets & Quick Sync Controls */}
          <Card className="space-y-2.5 py-2.5 print:hidden">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-bold text-slate-600">Observation Dates:</span>
                {workspace.observation_sheets.map((sh) => {
                  const meta = (sh.meta_json || {}) as Record<string, unknown>;
                  const lbl =
                    String(meta.date_label || "") ||
                    (sh.sheet_date ? formatShortPaperDate(sh.sheet_date) : sh.title);
                  const subj = String(meta.subject_label || "");
                  return (
                    <button
                      key={sh.sheet_key}
                      type="button"
                      onClick={() => handleSelectSavedObsSheet(sh.sheet_key)}
                      className={`cursor-pointer rounded-lg border px-2.5 py-1 text-xs font-bold transition ${
                        sh.sheet_key === activeObsKey
                          ? "border-slate-900 bg-slate-900 text-white"
                          : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      {lbl}
                      {subj ? ` (${subj})` : ""}
                    </button>
                  );
                })}
                {!currentObsSaved ? (
                  <Badge tone="amber">
                    Draft: {obsDateDisplay || "Unsaved"} ({obsSubject})
                  </Badge>
                ) : null}
              </div>

              {canEdit ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <Input
                    type="date"
                    aria-label="New Observation Date"
                    value={newObsDateInput}
                    onChange={(e) => setNewObsDateInput(e.target.value)}
                    className="h-8 w-36 text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={handleCreateDatedObservationSheet}
                  >
                    <Plus className="mr-1 h-3.5 w-3.5" />
                    New Date Sheet
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      setObsRows((prev) => [...prev, makeEmptyObservationRow(prev.length + 1)])
                    }
                  >
                    <Plus className="mr-1 h-3.5 w-3.5" />
                    Add Row
                  </Button>
                  {currentObsSaved ? (
                    <Button
                      type="button"
                      size="sm"
                      variant="secondary"
                      onClick={() => void handleDeleteCurrentSheet()}
                      disabled={saving}
                    >
                      <Trash2 className="h-3.5 w-3.5 text-rose-600" />
                    </Button>
                  ) : null}
                </div>
              ) : null}
            </div>

            {/* Pull directly from any dated column in active Monthly Duty Roster */}
            {canEdit && dutyColumns.some((c) => c.date.trim()) ? (
              <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2">
                <RefreshCw className="h-3.5 w-3.5 text-blue-600" />
                <span className="text-[11px] font-semibold text-slate-600">
                  Pull Performers from {dutyMonthLabel} Duty Roster:
                </span>
                {dutyColumns
                  .map((col, idx) => ({ col, idx }))
                  .filter(({ col }) => col.date.trim())
                  .map(({ col, idx }) => (
                    <button
                      key={col.id}
                      type="button"
                      onClick={() => handleOpenObservationFromColumn(col, idx)}
                      className="cursor-pointer rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-[11px] font-bold text-blue-700 hover:bg-blue-100"
                    >
                      {col.date} ({col.subject})
                    </button>
                  ))}
              </div>
            ) : null}
          </Card>

          {/* Physical Register Paper Sheet: LDP Observation (15 Marks) */}
          <div className="min-w-0 max-w-full overflow-hidden rounded-xl border-2 border-slate-800 bg-white p-4 shadow-xs">
            {/* Paper Header: Date top-left, LDP Observation centered, Subject top-right */}
            <div className="mb-3 grid grid-cols-1 items-end gap-2 border-b-2 border-slate-800 pb-2.5 sm:grid-cols-3">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-800">
                <span>Date:</span>
                <input
                  type="text"
                  aria-label="Observation Date Label"
                  value={obsDateDisplay}
                  disabled={!canEdit}
                  onChange={(e) => setObsDateDisplay(e.target.value)}
                  placeholder="24/4/26"
                  className="w-28 border-b border-dashed border-slate-600 bg-transparent px-1 py-0.5 text-sm font-extrabold text-blue-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div className="text-center">
                <h3 className="text-lg font-black tracking-wide text-slate-900 uppercase">
                  LDP Observation
                </h3>
                <p className="text-[11px] font-semibold text-slate-600">
                  Class: {workspace.section.label}
                </p>
              </div>

              <div className="flex items-center justify-start gap-2 text-xs font-bold text-slate-800 sm:justify-end">
                <span>Subject:</span>
                <select
                  aria-label="Observation Subject"
                  value={obsSubject}
                  disabled={!canEdit}
                  onChange={(e) => setObsSubject(e.target.value)}
                  className="rounded border border-slate-400 bg-white py-0.5 pr-7 pl-2 text-xs font-extrabold text-slate-900"
                >
                  {LDP_SUBJECT_CYCLE.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                  <option value="LDP">LDP</option>
                </select>
              </div>
            </div>

            {/* 14-Column Stage Rubric Table (generous widths, zero overlap, sticky left) */}
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-500">
                Scroll horizontally to view all criteria, remarks, and call buttons.
              </span>
              {(() => {
                const count = obsRows.filter((r) => {
                  const rm = (r.remark ?? "").trim();
                  if (!rm) return false;
                  if (!r.is_absent) return true;
                  const hasRepl = Boolean(
                    (r.replacement_student_id ?? "").trim() || (r.replacement_name ?? "").trim(),
                  );
                  return hasRepl && rm.toLowerCase() !== "absent for assigned duty";
                }).length;
                const missingTasks = STAGE_OBSERVATION_TASKS.filter(
                  (t) => !obsRows.some((r) => r.task.trim().toLowerCase() === t.toLowerCase()),
                );
                return (
                  <div className="flex flex-wrap items-center gap-2">
                    {canEdit && missingTasks.length > 0 ? (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          setObsRows((prev) => [
                            ...prev,
                            ...missingTasks.map((t, i) =>
                              makeEmptyObservationRow(prev.length + i + 1, t),
                            ),
                          ])
                        }
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Restore Missing Tasks ({missingTasks.length})
                      </Button>
                    ) : null}
                    <Badge tone={count >= 4 ? "green" : "amber"}>
                      Present Remarks: {count} / 4 min
                    </Badge>
                  </div>
                );
              })()}
            </div>
            <div className="w-full overflow-x-auto rounded-lg border border-slate-300 pb-1">
              <table className="w-full min-w-[1620px] table-fixed border-collapse text-xs">
                <colgroup>
                  <col style={{ width: "58px" }} />
                  <col style={{ width: "248px" }} />
                  <col style={{ width: "176px" }} />
                  {LDP_RUBRIC_COLUMNS.map((col) => (
                    <col key={col.key} style={{ width: "100px" }} />
                  ))}
                  <col style={{ width: "104px" }} />
                  <col style={{ width: "228px" }} />
                  <col className="print:hidden" style={{ width: "82px" }} />
                </colgroup>
                <thead>
                  <tr className="bg-slate-100 text-slate-900">
                    <th className="sticky left-0 z-20 border border-slate-300 bg-slate-100 px-1.5 py-2.5 text-center text-[11px] font-extrabold whitespace-normal normal-case tracking-normal text-slate-900">
                      Roll
                    </th>
                    <th className="sticky left-[58px] z-20 border border-slate-300 bg-slate-100 px-2.5 py-2.5 text-left text-[11px] font-extrabold whitespace-normal normal-case tracking-normal text-slate-900 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.08)]">
                      Student Name &amp; Status
                    </th>
                    <th className="border border-slate-300 px-2.5 py-2.5 text-left text-[11px] font-extrabold whitespace-normal normal-case tracking-normal text-slate-900">
                      LDP Task
                    </th>
                    {LDP_RUBRIC_COLUMNS.map((col) => (
                      <th
                        key={col.key}
                        className="border border-slate-300 px-1.5 py-2.5 text-center text-[11px] font-extrabold leading-tight whitespace-normal break-words normal-case tracking-normal text-slate-900"
                      >
                        <div>{col.shortLabel}</div>
                        <div className="mt-0.5 text-[10px] font-bold text-slate-600">
                          ({col.maxMarks})
                        </div>
                      </th>
                    ))}
                    <th className="border border-slate-300 bg-amber-50 px-1.5 py-2.5 text-center text-[11px] font-black leading-tight whitespace-normal normal-case tracking-normal text-slate-900">
                      <div>Total</div>
                      <div className="mt-0.5 text-[10px]">(15)</div>
                    </th>
                    <th className="border border-slate-300 px-2.5 py-2.5 text-left text-[11px] font-extrabold whitespace-normal normal-case tracking-normal text-slate-900">
                      Remark
                    </th>
                    <th className="border border-slate-300 px-2 py-2.5 text-center text-[11px] font-extrabold whitespace-normal normal-case tracking-normal text-slate-900 print:hidden">
                      Call
                    </th>
                  </tr>
                </thead>

                <tbody>
                  {obsRows.map((row, idx) => {
                    const rowTotal = computeLdpRowTotal(row);
                    const replStudent = row.replacement_student_id
                      ? (workspace?.students ?? []).find(
                          (s) => s.student_id === row.replacement_student_id,
                        )
                      : undefined;
                    const primaryStudent = row.student_id
                      ? (workspace?.students ?? []).find((s) => s.student_id === row.student_id)
                      : undefined;
                    const primaryPhone = (primaryStudent?.phone ?? "").trim();
                    const replPhone = (replStudent?.phone ?? "").trim();

                    return (
                      <React.Fragment key={row.id}>
                      <tr className={row.is_absent ? "bg-rose-50/40" : "hover:bg-blue-50/30"}>
                        <td className={`sticky left-0 z-10 border border-slate-300 px-1 py-1.5 text-center text-xs font-semibold text-slate-800 ${row.is_absent ? "bg-rose-50" : "bg-white"}`}>
                          {row.roll_no?.trim() ||
                            (primaryStudent?.roll_number != null
                              ? String(primaryStudent.roll_number)
                              : String(idx + 1))}
                        </td>

                        <td className={`sticky left-[58px] z-10 border border-slate-300 p-1.5 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.06)] ${row.is_absent ? "bg-rose-50" : "bg-white"}`}>
                          <div className="space-y-1">
                            <div className="flex items-center gap-1">
                              <div
                                title={
                                  row.name
                                    ? "Assigned from Monthly Duty Roster — mark AB to assign a replacement student"
                                    : "Assign student in Monthly LDP Duty Roster"
                                }
                                className={`flex h-7 w-full min-w-[130px] items-center gap-1.5 rounded border px-2 text-xs font-bold ${
                                  row.is_absent
                                    ? "border-rose-300 bg-rose-50/70 text-rose-700 line-through"
                                    : row.name
                                      ? "border-slate-200 bg-slate-50 text-slate-900"
                                      : "border-dashed border-slate-300 bg-slate-50/50 text-slate-400 font-normal"
                                }`}
                              >
                                <Lock className="h-3 w-3 shrink-0 text-slate-400 print:hidden" />
                                <span className="truncate">
                                  {row.name || "Assign in Duty Roster"}
                                </span>
                              </div>
                              {canEdit ? (
                                <button
                                  type="button"
                                  onClick={() => handleToggleObsAbsent(row.id)}
                                  title={
                                    row.is_absent
                                      ? "Mark student present"
                                      : "Mark student absent (-1 behaviour point & open replacement sub-row)"
                                  }
                                  className={`shrink-0 cursor-pointer rounded px-1.5 py-1 text-[10px] font-bold transition print:hidden ${
                                    row.is_absent
                                      ? "bg-rose-600 text-white hover:bg-rose-700"
                                      : "border border-slate-200 bg-slate-50 text-slate-500 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700"
                                  }`}
                                >
                                  AB
                                </button>
                              ) : row.is_absent ? (
                                <span className="shrink-0 rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">
                                  AB
                                </span>
                              ) : null}
                            </div>
                            {row.is_absent ? (
                              <span className="block text-[10px] font-semibold text-rose-700">
                                Absent on {obsDateDisplay || obsIsoDate} • -1 behaviour pt
                              </span>
                            ) : row.name ? (
                              <span className="block text-[10px] text-slate-400 print:hidden">
                                Locked from Duty Roster • Mark AB to replace
                              </span>
                            ) : null}
                          </div>
                        </td>

                        <td className="border border-slate-300 bg-slate-50/70 px-2.5 py-1.5">
                          <div className="flex items-center gap-1.5">
                            <Lock className="h-3 w-3 shrink-0 text-slate-400 print:hidden" />
                            <span
                              title={row.task || undefined}
                              className="truncate text-xs font-bold text-slate-800"
                            >
                              {row.task || "—"}
                            </span>
                          </div>
                        </td>

                        {row.is_absent
                          ? LDP_RUBRIC_COLUMNS.map((col) => (
                              <td
                                key={col.key}
                                className="border border-slate-300 bg-rose-50/50 px-1 py-1.5 text-center text-[11px] font-bold text-rose-400"
                              >
                                AB
                              </td>
                            ))
                          : LDP_RUBRIC_COLUMNS.map((col) => (
                              <td key={col.key} className="border border-slate-300 p-1">
                                <input
                                  type="number"
                                  min={0}
                                  max={col.maxMarks}
                                  step={0.5}
                                  value={row[col.key]}
                                  disabled={!canEdit}
                                  onChange={(e) =>
                                    handleUpdateRubricScore(
                                      row.id,
                                      col.key,
                                      col.maxMarks,
                                      e.target.value,
                                    )
                                  }
                                  aria-label={`Row ${idx + 1} ${col.label}`}
                                  className="block w-full min-w-0 bg-transparent px-1 py-1 text-center text-xs font-semibold text-slate-900 focus:bg-blue-50 focus:outline-none"
                                />
                              </td>
                            ))}

                        <td
                          className={`border border-slate-300 px-2 py-1 text-center text-xs font-black ${
                            row.is_absent
                              ? "bg-rose-100/70 text-rose-700"
                              : "bg-amber-50/60 text-slate-900"
                          }`}
                        >
                          {row.is_absent ? "AB" : rowTotal !== null ? rowTotal : "—"}
                        </td>

                        <td className="border border-slate-300 p-1">
                          {row.is_absent ? (
                            <span className="block px-1.5 text-[11px] italic text-rose-700">
                              Absent for assigned duty
                            </span>
                          ) : (
                            <input
                              type="text"
                              size={1}
                              value={row.remark ?? ""}
                              disabled={!canEdit}
                              onChange={(e) => handleUpdateObsRow(row.id, "remark", e.target.value)}
                              placeholder="Enter remark..."
                              aria-label={`Row ${idx + 1} Remark`}
                              className="block h-7 w-full min-w-[120px] rounded border border-slate-200 bg-white px-1.5 text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none disabled:bg-slate-50"
                            />
                          )}
                        </td>

                        <td className="border border-slate-300 p-1 text-center print:hidden">
                          {primaryPhone ? (
                            <a
                              href={`tel:${primaryPhone}`}
                              title={`Call ${primaryStudent?.display_name ?? "parent"} (${primaryPhone})`}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100"
                            >
                              <Phone className="h-3 w-3" />
                              Call
                            </a>
                          ) : (
                            <span className="text-[11px] text-slate-400">—</span>
                          )}
                        </td>
                      </tr>

                      {/* Replacement Sub-Row shown directly beneath when primary student is Absent */}
                      {row.is_absent ? (
                        <tr className="bg-blue-50/50">
                          <td className="sticky left-0 z-10 border border-slate-300 bg-blue-50 p-1 text-center text-xs font-extrabold text-blue-700">
                            ↳{replStudent?.roll_number != null ? ` ${replStudent.roll_number}` : ""}
                          </td>
                          <td className="sticky left-[58px] z-10 border border-slate-300 bg-blue-50 p-1.5 shadow-[2px_0_4px_-2px_rgba(0,0,0,0.06)]">
                            <div className="space-y-1">
                              <span className="block text-[10px] font-bold text-blue-800">
                                Doing duty now (replaces {row.name || "absent student"}):
                              </span>
                              <select
                                value={row.replacement_student_id || ""}
                                disabled={!canEdit}
                                aria-label={`Row ${idx + 1} Replacement Student`}
                                onChange={(e) => {
                                  const rsid = e.target.value;
                                  const rst = (workspace?.students ?? []).find(
                                    (s) => s.student_id === rsid,
                                  );
                                  setObsRows((prev) =>
                                    prev.map((r) =>
                                      r.id === row.id
                                        ? {
                                            ...r,
                                            replacement_student_id: rsid,
                                            replacement_name: rst?.display_name ?? "",
                                          }
                                        : r,
                                    ),
                                  );
                                }}
                                className="block h-7 w-full min-w-0 rounded border border-blue-300 bg-white px-1.5 text-xs font-semibold text-slate-900 focus:border-blue-600 focus:outline-none"
                              >
                                <option value="">Select replacement student...</option>
                                {(() => {
                                  const usedIds = new Set<string>();
                                  const usedNames = new Set<string>();
                                  for (const other of obsRows) {
                                    if (other.student_id) usedIds.add(other.student_id);
                                    if (other.name?.trim()) {
                                      usedNames.add(other.name.trim().toLowerCase());
                                    }
                                    if (other.id !== row.id) {
                                      if (other.replacement_student_id) {
                                        usedIds.add(other.replacement_student_id);
                                      }
                                      if (other.replacement_name?.trim()) {
                                        usedNames.add(other.replacement_name.trim().toLowerCase());
                                      }
                                    }
                                  }
                                  return (workspace?.students ?? []).filter((st) => {
                                    if (st.student_id === row.replacement_student_id) return true;
                                    if (st.student_id === row.student_id) return false;
                                    if (usedIds.has(st.student_id)) return false;
                                    if (usedNames.has(st.display_name.trim().toLowerCase())) {
                                      return false;
                                    }
                                    return true;
                                  });
                                })()
                                  .map((st) => (
                                    <option key={st.student_id} value={st.student_id}>
                                      {st.display_name}
                                    </option>
                                  ))}
                              </select>
                            </div>
                          </td>
                          <td className="border border-slate-300 px-2 py-1 text-xs font-semibold text-blue-900">
                            {row.task || "—"}
                          </td>
                          {LDP_RUBRIC_COLUMNS.map((col) => (
                            <td key={`${col.key}-repl`} className="border border-slate-300 p-1">
                              <input
                                type="number"
                                min={0}
                                max={col.maxMarks}
                                step={0.5}
                                value={row[col.key]}
                                disabled={!canEdit}
                                onChange={(e) =>
                                  handleUpdateRubricScore(
                                    row.id,
                                    col.key,
                                    col.maxMarks,
                                    e.target.value,
                                  )
                                }
                                aria-label={`Row ${idx + 1} Replacement ${col.label}`}
                                className="block w-full min-w-0 bg-white px-1 py-1 text-center text-xs font-semibold text-slate-900 focus:bg-blue-50 focus:outline-none"
                              />
                            </td>
                          ))}
                          <td className="border border-slate-300 bg-amber-50/80 px-2 py-1 text-center text-xs font-black text-slate-900">
                            {rowTotal !== null ? rowTotal : "—"}
                          </td>
                          <td className="border border-slate-300 p-1">
                            <input
                              type="text"
                              size={1}
                              value={row.remark ?? ""}
                              disabled={!canEdit}
                              onChange={(e) => handleUpdateObsRow(row.id, "remark", e.target.value)}
                              placeholder="Remark for replacement..."
                              aria-label={`Row ${idx + 1} Replacement Remark`}
                              className="block h-7 w-full min-w-[120px] rounded border border-blue-200 bg-white px-1.5 text-[11px] text-slate-900 focus:border-blue-600 focus:outline-none"
                            />
                          </td>
                          <td className="border border-slate-300 p-1 text-center print:hidden">
                            {replPhone ? (
                              <a
                                href={`tel:${replPhone}`}
                                title={`Call ${replStudent?.display_name ?? "parent"} (${replPhone})`}
                                className="inline-flex h-7 items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50 px-2 text-[11px] font-bold text-emerald-700 hover:bg-emerald-100"
                              >
                                <Phone className="h-3 w-3" />
                                Call
                              </a>
                            ) : (
                              <span className="text-[11px] text-slate-400">—</span>
                            )}
                          </td>
                        </tr>
                      ) : null}
                      </React.Fragment>
                    );
                  })}
                </tbody>
                {(() => {
                  const colSums: Record<string, number> = {};
                  const colCnts: Record<string, number> = {};
                  for (const col of LDP_RUBRIC_COLUMNS) {
                    colSums[col.key] = 0;
                    colCnts[col.key] = 0;
                  }
                  let totalSum = 0;
                  let totalCnt = 0;
                  for (const r of obsRows) {
                    for (const col of LDP_RUBRIC_COLUMNS) {
                      const raw = String(r[col.key] ?? "").trim();
                      const n = Number(raw);
                      if (raw !== "" && Number.isFinite(n) && n >= 0) {
                        colSums[col.key] += n;
                        colCnts[col.key] += 1;
                      }
                    }
                    const rt = computeLdpRowTotal(r);
                    if (rt !== null) {
                      totalSum += rt;
                      totalCnt += 1;
                    }
                  }
                  return (
                    <tfoot>
                      <tr className="bg-slate-100 text-[11px] font-bold text-slate-900">
                        <td
                          colSpan={3}
                          className="border border-slate-800 px-2.5 py-1.5 text-right uppercase"
                        >
                          Class Total
                        </td>
                        {LDP_RUBRIC_COLUMNS.map((col) => (
                          <td
                            key={`${col.key}-tot`}
                            className="border border-slate-800 px-1 py-1.5 text-center tabular-nums"
                          >
                            {colCnts[col.key] > 0 ? Number(colSums[col.key].toFixed(1)) : "—"}
                          </td>
                        ))}
                        <td className="border border-slate-800 bg-amber-100/70 px-2 py-1.5 text-center font-black tabular-nums">
                          {totalCnt > 0 ? Number(totalSum.toFixed(1)) : "—"}
                        </td>
                        <td className="border border-slate-800 px-2 py-1.5 text-center text-slate-400">
                          —
                        </td>
                        <td className="border border-slate-800 px-1.5 py-1.5 text-center text-slate-400 print:hidden">
                          —
                        </td>
                      </tr>
                      <tr className="bg-blue-50/70 text-[11px] font-bold text-blue-950">
                        <td
                          colSpan={3}
                          className="border border-slate-800 px-2.5 py-1.5 text-right uppercase"
                        >
                          Class Average
                        </td>
                        {LDP_RUBRIC_COLUMNS.map((col) => (
                          <td
                            key={`${col.key}-avg`}
                            className="border border-slate-800 px-1 py-1.5 text-center tabular-nums"
                          >
                            {colCnts[col.key] > 0
                              ? (colSums[col.key] / colCnts[col.key]).toFixed(1)
                              : "—"}
                          </td>
                        ))}
                        <td className="border border-slate-800 bg-blue-100/80 px-2 py-1.5 text-center font-black text-blue-900 tabular-nums">
                          {totalCnt > 0 ? (
                            <span>
                              {(totalSum / totalCnt).toFixed(1)}/15
                              <span className="ml-1 text-[10px] font-normal text-slate-600">
                                ({((totalSum / totalCnt / 15) * 100).toFixed(1)}%)
                              </span>
                            </span>
                          ) : (
                            "—"
                          )}
                        </td>
                        <td className="border border-slate-800 px-2 py-1.5 text-center text-[10px] text-slate-500">
                          n={totalCnt}
                        </td>
                        <td className="border border-slate-800 px-1.5 py-1.5 text-center text-slate-400 print:hidden">
                          —
                        </td>
                      </tr>
                    </tfoot>
                  );
                })()}
              </table>
            </div>

            {/* Physical Register 5-Field Footer: Star Performer, Improving Student, Signatures */}
            <div className="mt-4 grid gap-3 border-t-2 border-slate-800 pt-3 text-xs sm:grid-cols-2">
              <div className="flex items-center gap-2">
                <span className="shrink-0 font-extrabold text-slate-900">Star Performer:</span>
                <input
                  type="text"
                  list={datalistId}
                  aria-label="Star Performer"
                  value={starPerformer}
                  disabled={!canEdit}
                  onChange={(e) => setStarPerformer(e.target.value)}
                  placeholder="e.g. Divya, Evva, Hairat"
                  className="min-w-0 flex-1 border-b border-dotted border-slate-600 bg-transparent px-1.5 py-1 font-bold text-amber-900 focus:border-blue-600 focus:outline-none"
                />
                {canEdit ? (
                  <button
                    type="button"
                    onClick={handleAutoPickStarPerformer}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800 hover:bg-amber-100 print:hidden"
                  >
                    <Award className="h-3 w-3" />
                    Auto-Pick Top
                  </button>
                ) : null}
              </div>

              <div className="flex items-center gap-2">
                <span className="shrink-0 font-extrabold text-slate-900">Improving Student:</span>
                <input
                  type="text"
                  list={datalistId}
                  aria-label="Improving Student"
                  value={improvingStudent}
                  disabled={!canEdit}
                  onChange={(e) => setImprovingStudent(e.target.value)}
                  placeholder="e.g. Manpreet, Rudra"
                  className="min-w-0 flex-1 border-b border-dotted border-slate-600 bg-transparent px-1.5 py-1 font-bold text-emerald-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div className="sm:col-span-2 mt-1 grid gap-3 sm:grid-cols-3">
                <div className="flex items-center gap-2">
                  <span className="shrink-0 font-extrabold text-slate-900">Class Incharge:</span>
                  <input
                    type="text"
                    aria-label="Class Incharge Signature"
                    value={classInchargeSign}
                    disabled={!canEdit}
                    onChange={(e) => setClassInchargeSign(e.target.value)}
                    className="min-w-0 flex-1 border-b border-dotted border-slate-600 bg-transparent px-1.5 py-1 font-semibold text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <span className="shrink-0 font-extrabold text-slate-900">Co-ordinator:</span>
                  <input
                    type="text"
                    aria-label="Co-ordinator Signature"
                    value={coordinatorSign}
                    disabled={!canEdit}
                    onChange={(e) => setCoordinatorSign(e.target.value)}
                    className="min-w-0 flex-1 border-b border-dotted border-slate-600 bg-transparent px-1.5 py-1 font-semibold text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <span className="shrink-0 font-extrabold text-slate-900">Principal:</span>
                  <input
                    type="text"
                    aria-label="Principal Signature"
                    value={principalSign}
                    disabled={!canEdit}
                    onChange={(e) => setPrincipalSign(e.target.value)}
                    className="min-w-0 flex-1 border-b border-dotted border-slate-600 bg-transparent px-1.5 py-1 font-semibold text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
