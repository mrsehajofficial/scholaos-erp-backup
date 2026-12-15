"use client";

import { Calendar as CalendarIcon, ChevronLeft, ChevronRight } from "lucide-react";
import React, { useMemo, useState } from "react";
import { Badge, Button, Card } from "@/components/ui/primitives";

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export function ExamDateCalendar({
  categoryLabel,
  markedDates,
  selectedDate,
  onSelectDate,
}: {
  categoryLabel: string;
  markedDates: string[];
  selectedDate: string;
  onSelectDate: (date: string) => void;
}) {
  const initialDate = markedDates[markedDates.length - 1]
    ? new Date(`${markedDates[markedDates.length - 1]}T00:00:00`)
    : new Date();
  const [year, setYear] = useState(initialDate.getFullYear());
  const [month, setMonth] = useState(initialDate.getMonth());

  const markedSet = useMemo(() => new Set(markedDates), [markedDates]);
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const firstWeekday = new Date(year, month, 1).getDay();

  return (
    <Card className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CalendarIcon className="h-4 w-4 text-blue-600" />
          <div>
            <h3 className="text-xs font-semibold text-slate-900">
              {categoryLabel} Date Selector
            </h3>
            <p className="text-[11px] text-slate-500">
              Only {categoryLabel} dates are highlighted ({markedDates.length} held)
            </p>
          </div>
        </div>
        {selectedDate ? (
          <Button size="sm" variant="secondary" onClick={() => onSelectDate("")}>
            All Dates
          </Button>
        ) : null}
      </div>

      <div className="flex items-center justify-between gap-2">
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            if (month === 0) {
              setMonth(11);
              setYear((y) => y - 1);
            } else {
              setMonth((m) => m - 1);
            }
          }}
        >
          <ChevronLeft className="h-3.5 w-3.5" />
        </Button>
        <span className="text-xs font-semibold text-slate-800">
          {MONTH_NAMES[month]} {year}
        </span>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => {
            if (month === 11) {
              setMonth(0);
              setYear((y) => y + 1);
            } else {
              setMonth((m) => m + 1);
            }
          }}
        >
          <ChevronRight className="h-3.5 w-3.5" />
        </Button>
      </div>

      <div className="grid grid-cols-7 gap-1 text-center text-[10px] font-medium text-slate-500">
        {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((d) => (
          <div key={d}>{d}</div>
        ))}
      </div>

      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: firstWeekday }).map((_, i) => (
          <div key={`e-${i}`} className="h-8" />
        ))}
        {Array.from({ length: daysInMonth }).map((_, idx) => {
          const day = idx + 1;
          const iso = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
          const hasExam = markedSet.has(iso);
          const isSelected = selectedDate === iso;
          return (
            <button
              key={iso}
              type="button"
              disabled={!hasExam}
              onClick={() => onSelectDate(isSelected ? "" : iso)}
              className={`h-8 rounded text-xs font-medium tabular-nums transition-colors ${
                isSelected
                  ? "bg-blue-600 text-white"
                  : hasExam
                    ? "border border-blue-300 bg-blue-50 text-blue-700 hover:bg-blue-100"
                    : "text-slate-400 opacity-50 cursor-default"
              }`}
            >
              {day}
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-between border-t border-slate-100 pt-2 text-[11px]">
        <span className="text-slate-500">Selected Date</span>
        <Badge tone={selectedDate ? "blue" : "neutral"}>
          {selectedDate || "All Session Dates"}
        </Badge>
      </div>
    </Card>
  );
}
