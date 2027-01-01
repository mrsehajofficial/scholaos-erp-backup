"use client";

import { Check, Laptop, LayoutGrid, Palette, Sparkles } from "lucide-react";
import React, { useEffect, useState } from "react";
import { Alert, Badge, Card } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";
import {
  THEME_OPTIONS,
  applyDeviceTheme,
  isValidThemeId,
  isValidUiMode,
  type ThemeId,
  type UiMode,
} from "@/lib/themes";

export function DeviceThemeSettingsCard() {
  const [activeTheme, setActiveTheme] = useState<ThemeId>("classic");
  const [uiMode, setUiMode] = useState<UiMode>("original");
  const [deviceIp, setDeviceIp] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiRequest<{ ip: string; theme: string; ui_mode?: string }>("/register/device-theme")
      .then((res) => {
        setDeviceIp(res.ip || "");
        const nextTheme: ThemeId = isValidThemeId(res.theme) ? res.theme : "classic";
        const nextMode: UiMode = isValidUiMode(res.ui_mode) ? res.ui_mode : "original";
        setActiveTheme(nextTheme);
        setUiMode(nextMode);
        applyDeviceTheme(nextTheme, nextMode);
      })
      .catch(() => {
        const curT = document.documentElement.getAttribute("data-theme");
        const curM = document.documentElement.getAttribute("data-ui-mode");
        if (isValidThemeId(curT)) setActiveTheme(curT);
        if (isValidUiMode(curM)) setUiMode(curM);
      });
  }, []);

  async function savePref(nextTheme: ThemeId, nextMode: UiMode, label: string) {
    setActiveTheme(nextTheme);
    setUiMode(nextMode);
    applyDeviceTheme(nextTheme, nextMode);
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await apiRequest<{ ip: string; theme: string; ui_mode: string }>(
        "/register/device-theme",
        {
          method: "PUT",
          body: JSON.stringify({ theme: nextTheme, ui_mode: nextMode }),
        },
      );
      setDeviceIp(res.ip || deviceIp);
      setNotice(`Saved ${label} for this device (${res.ip || "current IP"}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save theme for this device IP.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex items-start gap-2.5">
          <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-blue-600 via-fuchsia-500 to-amber-500 text-white shadow-sm">
            <Palette className="h-4.5 w-4.5" />
          </span>
          <div>
            <h3 className="text-sm font-bold text-slate-900">
              Device Theme, Colors &amp; Simple UI Mode
            </h3>
            <p className="text-xs text-slate-500">
              Every setting below is saved specifically for this device&apos;s IP address. Other
              devices keep their own theme and UI mode.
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
        <Alert title="Saved for this device" tone="success">
          {notice}
        </Alert>
      ) : null}

      {/* UI Mode Toggle (Original Default vs Simple Mode) */}
      <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3.5">
        <p className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
          UI Layout Mode (This Device)
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => void savePref(activeTheme, "original", "Original UI Mode")}
            className={`flex items-start gap-3 rounded-xl border p-3 text-left transition ${
              uiMode === "original"
                ? "border-slate-900 bg-white ring-2 ring-slate-900/15 shadow-sm"
                : "border-slate-200 bg-white/70 hover:border-slate-400"
            }`}
          >
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
              <LayoutGrid className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-slate-900">Original ERP (Default)</p>
                {uiMode === "original" ? (
                  <Check className="h-4 w-4 shrink-0 text-emerald-600" />
                ) : null}
              </div>
              <p className="text-[11px] text-slate-500">
                Compact, classic layout designed for fast daily administration.
              </p>
            </div>
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={() => void savePref(activeTheme, "simple", "Simple UI Mode")}
            className={`flex items-start gap-3 rounded-xl border p-3 text-left transition ${
              uiMode === "simple"
                ? "border-blue-600 bg-white ring-2 ring-blue-600/20 shadow-sm"
                : "border-slate-200 bg-white/70 hover:border-blue-300"
            }`}
          >
            <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-blue-600 via-pink-500 to-amber-500 text-white">
              <Sparkles className="h-4 w-4" />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-slate-900">Simple UI Mode</p>
                {uiMode === "simple" ? (
                  <Check className="h-4 w-4 shrink-0 text-blue-600" />
                ) : null}
              </div>
              <p className="text-[11px] text-slate-500">
                Easy-to-use colored sidebar with big white pill buttons &amp; multi-color rounded
                stat cards.
              </p>
            </div>
          </button>
        </div>
      </div>

      {/* Multi-Color Theme Grid */}
      <div className="space-y-2">
        <p className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
          Multi-Color Theme Palette
        </p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {THEME_OPTIONS.map((t) => {
            const selected = activeTheme === t.id;
            return (
              <button
                key={t.id}
                type="button"
                disabled={saving}
                onClick={() => void savePref(t.id, uiMode, `"${t.name}" theme`)}
                className={`group relative overflow-hidden rounded-xl border p-2.5 text-left transition ${
                  selected
                    ? "border-slate-900 bg-white ring-2 ring-slate-900/15 shadow-md"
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
                </div>
                <div className="mt-2 flex items-center gap-1">
                  {t.colors.map((c) => (
                    <span
                      key={c}
                      className="h-3.5 w-3.5 rounded-full border border-white shadow-sm"
                      style={{ backgroundColor: c }}
                      title={c}
                    />
                  ))}
                </div>
                <div className="mt-1.5">
                  <p className="text-xs font-bold text-slate-900">{t.name}</p>
                  <p className="text-[11px] leading-snug text-slate-500">{t.tagline}</p>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </Card>
  );
}
