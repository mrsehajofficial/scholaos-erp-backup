"use client";

import React, { useEffect, useState } from "react";
import { AdminPortal } from "@/components/admin/AdminPortal";
import { StudentPortal } from "@/components/student/StudentPortal";
import { TeacherPortal } from "@/components/teacher/TeacherPortal";
import { useAuth } from "@/lib/auth-context";
import { getRoleWorkspaceConfig } from "@/lib/roles";

export default function RoleWorkspacePage() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState<string>("");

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
  }, []);

  if (!user) return null;

  const cfg = getRoleWorkspaceConfig(user.primary_role);

  const navigateTo = (tabId: string) => {
    setActiveTab(tabId);
    const url = `/workspace/${cfg.routeSlug}?tab=${encodeURIComponent(tabId)}`;
    window.history.replaceState(null, "", url);
    window.dispatchEvent(new CustomEvent("scholaos-tab-change", { detail: tabId }));
  };

  if (cfg.experience === "teacher") {
    return <TeacherPortal activeTab={activeTab} onNavigate={navigateTo} />;
  }
  if (cfg.experience === "student") {
    return <StudentPortal activeTab={activeTab} onNavigate={navigateTo} />;
  }
  return <AdminPortal activeTab={activeTab} onNavigate={navigateTo} />;
}
