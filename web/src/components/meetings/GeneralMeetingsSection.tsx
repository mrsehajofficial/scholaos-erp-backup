"use client";

import { Plus, Save, Trash2 } from "lucide-react";
import React, { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card, PageHeader } from "@/components/ui/primitives";
import {
  getGeneralMinutesOfMeeting,
  saveGeneralMinutesOfMeeting,
} from "@/lib/subject-diary-api";

interface MeetingMinuteEntry {
  id: string;
  date: string;
  agenda: string;
  chaired_by: string;
  minutes: string;
  signature: string;
  created_at?: string;
}

export function GeneralMeetingsSection() {
  const [meetings, setMeetings] = useState<MeetingMinuteEntry[]>([]);
  const [canEdit, setCanEdit] = useState(false);
  const [sessionName, setSessionName] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getGeneralMinutesOfMeeting();
      setCanEdit(Boolean(res.can_edit_meetings));
      setSessionName(res.active_session?.name ?? "");
      const raw = res.sheet?.entries_json?.meetings;
      setMeetings(Array.isArray(raw) ? (raw as MeetingMinuteEntry[]) : []);
      setDirty(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load meeting minutes.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdd = () => {
    const nextItem: MeetingMinuteEntry = {
      id: `m_${Date.now()}`,
      date: new Date().toISOString().slice(0, 10),
      agenda: "",
      chaired_by: "Principal / School Administration",
      minutes: "",
      signature: "School Administration",
    };
    setMeetings((prev) => [...prev, nextItem]);
    setDirty(true);
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await saveGeneralMinutesOfMeeting({
        title: "General Staff Minutes of Meeting",
        columns_json: [],
        entries_json: { meetings },
        meta_json: { scope: "general_school" },
      });
      const raw = saved.entries_json?.meetings;
      setMeetings(Array.isArray(raw) ? (raw as MeetingMinuteEntry[]) : meetings);
      setDirty(false);
      setNotice("Saved Minutes of Meeting. All teachers can now view the updated points.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save meeting minutes.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <PageHeader
        title="Minutes of Meeting"
        subtitle={
          sessionName
            ? `School-wide staff meeting minutes & action points • Session ${sessionName}`
            : "School-wide staff meeting minutes & action points"
        }
        actions={
          canEdit ? (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={handleAdd}>
                <Plus className="h-3.5 w-3.5" />
                Add Meeting
              </Button>
              <Button size="sm" onClick={() => void handleSave()} disabled={saving || !dirty}>
                <Save className="h-3.5 w-3.5" />
                {saving ? "Saving..." : dirty ? "Save Changes" : "Saved"}
              </Button>
            </div>
          ) : (
            <Badge tone="neutral">Read-Only for Teachers</Badge>
          )
        }
      />

      {error ? <Alert title="Meetings error">{error}</Alert> : null}
      {notice ? (
        <Alert title="Saved" tone="success">
          {notice}
        </Alert>
      ) : null}

      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-600">
            {canEdit
              ? "Record general staff meeting agendas and points discussed. Saved meetings are permanently archived and visible to every teacher."
              : "School-wide meeting minutes recorded by Administration. All past meetings are preserved here for reference."}
          </p>
          <Badge tone="blue">{meetings.length} meeting(s)</Badge>
        </div>

        {loading ? (
          <p className="py-6 text-xs text-slate-500">Loading meeting minutes...</p>
        ) : meetings.length === 0 ? (
          <p className="py-6 text-center text-xs text-slate-500">
            {canEdit
              ? 'No meetings recorded yet. Click "Add Meeting" to record the first general staff meeting.'
              : "No general staff meetings have been recorded yet."}
          </p>
        ) : (
          <div className="space-y-3">
            {meetings.map((m, idx) => (
              <div
                key={m.id}
                className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/40 p-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-slate-900">
                      General Meeting #{idx + 1}
                    </span>
                    <Badge tone="blue">All Staff</Badge>
                  </div>
                  <div className="flex items-center gap-2">
                    {canEdit ? (
                      <input
                        type="date"
                        value={m.date}
                        onChange={(e) => {
                          setMeetings((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, date: e.target.value } : x)),
                          );
                          setDirty(true);
                        }}
                        className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs"
                      />
                    ) : (
                      <Badge tone="neutral">{m.date}</Badge>
                    )}
                    {canEdit && !m.created_at ? (
                      <button
                        type="button"
                        onClick={() => {
                          setMeetings((prev) => prev.filter((x) => x.id !== m.id));
                          setDirty(true);
                        }}
                        className="text-rose-600 hover:text-rose-800"
                        title="Remove unsaved meeting"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    ) : null}
                  </div>
                </div>

                {canEdit ? (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div className="sm:col-span-2">
                      <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                        Meeting Topic / Agenda
                      </label>
                      <input
                        type="text"
                        value={m.agenda}
                        onChange={(e) => {
                          setMeetings((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, agenda: e.target.value } : x)),
                          );
                          setDirty(true);
                        }}
                        placeholder="e.g. Term-I Syllabus Review & Annual Event Planning"
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                        Chaired By
                      </label>
                      <input
                        type="text"
                        value={m.chaired_by}
                        onChange={(e) => {
                          setMeetings((prev) =>
                            prev.map((x, i) =>
                              i === idx ? { ...x, chaired_by: e.target.value } : x,
                            ),
                          );
                          setDirty(true);
                        }}
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                        Points Discussed &amp; Action Items
                      </label>
                      <textarea
                        rows={3}
                        value={m.minutes}
                        onChange={(e) => {
                          setMeetings((prev) =>
                            prev.map((x, i) => (i === idx ? { ...x, minutes: e.target.value } : x)),
                          );
                          setDirty(true);
                        }}
                        placeholder="Record key discussion points, decisions, and follow-up actions..."
                        className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1.5 text-xs text-slate-700">
                    <p className="text-sm font-semibold text-slate-900">
                      {m.agenda || "General Staff Meeting"}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Chaired by: <strong className="text-slate-700">{m.chaired_by || "—"}</strong>
                    </p>
                    <p className="whitespace-pre-wrap rounded-lg border border-slate-100 bg-white p-3 leading-relaxed">
                      {m.minutes || "No discussion notes recorded."}
                    </p>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
