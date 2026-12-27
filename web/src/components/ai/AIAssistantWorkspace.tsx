"use client";

import { useSchoolBranding } from "@/lib/school-branding";
import {
  Bot,
  Check,
  Copy,
  Database,
  MessageSquare,
  MessageSquarePlus,
  Search,
  Send,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  Zap,
} from "lucide-react";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type AIConfigResp,
  type AIConvSummary,
  type AIMsgItem,
  AIThinkingCard,
  type AskResp,
  MarkdownReply,
  stripUpstreamArtifacts,
} from "@/components/ai/GlobalAIAssistantDrawer";
import { apiRequest } from "@/lib/api-client";

interface StarterCard {
  category: string;
  title: string;
  prompt: string;
}

export function AIAssistantWorkspace({
  roleExperience,
  initialConvId,
}: {
  roleExperience: "admin" | "teacher" | "student";
  initialConvId?: string;
}) {
  const { name: schoolDisplayName } = useSchoolBranding();
  const [conversations, setConversations] = useState<AIConvSummary[]>([]);
  const [activeConvId, setActiveConvId] = useState<string>(initialConvId ?? "");
  const [threadSearch, setThreadSearch] = useState("");
  const [messages, setMessages] = useState<AIMsgItem[]>([]);
  const [prompt, setPrompt] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [aiCfg, setAiCfg] = useState<AIConfigResp | null>(null);
  const [showCfg, setShowCfg] = useState(false);
  const [cfgUrl, setCfgUrl] = useState("");
  const [cfgModel, setCfgModel] = useState("gemini-flash-lite");
  const [cfgKey, setCfgKey] = useState("");
  const [savingCfg, setSavingCfg] = useState(false);

  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const askingRef = useRef(false);
  const skipNextFetchConvRef = useRef<string | null>(null);

  useEffect(() => {
    if (initialConvId) {
      setActiveConvId(initialConvId);
    }
  }, [initialConvId]);

  const starterCards = useMemo<StarterCard[]>(() => {
    if (roleExperience === "admin") {
      return [
        {
          category: "Executive Summary",
          title: "Complete School Snapshot",
          prompt:
            "Give a full school summary: total active students (boys vs girls), teaching staff, expected vs paid vs pending fees, and total school buses & routes.",
        },
        {
          category: "Fee Collection",
          title: "Top 15 Pending Fee Defaulters",
          prompt:
            "List the top 15 students with highest pending fee balance in a table showing admission no, student name, class & section, father name, phone, net fee, paid, and pending balance.",
        },
        {
          category: "Class Analytics",
          title: "Class-Wise Strength & Fee Summary",
          prompt:
            "Show a class-wise table of active students, total expected fee, total paid fee, and pending balance ordered by class.",
        },
        {
          category: "Students & Siblings",
          title: "Sibling Families Lookup",
          prompt:
            "Find active sibling groups sharing the same father and mother name and list their admission numbers, names, classes, and phone numbers.",
        },
        {
          category: "Transport Fleet",
          title: "Buses, Drivers & Student Allocations",
          prompt:
            "Show all school buses and transport routes with driver name, phone number, monthly charge, and count of allocated students.",
        },
        {
          category: "Faculty & Syllabus",
          title: "Class Incharges & Teaching Subjects",
          prompt:
            "List every class and section along with its assigned Class Incharge teacher name, employee code, and number of configured subjects.",
        },
      ];
    }
    if (roleExperience === "teacher") {
      return [
        {
          category: "Class Incharge Fees",
          title: "My Section Pending Fee Report",
          prompt:
            "Show the complete fee report for my Class Incharge section with student name, total fee, paid amount, and pending balance.",
        },
        {
          category: "Classroom Roster",
          title: "Students & Parent Contacts",
          prompt:
            "List all active students in my assigned sections with roll number, admission number, father name, mother name, and phone number.",
        },
        {
          category: "Curriculum",
          title: "My Subjects & Syllabus Progress",
          prompt:
            "Show all subjects and sections I teach along with current syllabus chapter completion and pending milestones.",
        },
        {
          category: "Discipline & Attendance",
          title: "Recent Behaviour & Attendance Notes",
          prompt:
            "Summarize recent student behaviour observations and attendance status across my assigned sections.",
        },
      ];
    }
    return [
      {
        category: "My Finance",
        title: "Fee Ledger & Pending Balance",
        prompt:
          "Show my total fee, paid amount, concession, pending balance, and recent payment receipts.",
      },
      {
        category: "Attendance",
        title: "My Attendance Summary",
        prompt: "Summarize my attendance percentage, present/absent days, and recent daily checks.",
      },
      {
        category: "Academics",
        title: "Marks, Homework & Syllabus",
        prompt: "Show my recent assessment marks, assigned homework, and syllabus progress.",
      },
      {
        category: "Campus & Transport",
        title: "My Bus Route & School Notices",
        prompt: "Show my allocated transport bus route details and latest school announcements.",
      },
    ];
  }, [roleExperience]);

  const loadInitial = useCallback(async () => {
    try {
      const [convs, cfg] = await Promise.all([
        apiRequest<AIConvSummary[]>("/ai/conversations").catch(() => []),
        apiRequest<AIConfigResp>("/ai/config").catch(() => null),
      ]);
      setConversations(convs);
      if (cfg) {
        setAiCfg(cfg);
        if (cfg.base_url) setCfgUrl(cfg.base_url);
        if (cfg.model) setCfgModel(cfg.model);
        setCfgKey(cfg.has_custom_key ? "********" : "");
      }
      if (!askingRef.current) {
        setActiveConvId((prev) => {
          if (prev && convs.some((c) => c.id === prev)) return prev;
          if (initialConvId && convs.some((c) => c.id === initialConvId)) return initialConvId;
          return convs[0]?.id ?? "";
        });
      }
    } catch {
      // handled per action
    }
  }, [initialConvId]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  useEffect(() => {
    if (!activeConvId) {
      if (!askingRef.current) setMessages([]);
      return;
    }
    if (skipNextFetchConvRef.current === activeConvId) {
      skipNextFetchConvRef.current = null;
      return;
    }
    let cancelled = false;
    apiRequest<AIMsgItem[]>(`/ai/conversations/${activeConvId}/messages`)
      .then((items) => {
        if (!cancelled && !askingRef.current) {
          setMessages(items);
        }
      })
      .catch(() => {
        if (!cancelled && !askingRef.current) {
          setMessages([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [activeConvId]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, asking]);

  const filteredConversations = useMemo(() => {
    const q = threadSearch.trim().toLowerCase();
    if (!q) return conversations;
    return conversations.filter((c) => c.title.toLowerCase().includes(q));
  }, [conversations, threadSearch]);

  const activeConversation = useMemo(
    () => conversations.find((c) => c.id === activeConvId) ?? null,
    [conversations, activeConvId],
  );

  async function startNewThread() {
    if (askingRef.current) return;
    setError(null);
    try {
      const created = await apiRequest<AIConvSummary>("/ai/conversations", {
        method: "POST",
      });
      skipNextFetchConvRef.current = created.id;
      setConversations((prev) => [created, ...prev]);
      setMessages([]);
      setActiveConvId(created.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create conversation.");
    }
  }

  async function deleteThread(id: string) {
    if (askingRef.current) return;
    try {
      await apiRequest<void>(`/ai/conversations/${id}`, { method: "DELETE" });
      const next = conversations.filter((c) => c.id !== id);
      setConversations(next);
      if (activeConvId === id) {
        setActiveConvId(next[0]?.id ?? "");
        setMessages([]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete conversation.");
    }
  }

  async function sendQuestion(customPrompt?: string) {
    const q = (customPrompt ?? prompt).trim();
    if (!q || asking || askingRef.current) return;
    askingRef.current = true;
    setAsking(true);
    setError(null);
    if (!customPrompt) setPrompt("");

    const optimisticUser: AIMsgItem = {
      id: `tmp-${Date.now()}`,
      sender: "user",
      content: q,
    };
    setMessages((prev) => [...prev, optimisticUser]);

    try {
      let cid = activeConvId;
      if (!cid) {
        const created = await apiRequest<AIConvSummary>("/ai/conversations", {
          method: "POST",
        });
        cid = created.id;
        skipNextFetchConvRef.current = cid;
        setActiveConvId(cid);
        setConversations((prev) => [{ ...created, title: q.slice(0, 70) }, ...prev]);
      }

      const res = await apiRequest<AskResp>(`/ai/conversations/${cid}/ask`, {
        method: "POST",
        body: JSON.stringify({ prompt: q }),
      });

      setMessages((prev) => [
        ...prev,
        {
          id: `ans-${Date.now()}`,
          sender: "assistant",
          content:
            res.answer ||
            "This feature requires an AI API to be connected. Please configure the AI API Base URL and API Key in Model Settings.",
          provider: res.provider,
          model: res.model,
          verified_sources: res.verified_sources,
          follow_ups: res.follow_ups,
        },
      ]);
      setConversations((prev) =>
        prev.map((c) =>
          c.id === cid && c.title === "School Assistant Thread"
            ? { ...c, title: q.slice(0, 70) }
            : c,
        ),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "AI query failed.");
    } finally {
      askingRef.current = false;
      setAsking(false);
    }
  }

  async function handleSaveConfig(e: React.FormEvent) {
    e.preventDefault();
    setSavingCfg(true);
    setError(null);
    try {
      const updated = await apiRequest<AIConfigResp>("/ai/config", {
        method: "PUT",
        body: JSON.stringify({
          base_url: cfgUrl.trim(),
          model: cfgModel.trim(),
          api_key: cfgKey.trim() || "none",
        }),
      });
      setAiCfg((prev) => ({
        ...updated,
        available_models: prev?.available_models,
      }));
      setShowCfg(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save AI configuration.");
    } finally {
      setSavingCfg(false);
    }
  }

  function copyMessage(id: string, text: string) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(stripUpstreamArtifacts(text));
      setCopiedId(id);
      window.setTimeout(() => {
        setCopiedId((cur) => (cur === id ? null : cur));
      }, 1800);
    }
  }

  const activeModelName = aiCfg?.model ?? "gemini-flash-lite";

  return (
    <div className="flex min-h-[calc(100vh-7.5rem)] flex-col gap-4 lg:h-[calc(100vh-7.5rem)] lg:flex-row">
      {/* Left Sidebar: Saved Threads & Engine Status */}
      <aside className="flex w-full shrink-0 flex-col rounded-xl border border-slate-200 bg-white shadow-xs lg:w-76">
        <div className="border-b border-slate-200 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-blue-700">
                <Sparkles className="h-4 w-4" />
              </div>
              <div>
                <h1 className="text-xs font-bold text-slate-900">School OS AI Workspace</h1>
                <p className="text-[10.5px] text-slate-500">Pure-AI SQL &amp; RAG Intelligence</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void startNewThread()}
              className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-blue-700"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              <span>New</span>
            </button>
          </div>

          <div className="relative mt-3">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
            <input
              type="text"
              value={threadSearch}
              onChange={(e) => setThreadSearch(e.target.value)}
              placeholder="Search conversations..."
              className="w-full rounded-lg border border-slate-200 bg-slate-50/80 py-1.5 pl-8 pr-2.5 text-xs text-slate-800 placeholder:text-slate-400 focus:border-blue-500 focus:bg-white focus:outline-none"
            />
          </div>
        </div>

        <div className="max-h-52 flex-1 space-y-1 overflow-y-auto p-2.5 lg:max-h-none">
          {filteredConversations.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-400">
              {conversations.length === 0
                ? "No conversations yet. Ask any ERP question to begin."
                : "No matching conversations."}
            </div>
          ) : (
            filteredConversations.map((c) => {
              const isSelected = c.id === activeConvId;
              return (
                <div
                  key={c.id}
                  className={`group flex items-center justify-between gap-1.5 rounded-lg border px-2.5 py-2 text-xs transition ${
                    isSelected
                      ? "border-blue-200 bg-blue-50/90 font-semibold text-blue-900"
                      : "border-transparent text-slate-700 hover:border-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setActiveConvId(c.id)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <MessageSquare
                      className={`h-3.5 w-3.5 shrink-0 ${
                        isSelected ? "text-blue-600" : "text-slate-400"
                      }`}
                    />
                    <span className="truncate">{c.title}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteThread(c.id)}
                    title="Delete conversation"
                    className="rounded p-1 text-slate-400 opacity-70 transition hover:bg-rose-50 hover:text-rose-600 group-hover:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="border-t border-slate-200 bg-slate-50/80 p-3 text-[11px] text-slate-600">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1 font-semibold text-slate-800">
              <Zap className="h-3.5 w-3.5 text-amber-500" />
              Fast Model Active
            </span>
            <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-800">
              {activeModelName}
            </span>
          </div>
          <div className="mt-1.5 flex items-center gap-1.5 text-[10.5px] text-slate-500">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-blue-600" />
            <span>Read-only PostgreSQL RLS &amp; RBAC enforced</span>
          </div>
        </div>
      </aside>

      {/* Main Full-Page Chat & Table Canvas */}
      <section className="flex min-w-0 flex-1 flex-col rounded-xl border border-slate-200 bg-white shadow-xs">
        {/* Top Workspace Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-3 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-blue-700">
              <Bot className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold text-slate-900">
                {activeConversation?.title ?? "New ERP Intelligence Session"}
              </h2>
              <p className="truncate text-[11px] text-slate-500">
                Live SQL + Hybrid RAG across authorized school records •{" "}
                <span className="font-mono text-slate-700">{activeModelName}</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="hidden items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-800 sm:inline-flex">
              <Zap className="h-3 w-3" />
              Low-Latency Mode
            </span>
            {aiCfg?.can_manage ? (
              <button
                type="button"
                onClick={() => setShowCfg((v) => !v)}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                  showCfg
                    ? "border-blue-600 bg-blue-50 text-blue-700"
                    : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                <Settings2 className="h-3.5 w-3.5" />
                <span>Model Settings</span>
              </button>
            ) : null}
          </div>
        </div>

        {/* Admin Model & Endpoint Configuration Bar */}
        {showCfg && aiCfg?.can_manage ? (
          <form
            onSubmit={(e) => void handleSaveConfig(e)}
            className="border-b border-slate-200 bg-slate-50 px-4 py-3.5 text-xs sm:px-5"
          >
            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-slate-900">
                OpenAI-Compatible Chat Completion Provider Configuration
              </p>
              <button
                type="button"
                onClick={() => setCfgModel("gemini-flash-lite")}
                className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 hover:bg-amber-100"
              >
                <Zap className="h-3 w-3" />
                Use gemini-flash-lite (Fastest)
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Base URL
                </label>
                <input
                  type="text"
                  value={cfgUrl}
                  onChange={(e) => setCfgUrl(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  placeholder="https://your-ai-provider.com/v1"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Model (pick or type custom)
                </label>
                <input
                  type="text"
                  list="ai-workspace-model-options"
                  value={cfgModel}
                  onChange={(e) => setCfgModel(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  placeholder="e.g. gemini-2.5-flash, gpt-4o-mini"
                />
                <datalist id="ai-workspace-model-options">
                  {Array.from(
                    new Set([
                      ...(aiCfg.available_models ?? []),
                      "gemini-2.5-flash",
                      "gemini-2.0-flash-lite",
                      "gemini-flash-lite",
                      "gpt-4o-mini",
                      "gpt-4.1-mini",
                      "llama-3.3-70b-versatile",
                    ]),
                  ).map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </div>
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">API Key</label>
                <input
                  type="password"
                  value={cfgKey}
                  onChange={(e) => setCfgKey(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  placeholder="Enter your API key"
                />
              </div>
            </div>
            <div className="mt-3 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCfg(false)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingCfg}
                className="rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {savingCfg ? "Saving..." : "Save Configuration"}
              </button>
            </div>
          </form>
        ) : null}

        {/* Messages Feed */}
        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-6">
          {error ? (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
              {error}
            </div>
          ) : null}

          {messages.length === 0 && !asking ? (
            <div className="mx-auto max-w-4xl space-y-5 py-4">
              <div className="rounded-xl border border-blue-100 bg-gradient-to-r from-blue-50/80 via-slate-50 to-white p-5">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-xs">
                    <Sparkles className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-slate-900">
                      Ask any question across {schoolDisplayName} ERP
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      Powered by live read-only PostgreSQL SQL generation + hybrid semantic search
                      on <span className="font-mono font-semibold">{activeModelName}</span>. Query
                      students, sibling groups, fee ledgers, defaulters, receipts, teachers,
                      syllabus chapters, attendance, behaviour, examinations, and bus routes in
                      natural language.
                    </p>
                  </div>
                </div>
              </div>

              <div>
                <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  Quick Intelligence Queries
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {starterCards.map((card, idx) => (
                    <button
                      key={idx}
                      type="button"
                      disabled={asking}
                      onClick={() => void sendQuestion(card.prompt)}
                      className="group flex flex-col items-start rounded-xl border border-slate-200 bg-white p-3.5 text-left transition hover:border-blue-300 hover:bg-blue-50/30 hover:shadow-xs"
                    >
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-600 group-hover:bg-blue-100 group-hover:text-blue-700">
                        {card.category}
                      </span>
                      <span className="mt-1.5 text-xs font-bold text-slate-900 group-hover:text-blue-800">
                        {card.title}
                      </span>
                      <span className="mt-1 line-clamp-2 text-[11.5px] text-slate-500">
                        {card.prompt}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-4xl space-y-4">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col ${m.sender === "user" ? "items-end" : "items-start"}`}
                >
                  <div
                    className={`max-w-full rounded-xl px-4 py-3 sm:max-w-[92%] ${
                      m.sender === "user"
                        ? "bg-blue-600 text-xs text-white shadow-xs"
                        : "w-full border border-slate-200 bg-slate-50/70 text-slate-900"
                    }`}
                  >
                    {m.sender === "user" ? (
                      <p className="whitespace-pre-wrap leading-relaxed">{m.content}</p>
                    ) : (
                      <MarkdownReply content={m.content} />
                    )}
                  </div>

                  {m.sender === "assistant" ? (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => copyMessage(m.id, m.content)}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[10.5px] font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                      >
                        {copiedId === m.id ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-600" />
                            <span className="text-emerald-700">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>

                      {m.model ? (
                        <span className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-500">
                          {m.model}
                        </span>
                      ) : null}

                      {m.verified_sources?.map((src, sIdx) => (
                        <span
                          key={sIdx}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-500"
                        >
                          <Database className="h-2.5 w-2.5 text-blue-600" />
                          {src}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  {m.sender === "assistant" && m.follow_ups && m.follow_ups.length > 0 ? (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {m.follow_ups.map((fu, fIdx) => (
                        <button
                          key={fIdx}
                          type="button"
                          disabled={asking}
                          onClick={() => void sendQuestion(fu.query)}
                          className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50/80 px-2.5 py-1 text-left text-[11px] font-medium text-blue-700 transition hover:bg-blue-100"
                        >
                          <Sparkles className="h-3 w-3 shrink-0" />
                          <span>{fu.label}</span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ))}

              {asking ? <AIThinkingCard modelName={activeModelName} /> : null}
            </div>
          )}

          <div ref={scrollEndRef} />
        </div>

        {/* Sticky Bottom Prompt Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendQuestion();
          }}
          className="border-t border-slate-200 bg-slate-50/60 p-3.5 sm:px-6"
        >
          <div className="mx-auto max-w-4xl">
            <div className="flex items-end gap-2.5">
              <textarea
                rows={2}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void sendQuestion();
                  }
                }}
                placeholder="Ask anything about students, siblings, pending fees, receipts, staff, syllabus, attendance, or buses..."
                className="flex-1 resize-none rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-xs text-slate-900 shadow-2xs focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
              />
              <button
                type="submit"
                disabled={asking || !prompt.trim()}
                className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-blue-600 px-4 text-xs font-semibold text-white shadow-xs transition hover:bg-blue-700 disabled:opacity-50"
              >
                <Send className="h-3.5 w-3.5" />
                <span>Send</span>
              </button>
            </div>
            <p className="mt-1.5 text-[10.5px] text-slate-400">
              Press <kbd className="rounded border border-slate-200 bg-white px-1">Enter</kbd> to
              send •{" "}
              <kbd className="rounded border border-slate-200 bg-white px-1">Shift + Enter</kbd>{" "}
              for new line
            </p>
          </div>
        </form>
      </section>
    </div>
  );
}
