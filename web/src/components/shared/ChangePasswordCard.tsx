"use client";

import React, { useState } from "react";
import { Alert, Button, Card, Input } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";

function strengthErrors(pw: string): string[] {
  const errs: string[] = [];
  if (pw.length < 10) errs.push("at least 10 characters");
  if (!/[A-Z]/.test(pw)) errs.push("an uppercase letter");
  if (!/[a-z]/.test(pw)) errs.push("a lowercase letter");
  if (!/[0-9]/.test(pw)) errs.push("a number");
  return errs;
}

export function ChangePasswordCard() {
  const { logout } = useAuth();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const missing = next ? strengthErrors(next) : [];
  const mismatch = confirm.length > 0 && confirm !== next;
  const sameAsOld = next.length > 0 && next === current;
  const canSubmit =
    !!current && !!next && missing.length === 0 && confirm === next && !sameAsOld && !saving;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) return;
    setSaving(true);
    setError(null);
    try {
      await apiRequest("/auth/password/change", {
        method: "POST",
        body: JSON.stringify({ current_password: current, new_password: next }),
      });
      setDone(true);
      setCurrent("");
      setNext("");
      setConfirm("");
      // All sessions are revoked server-side; sign out and return to login.
      setTimeout(() => {
        void logout()
          .catch(() => undefined)
          .finally(() => {
            window.location.href = "/login";
          });
      }, 1800);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to change password.");
    } finally {
      setSaving(false);
    }
  }

  const type = show ? "text" : "password";

  return (
    <Card className="space-y-3">
      <div>
        <h3 className="text-sm font-semibold text-slate-900">Change Password</h3>
        <p className="text-xs text-slate-500">
          You will be signed out of all devices after changing your password.
        </p>
      </div>
      {error ? <Alert title="Password not changed">{error}</Alert> : null}
      {done ? (
        <Alert title="Password changed" tone="success">
          Your password was updated. Signing you out — please log in with your new password.
        </Alert>
      ) : null}
      <form onSubmit={handleSubmit} className="grid gap-3 md:grid-cols-3">
        <Input
          label="Current Password"
          type={type}
          autoComplete="current-password"
          value={current}
          onChange={(e) => setCurrent(e.target.value)}
          required
        />
        <Input
          label="New Password"
          type={type}
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          required
        />
        <Input
          label="Confirm New Password"
          type={type}
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          required
        />
        <div className="space-y-1 text-xs md:col-span-3">
          {missing.length > 0 ? (
            <p className="text-amber-700">New password needs {missing.join(", ")}.</p>
          ) : null}
          {mismatch ? <p className="text-red-700">Passwords do not match.</p> : null}
          {sameAsOld ? (
            <p className="text-red-700">New password must differ from the current one.</p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-3 md:col-span-3">
          <Button type="submit" disabled={!canSubmit}>
            {saving ? "Updating..." : "Update Password"}
          </Button>
          <label className="inline-flex items-center gap-2 text-xs text-slate-600">
            <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
            Show passwords
          </label>
        </div>
      </form>
    </Card>
  );
}
