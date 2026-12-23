"use client";

import { ArrowLeft, CheckCircle2, GraduationCap } from "lucide-react";
import Link from "next/link";
import React, { useState } from "react";
import { Alert, Button, Card, Input } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";

export default function TeacherRegisterPage() {
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [designation, setDesignation] = useState("PRT");
  const [department, setDepartment] = useState("Academics");
  const [qualification, setQualification] = useState("");
  const [specialization, setSpecialization] = useState("");
  const [gender, setGender] = useState("Female");
  const [dob, setDob] = useState("");
  const [joiningDate, setJoiningDate] = useState("");
  const [cbseRegNo, setCbseRegNo] = useState("");
  const [cbseTeacherId, setCbseTeacherId] = useState("");
  const [address, setAddress] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setSuccessMsg(null);
    try {
      const res = await apiRequest<{ message: string }>("/register/teacher-registration/public", {
        method: "POST",
        body: JSON.stringify({
          school_slug: "st-cosmonaut",
          full_name: fullName.trim(),
          phone: phone.trim(),
          email: email.trim(),
          designation,
          department: department.trim() || "Academics",
          qualification: qualification.trim(),
          specialization: specialization.trim(),
          gender,
          date_of_birth: dob || null,
          joining_date: joiningDate || null,
          cbse_registration_no: cbseRegNo.trim(),
          cbse_teacher_id: cbseTeacherId.trim(),
          address: address.trim(),
        }),
      });
      setSuccessMsg(res.message);
      setFullName("");
      setPhone("");
      setEmail("");
      setQualification("");
      setSpecialization("");
      setDob("");
      setJoiningDate("");
      setCbseRegNo("");
      setCbseTeacherId("");
      setAddress("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit registration.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-8 text-slate-900 sm:px-6 lg:py-12">
      <div className="mx-auto max-w-2xl space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600">
              <GraduationCap className="h-5 w-5 text-white" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold tracking-tight text-slate-900">
                Teacher Registration Form
              </h1>
              <p className="text-xs text-slate-500">
                Cosmonaut International School — Submit details for Admin approval
              </p>
            </div>
          </div>
          <Link
            href="/login"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Login
          </Link>
        </div>

        {error ? <Alert title="Registration error">{error}</Alert> : null}

        {successMsg ? (
          <Card className="space-y-3 border-emerald-200 bg-emerald-50/70 p-6 text-center">
            <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
            <h2 className="text-base font-extrabold text-emerald-950">
              Registration Submitted Successfully
            </h2>
            <p className="mx-auto max-w-md text-xs leading-relaxed text-emerald-900">
              {successMsg}
            </p>
            <div className="pt-2">
              <Link
                href="/login"
                className="inline-flex items-center rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white hover:bg-emerald-800"
              >
                Go to Sign In
              </Link>
            </div>
          </Card>
        ) : (
          <Card className="p-5 sm:p-6">
            <form onSubmit={handleSubmit} className="grid gap-4 sm:grid-cols-2">
              <Input
                label="Full Name *"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="e.g. Neha Rai"
                required
              />
              <Input
                label="WhatsApp / Mobile Number *"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="10-digit number (for ID & password)"
                required
              />
              <Input
                label="Email Address (for Login) *"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="teacher@gmail.com"
                required
              />
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">Designation *</label>
                <select
                  value={designation}
                  onChange={(e) => setDesignation(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-900"
                >
                  <option value="NTT">NTT</option>
                  <option value="PRT">PRT</option>
                  <option value="TGT">TGT</option>
                  <option value="PGT">PGT</option>
                  <option value="PRINCIPAL">PRINCIPAL</option>
                  <option value="OTHER">OTHER</option>
                </select>
              </div>
              <Input
                label="Qualification"
                value={qualification}
                onChange={(e) => setQualification(e.target.value)}
                placeholder="e.g. M.Sc / B.Ed"
              />
              <Input
                label="Subject / Specialization"
                value={specialization}
                onChange={(e) => setSpecialization(e.target.value)}
                placeholder="e.g. Mathematics, English"
              />
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-slate-700">Gender</label>
                <select
                  value={gender}
                  onChange={(e) => setGender(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-900"
                >
                  <option value="Female">Female</option>
                  <option value="Male">Male</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <Input
                label="Department"
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="Academics"
              />
              <Input
                label="Date of Birth"
                type="date"
                value={dob}
                onChange={(e) => setDob(e.target.value)}
              />
              <Input
                label="Date of Joining"
                type="date"
                value={joiningDate}
                onChange={(e) => setJoiningDate(e.target.value)}
              />
              <Input
                label="CBSE Registration No (Optional)"
                value={cbseRegNo}
                onChange={(e) => setCbseRegNo(e.target.value)}
                placeholder="e.g. T26003496830"
              />
              <Input
                label="CBSE Teacher ID (Optional)"
                value={cbseTeacherId}
                onChange={(e) => setCbseTeacherId(e.target.value)}
                placeholder="e.g. 3496830"
              />
              <div className="sm:col-span-2">
                <Input
                  label="Address (Optional)"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder="Full residential address"
                />
              </div>

              <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3">
                <p className="text-[11px] text-slate-500">
                  After Admin approval, your Employee ID &amp; temporary password will be generated
                  and sent to your WhatsApp number.
                </p>
                <Button type="submit" disabled={submitting}>
                  {submitting ? "Submitting..." : "Submit Registration"}
                </Button>
              </div>
            </form>
          </Card>
        )}
      </div>
    </div>
  );
}
