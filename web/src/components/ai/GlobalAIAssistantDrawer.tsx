"use client";

import {
  Bot,
  Database,
  Loader2,
  Maximize2,
  MessageSquarePlus,
  Send,
  Settings2,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiRequest } from "@/lib/api-client";

export interface AIConvSummary {
  id: string;
  role_slug: string;
  title: string;
  created_at?: string;
}

export interface FollowUpChip {
  label: string;
  query: string;
}

export interface AIMsgItem {
  id: string;
  sender: "user" | "assistant";
  content: string;
  provider?: string;
  model?: string;
  verified_sources?: string[];
  follow_ups?: FollowUpChip[];
  created_at?: string;
}

export interface AIConfigResp {
  base_url: string;
  model: string;
  has_custom_key: boolean;
  can_manage: boolean;
  available_models?: string[];
}

export interface AskResp {
  conversation_id: string;
  answer: string;
  provider: string;
  model?: string;
  prompt_tokens: number;
  completion_tokens: number;
  verified_sources: string[];
  follow_ups?: FollowUpChip[];
}

function renderInlineFormatting(text: string): React.ReactNode[] {
  const tokens = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return tokens.map((tok, idx) => {
    if (tok.startsWith("**") && tok.endsWith("**") && tok.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-900">
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (tok.startsWith("`") && tok.endsWith("`") && tok.length > 2) {
      return (
        <code
          key={idx}
          className="rounded border border-slate-200 bg-slate-100 px-1 py-0.5 font-mono text-[11px] text-slate-800"
        >
          {tok.slice(1, -1)}
        </code>
      );
    }
    return <React.Fragment key={idx}>{tok}</React.Fragment>;
  });
}

export function stripUpstreamArtifacts(raw: string): string {
  return raw
    .replace(
      /<(?:ElicitationsGroup|FollowUpsGroup)\b[^>]*>[\s\S]*?<\/(?:ElicitationsGroup|FollowUpsGroup)>/g,
      "",
    )
    .replace(/<(?:Elicitation|FollowUp)\b[^>]*\/?>/g, "")
    .replace(
      /[\*_]*\(\s*(?:(?:pro\s+)?tip|note)\s*:[^)]*?(?:google\s+account|save\s+your\s+chat\s+history|pick\s+up\s+conversations)[^)]*\)[\*_]*/gi,
      "",
    )
    .replace(
      /^[ \t>*_(\-]*(?:(?:pro\s+)?tip\s*:\s*)?[^\n]*?(?:sign(?:ing)?\s+in\s+(?:to|with)\s+(?:a|your)\s+google\s+account|google\s+account\s+lets\s+you\s+save\s+your\s+chat\s+history|gemini\s+apps\s+activity)[^\n]*$/gim,
      "",
    )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function MarkdownReply({ content }: { content: string }) {
  const cleanedContent = stripUpstreamArtifacts(content);
  const lines = cleanedContent.split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Markdown table block
    if (
      line.trim().startsWith("|") &&
      i + 1 < lines.length &&
      /^\s*\|[\s\-:|]+\|\s*$/.test(lines[i + 1])
    ) {
      const parseCells = (rowStr: string) =>
        rowStr
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());

      const headers = parseCells(lines[i]);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        bodyRows.push(parseCells(lines[i]));
        i++;
      }
      blocks.push(
        <div
          key={`tbl-${i}`}
          className="my-2 overflow-x-auto rounded-md border border-slate-200 bg-white"
        >
          <table className="w-full text-left text-[11.5px]">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-700">
                {headers.map((h, hi) => (
                  <th key={hi} className="px-2.5 py-1.5 font-semibold">
                    {renderInlineFormatting(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {bodyRows.map((row, ri) => (
                <tr key={ri} className="hover:bg-slate-50/70">
                  {headers.map((_, ci) => (
                    <td key={ci} className="px-2.5 py-1.5 text-slate-800">
                      {renderInlineFormatting(row[ci] ?? "")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }

    // Fenced code block
    if (line.trim().startsWith("```")) {
      i++;
      const codeLines: string[] = [];
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      blocks.push(
        <pre
          key={`code-${i}`}
          className="my-2 overflow-x-auto rounded-md border border-slate-200 bg-slate-900 p-2.5 font-mono text-[11px] text-slate-100"
        >
          {codeLines.join("\n")}
        </pre>,
      );
      continue;
    }

    // Headings
    const hMatch = /^(#{1,4})\s+(.*)$/.exec(line.trim());
    if (hMatch) {
      blocks.push(
        <p key={`h-${i}`} className="mt-2 text-xs font-bold text-slate-900">
          {renderInlineFormatting(hMatch[2])}
        </p>,
      );
      i++;
      continue;
    }

    // Bullet list
    if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*]\s+/, ""));
        i++;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="my-1 list-inside list-disc space-y-0.5 text-xs text-slate-800">
          {items.map((it, idx) => (
            <li key={idx}>{renderInlineFormatting(it)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // Numbered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i++;
      }
      blocks.push(
        <ol
          key={`ol-${i}`}
          className="my-1 list-inside list-decimal space-y-0.5 text-xs text-slate-800"
        >
          {items.map((it, idx) => (
            <li key={idx}>{renderInlineFormatting(it)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    if (!line.trim()) {
      i++;
      continue;
    }

    blocks.push(
      <p key={`p-${i}`} className="text-xs leading-relaxed text-slate-800">
        {renderInlineFormatting(line)}
      </p>,
    );
    i++;
  }

  return <div className="space-y-1.5">{blocks}</div>;
}

export function AIThinkingCard({ modelName }: { modelName: string }) {
  const [elapsed, setElapsed] = useState(0);

  useEffect(() => {
    const id = window.setInterval(() => {
      setElapsed((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const stepLabel =
    elapsed < 3
      ? "Understanding question & verifying role scope..."
      : elapsed < 9
        ? "Executing live read-only PostgreSQL ERP queries..."
        : "Synthesizing verified records & formatting response...";

  return (
    <div className="w-full max-w-[92%] rounded-xl border border-blue-200 bg-gradient-to-r from-blue-50/90 via-slate-50 to-white px-4 py-3 shadow-2xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-blue-800">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-600" />
          <span>{stepLabel}</span>
        </div>
        <span className="shrink-0 rounded border border-blue-200 bg-white px-1.5 py-0.5 font-mono text-[10px] font-medium text-blue-700">
          {modelName} • {elapsed}s
        </span>
      </div>
      <div className="mt-2.5 space-y-1.5">
        <div className="h-2 w-3/4 animate-pulse rounded bg-blue-200/60" />
        <div className="h-2 w-1/2 animate-pulse rounded bg-slate-200/80" />
      </div>
    </div>
  );
}

export function GlobalAIAssistantDrawer({
  open,
  onClose,
  roleExperience,
  onOpenFullPage,
}: {
  open: boolean;
  onClose: () => void;
  roleExperience: "admin" | "teacher" | "student";
  onOpenFullPage?: (activeConvId?: string) => void;
}) {
  const [conversations, setConversations] = useState<AIConvSummary[]>([]);
  const [activeConvId, setActiveConvId] = useState<string>("");
  const [messages, setMessages] = useState<AIMsgItem[]>([]);
  const [prompt, setPrompt] = useState("");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [aiCfg, setAiCfg] = useState<AIConfigResp | null>(null);
  const [showCfg, setShowCfg] = useState(false);
  const [cfgUrl, setCfgUrl] = useState("");
  const [cfgModel, setCfgModel] = useState("gemini-flash-lite");
  const [cfgKey, setCfgKey] = useState("");
  const [savingCfg, setSavingCfg] = useState(false);

  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const askingRef = useRef(false);
  const skipNextFetchConvRef = useRef<string | null>(null);

  const starterPrompts = useMemo(() => {
    if (roleExperience === "admin") {
      return [
        "Give a full school summary: total students (boys vs girls), staff, expected vs paid vs pending fees, and buses.",
        "List top 10 students with highest pending fee balance along with class, father name, and phone.",
        "Show all school buses with driver name, phone, and number of allocated students per route.",
        "Show class-wise student count and total pending fees per class.",
      ];
    }
    if (roleExperience === "teacher") {
      return [
        "Show the pending fee report for my Class Incharge section.",
        "List students in my assigned sections with admission number, father name, and phone.",
        "Show my assigned teaching subjects and syllabus chapter progress.",
      ];
    }
    return [
      "Show my total fee, paid amount, pending balance, and recent receipts.",
      "Summarize my attendance percentage, transport route, and homework.",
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
      if (convs.length > 0 && !activeConvId && !askingRef.current) {
        setActiveConvId(convs[0].id);
      }
    } catch {
      // handled per action
    }
  }, [activeConvId]);

  useEffect(() => {
    if (open) {
      void loadInitial();
    }
  }, [open, loadInitial]);

  useEffect(() => {
    if (!open || !activeConvId) {
      if (!activeConvId && !askingRef.current) setMessages([]);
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
  }, [open, activeConvId]);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, asking]);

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
      setError(err instanceof Error ? err.message : "Could not start new AI thread.");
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
      setError(err instanceof Error ? err.message : "Could not delete thread.");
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
          content: res.answer,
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
      setError(err instanceof Error ? err.message : "Failed to update AI settings.");
    } finally {
      setSavingCfg(false);
    }
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="fixed inset-0 bg-slate-900/35" onClick={onClose} />

      <aside className="relative z-10 flex h-full w-full max-w-xl flex-col border-l border-slate-200 bg-white shadow-xl">
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-blue-200 bg-blue-50 text-blue-700">
              <Bot className="h-4 w-4" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-slate-900">School OS AI Assistant</h2>
                <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                  Live ERP Search
                </span>
              </div>
              <p className="text-[11px] text-slate-500">
                Model: <span className="font-mono">{aiCfg?.model ?? "gemini-flash-lite"}</span> •
                Read-only RLS protected
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            {onOpenFullPage ? (
              <button
                type="button"
                onClick={() => onOpenFullPage(activeConvId || undefined)}
                title="Open Full-Page AI Workspace"
                className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-xs font-semibold text-blue-700 hover:bg-blue-100"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span>Full Page</span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => void startNewThread()}
              title="New conversation"
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <MessageSquarePlus className="h-3.5 w-3.5" />
              <span>New</span>
            </button>
            {aiCfg?.can_manage ? (
              <button
                type="button"
                onClick={() => setShowCfg((v) => !v)}
                title="AI Model & Endpoint Settings"
                className={`rounded-md border p-1.5 transition ${
                  showCfg
                    ? "border-blue-600 bg-blue-50 text-blue-700"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
                }`}
              >
                <Settings2 className="h-4 w-4" />
              </button>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close AI Assistant"
              className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Thread Picker */}
        {conversations.length > 0 ? (
          <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-50 px-4 py-2">
            <select
              value={activeConvId}
              onChange={(e) => setActiveConvId(e.target.value)}
              className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-800"
            >
              {conversations.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
            {activeConvId ? (
              <button
                type="button"
                onClick={() => void deleteThread(activeConvId)}
                title="Delete thread"
                className="rounded-md border border-slate-200 bg-white p-1.5 text-slate-500 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>
        ) : null}

        {/* Optional Admin AI Provider Configuration */}
        {showCfg && aiCfg?.can_manage ? (
          <form
            onSubmit={(e) => void handleSaveConfig(e)}
            className="space-y-2.5 border-b border-slate-200 bg-slate-50 p-4 text-xs"
          >
            <p className="font-semibold text-slate-900">
              OpenAI-Compatible Chat Completion Endpoint
            </p>
            <div>
              <label className="mb-1 block text-[11px] font-medium text-slate-600">Base URL</label>
              <input
                type="text"
                value={cfgUrl}
                onChange={(e) => setCfgUrl(e.target.value)}
                className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                placeholder="https://your-ai-provider.com/v1"
              />
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-slate-600">
                  Model (pick or type custom)
                </label>
                <input
                  type="text"
                  list="ai-drawer-model-options"
                  value={cfgModel}
                  onChange={(e) => setCfgModel(e.target.value)}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                  placeholder="e.g. gemini-2.5-flash, gpt-4o-mini"
                />
                <datalist id="ai-drawer-model-options">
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
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowCfg(false)}
                className="rounded-md border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingCfg}
                className="rounded-md bg-blue-600 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {savingCfg ? "Saving..." : "Save Model Config"}
              </button>
            </div>
          </form>
        ) : null}

        {/* Messages Area */}
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {error ? (
            <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
              {error}
            </div>
          ) : null}

          {messages.length === 0 && !asking ? (
            <div className="space-y-3 pt-2">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                <p className="text-xs font-semibold text-slate-900">
                  Ask anything across authorized ERP data
                </p>
                <p className="mt-1 text-[11.5px] text-slate-600">
                  Students, siblings, fee balances, defaulters, receipts, teachers, attendance,
                  syllabus progress, examinations, behaviour, notices, and bus routes.
                </p>
              </div>
              <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Try asking
              </p>
              <div className="space-y-2">
                {starterPrompts.map((sp, idx) => (
                  <button
                    key={idx}
                    type="button"
                    disabled={asking}
                    onClick={() => void sendQuestion(sp)}
                    className="flex w-full items-start gap-2 rounded-lg border border-slate-200 bg-white p-2.5 text-left text-xs text-slate-700 transition hover:border-blue-300 hover:bg-blue-50/40"
                  >
                    <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-600" />
                    <span>{sp}</span>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col ${m.sender === "user" ? "items-end" : "items-start"}`}
              >
                <div
                  className={`max-w-[92%] rounded-lg px-3.5 py-2.5 ${
                    m.sender === "user"
                      ? "bg-blue-600 text-xs text-white"
                      : "border border-slate-200 bg-slate-50/80 text-slate-900"
                  }`}
                >
                  {m.sender === "user" ? (
                    <p className="whitespace-pre-wrap">{m.content}</p>
                  ) : (
                    <MarkdownReply content={m.content} />
                  )}
                </div>

                {m.sender === "assistant" &&
                m.verified_sources &&
                m.verified_sources.length > 0 ? (
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    {m.verified_sources.map((src, sIdx) => (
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
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {m.follow_ups.map((fu, fIdx) => (
                      <button
                        key={fIdx}
                        type="button"
                        disabled={asking}
                        onClick={() => void sendQuestion(fu.query)}
                        className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50/70 px-2 py-1 text-left text-[11px] font-medium text-blue-700 transition hover:bg-blue-100"
                      >
                        <Sparkles className="h-2.5 w-2.5 shrink-0" />
                        <span>{fu.label}</span>
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            ))
          )}

          {asking ? <AIThinkingCard modelName={aiCfg?.model ?? "gemini-flash-lite"} /> : null}

          <div ref={scrollEndRef} />
        </div>

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendQuestion();
          }}
          className="border-t border-slate-200 bg-white p-3"
        >
          <div className="flex items-end gap-2">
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
              placeholder="Ask any question about students, fees, staff, syllabus, transport..."
              className="flex-1 resize-none rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
            />
            <button
              type="submit"
              disabled={asking || !prompt.trim()}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 text-xs font-semibold text-white transition hover:bg-blue-700 disabled:opacity-50"
            >
              <Send className="h-3.5 w-3.5" />
              <span>Ask</span>
            </button>
          </div>
        </form>
      </aside>
    </div>
  );
}
