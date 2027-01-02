"use client";

import {
  Activity,
  Award,
  BarChart3,
  Bell,
  BookMarked,
  BookOpen,
  Briefcase,
  Building2,
  Bus,
  Calendar,
  CheckSquare,
  ClipboardCheck,
  CreditCard,
  FilePlus2,
  FileText,
  GraduationCap,
  HeartHandshake,
  Image as ImageIcon,
  KeyRound,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  MessageSquareWarning,
  PanelLeftClose,
  PanelLeftOpen,
  Send,
  Settings,
  ShieldAlert,
  Sparkles,
  TrendingUp,
  User as UserIcon,
  UserCheck,
  Users,
  Wallet,
  X,
} from "lucide-react";
import { useParams, usePathname, useRouter } from "next/navigation";
import React, { useEffect, useMemo, useState } from "react";
import { GlobalAIAssistantDrawer } from "@/components/ai/GlobalAIAssistantDrawer";
import { SubscriptionBanner } from "@/components/billing/SubscriptionBanner";
import { apiRequest } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { getApprovalsSummary } from "@/lib/approvals-api";
import { listComplaints } from "@/lib/complaint-api";
import { type PlatformSchool, listPlatformSchools } from "@/lib/phase2-api";
import {
  SCHOOLS_LIST_CHANGED_EVENT,
  SCHOOL_CHANGE_EVENT,
  getSelectedSchoolId,
  setSelectedSchoolId,
} from "@/lib/platform-school-context";
import { getUnreadSummary } from "@/lib/phase7-api";
import { getRoleWorkspaceConfig } from "@/lib/roles";
import {
  THEME_CHANGE_EVENT,
  THEME_STORAGE_KEY,
  UI_MODE_STORAGE_KEY,
  applyDeviceTheme,
  getThemeOption,
  isValidThemeId,
  isValidUiMode,
  type ThemeId,
  type UiMode,
} from "@/lib/themes";

const NAV_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  overview: LayoutDashboard,
  schools: Building2,
  billing: CreditCard,
  support_access: KeyRound,
  platform_console: Building2,
  dashboard: LayoutDashboard,
  recent_activities: Activity,
  ai_assistant: Sparkles,
  approvals: ClipboardCheck,
  security_forensics: ShieldAlert,
  students: GraduationCap,
  my_students: GraduationCap,
  staff: Briefcase,
  users: Users,
  academics: BookOpen,
  homework: Send,
  registers: BookMarked,
  complaint_register: MessageSquareWarning,
  create_question_paper: FilePlus2,
  question_papers: FileText,
  syllabus: ListChecks,
  attendance: CheckSquare,
  student_attendance: ClipboardCheck,
  daily_attendance: ClipboardCheck,
  teacher_performance: BarChart3,
  my_attendance: CheckSquare,
  behaviour: HeartHandshake,
  my_schedule: Calendar,
  examination: Award,
  my_performance: BarChart3,
  fees: CreditCard,
  my_fees: CreditCard,
  notifications: Bell,
  reports: FileText,
  salary: Wallet,
  transportation: Bus,
  gallery: ImageIcon,
  promote_students: TrendingUp,
  hiring: UserCheck,
  settings: Settings,
  profile: UserIcon,
};

function getInitials(name: string | undefined): string {
  if (!name) return "U";
  const parts = name
    .replace(/\s+\.+$/g, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "U";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function PortalLayout({ children }: { children: React.ReactNode }) {
  const { user, loading, logout, refreshUser } = useAuth();
  const router = useRouter();
  const pathname = usePathname();
  const params = useParams<{ role?: string; studentId?: string }>();
  const [activeTab, setActiveTab] = useState<string>("");
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [criticalUnreadCount, setCriticalUnreadCount] = useState(0);
  const [pendingApprovals, setPendingApprovals] = useState(0);
  const [pendingComplaints, setPendingComplaints] = useState(0);
  const [newToast, setNewToast] = useState<string | null>(null);
  const [newToastCategory, setNewToastCategory] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [platformSchools, setPlatformSchools] = useState<PlatformSchool[]>([]);
  const [selectedSchoolId, setLocalSelectedSchoolId] = useState<string>("");

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "k") {
        ev.preventDefault();
        setAiOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      setActiveTab(sp.get("tab") ?? "");
      const onTab = (ev: Event) => {
        const custom = ev as CustomEvent<string>;
        setActiveTab(custom.detail ?? "");
      };
      window.addEventListener("scholaos-tab-change", onTab);
      return () => window.removeEventListener("scholaos-tab-change", onTab);
    }
  }, [params.role, pathname]);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      router.replace("/login");
      return;
    }
    const expectedSlug = getRoleWorkspaceConfig(user.primary_role).routeSlug;
    if (params.role && params.role !== expectedSlug) {
      router.replace(`/workspace/${expectedSlug}`);
    }
  }, [loading, user, params.role, router]);

  const isSuperAdmin = Boolean(
    user && (user.is_platform_admin || user.primary_role === "super_admin"),
  );
  const canApprove = Boolean(
    user && (isSuperAdmin || user.primary_role === "school_admin"),
  );

  useEffect(() => {
    if (!isSuperAdmin) return;
    let cancelled = false;
    setLocalSelectedSchoolId(getSelectedSchoolId() ?? user?.school?.id ?? "");

    const fetchSchools = async () => {
      try {
        const res = await listPlatformSchools();
        if (cancelled) return;
        setPlatformSchools(res.items);
        const stored = getSelectedSchoolId();
        if (!stored && user?.school?.id) {
          setLocalSelectedSchoolId(user.school.id);
        } else if (stored && res.items.some((s) => s.id === stored)) {
          setLocalSelectedSchoolId(stored);
        } else if (res.items.length > 0 && !stored) {
          setLocalSelectedSchoolId(res.items[0].id);
        }
      } catch {
        /* ignore temporary network error */
      }
    };
    void fetchSchools();

    const onSchoolChange = (ev: Event) => {
      const custom = ev as CustomEvent<string | null>;
      setLocalSelectedSchoolId(custom.detail ?? getSelectedSchoolId() ?? "");
    };
    const onSchoolsListChanged = () => {
      void fetchSchools();
    };
    window.addEventListener(SCHOOL_CHANGE_EVENT, onSchoolChange);
    window.addEventListener(SCHOOLS_LIST_CHANGED_EVENT, onSchoolsListChanged);
    return () => {
      cancelled = true;
      window.removeEventListener(SCHOOL_CHANGE_EVENT, onSchoolChange);
      window.removeEventListener(SCHOOLS_LIST_CHANGED_EVENT, onSchoolsListChanged);
    };
  }, [isSuperAdmin, user?.school?.id]);

  const handleSchoolSwitch = (nextSchoolId: string) => {
    setLocalSelectedSchoolId(nextSchoolId);
    setSelectedSchoolId(nextSchoolId);
    void refreshUser();
  };

  useEffect(() => {
    if (!user || isSuperAdmin) return;
    let cancelled = false;
    let lastLatestId: string | null | undefined;
    const poll = async () => {
      try {
        const [s, appr, compl] = await Promise.all([
          getUnreadSummary(),
          canApprove ? getApprovalsSummary().catch(() => null) : Promise.resolve(null),
          listComplaints({ status: "pending" }).catch(() => null),
        ]);
        if (cancelled) return;
        setUnreadCount(s.unread);
        setCriticalUnreadCount(s.critical_unread ?? 0);
        if (appr) setPendingApprovals(appr.pending_count);
        if (compl) setPendingComplaints(compl.summary.pending);
        // Show a toast only when a NEW unread item arrives after first load.
        if (lastLatestId !== undefined && s.latest_id && s.latest_id !== lastLatestId) {
          setNewToast(s.latest_title ?? "New notification");
          setNewToastCategory(s.latest_category ?? null);
        }
        lastLatestId = s.latest_id;
      } catch {
        /* keep last known count */
      }
    };
    void poll();
    const id = window.setInterval(() => {
      if (document.visibilityState === "visible") void poll();
    }, 30000);
    const onChange = () => void poll();
    window.addEventListener("scholaos-notifications-changed", onChange);
    window.addEventListener("scholaos-approvals-changed", onChange);
    window.addEventListener("scholaos-complaints-changed", onChange);
    window.addEventListener("focus", onChange);
    return () => {
      cancelled = true;
      window.clearInterval(id);
      window.removeEventListener("scholaos-notifications-changed", onChange);
      window.removeEventListener("scholaos-approvals-changed", onChange);
      window.removeEventListener("scholaos-complaints-changed", onChange);
      window.removeEventListener("focus", onChange);
    };
  }, [user, isSuperAdmin, canApprove, selectedSchoolId]);

  useEffect(() => {
    if (!newToast) return;
    const ms = newToastCategory === "critical_alert" ? 14000 : 6000;
    const t = window.setTimeout(() => {
      setNewToast(null);
      setNewToastCategory(null);
    }, ms);
    return () => window.clearTimeout(t);
  }, [newToast, newToastCategory]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const base = document.title.replace(/^\(\d+\)\s*/, "");
    document.title = unreadCount > 0 ? `(${unreadCount}) ${base}` : base;
  }, [unreadCount]);

  const roleConfig = getRoleWorkspaceConfig(user?.primary_role);
  const [roleHiddenTabs, setRoleHiddenTabs] = useState<string[]>([]);
  const [activeTheme, setActiveTheme] = useState<ThemeId>("classic");
  const [activeUiMode, setActiveUiMode] = useState<UiMode>("original");

  useEffect(() => {
    if (!user?.primary_role) return;
    const loadVis = () => {
      apiRequest<{ visibility: Record<string, { hidden_tabs: string[] }> }>(
        "/register/role-nav-visibility",
      )
        .then((res) => {
          const h = res.visibility?.[user.primary_role]?.hidden_tabs ?? [];
          setRoleHiddenTabs(Array.isArray(h) ? h : []);
        })
        .catch(() => setRoleHiddenTabs([]));
    };
    loadVis();
    window.addEventListener("scholaos-role-visibility-updated", loadVis);
    return () => window.removeEventListener("scholaos-role-visibility-updated", loadVis);
  }, [user?.primary_role]);

  useEffect(() => {
    try {
      const cached = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (isValidThemeId(cached)) {
        document.documentElement.setAttribute("data-theme", cached);
        setActiveTheme(cached);
      }
      const cachedMode = window.localStorage.getItem(UI_MODE_STORAGE_KEY);
      if (isValidUiMode(cachedMode)) {
        document.documentElement.setAttribute("data-ui-mode", cachedMode);
        setActiveUiMode(cachedMode);
      }
    } catch {
      // Ignore storage access errors
    }
    const onThemeChange = (ev: Event) => {
      const detail = (ev as CustomEvent<{ theme?: ThemeId; uiMode?: UiMode }>).detail;
      if (detail?.theme && isValidThemeId(detail.theme)) setActiveTheme(detail.theme);
      if (detail?.uiMode && isValidUiMode(detail.uiMode)) setActiveUiMode(detail.uiMode);
    };
    window.addEventListener(THEME_CHANGE_EVENT, onThemeChange);
    if (user?.id) {
      apiRequest<{ ip: string; theme: string; ui_mode?: string }>("/register/device-theme")
        .then((res) => {
          if (isValidThemeId(res.theme)) {
            const nextM: UiMode = isValidUiMode(res.ui_mode) ? res.ui_mode : "original";
            setActiveTheme(res.theme);
            setActiveUiMode(nextM);
            applyDeviceTheme(res.theme, nextM);
          }
        })
        .catch(() => {});
    }
    return () => window.removeEventListener(THEME_CHANGE_EVENT, onThemeChange);
  }, [user?.id]);

  const useColoredSidebar = activeTheme !== "classic" || activeUiMode === "simple";
  const themeObj = getThemeOption(activeTheme);
  const sidebarStyle: React.CSSProperties | undefined = useColoredSidebar
    ? { background: themeObj.sidebarGradient, borderColor: "transparent" }
    : undefined;
  const headerStyle: React.CSSProperties | undefined =
    activeUiMode === "simple"
      ? { background: themeObj.headerGradient, borderColor: "transparent" }
      : undefined;
  const workspaceRootPath = `/workspace/${roleConfig.routeSlug}`;
  const isStudent360Route = Boolean(
    pathname && pathname.startsWith(`${workspaceRootPath}/students/`),
  );
  const isNotificationDetailRoute = Boolean(
    pathname && pathname.startsWith(`${workspaceRootPath}/notifications/`),
  );
  const isAiFullPageRoute = Boolean(
    pathname && (pathname === `${workspaceRootPath}/ai` || pathname.startsWith(`${workspaceRootPath}/ai/`)),
  );
  const studentNavFallback = roleConfig.navItems.some((n) => n.id === "students")
    ? "students"
    : roleConfig.navItems.some((n) => n.id === "my_students")
      ? "my_students"
      : "dashboard";

  const currentTabId = isStudent360Route
    ? studentNavFallback
    : isNotificationDetailRoute
      ? "notifications"
      : isAiFullPageRoute
        ? "ai_assistant"
        : activeTab || roleConfig.navItems[0]?.id || "dashboard";
  const currentNav =
    roleConfig.navItems.find((n) => n.id === currentTabId) ?? roleConfig.navItems[0];

  const groupedNav = useMemo(() => {
    const hiddenSet = new Set(roleHiddenTabs);
    const groups: Array<{ section: string; items: typeof roleConfig.navItems }> = [];
    for (const item of roleConfig.navItems) {
      if (item.id === "approvals" && !canApprove) continue;
      if (hiddenSet.has(item.id)) continue;
      const last = groups[groups.length - 1];
      if (!last || last.section !== item.section) {
        groups.push({ section: item.section, items: [item] });
      } else {
        last.items.push(item);
      }
    }
    return groups;
  }, [roleConfig.navItems, canApprove, roleHiddenTabs]);

  const navigateTo = (tabId: string) => {
    setActiveTab(tabId);
    setMobileOpen(false);
    if (tabId === "ai_assistant") {
      setAiOpen(false);
      router.push(`${workspaceRootPath}/ai`);
      return;
    }
    const url = `${workspaceRootPath}?tab=${encodeURIComponent(tabId)}`;
    if (typeof window !== "undefined" && window.location.pathname !== workspaceRootPath) {
      router.push(url);
      return;
    }
    window.history.replaceState(null, "", url);
    window.dispatchEvent(new CustomEvent("scholaos-tab-change", { detail: tabId }));
  };

  if (loading || !user) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-xs font-medium text-slate-500">
        Loading workspace...
      </div>
    );
  }

  const initials = getInitials(user.full_name);

  const sidebarContent = (isMobile: boolean) => {
    const isMini = collapsed && !isMobile;

    return (
      <div className={`flex h-full flex-col ${useColoredSidebar ? "bg-transparent" : "bg-white"}`}>
        {/* Brand Header — Never collides with collapse control */}
        <div
          className={`flex h-16 shrink-0 items-center border-b border-slate-200 ${
            isMini ? "justify-center px-2" : "justify-between px-4"
          }`}
        >
          <div className={`flex min-w-0 items-center ${isMini ? "justify-center" : "gap-3"}`}>
            <div
              title={user.school?.name ?? "School OS"}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white shadow-xs"
            >
              <Building2 className="h-4 w-4" />
            </div>
            {!isMini ? (
              <div className="min-w-0">
                <p className="truncate text-sm font-bold tracking-tight text-slate-900">
                  {isSuperAdmin ? "School OS Platform" : (user.school?.name ?? "School OS")}
                </p>
                <p className="truncate text-[11px] font-semibold text-blue-600">
                  {roleConfig.displayName}
                </p>
              </div>
            ) : null}
          </div>

          {isMobile ? (
            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              aria-label="Close navigation"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>

        {/* Role Navigation Rail */}
        <nav
          aria-label="Role navigation"
          className={`flex-1 overflow-y-auto py-3 ${
            isMini ? "space-y-2 px-2" : "space-y-4 px-3"
          }`}
        >
          {groupedNav.map((group, groupIdx) => (
            <div key={group.section} className="space-y-0.5">
              {!isMini ? (
                <p className="px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400">
                  {group.section}
                </p>
              ) : groupIdx > 0 ? (
                <div className="mx-3 my-2 h-px bg-slate-200/80" />
              ) : null}

              {group.items.map((item) => {
                const Icon = NAV_ICONS[item.id] ?? LayoutDashboard;
                const isActive = currentTabId === item.id;

                if (isMini) {
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={`${group.section} — ${item.label}`}
                      aria-label={item.label}
                      onClick={() => navigateTo(item.id)}
                      className={`relative mx-auto flex h-10 w-10 items-center justify-center rounded-lg transition-colors ${
                        isActive
                          ? "bg-blue-600 text-white shadow-xs"
                          : "text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                      }`}
                    >
                      <Icon className="h-[18px] w-[18px] shrink-0" />
                      {(item.id === "notifications" && unreadCount > 0) ||
                      (item.id === "approvals" && pendingApprovals > 0) ||
                      (item.id === "complaint_register" && pendingComplaints > 0) ? (
                        <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-red-600" />
                      ) : null}
                    </button>
                  );
                }

                return (
                  <button
                    key={item.id}
                    type="button"
                    title={item.label}
                    onClick={() => navigateTo(item.id)}
                    className={`group relative flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs transition-colors ${
                      isActive
                        ? "bg-blue-50/90 font-semibold text-blue-700"
                        : "font-medium text-slate-600 hover:bg-slate-100/80 hover:text-slate-900"
                    }`}
                  >
                    {isActive ? (
                      <span className="absolute left-0 top-1.5 bottom-1.5 w-[3px] rounded-r bg-blue-600" />
                    ) : null}
                    <Icon
                      className={`h-4 w-4 shrink-0 transition-colors ${
                        isActive
                          ? "text-blue-600"
                          : "text-slate-400 group-hover:text-slate-600"
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                    {item.id === "notifications" && unreadCount > 0 ? (
                      <span className="ml-auto rounded-full bg-red-600 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">
                        {unreadCount > 99 ? "99+" : unreadCount}
                      </span>
                    ) : null}
                    {item.id === "approvals" && pendingApprovals > 0 ? (
                      <span className="ml-auto rounded-full bg-red-600 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">
                        {pendingApprovals > 99 ? "99+" : pendingApprovals}
                      </span>
                    ) : null}
                    {item.id === "complaint_register" && pendingComplaints > 0 ? (
                      <span className="ml-auto rounded-full bg-red-600 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white">
                        {pendingComplaints > 99 ? "99+" : pendingComplaints}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        {/* User Footer */}
        <div className={`border-t border-slate-200 ${isMini ? "p-2" : "p-3"}`}>
          {isMini ? (
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                title={`${user.full_name} (${user.email})`}
                onClick={() => navigateTo("profile")}
                className="flex h-9 w-9 items-center justify-center rounded-full border border-blue-200 bg-blue-50 text-xs font-bold text-blue-700 transition hover:bg-blue-100"
              >
                {initials}
              </button>
              <button
                type="button"
                title="Sign Out"
                aria-label="Sign Out"
                onClick={() => void logout().then(() => router.replace("/login"))}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => navigateTo("profile")}
                className="flex w-full items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50/80 px-2.5 py-2 text-left transition hover:border-slate-300 hover:bg-slate-100/70"
              >
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-600 text-xs font-bold text-white">
                  {initials}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-slate-900">
                    {user.full_name}
                  </p>
                  <p className="truncate text-[11px] text-slate-500">{user.email}</p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => void logout().then(() => router.replace("/login"))}
                className="flex w-full items-center justify-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:border-rose-200 hover:bg-rose-50 hover:text-rose-700"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="flex min-h-screen bg-[#f4f6f9] text-slate-900">
      {/* Desktop Sidebar */}
      <aside
        style={sidebarStyle}
        className={`relative hidden shrink-0 border-r shadow-[1px_0_3px_rgba(15,23,42,0.02)] transition-[width] duration-200 ease-out lg:block ${
          useColoredSidebar ? "border-transparent" : "border-slate-200/90 bg-white"
        } ${collapsed ? "w-[72px]" : "w-64"}`}
      >
        <div className="sticky top-0 h-screen">{sidebarContent(false)}</div>
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen ? (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-slate-900/40"
            onClick={() => setMobileOpen(false)}
          />
          <aside
            style={sidebarStyle}
            className={`relative z-10 w-64 border-r ${
              useColoredSidebar ? "border-transparent" : "border-slate-200 bg-white"
            }`}
          >
            {sidebarContent(true)}
          </aside>
        </div>
      ) : null}

      {/* Main Content Shell */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header
          style={headerStyle}
          className={`sticky top-0 z-30 flex h-16 items-center justify-between border-b px-4 shadow-[0_1px_3px_rgba(15,23,42,0.03)] backdrop-blur-md lg:px-6 ${
            activeUiMode === "simple"
              ? "border-transparent text-white"
              : "border-slate-200/80 bg-white/90"
          }`}
        >
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setCollapsed((c) => !c)}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              aria-label="Toggle sidebar"
              className="hidden rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 transition hover:bg-slate-50 hover:text-slate-800 lg:inline-flex"
            >
              {collapsed ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="font-medium text-slate-400">{roleConfig.displayName}</span>
              <span className="text-slate-300">/</span>
              {isStudent360Route ? (
                <>
                  <button
                    type="button"
                    onClick={() => navigateTo(studentNavFallback)}
                    className="font-medium text-slate-600 hover:text-blue-600 hover:underline"
                  >
                    {currentNav?.label ?? "Students"}
                  </button>
                  <span className="text-slate-300">/</span>
                  <span className="font-semibold text-slate-900">Student Profile</span>
                </>
              ) : isNotificationDetailRoute ? (
                <>
                  <button
                    type="button"
                    onClick={() => navigateTo("notifications")}
                    className="font-medium text-slate-600 hover:text-blue-600 hover:underline"
                  >
                    Notifications
                  </button>
                  <span className="text-slate-300">/</span>
                  <span className="font-semibold text-slate-900">View Notification</span>
                </>
              ) : (
                <span className="font-semibold text-slate-900">
                  {currentNav?.label ?? "Dashboard"}
                </span>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            {!isSuperAdmin && !isAiFullPageRoute ? (
              <button
                type="button"
                onClick={() => setAiOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50/90 px-2.5 py-1.5 text-xs font-semibold text-blue-700 transition hover:border-blue-300 hover:bg-blue-100"
                title="Open Quick AI Drawer (Ctrl+K)"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Ask AI</span>
                <kbd className="hidden rounded border border-blue-200 bg-white px-1 py-0.2 font-mono text-[10px] text-blue-600 sm:inline">
                  Ctrl+K
                </kbd>
              </button>
            ) : null}
            <div className="hidden items-center gap-1.5 rounded-lg border border-slate-200/90 bg-slate-50/80 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 md:flex">
              <Calendar className="h-3.5 w-3.5 text-blue-600" />
              <span>
                {new Date().toLocaleDateString("en-IN", {
                  weekday: "short",
                  day: "2-digit",
                  month: "short",
                  year: "numeric",
                })}
              </span>
            </div>
            {!isSuperAdmin ? (
              <button
                type="button"
                onClick={() => navigateTo("notifications")}
                className={`relative rounded-lg border p-2 transition ${
                  criticalUnreadCount > 0
                    ? "border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100"
                    : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900"
                }`}
                aria-label="Notifications"
                title={
                  criticalUnreadCount > 0
                    ? `${criticalUnreadCount} Critical Alert(s) Unread`
                    : "Notifications"
                }
              >
                {criticalUnreadCount > 0 ? (
                  <ShieldAlert className="h-4 w-4 text-rose-600" />
                ) : (
                  <Bell className={`h-4 w-4 ${unreadCount > 0 ? "text-blue-600" : ""}`} />
                )}
                {unreadCount > 0 ? (
                  <>
                    <span className="absolute -right-1 -top-1 h-4 min-w-4 animate-ping rounded-full bg-red-500 opacity-60" />
                    <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-600 px-1 text-[10px] font-semibold text-white">
                      {unreadCount > 99 ? "99+" : unreadCount}
                    </span>
                  </>
                ) : null}
              </button>
            ) : null}
            {newToast ? (
              <button
                type="button"
                onClick={() => {
                  setNewToast(null);
                  setNewToastCategory(null);
                  navigateTo("notifications");
                }}
                role="status"
                className={`fixed right-4 top-16 z-50 flex max-w-sm items-start gap-2.5 rounded-lg border px-3.5 py-3 text-left shadow-xl ${
                  newToastCategory === "critical_alert"
                    ? "border-rose-300 border-l-4 border-l-rose-600 bg-rose-50 text-rose-950"
                    : "border-slate-200 bg-white text-slate-900"
                }`}
              >
                {newToastCategory === "critical_alert" ? (
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
                ) : (
                  <Bell className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
                )}
                <span>
                  <span
                    className={`block text-xs font-bold ${
                      newToastCategory === "critical_alert" ? "text-rose-800" : "text-slate-900"
                    }`}
                  >
                    {newToastCategory === "critical_alert"
                      ? "CRITICAL SYSTEM ALERT"
                      : "New notification"}
                  </span>
                  <span
                    className={`block text-xs line-clamp-2 ${
                      newToastCategory === "critical_alert" ? "text-rose-900" : "text-slate-600"
                    }`}
                  >
                    {newToast}
                  </span>
                </span>
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => navigateTo("profile")}
              className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
            >
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-blue-50 text-[10px] font-bold text-blue-700">
                {initials}
              </span>
              <span className="hidden sm:inline">{user.full_name}</span>
            </button>
          </div>
        </header>

        <main className="min-w-0 flex-1 p-4 lg:p-6">
          <div className="mx-auto min-w-0 max-w-7xl">
            <SubscriptionBanner />
            {children}
          </div>
        </main>
      </div>

      <GlobalAIAssistantDrawer
        open={aiOpen && !isAiFullPageRoute}
        onClose={() => setAiOpen(false)}
        roleExperience={roleConfig.experience}
        onOpenFullPage={(convId) => {
          setAiOpen(false);
          router.push(
            convId
              ? `${workspaceRootPath}/ai?conv=${encodeURIComponent(convId)}`
              : `${workspaceRootPath}/ai`,
          );
        }}
      />
    </div>
  );
}
