"use client";

import {
  BookMarked,
  BookOpenCheck,
  FileSignature,
  MessageSquareWarning,
  Printer,
  Sparkles,
} from "lucide-react";
import React, { useEffect, useState } from "react";
import { AppointmentLettersSection } from "@/components/register/AppointmentLettersSection";
import { ClassRecordRegisterSection } from "@/components/register/ClassRecordRegisterSection";
import { ComplaintRegisterSection } from "@/components/register/ComplaintRegisterSection";
import { LdpObservationRegisterSection } from "@/components/register/LdpObservationRegisterSection";
import { PrintingRegisterSection } from "@/components/register/PrintingRegisterSection";
import { SubjectTeacherDiarySection } from "@/components/register/SubjectTeacherDiarySection";
import { Badge } from "@/components/ui/primitives";
import { REGISTER_INDEX_PAGES, type RegisterPageId } from "@/lib/register-api";

export type SchoolRegisterBookId =
  | "record_register"
  | "subject_teacher_diary"
  | "ldp_observation"
  | "complaint_register"
  | "printing_register"
  | "appointment_letters";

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
    subtitle: "Monthly 19-Duty Allotment Roster & 15-Mark Stage Observation Register",
    ready: true,
    icon: Sparkles,
  },
  {
    id: "complaint_register",
    title: "Complaint Register",
    mobileTitle: "Complaints",
    subtitle: "Staff register complaints; only the Admin closes them with the parent's permission",
    ready: true,
    icon: MessageSquareWarning,
  },
  {
    id: "printing_register",
    title: "Printing Register",
    mobileTitle: "Printing",
    subtitle: "PDF & photocopy requests with teacher phone, class, material & copies",
    ready: true,
    icon: Printer,
  },
  {
    id: "appointment_letters",
    title: "Appointment Letters",
    mobileTitle: "Appointments",
    subtitle: "Form sent to Principal; salary entered & letter locked for safe A4 PDF print",
    ready: true,
    icon: FileSignature,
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

  return (
    <div className="min-w-0 max-w-full space-y-3 sm:space-y-4">
      {/* Mobile: Compact Dropdown Selector */}
      <div className="rounded-xl border border-slate-200 bg-white p-2 sm:hidden print:hidden">
        <select
          aria-label="Select Register"
          value={activeBook}
          onChange={(e) => setActiveBook(e.target.value as SchoolRegisterBookId)}
          className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs font-bold text-slate-900 focus:border-blue-600 focus:outline-none"
        >
          {SCHOOL_REGISTER_BOOKS.map((book) => (
            <option key={book.id} value={book.id}>
              {book.title}
              {!book.ready ? " (Later)" : ""}
            </option>
          ))}
        </select>
      </div>

      {/* Tablet & Desktop: 6-Register Selector Cards */}
      <div className="hidden gap-3 sm:grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 print:hidden">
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
      ) : activeBook === "complaint_register" ? (
        <ComplaintRegisterSection />
      ) : activeBook === "printing_register" ? (
        <PrintingRegisterSection />
      ) : activeBook === "appointment_letters" ? (
        <AppointmentLettersSection />
      ) : (
        <LdpObservationRegisterSection />
      )}
    </div>
  );
}
