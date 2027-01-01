export type ThemeId =
  | "classic"
  | "ocean"
  | "sunset"
  | "emerald"
  | "royal"
  | "cyber"
  | "sakura"
  | "gold";

export interface ThemeOption {
  id: ThemeId;
  name: string;
  tagline: string;
  swatch: string;
  accentDot: string;
  secondaryDot: string;
}

export const THEME_OPTIONS: ThemeOption[] = [
  {
    id: "classic",
    name: "Classic Slate",
    tagline: "Crisp white & school blue",
    swatch: "linear-gradient(135deg, #f8fafc 0%, #dbeafe 55%, #2563eb 100%)",
    accentDot: "#2563eb",
    secondaryDot: "#0f172a",
  },
  {
    id: "ocean",
    name: "Ocean Aurora",
    tagline: "Cyan mist, indigo & deep sapphire",
    swatch: "linear-gradient(135deg, #cffafe 0%, #38bdf8 45%, #4f46e5 100%)",
    accentDot: "#0284c7",
    secondaryDot: "#4f46e5",
  },
  {
    id: "sunset",
    name: "Sunset Coral",
    tagline: "Peach glow, coral rose & amber",
    swatch: "linear-gradient(135deg, #ffedd5 0%, #fb7185 50%, #ea580c 100%)",
    accentDot: "#e11d48",
    secondaryDot: "#ea580c",
  },
  {
    id: "emerald",
    name: "Emerald Mint",
    tagline: "Fresh mint, emerald & teal glass",
    swatch: "linear-gradient(135deg, #d1fae5 0%, #10b981 50%, #0f766e 100%)",
    accentDot: "#059669",
    secondaryDot: "#0d9488",
  },
  {
    id: "royal",
    name: "Royal Amethyst",
    tagline: "Lavender, violet & magenta luxury",
    swatch: "linear-gradient(135deg, #f3e8ff 0%, #a855f7 50%, #c026d3 100%)",
    accentDot: "#7c3aed",
    secondaryDot: "#c026d3",
  },
  {
    id: "cyber",
    name: "Neon Cyber",
    tagline: "Electric cyan, violet & fuchsia",
    swatch: "linear-gradient(135deg, #06b6d4 0%, #6366f1 50%, #ec4899 100%)",
    accentDot: "#0891b2",
    secondaryDot: "#db2777",
  },
  {
    id: "sakura",
    name: "Sakura Rose",
    tagline: "Blossom pink, rose & soft plum",
    swatch: "linear-gradient(135deg, #fce7f3 0%, #f472b6 50%, #be185d 100%)",
    accentDot: "#db2777",
    secondaryDot: "#9333ea",
  },
  {
    id: "gold",
    name: "Golden Hour",
    tagline: "Champagne, amber & warm bronze",
    swatch: "linear-gradient(135deg, #fef3c7 0%, #f59e0b 50%, #b45309 100%)",
    accentDot: "#d97706",
    secondaryDot: "#b45309",
  },
];

export const THEME_STORAGE_KEY = "scholaos_device_theme";

export function isValidThemeId(val: string | null | undefined): val is ThemeId {
  return THEME_OPTIONS.some((t) => t.id === val);
}

export function applyDeviceTheme(theme: ThemeId) {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-theme", theme);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage quota errors
  }
}
