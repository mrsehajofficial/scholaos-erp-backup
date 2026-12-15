"use client";

import { useParams } from "next/navigation";
import React from "react";
import { Student360ProfilePage } from "@/components/academics/Student360ProfilePage";

export default function WorkspaceStudent360Route() {
  const params = useParams<{ role?: string; studentId?: string }>();
  if (!params.studentId) return null;
  return <Student360ProfilePage studentId={params.studentId} />;
}
