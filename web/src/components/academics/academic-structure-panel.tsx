"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card, Input } from "@/components/ui/primitives";
import {
  type AllocationItem,
  type ClassItem,
  type StaffItem,
  type SubjectItem,
  createAcademicSession,
  createAllocation,
  createClass,
  createSection,
  createStaff,
  createSubject,
  deleteAllocation,
  deleteSubject,
  listAllocations,
  listClasses,
  listStaff,
  listSubjects,
  updateAllocation,
} from "@/lib/erp-api";
import {
  type AcademicSessionItem,
  type SectionItem,
  listAcademicSessions,
  listSections,
} from "@/lib/phase3-api";

export function AcademicStructurePanel() {
  const [sessions, setSessions] = useState<AcademicSessionItem[]>([]);
  const [classes, setClasses] = useState<ClassItem[]>([]);
  const [sections, setSections] = useState<SectionItem[]>([]);
  const [subjects, setSubjects] = useState<SubjectItem[]>([]);
  const [staff, setStaff] = useState<StaffItem[]>([]);
  const [allocations, setAllocations] = useState<AllocationItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Forms
  const [sessName, setSessName] = useState("2026-2027");
  const [className, setClassName] = useState("");
  const [classOrder, setClassOrder] = useState("1");
  const [secClassId, setSecClassId] = useState("");
  const [secName, setSecName] = useState("A");
  const [subjName, setSubjName] = useState("");
  const [subjCode, setSubjCode] = useState("");
  const [empCode, setEmpCode] = useState("");
  const [empName, setEmpName] = useState("");
  const [empEmail, setEmpEmail] = useState("");
  const [empPassword, setEmpPassword] = useState("");
  const [isTeacher, setIsTeacher] = useState(true);

  const [allocSessId, setAllocSessId] = useState("");
  const [allocSecId, setAllocSecId] = useState("");
  const [allocSubjId, setAllocSubjId] = useState("");
  const [allocTeacherId, setAllocTeacherId] = useState("");

  const loadAll = useCallback(async () => {
    setError(null);
    try {
      const [s, c, sec, sub, st, al] = await Promise.all([
        listAcademicSessions(),
        listClasses(),
        listSections(),
        listSubjects(),
        listStaff(),
        listAllocations(),
      ]);
      setSessions(s);
      setClasses(c);
      setSections(sec);
      setSubjects(sub);
      setStaff(st);
      setAllocations(al);
      if (s.length && !allocSessId) setAllocSessId((s.find((x) => x.is_active) ?? s[0]).id);
      if (c.length && !secClassId) setSecClassId(c[0].id);
      if (sec.length && !allocSecId) setAllocSecId(sec[0].id);
      if (sub.length && !allocSubjId) setAllocSubjId(sub[0].id);
      const firstTeacher = st.find((x) => x.teacher_id);
      if (firstTeacher?.teacher_id && !allocTeacherId) setAllocTeacherId(firstTeacher.teacher_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load academic structure.");
    }
  }, [allocSecId, allocSessId, allocSubjId, allocTeacherId, secClassId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function runAction(fn: () => Promise<unknown>, msg: string) {
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(msg);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Operation failed.");
    }
  }

  const teachers = staff.filter((s) => s.teacher_id != null);

  return (
    <div className="space-y-6">
      {error ? <Alert title="Academic configuration error">{error}</Alert> : null}
      {notice ? (
        <div className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2 text-sm text-emerald-900">
          {notice}
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold">Academic Sessions &amp; Classes</h3>
            <Badge>{classes.length} classes</Badge>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runAction(
                () =>
                  createAcademicSession({
                    name: sessName,
                    start_date: "2026-04-01",
                    end_date: "2027-03-31",
                    is_active: true,
                  }),
                `Created session ${sessName}.`,
              );
            }}
            className="flex items-end gap-2"
          >
            <div className="flex-1">
              <Input label="New Session" value={sessName} onChange={(e) => setSessName(e.target.value)} required />
            </div>
            <Button type="submit" variant="secondary">Add Session</Button>
          </form>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runAction(
                () => createClass({ name: className, numeric_order: Number(classOrder) || 1 }),
                `Created class ${className}.`,
              );
              setClassName("");
            }}
            className="flex items-end gap-2"
          >
            <div className="flex-1">
              <Input label="Class Name" value={className} onChange={(e) => setClassName(e.target.value)} placeholder="Grade 10" required />
            </div>
            <div className="w-24">
              <Input label="Order" type="number" value={classOrder} onChange={(e) => setClassOrder(e.target.value)} />
            </div>
            <Button type="submit">Add Class</Button>
          </form>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runAction(
                () => createSection({ class_id: secClassId, name: secName }),
                `Created section ${secName}.`,
              );
            }}
            className="flex items-end gap-2"
          >
            <label className="flex-1 space-y-1 text-xs font-medium">
              <span>Class for Section</span>
              <select
                value={secClassId}
                onChange={(e) => setSecClassId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
            <div className="w-24">
              <Input label="Section" value={secName} onChange={(e) => setSecName(e.target.value)} required />
            </div>
            <Button type="submit" variant="secondary">Add Section</Button>
          </form>
        </Card>

        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold">School Subjects &amp; Quick Staff Setup</h3>
            <Badge>{subjects.length} subjects</Badge>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const cleanName = subjName.trim();
              const cleanCode = subjCode.trim();
              void runAction(
                () =>
                  createSubject({
                    name: cleanName,
                    code: cleanCode ? cleanCode : null,
                  }),
                `Created subject ${cleanName}.`,
              );
              setSubjName("");
              setSubjCode("");
            }}
            className="flex flex-wrap items-end gap-2"
          >
            <div className="min-w-[160px] flex-1">
              <Input
                label="Subject Name"
                value={subjName}
                onChange={(e) => setSubjName(e.target.value)}
                placeholder="e.g. Computer, Punjabi, Science"
                required
              />
            </div>
            <div className="w-32">
              <Input
                label="Code (optional)"
                value={subjCode}
                onChange={(e) => setSubjCode(e.target.value)}
                placeholder="Auto if blank"
              />
            </div>
            <Button type="submit">+ Add Subject</Button>
          </form>

          {subjects.length > 0 ? (
            <div className="rounded-lg border border-slate-200 p-2.5">
              <p className="mb-2 text-xs font-semibold text-slate-600">
                Active School Subjects ({subjects.length})
              </p>
              <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto">
                {subjects.map((sub) => (
                  <div
                    key={sub.id}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs"
                  >
                    <span className="font-semibold text-slate-900">
                      {sub.name}
                    </span>
                    <span className="font-mono text-[10px] text-slate-500">({sub.code})</span>
                    <button
                      type="button"
                      title={`Delete subject ${sub.name}`}
                      onClick={() => {
                        if (
                          !window.confirm(
                            `Delete subject "${sub.name}" (${sub.code})? Any draft exam papers or allocations for this subject will also be removed.`,
                          )
                        ) {
                          return;
                        }
                        void runAction(
                          () => deleteSubject(sub.id),
                          `Deleted subject ${sub.name} (${sub.code}).`,
                        );
                      }}
                      className="ml-0.5 rounded px-1 text-xs font-bold text-rose-600 hover:bg-rose-100"
                    >
                      Delete
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : null}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runAction(
                () =>
                  createStaff({
                    employee_code: empCode,
                    full_name: empName,
                    email: empEmail.trim() || undefined,
                    password: empPassword || undefined,
                    department: isTeacher ? "Academics" : "Administration",
                    designation: isTeacher ? "Teacher" : "Staff",
                    joining_date: new Date().toISOString().slice(0, 10),
                    is_teacher: isTeacher,
                  }),
                `Registered ${isTeacher ? "teacher" : "staff"} ${empName}.`,
              );
              setEmpCode("");
              setEmpName("");
              setEmpEmail("");
              setEmpPassword("");
            }}
            className="grid gap-2 sm:grid-cols-2"
          >
            <Input label="Emp Code" value={empCode} onChange={(e) => setEmpCode(e.target.value)} placeholder="EMP-01" required />
            <Input label="Full Name" value={empName} onChange={(e) => setEmpName(e.target.value)} required />
            <Input
              label={isTeacher ? "Teacher Email (for login)" : "Email (optional)"}
              type="email"
              value={empEmail}
              onChange={(e) => setEmpEmail(e.target.value)}
              placeholder="teacher@school.edu"
              required={isTeacher}
            />
            <Input
              label="Temporary Password (optional)"
              type="password"
              value={empPassword}
              onChange={(e) => setEmpPassword(e.target.value)}
              placeholder="Min 8 chars (default auto)"
            />
            <div className="flex items-center justify-between sm:col-span-2">
              <label className="flex items-center gap-2 text-xs font-medium">
                <input type="checkbox" checked={isTeacher} onChange={(e) => setIsTeacher(e.target.checked)} />
                Create as Teacher (assignable to classes &amp; subjects)
              </label>
              <Button type="submit" variant="secondary">Add Staff / Teacher</Button>
            </div>
          </form>
        </Card>
      </div>

      <Card className="space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold">Teacher Subject Allocations ({allocations.length})</h3>
          <Badge>{sessions.find((s) => s.is_active)?.name ?? "Session"}</Badge>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!allocSessId || !allocSecId || !allocSubjId || !allocTeacherId) {
              setError(
                "Please select an Academic Session, Section, Subject, and Teacher (create an Academic Session above first if none exist).",
              );
              return;
            }
            void runAction(
              () =>
                createAllocation({
                  academic_session_id: allocSessId,
                  section_id: allocSecId,
                  subject_id: allocSubjId,
                  teacher_id: allocTeacherId,
                  weekly_periods: 5,
                }),
              "Assigned teacher to section subject.",
            );
          }}
          className="grid gap-3 md:grid-cols-5"
        >
          <select
            value={allocSessId}
            onChange={(e) => setAllocSessId(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            {sessions.length === 0 ? (
              <option value="">-- Add Session First --</option>
            ) : (
              sessions.map((sess) => (
                <option key={sess.id} value={sess.id}>{sess.name}</option>
              ))
            )}
          </select>
          <select
            value={allocSecId}
            onChange={(e) => setAllocSecId(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            {sections.map((s) => (
              <option key={s.id} value={s.id}>{s.class_name} - {s.name}</option>
            ))}
          </select>
          <select
            value={allocSubjId}
            onChange={(e) => setAllocSubjId(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            {subjects.map((sub) => (
              <option key={sub.id} value={sub.id}>{sub.name} ({sub.code})</option>
            ))}
          </select>
          <select
            value={allocTeacherId}
            onChange={(e) => setAllocTeacherId(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          >
            {teachers.map((t) => (
              <option key={t.teacher_id!} value={t.teacher_id!}>{t.full_name}</option>
            ))}
          </select>
          <Button type="submit">Assign Teacher</Button>
        </form>

        {allocations.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 uppercase text-slate-500">
                  <th className="py-2 pr-3">Section</th>
                  <th className="py-2 pr-3">Subject</th>
                  <th className="py-2 pr-3">Assigned Teacher</th>
                  <th className="py-2 pr-3">Weekly Periods</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {allocations.map((a) => (
                  <tr key={a.id}>
                    <td className="py-2 pr-3 font-semibold">{a.section_label}</td>
                    <td className="py-2 pr-3">
                      <select
                        value={a.subject_id}
                        onChange={(e) => {
                          const nextSubjId = e.target.value;
                          if (nextSubjId === a.subject_id) return;
                          void runAction(
                            () => updateAllocation(a.id, { subject_id: nextSubjId }),
                            `Updated subject for ${a.section_label}.`,
                          );
                        }}
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      >
                        {subjects.map((sub) => (
                          <option key={sub.id} value={sub.id}>
                            {sub.name} ({sub.code})
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 pr-3">
                      <select
                        value={a.teacher_id}
                        onChange={(e) => {
                          const nextTeacherId = e.target.value;
                          if (nextTeacherId === a.teacher_id) return;
                          void runAction(
                            () => updateAllocation(a.id, { teacher_id: nextTeacherId }),
                            `Reassigned teacher for ${a.section_label} — ${a.subject_name}.`,
                          );
                        }}
                        className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      >
                        {teachers.map((t) => (
                          <option key={t.teacher_id!} value={t.teacher_id!}>
                            {t.full_name}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-2 pr-3 tabular-nums">{a.weekly_periods}</td>
                    <td className="py-2 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          if (
                            !window.confirm(
                              `Delete allocation "${a.section_label} — ${a.subject_name}" (${a.teacher_name})?`,
                            )
                          ) {
                            return;
                          }
                          void runAction(
                            () => deleteAllocation(a.id),
                            `Deleted allocation for ${a.section_label} — ${a.subject_name}.`,
                          );
                        }}
                        className="rounded px-2 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50"
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </Card>
    </div>
  );
}
