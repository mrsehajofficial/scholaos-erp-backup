"use client";

import React, { createContext, useCallback, useContext, useEffect, useState } from "react";
import {
  fetchMeRequest,
  loginRequest,
  logoutRequest,
  verifyMfaLoginRequest,
} from "@/lib/api-client";
import { clearSelectedSchoolId } from "@/lib/platform-school-context";
import type { AuthenticatedUser } from "@/types/auth";

export interface LoginOutcome {
  user: AuthenticatedUser | null;
  mfaRequired: boolean;
  challengeToken: string | null;
}

interface AuthContextValue {
  user: AuthenticatedUser | null;
  loading: boolean;
  login: (params: {
    email: string;
    password: string;
    schoolSlug: string | null;
  }) => Promise<LoginOutcome>;
  verifyMfa: (challengeToken: string, code: string) => Promise<AuthenticatedUser>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthenticatedUser | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshUser = useCallback(async () => {
    try {
      const me = await fetchMeRequest();
      setUser(me);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

  const login = useCallback(
    async ({
      email,
      password,
      schoolSlug,
    }: {
      email: string;
      password: string;
      schoolSlug: string | null;
    }): Promise<LoginOutcome> => {
      const res = await loginRequest({ email, password, school_slug: schoolSlug });
      if (res.mfa_required && res.challenge_token) {
        return { user: null, mfaRequired: true, challengeToken: res.challenge_token };
      }
      const resolvedUser = res.user ?? (await fetchMeRequest());
      if (!resolvedUser.is_platform_admin && resolvedUser.primary_role !== "super_admin") {
        clearSelectedSchoolId();
      }
      setUser(resolvedUser);
      return { user: resolvedUser, mfaRequired: false, challengeToken: null };
    },
    []
  );

  const verifyMfa = useCallback(async (challengeToken: string, code: string) => {
    const res = await verifyMfaLoginRequest(challengeToken, code);
    const resolvedUser = res.user ?? (await fetchMeRequest());
    if (!resolvedUser.is_platform_admin && resolvedUser.primary_role !== "super_admin") {
      clearSelectedSchoolId();
    }
    setUser(resolvedUser);
    return resolvedUser;
  }, []);

  const logout = useCallback(async () => {
    clearSelectedSchoolId();
    await logoutRequest();
    setUser(null);
  }, []);

  return (
    <AuthContext.Provider value={{ user, loading, login, verifyMfa, logout, refreshUser }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used inside AuthProvider");
  }
  return ctx;
}
