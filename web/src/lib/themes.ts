export type ThemeId =
  | "classic"
  | "ocean"
  | "sunset"
  | "emerald"
  | "royal"
  | "cyber"
  | "sakura"
  | "gold";

export type UiMode = "original" | "simple";

export interface ThemeOption {
  id: ThemeId;
  name: string;
  tagline: string;
  swatch: string;
  sidebarGradient: string;
  headerGradient: string;
  colors: string[];
}

export const THEME_OPTIONS: ThemeOption[] = [
  {
    id: "classic",
    name: "Classic Slate",
    tagline: "Original crisp white & school blue",
    swatch: "linear-gradient(135deg, #f8fafc 0%, #dbeafe 55%, #2563eb 100%)",
    sidebarGradient: "linear-gradient(180deg, #1d63dc 0%, #2563eb 55%, #1e40af 100%)",
    headerGradient: "linear-gradient(90deg, #1d63dc 0%, #3b82f6 55%, #2563eb 100%)",
    colors: ["#2563eb", "#4f46e5", "#0ea5e9", "#16a34a", "#f59e0b", "#64748b"],
  },
  {
    id: "ocean",
    name: "Ocean Rainbow",
    tagline: "Bold blue sidebar + blue, indigo, pink, purple, amber & green cards",
    swatch: "linear-gradient(135deg, #2563eb 0%, #4f46e5 25%, #db2777 50%, #f59e0b 75%, #16a34a 100%)",
    sidebarGradient: "linear-gradient(180deg, #1d63dc 0%, #2563eb 55%, #1e40af 100%)",
    headerGradient: "linear-gradient(90deg, #1d63dc 0%, #3b82f6 55%, #4f46e5 100%)",
    colors: ["#2563eb", "#4f46e5", "#db2777", "#9333ea", "#f59e0b", "#16a34a"],
  },
  {
    id: "sunset",
    name: "Sunset Fiesta",
    tagline: "Warm coral, gold, violet, magenta, teal & crimson",
    swatch: "linear-gradient(135deg, #ea580c 0%, #e11d48 25%, #9333ea 50%, #f59e0b 75%, #0d9488 100%)",
    sidebarGradient: "linear-gradient(180deg, #ea580c 0%, #e11d48 55%, #9f1239 100%)",
    headerGradient: "linear-gradient(90deg, #ea580c 0%, #e11d48 55%, #db2777 100%)",
    colors: ["#ea580c", "#e11d48", "#d97706", "#9333ea", "#0d9488", "#2563eb"],
  },
  {
    id: "emerald",
    name: "Emerald Garden",
    tagline: "Emerald, lime, sky, violet, amber & rose accents",
    swatch: "linear-gradient(135deg, #059669 0%, #0284c7 28%, #8b5cf6 55%, #f59e0b 78%, #ec4899 100%)",
    sidebarGradient: "linear-gradient(180deg, #059669 0%, #0d9488 55%, #0f766e 100%)",
    headerGradient: "linear-gradient(90deg, #059669 0%, #0d9488 55%, #0284c7 100%)",
    colors: ["#059669", "#0284c7", "#7c3aed", "#d97706", "#db2777", "#0d9488"],
  },
  {
    id: "royal",
    name: "Royal Carnival",
    tagline: "Violet, fuchsia, blue, gold, emerald & coral",
    swatch: "linear-gradient(135deg, #7c3aed 0%, #c026d3 25%, #2563eb 50%, #f59e0b 75%, #10b981 100%)",
    sidebarGradient: "linear-gradient(180deg, #6d28d9 0%, #9333ea 55%, #a21caf 100%)",
    headerGradient: "linear-gradient(90deg, #6d28d9 0%, #9333ea 55%, #c026d3 100%)",
    colors: ["#7c3aed", "#c026d3", "#2563eb", "#d97706", "#059669", "#e11d48"],
  },
  {
    id: "cyber",
    name: "Neon Spectrum",
    tagline: "Electric cyan, pink, purple, lime, amber & indigo",
    swatch: "linear-gradient(135deg, #06b6d4 0%, #6366f1 25%, #ec4899 50%, #84cc16 75%, #f59e0b 100%)",
    sidebarGradient: "linear-gradient(180deg, #0891b2 0%, #4f46e5 55%, #c026d3 100%)",
    headerGradient: "linear-gradient(90deg, #0891b2 0%, #4f46e5 55%, #ec4899 100%)",
    colors: ["#0891b2", "#ec4899", "#6366f1", "#16a34a", "#ea580c", "#9333ea"],
  },
  {
    id: "sakura",
    name: "Sakura Palette",
    tagline: "Rose pink, plum, sky blue, mint, peach & lavender",
    swatch: "linear-gradient(135deg, #db2777 0%, #9333ea 25%, #0ea5e9 50%, #f97316 75%, #10b981 100%)",
    sidebarGradient: "linear-gradient(180deg, #db2777 0%, #ec4899 50%, #9333ea 100%)",
    headerGradient: "linear-gradient(90deg, #db2777 0%, #ec4899 50%, #9333ea 100%)",
    colors: ["#db2777", "#9333ea", "#0284c7", "#ea580c", "#059669", "#4f46e5"],
  },
  {
    id: "gold",
    name: "Golden Festival",
    tagline: "Amber gold, ruby, cobalt, emerald, violet & teal",
    swatch: "linear-gradient(135deg, #d97706 0%, #dc2626 25%, #2563eb 50%, #059669 75%, #7c3aed 100%)",
    sidebarGradient: "linear-gradient(180deg, #b45309 0%, #d97706 55%, #dc2626 100%)",
    headerGradient: "linear-gradient(90deg, #b45309 0%, #d97706 55%, #dc2626 100%)",
    colors: ["#d97706", "#dc2626", "#2563eb", "#059669", "#7c3aed", "#0891b2"],
  },
];

export const THEME_CHANGE_EVENT = "scholaos-theme-changed";

export function getThemeOption(id: ThemeId): ThemeOption {
  return THEME_OPTIONS.find((t) => t.id === id) ?? THEME_OPTIONS[0];
}

export const THEME_STORAGE_KEY = "scholaos_device_theme";
export const UI_MODE_STORAGE_KEY = "scholaos_device_ui_mode";

export function isValidThemeId(val: string | null | undefined): val is ThemeId {
  return THEME_OPTIONS.some((t) => t.id === val);
}

export function isValidUiMode(val: string | null | undefined): val is UiMode {
  return val === "original" || val === "simple";
}

export function applyDeviceTheme(theme: ThemeId, uiMode?: UiMode) {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-theme", theme);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage quota errors
  }
  if (uiMode) {
    document.documentElement.setAttribute("data-ui-mode", uiMode);
    try {
      window.localStorage.setItem(UI_MODE_STORAGE_KEY, uiMode);
    } catch {
      // Ignore storage quota errors
    }
  }
  window.dispatchEvent(
    new CustomEvent(THEME_CHANGE_EVENT, { detail: { theme, uiMode } }),
  );
}
