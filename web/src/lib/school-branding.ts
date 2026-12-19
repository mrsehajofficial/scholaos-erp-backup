"use client";

import { useAuth } from "@/lib/auth-context";
import type { AuthenticatedUser } from "@/types/auth";

export interface SchoolBranding {
  name: string;
  slug: string;
  tagline: string;
  logo: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  affiliationNo: string;
  receiptFooter: string;
  primaryColor: string;
}

const str = (v: unknown): string => (typeof v === "string" ? v : "");

export function brandingFromUser(user: AuthenticatedUser | null): SchoolBranding {
  const b = (user?.school?.branding_json ?? {}) as Record<string, unknown>;
  return {
    name: user?.school?.name || "School",
    slug: user?.school?.slug || "",
    tagline: str(b.tagline),
    logo: str(b.logo_data_url),
    address: str(b.address),
    phone: str(b.phone),
    email: str(b.email),
    website: str(b.website),
    affiliationNo: str(b.affiliation_no),
    receiptFooter: str(b.receipt_footer),
    primaryColor: str(b.primary_color),
  };
}

/** The logged-in school's name, logo and contact details (set in Settings → School Profile). */
export function useSchoolBranding(): SchoolBranding {
  let user: AuthenticatedUser | null = null;
  try {
    // Display-only helper: outside a signed-in portal (login page, tests) fall back to defaults.
    user = useAuth().user;
  } catch {
    user = null;
  }
  return brandingFromUser(user);
}

/** Fields every printed receipt/report needs from the school profile. */
export function receiptBranding(b: SchoolBranding) {
  return {
    schoolName: b.name,
    logoUrl: b.logo || undefined,
    schoolAddress: b.address || undefined,
    schoolPhone: b.phone || undefined,
    receiptFooter: b.receiptFooter || undefined,
  };
}
