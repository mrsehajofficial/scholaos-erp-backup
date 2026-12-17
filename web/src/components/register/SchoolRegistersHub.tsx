"use client";

import { BookMarked, BookOpenCheck, Clock, Sparkles } from "lucide-react";
import React, { useEffect, useState } from "react";
import { ClassRecordRegisterSection } from "@/components/register/ClassRecordRegisterSection";
import { SubjectTeacherDiarySection } from "@/components/register/SubjectTeacherDiarySection";
import { Badge, Button, Card } from "@/components/ui/primitives";
import { REGISTER_INDEX_PAGES, type RegisterPageId } from "@/lib/register-api";

export type SchoolRegisterBookId =
  | "record_register"
  | "subject_teacher_diary"
  | "ldp_observation";

const SCHOOL_REGISTER_BOOKS: Array<{
  id: SchoolRegisterBookId;
  title: string;
  mobileTitle: string;
  subtitle: string;
  ready: boolean;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: "record_register",
    title: "Record Register",
    mobileTitle: "Record Register",
    subtitle: "Class Section Incharge Register (15 Index Sections)",
    ready: true,
    icon: BookMarked,
  },
  {
    id: "subject_teacher_diary",
    title: "Subject Teacher Diary",
    mobileTitle: "Subject Diary",
    subtitle: "Subject-wise Timetable, Syllabus, B/NB Checking, Class Tests & Result (8 Sections)",
    ready: true,
    icon: BookOpenCheck,
  },
  {
    id: "ldp_observation",
    title: "LDP Observation",
    mobileTitle: "LDP Observation",
    subtitle: "Leadership Development Observation Register",
    ready: false,
    icon: Sparkles,
  },
];

export function SchoolRegistersHub() {
  const [activeBook, setActiveBook] = useState<SchoolRegisterBookId>("record_register");
  const [initialPageId, setInitialPageId] = useState<RegisterPageId | undefined>(undefined);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const bookParam = sp.get("book") as SchoolRegisterBookId | null;
    if (bookParam && SCHOOL_REGISTER_BOOKS.some((b) => b.id === bookParam)) {
      setActiveBook(bookParam);
    }
    const pageParam = sp.get("page") as RegisterPageId | null;
    if (pageParam && REGISTER_INDEX_PAGES.some((p) => p.id === pageParam)) {
      setInitialPageId(pageParam);
    }
  }, []);

  const selectedBookMeta =
    SCHOOL_REGISTER_BOOKS.find((b) => b.id === activeBook) ?? SCHOOL_REGISTER_BOOKS[0];

  return (
    <div className="space-y-3 sm:space-y-4">
      {/* Mobile: Compact 1-Row Segmented Pill Bar (saves vertical phone screen space) */}
      <div className="flex gap-1.5 overflow-x-auto rounded-xl border border-slate-200 bg-white p-1.5 sm:hidden print:hidden">
        {SCHOOL_REGISTER_BOOKS.map((book) => {
          const Icon = book.icon;
          const isSelected = book.id === activeBook;
          return (
            <button
              key={book.id}
              type="button"
              onClick={() => setActiveBook(book.id)}
              className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-bold transition-all ${
                isSelected
                  ? "bg-blue-600 text-white shadow-xs"
                  : book.ready
                    ? "bg-slate-50 text-slate-800"
                    : "bg-slate-50 text-slate-400"
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{book.mobileTitle}</span>
              {!book.ready ? (
                <span
                  className={`rounded px-1 py-0.2 text-[10px] font-semibold ${
                    isSelected ? "bg-white/20 text-white" : "bg-slate-200/70 text-slate-500"
                  }`}
                >
                  Later
                </span>
              ) : null}
            </button>
          );
        })}
      </div>

      {/* Tablet & Desktop: 3-Register Selector Cards */}
      <div className="hidden gap-3 sm:grid sm:grid-cols-3 print:hidden">
        {SCHOOL_REGISTER_BOOKS.map((book) => {
          const Icon = book.icon;
          const isSelected = book.id === activeBook;
          return (
            <button
              key={book.id}
              type="button"
              onClick={() => setActiveBook(book.id)}
              className={`flex cursor-pointer items-start justify-between gap-3 rounded-xl border p-3.5 text-left transition-all ${
                isSelected
                  ? "border-blue-600 bg-blue-50/90 shadow-xs ring-2 ring-blue-600/15"
                  : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50"
              }`}
            >
              <div className="flex min-w-0 items-start gap-2.5">
                <div
                  className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                    isSelected
                      ? "bg-blue-600 text-white"
                      : book.ready
                        ? "bg-slate-100 text-slate-700"
                        : "bg-slate-100 text-slate-400"
                  }`}
                >
                  <Icon className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-sm font-extrabold text-slate-900">{book.title}</p>
                  <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-slate-500">
                    {book.subtitle}
                  </p>
                </div>
              </div>
              <Badge tone={book.ready ? "green" : "neutral"}>
                {book.ready ? "Active" : "Later"}
              </Badge>
            </button>
          );
        })}
      </div>

      {/* Active Register Body */}
      {activeBook === "record_register" ? (
        <ClassRecordRegisterSection initialPageId={initialPageId} />
      ) : activeBook === "subject_teacher_diary" ? (
        <SubjectTeacherDiarySection />
      ) : (
        <Card className="py-10 text-center space-y-3">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-500">
            <Clock className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h2 className="text-base font-extrabold text-slate-900">{selectedBookMeta.title}</h2>
            <p className="mx-auto max-w-md text-xs text-slate-600">
              {selectedBookMeta.subtitle} will be configured in the next phase. Currently,{" "}
              <strong>Record Register</strong> and <strong>Subject Teacher Diary</strong> are active
              and ready to use.
            </p>
          </div>
          <div className="flex justify-center gap-2">
            <Button type="button" size="sm" onClick={() => setActiveBook("record_register")}>
              Open Record Register
            </Button>
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => setActiveBook("subject_teacher_diary")}
            >
              Open Subject Teacher Diary
            </Button>
          </div>
        </Card>
      )}
    </div>
  );
}
