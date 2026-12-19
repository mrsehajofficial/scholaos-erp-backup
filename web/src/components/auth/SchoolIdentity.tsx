"use client";

import { GraduationCap } from "lucide-react";
import React, { useEffect, useState } from "react";
import { apiRequest } from "@/lib/api-client";
import { detectSchoolCode } from "@/lib/school-code";

interface SchoolInfo {
  slug: string;
  name: string;
  tagline: string;
  primary_color: string;
  logo_data_url: string;
}

/** Shows the school's own name/logo on the login page when its school code is known. */
export function SchoolIdentity() {
  const [info, setInfo] = useState<SchoolInfo | null>(null);

  useEffect(() => {
    const code = detectSchoolCode();
    if (!code) return;
    apiRequest<SchoolInfo>(
      `/auth/school-info?slug=${encodeURIComponent(code)}`,
      undefined,
      { retryOnUnauthorized: false },
    )
      .then(setInfo)
      .catch(() => setInfo(null));
  }, []);

  if (!info) return null;
  return (
    <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-3">
      {info.logo_data_url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={info.logo_data_url} alt={`${info.name} logo`} className="h-12 w-12 object-contain" />
      ) : (
        <div
          className="flex h-12 w-12 items-center justify-center rounded-lg"
          style={{ backgroundColor: info.primary_color || "#2563eb" }}
        >
          <GraduationCap className="h-6 w-6 text-white" />
        </div>
      )}
      <div className="min-w-0">
        <p className="truncate text-sm font-extrabold text-slate-900">{info.name}</p>
        {info.tagline ? <p className="truncate text-xs text-slate-500">{info.tagline}</p> : null}
      </div>
    </div>
  );
}
