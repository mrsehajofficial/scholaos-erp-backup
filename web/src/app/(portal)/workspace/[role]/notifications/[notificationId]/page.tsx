"use client";

import { useParams } from "next/navigation";
import React from "react";
import { NotificationDetailPage } from "@/components/shared/NotificationDetailPage";

export default function WorkspaceNotificationDetailRoute() {
  const params = useParams<{ role?: string; notificationId?: string }>();
  if (!params.notificationId) return null;
  return <NotificationDetailPage notificationId={params.notificationId} />;
}
