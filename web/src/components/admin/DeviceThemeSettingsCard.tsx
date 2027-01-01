"use client";

import { Check, Laptop, Palette } from "lucide-react";
import React, { useEffect, useState } from "react";
import { Alert, Badge, Card } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";
import {
  THEME_OPTIONS,
  applyDeviceTheme,
  isValidThemeId,
  type ThemeId,
} from "@/lib/themes";

export function DeviceThemeSettingsCard() {
  const [activeTheme, setActiveTheme] = useState<ThemeId>("classic");
  const [deviceIp, setDeviceIp] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ ip: string; theme: string }>("/register/device-theme")
      .then((res) => {
        setDeviceIp(res.ip || "");
        const next: ThemeId = isValidThemeId(res.theme) ? res.theme : "classic";
        setActiveTheme(next);
        applyDeviceTheme(next);
      })
      .catch(() => {
        // Fallback silently to local attribute
        const cur = document.documentElement.getAttribute("data-theme");
        if (isValidThemeId(cur)) setActiveTheme(cur);
      });
  }, []);

  async function selectTheme(id: ThemeId) {
    setActiveTheme(id);
    applyDeviceTheme(id);
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ ip: string; theme: string }>("/register/device-theme", {
        method: "PUT",
        body: JSON.stringify({ theme: id }),
      });
      setDeviceIp(res.ip || deviceIp);
      const label = THEME_OPTIONS.find((t) => t.id === id)?.name ?? id;
      setNotice(`Applied "${label}" theme for this device (${res.ip || "current IP"}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save theme for this device IP.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-fuchsia-500 via-violet-500 to-cyan-500 text-white shadow-sm">
            <Palette className="h-4.5 w-4.5" />
          </span>
          <div>
            <h3 className="text-sm font-bold text-slate-900">Device Theme &amp; Colors</h3>
            <p className="text-xs text-slate-500">
              Pick a multi-color theme saved specifically for this device&apos;s IP address — other
              computers and phones can each have their own look.
            </p>
          </div>
        </div>
        {deviceIp ? (
          <Badge tone="blue">
            <span className="inline-flex items-center gap-1 font-mono text-[11px]">
              <Laptop className="h-3 w-3" />
              IP: {deviceIp}
            </span>
          </Badge>
        ) : null}
      </div>

      {error ? <Alert title="Theme Error">{error}</Alert> : null}
      {notice ? (
        <Alert title="Theme Updated" tone="success">
          {notice}
        </Alert>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {THEME_OPTIONS.map((t) => {
          const selected = activeTheme === t.id;
          return (
            <button
              key={t.id}
              type="button"
              disabled={saving}
              onClick={() => void selectTheme(t.id)}
              className={`group relative overflow-hidden rounded-xl border p-2.5 text-left transition ${
                selected
                  ? "border-slate-900 ring-2 ring-slate-900/15 shadow-md"
                  : "border-slate-200 bg-white hover:border-slate-400 hover:shadow-sm"
              }`}
            >
              <div
                className="relative h-14 w-full rounded-lg shadow-inner"
                style={{ background: t.swatch }}
              >
                {selected ? (
                  <span className="absolute right-2 top-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-slate-900 text-white shadow">
                    <Check className="h-3.5 w-3.5" />
                  </span>
                ) : null}
                <div className="absolute bottom-2 left-2 flex items-center gap-1">
                  <span
                    className="h-3.5 w-3.5 rounded-full border border-white shadow-sm"
                    style={{ backgroundColor: t.accentDot }}
                  />
                  <span
                    className="h-3.5 w-3.5 rounded-full border border-white shadow-sm"
                    style={{ backgroundColor: t.secondaryDot }}
                  />
                </div>
              </div>
              <div className="mt-2">
                <p className="text-xs font-bold text-slate-900">{t.name}</p>
                <p className="text-[11px] leading-snug text-slate-500">{t.tagline}</p>
              </div>
            </button>
          );
        })}
      </div>
    </Card>
  );
}
