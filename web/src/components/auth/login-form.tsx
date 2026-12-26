"use client";

import { useRouter } from "next/navigation";
import React, { useEffect, useState } from "react";
import { Alert, Button, Input } from "@/components/ui/primitives";
import { ApiError } from "@/lib/api-client";
import { useAuth } from "@/lib/auth-context";
import { getRoleWorkspaceConfig } from "@/lib/roles";
import { detectSchoolCode, rememberSchoolCode } from "@/lib/school-code";

export function LoginForm() {
  const { login, verifyMfa } = useAuth();
  const router = useRouter();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [schoolCode, setSchoolCode] = useState("");
  const [showSchoolCode, setShowSchoolCode] = useState(false);
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{
    email?: string;
    password?: string;
  }>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const detected = detectSchoolCode();
    if (detected) {
      setSchoolCode(detected);
      setShowSchoolCode(true);
    }
  }, []);

  const validate = () => {
    const errors: typeof fieldErrors = {};
    if (!email.includes("@")) {
      errors.email = "Enter a valid institutional email address.";
    }
    if (password.length < 6) {
      errors.password = "Password must be at least 6 characters.";
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    if (challengeToken) {
      if (mfaCode.trim().length < 4) {
        setSubmitError("Enter the 6-digit authenticator code or backup code.");
        return;
      }
      setSubmitting(true);
      try {
        const user = await verifyMfa(challengeToken, mfaCode);
        const cfg = getRoleWorkspaceConfig(user.primary_role);
        router.replace(`/workspace/${cfg.routeSlug}`);
      } catch (err) {
        setSubmitError(err instanceof ApiError ? err.message : "Invalid MFA code.");
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!validate()) return;

    setSubmitting(true);
    try {
      const outcome = await login({
        email: email.trim(),
        password,
        schoolSlug: schoolCode.trim().toLowerCase() || null,
      });
      if (schoolCode.trim()) rememberSchoolCode(schoolCode.trim().toLowerCase());
      if (outcome.mfaRequired && outcome.challengeToken) {
        setChallengeToken(outcome.challengeToken);
        return;
      }
      if (outcome.user) {
        const cfg = getRoleWorkspaceConfig(outcome.user.primary_role);
        router.replace(`/workspace/${cfg.routeSlug}`);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        if (/school code/i.test(err.message)) setShowSchoolCode(true);
        setSubmitError(err.message);
      } else {
        setSubmitError("Unable to reach the School OS authentication service.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (challengeToken) {
    return (
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {submitError ? (
          <Alert title="Verification failed" tone="error">
            {submitError}
          </Alert>
        ) : (
          <Alert title="Two-Factor Authentication Required" tone="info">
            Enter the 6-digit code from your authenticator app or a single-use backup code.
          </Alert>
        )}
        <Input
          label="Authenticator / Backup Code"
          name="mfa_code"
          placeholder="123456"
          value={mfaCode}
          onChange={(e) => setMfaCode(e.target.value)}
          autoComplete="one-time-code"
        />
        <div className="flex gap-2">
          <Button
            type="button"
            variant="secondary"
            onClick={() => {
              setChallengeToken(null);
              setMfaCode("");
              setSubmitError(null);
            }}
          >
            Back
          </Button>
          <Button type="submit" className="flex-1" disabled={submitting}>
            {submitting ? "Verifying..." : "Verify & Sign In"}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      {submitError ? (
        <Alert title="Sign-in rejected" tone="error">
          {submitError}
        </Alert>
      ) : null}

      <Input
        label="Email Address"
        name="email"
        type="email"
        placeholder="name@school.edu"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        error={fieldErrors.email}
        autoComplete="email"
      />

      <div className="relative">
        <Input
          label="Password"
          name="password"
          type={showPassword ? "text" : "password"}
          placeholder="Enter your password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={fieldErrors.password}
          autoComplete="current-password"
          className="pr-14"
        />
        <button
          type="button"
          onClick={() => setShowPassword((prev) => !prev)}
          aria-label={showPassword ? "Hide password" : "Show password"}
          className="absolute right-3 top-[34px] cursor-pointer text-xs font-semibold text-slate-500 hover:text-blue-700"
        >
          {showPassword ? "Hide" : "Show"}
        </button>
      </div>

      {showSchoolCode ? (
        <Input
          label="School Code"
          name="school_code"
          placeholder="e.g. greenvalley"
          value={schoolCode}
          onChange={(e) => setSchoolCode(e.target.value)}
          autoComplete="organization"
        />
      ) : (
        <button
          type="button"
          onClick={() => setShowSchoolCode(true)}
          className="cursor-pointer text-xs font-semibold text-blue-700 hover:underline"
        >
          I have a school code
        </button>
      )}

      <Button type="submit" className="w-full" disabled={submitting}>
        {submitting ? "Verifying credentials..." : "Sign in to workspace"}
      </Button>
    </form>
  );
}
