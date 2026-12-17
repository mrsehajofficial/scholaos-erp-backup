"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";

interface StudentOpt {
  id: string;
  full_name: string;
  admission_no: string;
  father_name?: string | null;
  mother_name?: string | null;
}

export function AdminGatepassAndCertsPanel() {
  const [students, setStudents] = useState<StudentOpt[]>([]);
  const [gatepasses, setGatepasses] = useState<
    Array<{
      id: string;
      student_id: string;
      issued_to_name: string;
      reason: string;
      status: string;
      issued_at: string;
    }>
  >([]);
  const [certs, setCerts] = useState<
    Array<{
      id: string;
      student_id: string;
      certificate_type: string;
      certificate_no: string;
      issue_date: string;
    }>
  >([]);
  const [gpStudentId, setGpStudentId] = useState("");
  const [gpGuardian, setGpGuardian] = useState("");
  const [gpReason, setGpReason] = useState("");
  const [certStudentId, setCertStudentId] = useState("");
  const [certType, setCertType] = useState("bonafide");
  const [certNo, setCertNo] = useState("");
  const [certRemarks, setCertRemarks] = useState("");
  const [gpSearch, setGpSearch] = useState("");
  const [certSearch, setCertSearch] = useState("");
  const [certTypeFilter, setCertTypeFilter] = useState("all");
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [sRes, gRes, cRes] = await Promise.all([
        apiRequest<{ items?: StudentOpt[] } | StudentOpt[]>("/academics/students"),
        apiRequest<typeof gatepasses>("/operations/gatepasses"),
        apiRequest<typeof certs>("/operations/certificates"),
      ]);
      const list = Array.isArray(sRes) ? sRes : (sRes.items ?? []);
      setStudents(list);
      setGatepasses(gRes);
      setCerts(cRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load gatepasses/certificates.");
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const issueGatepass = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest("/operations/gatepasses", {
        method: "POST",
        body: JSON.stringify({
          student_id: gpStudentId,
          issued_to_name: gpGuardian,
          relation: "Parent",
          reason: gpReason,
        }),
      });
      setGpGuardian("");
      setGpReason("");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to issue gatepass.");
    }
  };

  const issueCert = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest("/operations/certificates", {
        method: "POST",
        body: JSON.stringify({
          student_id: certStudentId,
          certificate_type: certType,
          certificate_no: certNo,
          issue_date: new Date().toISOString().slice(0, 10),
          remarks: certRemarks,
        }),
      });
      setCertNo("");
      setCertRemarks("");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to issue certificate.");
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {error ? (
        <div className="lg:col-span-2">
          <Alert title="Operations error">{error}</Alert>
        </div>
      ) : null}

      <Card className="space-y-3">
        <h3 className="text-sm font-semibold">Student Gatepasses</h3>
        <form onSubmit={issueGatepass} className="grid gap-2 sm:grid-cols-2">
          <select
            required
            value={gpStudentId}
            onChange={(e) => {
              const sid = e.target.value;
              setGpStudentId(sid);
              const found = students.find((x) => x.id === sid);
              const g = (found?.father_name || found?.mother_name || "").trim();
              if (g && !gpGuardian.trim()) {
                setGpGuardian(g);
              }
            }}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="">Select Student...</option>
            {students.map((s) => {
              const g = (s.father_name || s.mother_name || "").trim();
              return (
                <option key={s.id} value={s.id}>
                  {s.full_name} ({g ? `${g} • ` : ""}{s.admission_no})
                </option>
              );
            })}
          </select>
          <input
            required
            placeholder="Guardian / Receiver Name"
            value={gpGuardian}
            onChange={(e) => setGpGuardian(e.target.value)}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          />
          <input
            required
            placeholder="Reason for early departure"
            value={gpReason}
            onChange={(e) => setGpReason(e.target.value)}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs sm:col-span-2"
          />
          <div className="sm:col-span-2">
            <Button type="submit">Issue Gatepass</Button>
          </div>
        </form>
        <div className="flex items-center justify-between gap-2 pt-1">
          <span className="text-xs font-semibold text-slate-500">Issued Gatepasses</span>
          <input
            type="text"
            value={gpSearch}
            onChange={(e) => setGpSearch(e.target.value)}
            placeholder="Search guardian or reason..."
            className="w-48 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs"
          />
        </div>
        <ul className="divide-y divide-slate-100 text-xs">
          {gatepasses
            .filter((g) => {
              const q = gpSearch.trim().toLowerCase();
              if (!q) return true;
              return (
                g.issued_to_name.toLowerCase().includes(q) ||
                g.reason.toLowerCase().includes(q) ||
                g.status.toLowerCase().includes(q)
              );
            })
            .slice(0, 12)
            .map((g) => (
            <li key={g.id} className="flex items-center justify-between py-2">
              <div>
                <p className="font-medium">{g.issued_to_name}</p>
                <p className="text-slate-500">{g.reason}</p>
              </div>
              <Badge tone="green">{g.status}</Badge>
            </li>
          ))}
        </ul>
      </Card>

      <Card className="space-y-3">
        <h3 className="text-sm font-semibold">Student Certificates</h3>
        <form onSubmit={issueCert} className="grid gap-2 sm:grid-cols-2">
          <select
            required
            value={certStudentId}
            onChange={(e) => setCertStudentId(e.target.value)}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="">Select Student...</option>
            {students.map((s) => {
              const g = (s.father_name || s.mother_name || "").trim();
              return (
                <option key={s.id} value={s.id}>
                  {s.full_name} ({g ? `${g} • ` : ""}{s.admission_no})
                </option>
              );
            })}
          </select>
          <select
            value={certType}
            onChange={(e) => setCertType(e.target.value)}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          >
            <option value="bonafide">Bonafide Certificate</option>
            <option value="tc">Transfer Certificate (TC)</option>
            <option value="character">Character Certificate</option>
            <option value="merit">Merit Certificate</option>
          </select>
          <input
            required
            placeholder="Certificate No. (e.g. CERT-2026-01)"
            value={certNo}
            onChange={(e) => setCertNo(e.target.value)}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          />
          <input
            placeholder="Remarks"
            value={certRemarks}
            onChange={(e) => setCertRemarks(e.target.value)}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          />
          <div className="sm:col-span-2">
            <Button type="submit">Record Certificate</Button>
          </div>
        </form>
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="text-xs font-semibold text-slate-500">Issued Certificates</span>
          <div className="flex gap-1.5">
            <input
              type="text"
              value={certSearch}
              onChange={(e) => setCertSearch(e.target.value)}
              placeholder="Search cert no..."
              className="w-36 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs"
            />
            <select
              value={certTypeFilter}
              onChange={(e) => setCertTypeFilter(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
            >
              <option value="all">All Types</option>
              <option value="bonafide">Bonafide</option>
              <option value="tc">TC</option>
              <option value="character">Character</option>
              <option value="merit">Merit</option>
            </select>
          </div>
        </div>
        <ul className="divide-y divide-slate-100 text-xs">
          {certs
            .filter((c) => {
              if (certTypeFilter !== "all" && c.certificate_type !== certTypeFilter) {
                return false;
              }
              const q = certSearch.trim().toLowerCase();
              if (!q) return true;
              return (
                c.certificate_no.toLowerCase().includes(q) ||
                c.certificate_type.toLowerCase().includes(q)
              );
            })
            .slice(0, 12)
            .map((c) => (
            <li key={c.id} className="flex items-center justify-between py-2">
              <div>
                <p className="font-medium uppercase">{c.certificate_type}</p>
                <p className="text-slate-500">{c.certificate_no}</p>
              </div>
              <span className="tabular-nums text-slate-500">{c.issue_date}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

export function AdminEventsThoughtsAchievementsPanel() {
  const [events, setEvents] = useState<
    Array<{ id: string; title: string; event_date: string; category: string }>
  >([]);
  const [thoughts, setThoughts] = useState<
    Array<{ id: string; quote_text: string; author_name?: string | null; thought_date: string }>
  >([]);
  const [achievements, setAchievements] = useState<
    Array<{ id: string; title: string; scope: string; achieved_date: string }>
  >([]);
  const [evTitle, setEvTitle] = useState("");
  const [evDate, setEvDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [thText, setThText] = useState("");
  const [thAuthor, setThAuthor] = useState("");
  const [achTitle, setAchTitle] = useState("");
  const [achScope, setAchScope] = useState("school");
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [eRes, tRes, aRes] = await Promise.all([
        apiRequest<typeof events>("/operations/events"),
        apiRequest<typeof thoughts>("/operations/thoughts"),
        apiRequest<typeof achievements>("/operations/achievements"),
      ]);
      setEvents(eRes);
      setThoughts(tRes);
      setAchievements(aRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load campus updates.");
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const addEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest("/operations/events", {
      method: "POST",
      body: JSON.stringify({ title: evTitle, event_date: evDate, category: "academic" }),
    });
    setEvTitle("");
    await loadAll();
  };

  const addThought = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest("/operations/thoughts", {
      method: "POST",
      body: JSON.stringify({
        thought_date: new Date().toISOString().slice(0, 10),
        quote_text: thText,
        author_name: thAuthor || "",
      }),
    });
    setThText("");
    setThAuthor("");
    await loadAll();
  };

  const addAchievement = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest("/operations/achievements", {
      method: "POST",
      body: JSON.stringify({
        title: achTitle,
        scope: achScope,
        achieved_date: new Date().toISOString().slice(0, 10),
      }),
    });
    setAchTitle("");
    await loadAll();
  };

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      {error ? (
        <div className="lg:col-span-3">
          <Alert title="Campus updates error">{error}</Alert>
        </div>
      ) : null}

      <Card className="space-y-3">
        <h3 className="text-sm font-semibold">Events & Activities ({events.length})</h3>
        <form onSubmit={addEvent} className="space-y-2">
          <input
            required
            placeholder="Event Title"
            value={evTitle}
            onChange={(e) => setEvTitle(e.target.value)}
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          />
          <div className="flex gap-2">
            <input
              type="date"
              value={evDate}
              onChange={(e) => setEvDate(e.target.value)}
              className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <Button type="submit">Add Event</Button>
          </div>
        </form>
        <ul className="divide-y divide-slate-100 text-xs">
          {events.slice(0, 5).map((ev) => (
            <li key={ev.id} className="flex justify-between py-1.5">
              <span className="font-medium">{ev.title}</span>
              <span className="tabular-nums text-slate-500">{ev.event_date}</span>
            </li>
          ))}
        </ul>
      </Card>

      <Card className="space-y-3">
        <h3 className="text-sm font-semibold">Today&apos;s Thought</h3>
        <form onSubmit={addThought} className="space-y-2">
          <input
            required
            placeholder="Inspirational quote for students..."
            value={thText}
            onChange={(e) => setThText(e.target.value)}
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          />
          <div className="flex gap-2">
            <input
              placeholder="Author (optional)"
              value={thAuthor}
              onChange={(e) => setThAuthor(e.target.value)}
              className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            />
            <Button type="submit">Publish</Button>
          </div>
        </form>
        <ul className="divide-y divide-slate-100 text-xs">
          {thoughts.slice(0, 3).map((t) => (
            <li key={t.id} className="py-1.5">
              <p className="italic">&ldquo;{t.quote_text}&rdquo;</p>
              {t.author_name ? <p className="text-slate-500">— {t.author_name}</p> : null}
            </li>
          ))}
        </ul>
      </Card>

      <Card className="space-y-3">
        <h3 className="text-sm font-semibold">School & Student Achievements</h3>
        <form onSubmit={addAchievement} className="space-y-2">
          <input
            required
            placeholder="Achievement title"
            value={achTitle}
            onChange={(e) => setAchTitle(e.target.value)}
            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          />
          <div className="flex gap-2">
            <select
              value={achScope}
              onChange={(e) => setAchScope(e.target.value)}
              className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="school">School Milestone</option>
              <option value="student">Student Award</option>
            </select>
            <Button type="submit">Record</Button>
          </div>
        </form>
        <ul className="divide-y divide-slate-100 text-xs">
          {achievements.slice(0, 5).map((a) => (
            <li key={a.id} className="flex justify-between py-1.5">
              <span className="font-medium">{a.title}</span>
              <Badge tone="neutral">{a.scope}</Badge>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

export function AdminToppersAndOldPapersPanel() {
  const [toppers, setToppers] = useState<
    Array<{
      rank: number;
      student_id: string;
      full_name: string;
      class_name: string;
      section_name: string;
      percentage: number;
    }>
  >([]);
  const [papers, setPapers] = useState<
    Array<{ id: string; title: string; exam_year: number; resource_url: string }>
  >([]);
  const [title, setTitle] = useState("");
  const [year, setYear] = useState("2025");
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [tRes, pRes] = await Promise.all([
        apiRequest<typeof toppers>("/examinations/toppers?limit=10"),
        apiRequest<typeof papers>("/operations/old-papers"),
      ]);
      setToppers(tRes);
      setPapers(pRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load toppers/papers.");
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const addPaper = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiRequest("/operations/old-papers", {
        method: "POST",
        body: JSON.stringify({
          title,
          exam_year: Number(year) || 2025,
          resource_url: url,
        }),
      });
      setTitle("");
      setUrl("");
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add question paper link.");
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {error ? (
        <div className="lg:col-span-2">
          <Alert title="Academic archive error">{error}</Alert>
        </div>
      ) : null}

      <Card className="space-y-3">
        <h3 className="text-sm font-semibold">Class Toppers (Published Assessments)</h3>
        {toppers.length === 0 ? (
          <p className="text-xs text-slate-500">No published assessment results yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100 text-xs">
            {toppers.map((t) => (
              <li key={t.student_id} className="flex items-center justify-between py-2">
                <div>
                  <span className="mr-2 font-semibold text-blue-600">#{t.rank}</span>
                  <span className="font-medium">{t.full_name}</span>
                  <span className="ml-2 text-slate-500">
                    ({t.class_name} - {t.section_name})
                  </span>
                </div>
                <Badge tone="green">{t.percentage}%</Badge>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="space-y-3">
        <h3 className="text-sm font-semibold">Old Question Papers Repository</h3>
        <form onSubmit={addPaper} className="grid gap-2 sm:grid-cols-3">
          <input
            required
            placeholder="Paper Title"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          />
          <input
            required
            placeholder="Year (2025-26)"
            value={year}
            onChange={(e) => setYear(e.target.value)}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          />
          <input
            required
            type="url"
            placeholder="https://..."
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
          />
          <div className="sm:col-span-3">
            <Button type="submit">Add Paper Reference</Button>
          </div>
        </form>
        <ul className="divide-y divide-slate-100 text-xs">
          {papers.map((p) => (
            <li key={p.id} className="flex items-center justify-between py-1.5">
              <a
                href={p.resource_url}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-blue-600 hover:underline"
              >
                {p.title}
              </a>
              <span className="text-slate-500">{p.exam_year}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

export function AdminResetPasswordPanel() {
  const [users, setUsers] = useState<Array<{ id: string; email: string; full_name: string }>>([]);
  const [userId, setUserId] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ items?: typeof users } | typeof users>("/users")
      .then((res) => setUsers(Array.isArray(res) ? res : (res.items ?? [])))
      .catch(() => {});
  }, []);

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg(null);
    setError(null);
    try {
      const res = await apiRequest<{ message: string }>(`/users/${userId}/reset-password`, {
        method: "POST",
        body: JSON.stringify({ new_password: newPassword }),
      });
      setMsg(res.message);
      setNewPassword("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Password reset failed.");
    }
  };

  return (
    <Card className="space-y-3">
      <h3 className="text-sm font-semibold">Admin Password Reset</h3>
      <p className="text-xs text-slate-500">
        Reset a school user&apos;s password and revoke all their active sessions.
      </p>
      {error ? <Alert title="Reset error">{error}</Alert> : null}
      {msg ? (
        <div className="rounded border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs text-emerald-800">
          {msg}
        </div>
      ) : null}
      <form onSubmit={handleReset} className="grid gap-2 sm:grid-cols-3">
        <select
          required
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
          className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
        >
          <option value="">Select User...</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.full_name} ({u.email})
            </option>
          ))}
        </select>
        <input
          required
          type="password"
          minLength={10}
          placeholder="New Strong Password (10+ chars)"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
        />
        <Button type="submit">Reset Password</Button>
      </form>
    </Card>
  );
}
