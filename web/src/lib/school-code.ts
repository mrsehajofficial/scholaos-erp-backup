"use client";

const STORAGE_KEY = "scholaos_school_code";
const RESERVED = new Set(["www", "app", "api", "admin", "login", "localhost"]);

/** School code from the sub-domain (greenvalley.scholaos.in), ?school= link, or last sign-in. */
export function detectSchoolCode(): string {
  if (typeof window === "undefined") return "";
  const fromQuery = new URLSearchParams(window.location.search).get("school");
  if (fromQuery) return fromQuery.trim().toLowerCase();
  const host = window.location.hostname.toLowerCase();
  const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
  const parts = host.split(".");
  if (!isIp && parts.length >= 3 && !RESERVED.has(parts[0])) return parts[0];
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function rememberSchoolCode(code: string): void {
  try {
    if (code) window.localStorage.setItem(STORAGE_KEY, code);
  } catch {
    /* storage unavailable */
  }
}
