"use client";

import { useParams } from "next/navigation";
import React from "react";
import { StudentIndividualRegisterFullPage } from "@/components/register/StudentIndividualRegisterFullPage";

export default function WorkspaceStudentIndividualRegisterRoute() {
  const params = useParams<{ role?: string; studentId?: string; registerId?: string }>();
  if (!params.studentId || !params.registerId) return null;
  return (
    <StudentIndividualRegisterFullPage
      studentId={params.studentId}
      registerId={params.registerId}
    />
  );
}
