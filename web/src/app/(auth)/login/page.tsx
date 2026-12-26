import { GraduationCap } from "lucide-react";
import Link from "next/link";
import React from "react";
import { LoginForm } from "@/components/auth/login-form";
import { SchoolIdentity } from "@/components/auth/SchoolIdentity";
import { Card } from "@/components/ui/primitives";

export default function LoginPage() {
  return (
    <div className="grid min-h-screen bg-slate-50 text-slate-900 lg:grid-cols-12">
      <section className="relative hidden flex-col justify-between border-r border-slate-200 bg-white p-10 text-slate-900 lg:col-span-7 lg:flex">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600">
            <GraduationCap className="h-5 w-5 text-white" />
          </div>
          <div>
            <p className="text-base font-bold tracking-tight text-slate-900">School OS</p>
            <p className="text-xs text-slate-500">Enterprise School ERP Infrastructure</p>
          </div>
        </div>

        <div className="max-w-xl space-y-6">
          <h1 className="text-4xl font-bold tracking-tight text-slate-900">
            Dedicated intelligence and operations for every school role.
          </h1>
          <p className="text-base leading-relaxed text-slate-600">
            Role-tailored workspaces for Administrators, Principals, Teachers, Examination
            Controllers, Accountants, Parents, and Students—with comprehensive student &amp; staff
            attendance, deterministic academic analytics, and audit-grade finance.
          </p>
          <div className="grid grid-cols-3 gap-4 pt-2 text-xs text-slate-600">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
              <p className="font-semibold text-slate-900">3-Layer Isolation</p>
              <p className="mt-1 text-slate-500">JWT binding, composite FKs &amp; Postgres RLS</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
              <p className="font-semibold text-slate-900">Dual Attendance</p>
              <p className="mt-1 text-slate-500">Student daily/period + Staff check-ins</p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
              <p className="font-semibold text-slate-900">Role-Distinct UI</p>
              <p className="mt-1 text-slate-500">Tailored navigation &amp; tools per role</p>
            </div>
          </div>
        </div>

        <p className="text-xs text-slate-400">
          School OS Platform • Argon2id &amp; Rotating Session Security
        </p>
      </section>

      <section className="flex flex-col justify-between p-6 sm:p-10 lg:col-span-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 lg:hidden">
            <GraduationCap className="h-5 w-5 text-blue-600" />
            <span className="font-bold text-slate-900">School OS</span>
          </div>
        </div>

        <div className="mx-auto w-full max-w-md space-y-6">
          <SchoolIdentity />
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-slate-900">Sign in</h2>
            <p className="mt-1 text-sm text-slate-500">
              You will be routed directly to your role-specific workspace.
            </p>
          </div>
          <Card>
            <LoginForm />
          </Card>
          <p className="text-center text-xs text-slate-600">
            New teacher?{" "}
            <Link href="/teacher-register" className="font-bold text-blue-600 hover:underline">
              Register here for Admin approval
            </Link>
          </p>
        </div>

        <p className="text-center text-xs text-slate-500">
          Authorized institutional users only. All sessions are audited.
        </p>
      </section>
    </div>
  );
}
