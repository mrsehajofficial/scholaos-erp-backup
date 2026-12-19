import { AlertCircle, ArrowUpRight, CheckCircle2, Info } from "lucide-react";
import React from "react";

export function Button({
  children,
  variant = "primary",
  size = "md",
  className = "",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md";
}) {
  const base =
    "inline-flex cursor-pointer select-none items-center justify-center gap-1.5 rounded-lg font-semibold tracking-[-0.01em] transition-all duration-150 focus:outline-none focus:ring-3 focus:ring-blue-600/15 active:translate-y-[0.5px] disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50";
  const sizes: Record<string, string> = {
    sm: "h-8 px-3 text-xs",
    md: "h-9 px-4 text-xs sm:text-[13px]",
  };
  const styles: Record<string, string> = {
    primary:
      "border border-blue-600 bg-blue-600 text-white shadow-[0_1px_2px_rgba(37,99,235,0.24)] hover:border-blue-700 hover:bg-blue-700",
    secondary:
      "border border-slate-200/95 bg-white text-slate-700 shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900",
    ghost:
      "border border-transparent text-slate-600 hover:bg-slate-100/80 hover:text-slate-900",
    danger:
      "border border-rose-200 bg-rose-50/80 text-rose-700 shadow-[0_1px_2px_rgba(225,29,72,0.05)] hover:border-rose-600 hover:bg-rose-600 hover:text-white",
  };
  return (
    <button className={`${base} ${sizes[size]} ${styles[variant]} ${className}`} {...props}>
      {children}
    </button>
  );
}

export function Input({
  label,
  error,
  id,
  className = "",
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & {
  label?: string;
  error?: string;
}) {
  const inputId = id ?? (label ? label.toLowerCase().replace(/[^a-z0-9]+/g, "-") : undefined);
  return (
    <div className="space-y-1.5">
      {label ? (
        <label
          htmlFor={inputId}
          className="block text-[11px] font-semibold tracking-[0.01em] text-slate-600"
        >
          {label}
        </label>
      ) : null}
      <input
        id={inputId}
        className={`h-9 w-full rounded-lg border px-3 text-[13px] transition-all focus:outline-none ${
          error
            ? "border-rose-400 bg-rose-50/20 text-slate-900 focus:border-rose-500 focus:ring-3 focus:ring-rose-500/15"
            : "border-slate-200/95 bg-white text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-slate-300 focus:border-blue-600 focus:ring-3 focus:ring-blue-600/12 disabled:bg-slate-50 disabled:text-slate-400"
        } ${className}`}
        {...props}
      />
      {error ? (
        <p role="alert" className="text-xs font-medium text-rose-600">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function Select({
  label,
  id,
  className = "",
  children,
  ...props
}: React.SelectHTMLAttributes<HTMLSelectElement> & {
  label?: string;
}) {
  const selectId = id ?? (label ? label.toLowerCase().replace(/[^a-z0-9]+/g, "-") : undefined);
  return (
    <div className="space-y-1.5">
      {label ? (
        <label
          htmlFor={selectId}
          className="block text-[11px] font-semibold tracking-[0.01em] text-slate-600"
        >
          {label}
        </label>
      ) : null}
      <select
        id={selectId}
        className={`h-9 w-full rounded-lg border border-slate-200/95 bg-white pl-3 pr-8 text-[13px] text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.03)] transition-all hover:border-slate-300 focus:border-blue-600 focus:outline-none focus:ring-3 focus:ring-blue-600/12 disabled:bg-slate-50 disabled:text-slate-400 ${className}`}
        {...props}
      >
        {children}
      </select>
    </div>
  );
}

export function Card({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgba(15,23,42,0.03),0_4px_14px_rgba(15,23,42,0.025)] ${className}`}
    >
      {children}
    </div>
  );
}

export function Badge({
  children,
  tone = "neutral",
  className = "",
}: {
  children: React.ReactNode;
  tone?: "neutral" | "blue" | "green" | "red" | "amber";
  className?: string;
}) {
  const tones: Record<string, string> = {
    neutral: "border-slate-200/90 bg-slate-100/80 text-slate-700",
    blue: "border-blue-200/90 bg-blue-50/90 text-blue-700",
    green: "border-emerald-200/90 bg-emerald-50/90 text-emerald-700",
    red: "border-rose-200/90 bg-rose-50/90 text-rose-700",
    amber: "border-amber-200/90 bg-amber-50/90 text-amber-800",
  };
  const dotColors: Record<string, string> = {
    neutral: "bg-slate-400",
    blue: "bg-blue-600",
    green: "bg-emerald-600",
    red: "bg-rose-600",
    amber: "bg-amber-500",
  };
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-tight ${tones[tone]} ${className}`}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotColors[tone]}`} />
      <span>{children}</span>
    </span>
  );
}

export function Alert({
  title,
  children,
  tone = "error",
}: {
  title: string;
  children: React.ReactNode;
  tone?: "error" | "success" | "info";
}) {
  const toneStyles =
    tone === "success"
      ? "border-emerald-200 border-l-4 border-l-emerald-600 bg-emerald-50/80 text-emerald-950"
      : tone === "info"
        ? "border-blue-200 border-l-4 border-l-blue-600 bg-blue-50/80 text-blue-950"
        : "border-rose-200 border-l-4 border-l-rose-600 bg-rose-50/80 text-rose-950";

  const Icon =
    tone === "success" ? CheckCircle2 : tone === "info" ? Info : AlertCircle;
  const iconColor =
    tone === "success"
      ? "text-emerald-600"
      : tone === "info"
        ? "text-blue-600"
        : "text-rose-600";

  return (
    <div
      role="status"
      className={`flex items-start gap-3 rounded-lg border px-4 py-3 text-sm shadow-2xs ${toneStyles}`}
    >
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconColor}`} />
      <div className="min-w-0 flex-1">
        <p className="text-xs font-bold tracking-tight">{title}</p>
        <div className="mt-0.5 text-xs leading-relaxed opacity-90">{children}</div>
      </div>
    </div>
  );
}

export function StatCard({
  label,
  value,
  hint,
  onClick,
}: {
  label: string;
  value: string | number;
  hint?: string;
  onClick?: () => void;
}) {
  const content = (
    <div className="flex h-full flex-col justify-between gap-2">
      <div className="flex items-start justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-[0.045em] text-slate-500">
          {label}
        </span>
        {onClick ? (
          <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-slate-300 transition-all duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-blue-600" />
        ) : null}
      </div>
      <span className="text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
        {value}
      </span>
      {hint ? (
        <span className="border-t border-slate-100 pt-2 text-[11px] font-medium text-slate-500">
          {hint}
        </span>
      ) : null}
    </div>
  );
  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className="group w-full cursor-pointer rounded-xl border border-slate-200/80 bg-white p-4 text-left shadow-[0_1px_2px_rgba(15,23,42,0.03),0_4px_12px_rgba(15,23,42,0.02)] transition-all duration-150 hover:-translate-y-0.5 hover:border-blue-300/90 hover:shadow-[0_6px_20px_rgba(37,99,235,0.08)]"
      >
        {content}
      </button>
    );
  }
  return (
    <div className="rounded-xl border border-slate-200/80 bg-white p-4 shadow-[0_1px_2px_rgba(15,23,42,0.03),0_4px_12px_rgba(15,23,42,0.02)]">
      {content}
    </div>
  );
}

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200/80 bg-white px-5 py-4 shadow-[0_1px_2px_rgba(15,23,42,0.03),0_4px_14px_rgba(15,23,42,0.025)]">
      <div className="flex items-start gap-3">
        <span className="mt-1 hidden h-6 w-1 shrink-0 rounded-full bg-gradient-to-b from-blue-500 to-blue-700 sm:inline-block" />
        <div>
          <h1 className="text-lg font-bold tracking-[-0.02em] text-slate-900 sm:text-xl">
            {title}
          </h1>
          {subtitle ? (
            <p className="mt-0.5 max-w-3xl text-xs leading-relaxed text-slate-500">{subtitle}</p>
          ) : null}
        </div>
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}
