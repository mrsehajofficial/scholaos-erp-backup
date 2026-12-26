"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { useAuth } from "@/lib/auth-context";
import { getRoleWorkspaceConfig } from "@/lib/roles";

export default function HomePage() {
  const { user, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    if (!user) {
      router.replace("/login");
      return;
    }
    const cfg = getRoleWorkspaceConfig(user.primary_role);
    router.replace(`/workspace/${cfg.routeSlug}`);
  }, [loading, user, router]);

  return (
    <main className="flex min-h-screen items-center justify-center">
      <div className="text-sm font-medium text-slate-500">
        Loading your School OS workspace...
      </div>
    </main>
  );
}
