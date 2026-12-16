"use client";

import React, { useEffect, useState } from "react";
import { AIAssistantWorkspace } from "@/components/ai/AIAssistantWorkspace";
import { useAuth } from "@/lib/auth-context";
import { getRoleWorkspaceConfig } from "@/lib/roles";

export default function WorkspaceAIFullPageRoute() {
  const { user } = useAuth();
  const [initialConvId, setInitialConvId] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const sp = new URLSearchParams(window.location.search);
      const c = sp.get("conv") ?? undefined;
      setInitialConvId(c || undefined);
    }
  }, []);

  if (!user) return null;
  const cfg = getRoleWorkspaceConfig(user.primary_role);

  return <AIAssistantWorkspace roleExperience={cfg.experience} initialConvId={initialConvId} />;
}
