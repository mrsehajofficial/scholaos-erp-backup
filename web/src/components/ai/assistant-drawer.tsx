"use client";

import React, { useEffect, useState } from "react";
import { Alert, Badge, Button, Card, Input } from "@/components/ui/primitives";
import {
  type NotificationItem,
  askAIAssistant,
  createAIConversation,
  listMyNotifications,
  markNotificationRead,
} from "@/lib/phase7-api";

export function AssistantAndNotificationsPanel({
  canQueryFinance,
}: {
  canQueryFinance: boolean;
}) {
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [prompt, setPrompt] = useState("");
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [answer, setAnswer] = useState<string | null>(null);
  const [sources, setSources] = useState<string[]>([]);
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    listMyNotifications()
      .then(setNotifications)
      .catch(() => setNotifications([]));
  }, []);

  async function handleAsk(e: React.FormEvent) {
    e.preventDefault();
    if (!prompt.trim()) return;
    setAsking(true);
    setError(null);
    try {
      let cid = conversationId;
      if (!cid) {
        const conv = await createAIConversation();
        cid = conv.id;
        setConversationId(cid);
      }
      const res = await askAIAssistant(cid, {
        prompt: prompt.trim(),
        include_finance:
          canQueryFinance && prompt.toLowerCase().includes("fee"),
      });
      setAnswer(res.answer);
      setSources(res.verified_sources);
    } catch (err) {
      setError(err instanceof Error ? err.message : "AI Assistant unavailable.");
    } finally {
      setAsking(false);
    }
  }

  return (
    <div className="grid gap-4 md:grid-cols-2">
      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">Notifications Inbox</h2>
          <Badge>{notifications.filter((n) => !n.is_read).length} unread</Badge>
        </div>
        {notifications.length === 0 ? (
          <p className="text-sm text-slate-500">You are all caught up.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {notifications.slice(0, 5).map((n) => (
              <li
                key={n.id}
                className="flex items-start justify-between gap-2 rounded-lg border border-slate-200 p-2.5"
              >
                <div>
                  <p className="font-semibold">{n.title}</p>
                  <p className="text-xs text-slate-500">{n.body}</p>
                </div>
                {!n.is_read ? (
                  <Button
                    variant="secondary"
                    className="px-2 py-1 text-xs"
                    onClick={async () => {
                      await markNotificationRead(n.id);
                      setNotifications((prev) =>
                        prev.map((x) => (x.id === n.id ? { ...x, is_read: true } : x)),
                      );
                    }}
                  >
                    Mark read
                  </Button>
                ) : (
                  <Badge>Read</Badge>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold">School OS AI Assistant</h2>
          <Badge>RBAC-Grounded</Badge>
        </div>
        {error ? <Alert title="Assistant notice">{error}</Alert> : null}
        <form onSubmit={handleAsk} className="flex flex-wrap items-end gap-2">
          <div className="min-w-[220px] flex-1">
            <Input
              label="Ask about authorized ERP data"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="Summarize recent performance or fee status..."
            />
          </div>
          <Button type="submit" disabled={asking}>
            {asking ? "Thinking..." : "Ask AI"}
          </Button>
        </form>
        {answer ? (
          <div className="space-y-1 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
            <p>{answer}</p>
            {sources.length > 0 ? (
              <p className="text-xs text-slate-500">Sources: {sources.join(", ")}</p>
            ) : null}
          </div>
        ) : null}
      </Card>
    </div>
  );
}
