"use client";

const STORAGE_KEY = "scholaos_school_code";
const RESERVED = new Set(["www", "app", "api", "admin", "login", "localhost"]);
const IGNORED_PARENT_DOMAINS = [
  "trycloudflare.com",
  "onrender.com",
  "vercel.app",
  "netlify.app",
  "ngrok.io",
  "ngrok-free.app",
  "lhr.life",
  "localhost.run",
  "github.dev",
  "railway.app",
  "publicvm.com",
  "duckdns.org",
  "ddns.net",
  "hopto.org",
];

/** School code from the sub-domain (greenvalley.scholaos.in), ?school= link, or last sign-in. */
export function detectSchoolCode(): string {
  if (typeof window === "undefined") return "";
  const fromQuery = new URLSearchParams(window.location.search).get("school");
  if (fromQuery) return fromQuery.trim().toLowerCase();
  const host = window.location.hostname.toLowerCase();
  const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
  const isIgnoredHost = IGNORED_PARENT_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
  const parts = host.split(".");
  if (!isIp && !isIgnoredHost && parts.length >= 3 && !RESERVED.has(parts[0])) return parts[0];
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
