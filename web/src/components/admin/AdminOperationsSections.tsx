"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Badge, Button, Card, Input, PageHeader, Select } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";
import {
  listAcademicSessions,
  listSections,
  listStudents,
  type AcademicSessionItem,
  type SectionItem,
  type StudentItem,
} from "@/lib/phase3-api";
import {
  bulkPromoteStudents,
  createGalleryItem,
  createHiringPosting,
  deleteGalleryItem,
  listGalleryItems,
  listHiringPostings,
} from "@/lib/redesign-api";

export function AdminPromoteStudentsSection() {
  const [students, setStudents] = useState<StudentItem[]>([]);
  const [sessions, setSessions] = useState<AcademicSessionItem[]>([]);
  const [sections, setSections] = useState<SectionItem[]>([]);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [targetSessionId, setTargetSessionId] = useState("");
  const [targetSectionId, setTargetSectionId] = useState("");

  // Filtration & Search controls
  const [search, setSearch] = useState("");
  const [sourceClassFilter, setSourceClassFilter] = useState("all");
  const [sourceSectionFilter, setSourceSectionFilter] = useState("all");
  const [genderFilter, setGenderFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("active");

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([listStudents(), listAcademicSessions(), listSections()])
      .then(([st, sess, secs]) => {
        setStudents(st);
        setSessions(sess);
        setSections(secs);
        const active = sess.find((s) => s.is_active) ?? sess[0];
        if (active) setTargetSessionId(active.id);
        if (secs[0]) setTargetSectionId(secs[0].id);
      })
      .catch((err) =>
        setError(err instanceof Error ? err.message : "Failed to load promotion data."),
      );
  }, []);

  const sectionById = useMemo(
    () => new Map(sections.map((s) => [s.id, s])),
    [sections],
  );

  const distinctClassNames = useMemo(() => {
    const names = new Set<string>();
    for (const s of sections) {
      if (s.class_name) names.add(s.class_name);
    }
    return Array.from(names);
  }, [sections]);

  const matchingSourceSections = useMemo(() => {
    if (sourceClassFilter === "all" || sourceClassFilter === "unassigned") {
      return sections;
    }
    return sections.filter((s) => s.class_name === sourceClassFilter);
  }, [sections, sourceClassFilter]);

  const filteredStudents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return students.filter((st) => {
      if (statusFilter !== "all" && st.status !== statusFilter) return false;
      if (
        genderFilter !== "all" &&
        (st.gender ?? "").toLowerCase() !== genderFilter
      ) {
        return false;
      }

      if (sourceClassFilter === "unassigned") {
        if (st.section_id) return false;
      } else if (sourceClassFilter !== "all") {
        const sec = st.section_id ? sectionById.get(st.section_id) : undefined;
        const clsName =
          sec?.class_name ?? (st.section_label ? st.section_label.split(" - ")[0] : "");
        if (clsName !== sourceClassFilter) return false;
      }

      if (sourceSectionFilter !== "all" && st.section_id !== sourceSectionFilter) {
        return false;
      }

      if (!q) return true;
      return (
        st.full_name.toLowerCase().includes(q) ||
        st.admission_no.toLowerCase().includes(q) ||
        (st.father_name ?? "").toLowerCase().includes(q) ||
        (st.mother_name ?? "").toLowerCase().includes(q) ||
        (st.phone ?? "").toLowerCase().includes(q) ||
        (st.section_label ?? "").toLowerCase().includes(q)
      );
    });
  }, [
    students,
    search,
    statusFilter,
    genderFilter,
    sourceClassFilter,
    sourceSectionFilter,
    sectionById,
  ]);

  const allFilteredSelected =
    filteredStudents.length > 0 &&
    filteredStudents.every((st) => selectedIds.has(st.id));

  function handleToggleSelectAllFiltered() {
    const next = new Set(selectedIds);
    if (allFilteredSelected) {
      for (const st of filteredStudents) {
        next.delete(st.id);
      }
    } else {
      for (const st of filteredStudents) {
        next.add(st.id);
      }
    }
    setSelectedIds(next);
  }

  async function handlePromote() {
    if (selectedIds.size === 0 || !targetSessionId || !targetSectionId) return;
    setError(null);
    setNotice(null);
    try {
      const res = await bulkPromoteStudents({
        student_ids: Array.from(selectedIds),
        academic_session_id: targetSessionId,
        target_section_id: targetSectionId,
      });
      setSelectedIds(new Set());
      setNotice(`Promoted ${res.promoted_count} student(s) successfully.`);
      const refreshed = await listStudents();
      setStudents(refreshed);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to promote students.");
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Promote Students"
        subtitle="Filter by current class/section, search students, and bulk promote to a target session and section"
        actions={
          <div className="flex items-center gap-2">
            <Badge tone="neutral">
              Showing {filteredStudents.length} of {students.length}
            </Badge>
            <Badge tone="blue">{selectedIds.size} selected</Badge>
          </div>
        }
      />
      {error ? <Alert title="Promotion error">{error}</Alert> : null}
      {notice ? (
        <Alert title="Promotion complete" tone="success">
          {notice}
        </Alert>
      ) : null}

      {/* Target Destination Card */}
      <Card className="grid gap-3 md:grid-cols-3">
        <Select
          label="Target Academic Session"
          value={targetSessionId}
          onChange={(e) => setTargetSessionId(e.target.value)}
        >
          {sessions.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        <Select
          label="Target Class & Section"
          value={targetSectionId}
          onChange={(e) => setTargetSectionId(e.target.value)}
        >
          {sections.map((s) => (
            <option key={s.id} value={s.id}>
              {s.class_name} - {s.name}
            </option>
          ))}
        </Select>
        <div className="flex items-end">
          <Button
            className="w-full"
            disabled={selectedIds.size === 0}
            onClick={handlePromote}
          >
            Promote Selected ({selectedIds.size})
          </Button>
        </div>
      </Card>

      {/* Source Filtration & Search Card */}
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">
            Filter &amp; Select Students to Promote
          </h3>
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={filteredStudents.length === 0}
              onClick={handleToggleSelectAllFiltered}
            >
              {allFilteredSelected
                ? `Unselect Shown (${filteredStudents.length})`
                : `Select All Shown (${filteredStudents.length})`}
            </Button>
            {selectedIds.size > 0 ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => setSelectedIds(new Set())}
              >
                Clear All ({selectedIds.size})
              </Button>
            ) : null}
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search name, adm no, father, phone..."
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
          />
          <select
            aria-label="Filter current class"
            value={sourceClassFilter}
            onChange={(e) => {
              setSourceClassFilter(e.target.value);
              setSourceSectionFilter("all");
            }}
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
          >
            <option value="all">All Current Classes</option>
            <option value="unassigned">Unassigned Students</option>
            {distinctClassNames.map((cn) => (
              <option key={cn} value={cn}>
                Class: {cn}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter current section"
            value={sourceSectionFilter}
            onChange={(e) => setSourceSectionFilter(e.target.value)}
            disabled={sourceClassFilter === "unassigned"}
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs disabled:opacity-50"
          >
            <option value="all">All Sections</option>
            {matchingSourceSections.map((sec) => (
              <option key={sec.id} value={sec.id}>
                {sec.class_name} - {sec.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Filter gender"
            value={genderFilter}
            onChange={(e) => setGenderFilter(e.target.value)}
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
          >
            <option value="all">All Genders</option>
            <option value="male">Male / Boys</option>
            <option value="female">Female / Girls</option>
          </select>
          <select
            aria-label="Filter status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs"
          >
            <option value="active">Active Students Only</option>
            <option value="all">All Statuses</option>
            <option value="transferred">Transferred</option>
            <option value="withdrawn">Withdrawn</option>
            <option value="archived">Archived</option>
          </select>
        </div>
      </Card>

      <Card className="overflow-x-auto p-0">
        {filteredStudents.length === 0 ? (
          <p className="p-6 text-center text-xs text-slate-500">
            No students match the selected class/section or search filter.
          </p>
        ) : (
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="px-3 py-2">
                  <input
                    type="checkbox"
                    aria-label="Select all shown students"
                    checked={allFilteredSelected}
                    onChange={handleToggleSelectAllFiltered}
                  />
                </th>
                <th className="px-3 py-2">Admission No</th>
                <th className="px-3 py-2">Student Name</th>
                <th className="px-3 py-2">Father&apos;s Name</th>
                <th className="px-3 py-2">Gender</th>
                <th className="px-3 py-2">Current Class &amp; Section</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredStudents.map((st) => (
                <tr
                  key={st.id}
                  className={
                    selectedIds.has(st.id)
                      ? "bg-blue-50/50"
                      : undefined
                  }
                >
                  <td className="px-3 py-2">
                    <input
                      type="checkbox"
                      checked={selectedIds.has(st.id)}
                      onChange={(e) => {
                        const next = new Set(selectedIds);
                        if (e.target.checked) next.add(st.id);
                        else next.delete(st.id);
                        setSelectedIds(next);
                      }}
                    />
                  </td>
                  <td className="px-3 py-2 font-mono">{st.admission_no}</td>
                  <td className="px-3 py-2 font-medium text-slate-900">
                    {st.full_name}
                  </td>
                  <td className="px-3 py-2 text-slate-600">
                    {st.father_name || "—"}
                  </td>
                  <td className="px-3 py-2 capitalize text-slate-500">
                    {st.gender || "—"}
                  </td>
                  <td className="px-3 py-2 text-slate-600">
                    {st.section_label ?? "Unassigned"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

export function AdminSalarySection() {
  const [monthLabel, setMonthLabel] = useState(() => new Date().toISOString().slice(0, 7));
  const [result, setResult] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className="space-y-5">
      <PageHeader title="Salary & Payroll" subtitle="Generate and manage monthly staff payroll runs" />
      {error ? <Alert title="Payroll notice">{error}</Alert> : null}
      {result ? (
        <Alert title="Payroll generated" tone="success">
          {result}
        </Alert>
      ) : null}
      <Card className="space-y-3">
        <h3 className="text-sm font-semibold">Generate Monthly Payroll</h3>
        <div className="flex flex-wrap items-end gap-3">
          <Input
            label="Payroll Month"
            type="month"
            value={monthLabel}
            onChange={(e) => setMonthLabel(e.target.value)}
          />
          <Button
            onClick={async () => {
              setError(null);
              try {
                const res = await apiRequest<{ staff_count?: number; total_net?: string }>(
                  "/finance/payroll/generate",
                  { method: "POST", body: JSON.stringify({ month_label: monthLabel }) },
                );
                setResult(
                  `Generated payroll for ${res.staff_count ?? 0} staff (Total: ${res.total_net ?? "0.00"}).`,
                );
              } catch (err) {
                setError(err instanceof Error ? err.message : "Failed to generate payroll.");
              }
            }}
          >
            Run Payroll for {monthLabel}
          </Button>
        </div>
      </Card>
    </div>
  );
}

export { AdminTransportSection } from "@/components/admin/AdminTransportSection";

export function AdminHiringSection() {
  const [postings, setPostings] = useState<
    Array<{
      id: string;
      title: string;
      department: string;
      designation_name: string;
      positions_count: number;
      status: string;
      notes: string;
    }>
  >([]);
  const [title, setTitle] = useState("");
  const [dept, setDept] = useState("Academics");
  const [des, setDes] = useState("PRT Teacher");
  const [count, setCount] = useState("1");
  const [search, setSearch] = useState("");
  const [deptFilter, setDeptFilter] = useState("all");

  const load = useCallback(() => {
    listHiringPostings().then(setPostings).catch(() => setPostings([]));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const departments = useMemo(
    () => Array.from(new Set(postings.map((p) => p.department).filter(Boolean))),
    [postings],
  );

  const filteredPostings = useMemo(() => {
    const q = search.trim().toLowerCase();
    return postings.filter((p) => {
      if (deptFilter !== "all" && p.department !== deptFilter) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        p.designation_name.toLowerCase().includes(q) ||
        p.department.toLowerCase().includes(q)
      );
    });
  }, [postings, search, deptFilter]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Hiring & Recruitment"
        subtitle="Manage open teaching and non-teaching positions"
      />
      <Card className="space-y-3">
        <h3 className="text-sm font-semibold">Post Job Opening</h3>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await createHiringPosting({
              title: title.trim(),
              department: dept.trim(),
              designation_name: des.trim(),
              positions_count: Number(count) || 1,
              notes: "",
            });
            setTitle("");
            load();
          }}
          className="grid gap-3 md:grid-cols-5"
        >
          <Input label="Position Title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Mathematics PRT" required />
          <Input label="Department" value={dept} onChange={(e) => setDept(e.target.value)} />
          <Input label="Designation" value={des} onChange={(e) => setDes(e.target.value)} />
          <Input label="Openings" type="number" value={count} onChange={(e) => setCount(e.target.value)} />
          <div className="flex items-end">
            <Button type="submit" className="w-full">Create Posting</Button>
          </div>
        </form>
      </Card>
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">
            Job Postings ({filteredPostings.length})
          </h3>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search position or designation..."
              className="w-60 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
            />
            <select
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
            >
              <option value="all">All Departments</option>
              {departments.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="px-3 py-2">Title</th>
                <th className="px-3 py-2">Designation</th>
                <th className="px-3 py-2">Department</th>
                <th className="px-3 py-2 text-right">Openings</th>
                <th className="px-3 py-2">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredPostings.map((p) => (
                <tr key={p.id}>
                  <td className="px-3 py-2 font-medium">{p.title}</td>
                  <td className="px-3 py-2">{p.designation_name}</td>
                  <td className="px-3 py-2">{p.department}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{p.positions_count}</td>
                  <td className="px-3 py-2">
                    <Badge tone="blue">{p.status}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

export function AdminGallerySection() {
  const [items, setItems] = useState<
    Array<{
      id: string;
      title: string;
      category: string;
      event_date: string;
      image_url: string;
      description: string;
    }>
  >([]);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("Campus");
  const [eventDate, setEventDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [description, setDescription] = useState("");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");

  const load = useCallback(() => {
    listGalleryItems().then(setItems).catch(() => setItems([]));
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const categories = useMemo(
    () => Array.from(new Set(items.map((i) => i.category).filter(Boolean))),
    [items],
  );

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      if (categoryFilter !== "all" && it.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        it.title.toLowerCase().includes(q) ||
        it.category.toLowerCase().includes(q) ||
        (it.description ?? "").toLowerCase().includes(q)
      );
    });
  }, [items, search, categoryFilter]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="School Gallery"
        subtitle="Event and campus highlights (metadata only — no server file uploads)"
      />
      <Card className="space-y-3">
        <h3 className="text-sm font-semibold">Add Gallery Highlight</h3>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            await createGalleryItem({
              title: title.trim(),
              category: category.trim(),
              event_date: eventDate,
              image_url: "",
              description: description.trim(),
            });
            setTitle("");
            setDescription("");
            load();
          }}
          className="grid gap-3 md:grid-cols-4"
        >
          <Input label="Event Title" value={title} onChange={(e) => setTitle(e.target.value)} required />
          <Input label="Category" value={category} onChange={(e) => setCategory(e.target.value)} />
          <Input label="Date" type="date" value={eventDate} onChange={(e) => setEventDate(e.target.value)} />
          <Input label="Description" value={description} onChange={(e) => setDescription(e.target.value)} />
          <div className="md:col-span-4">
            <Button type="submit">Add Entry</Button>
          </div>
        </form>
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search gallery events..."
          className="w-64 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
        />
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs"
        >
          <option value="all">All Categories</option>
          {categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {filteredItems.map((it) => (
          <Card key={it.id} className="space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-sm font-semibold">{it.title}</p>
                <p className="text-xs text-slate-500">
                  {it.category} • {it.event_date}
                </p>
              </div>
              <Button
                size="sm"
                variant="danger"
                onClick={() => void deleteGalleryItem(it.id).then(load)}
              >
                Delete
              </Button>
            </div>
            {it.description ? <p className="text-xs text-slate-600">{it.description}</p> : null}
          </Card>
        ))}
      </div>
    </div>
  );
}
