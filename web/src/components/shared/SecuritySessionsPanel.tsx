"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Alert, Badge, Button, Card, Input } from "@/components/ui/primitives";
import {
  disableMfa,
  enableMfa,
  listMyLoginHistory,
  listMySessions,
  logoutAllRequest,
  revokeMySession,
  setupMfa,
} from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import type { LoginEventItem, UserSessionItem } from "@/types/auth";

export function SecuritySessionsPanel() {
  const { refreshUser } = useAuth();
  const [sessions, setSessions] = useState<UserSessionItem[]>([]);
  const [history, setHistory] = useState<LoginEventItem[]>([]);
  const [mfaSetupData, setMfaSetupData] = useState<{
    secret: string;
    otpauth_uri: string;
    backup_codes: string[];
  } | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [disablePwd, setDisablePwd] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [sList, hList] = await Promise.all([listMySessions(), listMyLoginHistory()]);
      setSessions(sList);
      setHistory(hList);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load security telemetry.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-5">
      {error ? <Alert title="Security error">{error}</Alert> : null}
      {notice ? (
        <Alert title="Security updated" tone="success">
          {notice}
        </Alert>
      ) : null}

      {/* Active Server Sessions */}
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">Active &amp; Recent Server Sessions</h3>
            <p className="text-xs text-slate-500">
              HttpOnly cookie &amp; mobile sessions tracked with IP binding and daily renewal policy.
            </p>
          </div>
          <Button
            size="sm"
            variant="danger"
            onClick={async () => {
              await logoutAllRequest();
              await refreshUser();
            }}
          >
            Revoke All Devices
          </Button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="px-3 py-2 font-semibold">Client / Device</th>
                <th className="px-3 py-2 font-semibold">Origin IP</th>
                <th className="px-3 py-2 font-semibold">Last IP</th>
                <th className="px-3 py-2 font-semibold">Risk</th>
                <th className="px-3 py-2 font-semibold">Status</th>
                <th className="px-3 py-2 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {sessions.map((s) => (
                <tr key={s.id}>
                  <td className="px-3 py-2">
                    <p className="font-medium">{s.client_type.toUpperCase()}</p>
                    <p className="max-w-xs truncate text-[11px] text-slate-500">
                      {s.device_info ?? "Unknown device"}
                    </p>
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px]">{s.origin_ip ?? "—"}</td>
                  <td className="px-3 py-2 font-mono text-[11px]">{s.last_ip ?? "—"}</td>
                  <td className="px-3 py-2">
                    <Badge tone={s.risk_level === "high" ? "red" : s.risk_level === "elevated" ? "amber" : "green"}>
                      {s.risk_level}
                    </Badge>
                  </td>
                  <td className="px-3 py-2">
                    {s.revoked_at ? (
                      <Badge tone="red">Revoked ({s.revoked_reason ?? "revoked"})</Badge>
                    ) : (
                      <Badge tone="green">Active</Badge>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {!s.revoked_at ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={async () => {
                          await revokeMySession(s.id);
                          setNotice("Session revoked.");
                          await load();
                        }}
                      >
                        Revoke
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Two-Factor Authentication */}
      <Card className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold">Two-Factor Authentication (TOTP MFA)</h3>
            <p className="text-xs text-slate-500">
              Recommended for all administrator and privileged school accounts.
            </p>
          </div>
          {!mfaSetupData ? (
            <Button
              size="sm"
              onClick={async () => {
                setError(null);
                const res = await setupMfa();
                setMfaSetupData(res);
              }}
            >
              Setup / Rotate TOTP MFA
            </Button>
          ) : null}
        </div>

        {mfaSetupData ? (
          <div className="space-y-3 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs">
            <p>
              <strong>Secret Key:</strong>{" "}
              <code className="rounded bg-white px-1.5 py-0.5 font-mono">
                {mfaSetupData.secret}
              </code>
            </p>
            <p className="break-all text-slate-500">URI: {mfaSetupData.otpauth_uri}</p>
            <div>
              <p className="font-semibold">Single-Use Backup Codes (save securely):</p>
              <p className="mt-1 font-mono text-[11px]">{mfaSetupData.backup_codes.join("  •  ")}</p>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <Input
                label="Verify 6-digit TOTP Code"
                value={mfaCode}
                onChange={(e) => setMfaCode(e.target.value)}
                placeholder="123456"
              />
              <Button
                onClick={async () => {
                  setError(null);
                  try {
                    await enableMfa(mfaCode);
                    setMfaSetupData(null);
                    setMfaCode("");
                    setNotice("Two-factor authentication is now enabled.");
                  } catch (err) {
                    setError(err instanceof Error ? err.message : "Failed to enable MFA.");
                  }
                }}
              >
                Enable MFA
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
            <Input
              label="Current Password (to disable MFA)"
              type="password"
              value={disablePwd}
              onChange={(e) => setDisablePwd(e.target.value)}
            />
            <Input
              label="Current TOTP Code"
              value={disableCode}
              onChange={(e) => setDisableCode(e.target.value)}
            />
            <Button
              size="sm"
              variant="secondary"
              disabled={!disablePwd || !disableCode}
              onClick={async () => {
                setError(null);
                try {
                  await disableMfa(disablePwd, disableCode);
                  setDisablePwd("");
                  setDisableCode("");
                  setNotice("Two-factor authentication disabled.");
                } catch (err) {
                  setError(err instanceof Error ? err.message : "Failed to disable MFA.");
                }
              }}
            >
              Disable MFA
            </Button>
          </div>
        )}
      </Card>

      {/* Login History */}
      <Card className="space-y-3">
        <h3 className="text-sm font-semibold">Recent Login History</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                <th className="px-3 py-2 font-semibold">Timestamp</th>
                <th className="px-3 py-2 font-semibold">Outcome</th>
                <th className="px-3 py-2 font-semibold">IP Address</th>
                <th className="px-3 py-2 font-semibold">Risk Flags</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {history.map((h) => (
                <tr key={h.id}>
                  <td className="px-3 py-2 tabular-nums">{h.created_at.slice(0, 19).replace("T", " ")}</td>
                  <td className="px-3 py-2">
                    <Badge tone={h.outcome === "success" ? "green" : "red"}>{h.outcome}</Badge>
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px]">{h.ip_address ?? "—"}</td>
                  <td className="px-3 py-2 text-slate-500">{h.risk_flags.join(", ") || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
