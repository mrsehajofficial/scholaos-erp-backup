"use client";

import React, { useEffect, useState } from "react";
import { AttendanceCalendar, type CalendarAttendanceEntry } from "@/components/attendance/AttendanceCalendar";
import { ChangePasswordCard } from "@/components/shared/ChangePasswordCard";
import { PerformanceAnalyticsView } from "@/components/shared/PerformanceAnalyticsView";
import { SecuritySessionsPanel } from "@/components/shared/SecuritySessionsPanel";
import { WeeklyScheduleView } from "@/components/shared/WeeklyScheduleView";
import { Alert, Badge, Card, PageHeader } from "@/components/ui/primitives";
import { getStudentAttendanceSummary, listMyOrSchoolStaffAttendance } from "@/lib/phase3-api";
import { listStudentInvoices, type InvoiceItem } from "@/lib/phase6-api";
import { getMyProfile, type MyProfileResponse } from "@/lib/redesign-api";

type ProfileSubPage = "view" | "attendance" | "schedule" | "performance" | "fees" | "security";

function InfoRow({ label, value }: { label: string; value: string | number | null | undefined }) {
  return (
    <div className="flex flex-col gap-0.5 border-b border-slate-100 py-2 last:border-b-0">
      <span className="text-[11px] font-medium text-slate-500">{label}</span>
      <span className="text-sm font-medium text-slate-900">
        {value !== null && value !== undefined && String(value).trim() !== "" ? String(value) : "—"}
      </span>
    </div>
  );
}

export function ProfileHub({ roleExperience }: { roleExperience: "admin" | "teacher" | "student" }) {
  const [subPage, setSubPage] = useState<ProfileSubPage>("view");
  const [profile, setProfile] = useState<MyProfileResponse | null>(null);
  const [attEntries, setAttEntries] = useState<CalendarAttendanceEntry[]>([]);
  const [invoices, setInvoices] = useState<InvoiceItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    getMyProfile()
      .then(async (prof) => {
        setProfile(prof);
        if (roleExperience === "student" && prof.student?.id) {
          const [att, invs] = await Promise.all([
            getStudentAttendanceSummary(prof.student.id).catch(() => null),
            listStudentInvoices(prof.student.id).catch(() => []),
          ]);
          if (att) {
            setAttEntries(
              att.records.map((r) => ({
                date: r.attendance_date,
                status: r.status,
                remarks: r.remarks,
                homework_completed: r.homework_completed,
                book_completed: r.book_completed,
                uniform_proper: r.uniform_proper,
                uniform_remark: r.uniform_remark,
              }))
            );
          }
          setInvoices(invs);
        } else {
          const stAtt = await listMyOrSchoolStaffAttendance().catch(() => []);
          setAttEntries(
            stAtt.map((r) => ({
              date: r.attendance_date,
              status: r.status,
              remarks: r.remarks,
            }))
          );
        }
      })
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load profile."))
      .finally(() => setLoading(false));
  }, [roleExperience]);

  const tabs: Array<{ id: ProfileSubPage; label: string }> = [
    { id: "view", label: "View Profile" },
    { id: "attendance", label: "My Attendance" },
    { id: "schedule", label: "My Schedule" },
    { id: "performance", label: "My Performance" },
    ...(roleExperience === "student" ? [{ id: "fees" as const, label: "My Fees" }] : []),
    { id: "security", label: "Security & Sessions" },
  ];

  const ownerName =
    profile?.staff?.full_name ?? profile?.student?.full_name ?? profile?.user.full_name ?? "User";

  return (
    <div className="space-y-5">
      <PageHeader
        title="Profile Management"
        subtitle={`${ownerName} • ${profile?.school_name ?? "School"}`}
      />

      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setSubPage(t.id)}
            className={`rounded-md border px-3 py-1.5 text-xs font-medium transition-colors ${
              subPage === t.id
                ? "border-blue-600 bg-blue-600 text-white"
                : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error ? <Alert title="Profile error">{error}</Alert> : null}

      {loading ? (
        <Card className="p-6 text-xs text-slate-500">Loading profile details...</Card>
      ) : subPage === "view" ? (
        roleExperience === "student" ? (
          profile?.student ? (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              <Card className="space-y-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  Personal Information
                </h3>
                <InfoRow label="Student Name" value={profile.student.full_name} />
                <InfoRow label="Gender" value={profile.student.gender} />
                <InfoRow label="Date of Birth" value={profile.student.date_of_birth} />
                <InfoRow label="Category" value={profile.student.category} />
              </Card>
              <Card className="space-y-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  Parent / Guardian &amp; Contact
                </h3>
                <InfoRow label="Father's Name" value={profile.student.father_name} />
                <InfoRow label="Phone Number" value={profile.student.phone} />
                <InfoRow label="Email" value={profile.user.email} />
                <InfoRow label="City / State" value={[profile.student.city, profile.student.state].filter(Boolean).join(", ")} />
                <InfoRow label="Address" value={profile.student.address} />
              </Card>
              <Card className="space-y-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  Academic &amp; Admission
                </h3>
                <InfoRow label="Admission Number" value={profile.student.admission_no} />
                <InfoRow label="Admission Date" value={profile.student.admission_date} />
                <InfoRow label="Class" value={profile.student.class_name} />
                <InfoRow label="Section" value={profile.student.section_name} />
                <InfoRow label="Roll Number" value={profile.student.roll_number} />
                <InfoRow label="Class Incharge" value={profile.student.class_incharge} />
              </Card>
              <Card className="space-y-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  Fee Information
                </h3>
                <InfoRow label="Total Fees" value={profile.student.total_fees} />
                <InfoRow label="Fees Paid" value={profile.student.fees_paid} />
                <InfoRow label="Pending Fees" value={profile.student.pending_fees} />
              </Card>
              {profile.custom_fields.length > 0 ? (
                <Card className="space-y-2 md:col-span-2">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Additional Information
                  </h3>
                  <div className="grid gap-x-6 sm:grid-cols-2">
                    {profile.custom_fields.map((cf) => (
                      <InfoRow key={cf.id} label={cf.label} value={cf.value} />
                    ))}
                  </div>
                </Card>
              ) : null}
            </div>
          ) : (
            <Card className="p-6 text-xs text-slate-500">
              No linked student record found for this account ({profile?.user.email}).
            </Card>
          )
        ) : profile?.staff ? (
          <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            <Card className="space-y-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Personal Information
              </h3>
              <InfoRow label="Name" value={profile.staff.full_name} />
              <InfoRow label="Gender" value={profile.staff.gender} />
              <InfoRow label="Category" value={profile.staff.category} />
              <InfoRow label="Financial Status" value={profile.staff.financial_status} />
            </Card>
            <Card className="space-y-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Contact &amp; Address Information
              </h3>
              <InfoRow label="Phone Number" value={profile.staff.phone} />
              <InfoRow label="Email" value={profile.staff.email} />
              <InfoRow label="State" value={profile.staff.state} />
              <InfoRow label="City" value={profile.staff.city} />
              <InfoRow label="Address" value={profile.staff.address} />
            </Card>
            <Card className="space-y-2">
              <h3 className="text-sm font-semibold text-slate-900">
                Professional Information
              </h3>
              <InfoRow label="Organization" value={profile.school_name} />
              <InfoRow label="Designation" value={profile.staff.designation} />
              <InfoRow label="Department" value={profile.staff.department} />
              <InfoRow label="Qualification" value={profile.staff.qualification} />
              <InfoRow label="Employee Code" value={profile.staff.employee_code} />
              <InfoRow label="Joining Date" value={profile.staff.joining_date} />
            </Card>
            <Card className="space-y-2 md:col-span-2 lg:col-span-3">
              <h3 className="text-sm font-semibold text-slate-900">
                Teaching Assignments
              </h3>
              <div className="grid gap-4 sm:grid-cols-3">
                <InfoRow
                  label="Classes You Teach"
                  value={profile.staff.classes_taught.join(", ")}
                />
                <InfoRow
                  label="Subjects You Teach"
                  value={profile.staff.subjects_taught.join(", ")}
                />
                <InfoRow
                  label="Class Incharge"
                  value={profile.staff.class_incharge.join(", ")}
                />
              </div>
            </Card>
            {profile.custom_fields.length > 0 ? (
              <Card className="space-y-2 md:col-span-2 lg:col-span-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  Additional Information
                </h3>
                <div className="grid gap-x-6 sm:grid-cols-3">
                  {profile.custom_fields.map((cf) => (
                    <InfoRow key={cf.id} label={cf.label} value={cf.value} />
                  ))}
                </div>
              </Card>
            ) : null}
          </div>
        ) : (
          <Card className="space-y-2">
            <h3 className="text-sm font-semibold">Account Information</h3>
            <InfoRow label="Name" value={profile?.user.full_name} />
            <InfoRow label="Email" value={profile?.user.email} />
            <InfoRow label="Organization" value={profile?.school_name} />
            <InfoRow label="Role" value={profile?.role} />
          </Card>
        )
      ) : subPage === "attendance" ? (
        <AttendanceCalendar
          title={roleExperience === "student" ? "My Attendance Calendar" : "My Staff Attendance Calendar"}
          records={attEntries}
        />
      ) : subPage === "schedule" ? (
        <WeeklyScheduleView
          mode={roleExperience === "student" ? "student" : "teacher"}
          ownerName={ownerName}
        />
      ) : subPage === "performance" ? (
        <PerformanceAnalyticsView
          mode={roleExperience === "student" ? "student" : roleExperience === "teacher" ? "teacher" : "admin"}
        />
      ) : subPage === "security" ? (
        <div className="space-y-4">
          <ChangePasswordCard />
          <SecuritySessionsPanel />
        </div>
      ) : (
        <Card className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">My Fee Invoices &amp; Balances</h3>
            <Badge tone="blue">{invoices.length} invoice(s)</Badge>
          </div>
          {invoices.length === 0 ? (
            <p className="text-xs text-slate-500">No fee invoices issued yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <th className="px-3 py-2 font-semibold">Invoice #</th>
                    <th className="px-3 py-2 font-semibold">Due Date</th>
                    <th className="px-3 py-2 text-right font-semibold">Net Amount</th>
                    <th className="px-3 py-2 text-right font-semibold">Paid</th>
                    <th className="px-3 py-2 text-right font-semibold">Pending</th>
                    <th className="px-3 py-2 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {invoices.map((inv) => (
                    <tr key={inv.id}>
                      <td className="px-3 py-2 font-medium">{inv.invoice_number}</td>
                      <td className="px-3 py-2 tabular-nums">{inv.due_date}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{inv.net_amount}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{inv.paid_amount}</td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">{inv.balance}</td>
                      <td className="px-3 py-2">
                        <Badge tone={inv.status === "paid" ? "green" : "amber"}>{inv.status}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
