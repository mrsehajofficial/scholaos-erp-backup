"use client";

import React, { useState } from "react";
import { StudentDirectory } from "@/components/academics/student-directory";
import { Button } from "@/components/ui/primitives";
import { ExamControllerWorkspace } from "@/components/workspaces/exam-controller-workspace";
import { SchoolDashboard } from "@/components/workspaces/school-dashboard";

type PrincipalTab = "dashboard" | "students" | "examinations";

export function PrincipalWorkspace() {
  const [tab, setTab] = useState<PrincipalTab>("dashboard");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        {(
          [
            ["dashboard", "School Dashboard"],
            ["students", "Students & Admissions"],
            ["examinations", "Examinations & Results"],
          ] as const
        ).map(([id, label]) => (
          <Button
            key={id}
            variant={tab === id ? "primary" : "secondary"}
            className="px-3 py-1.5 text-xs"
            onClick={() => setTab(id)}
          >
            {label}
          </Button>
        ))}
      </div>

      {tab === "dashboard" ? (
        <SchoolDashboard onNavigateTab={(next) => setTab(next as PrincipalTab)} />
      ) : null}
      {tab === "students" ? <StudentDirectory /> : null}
      {tab === "examinations" ? <ExamControllerWorkspace roleSlug="principal" /> : null}
    </div>
  );
}
