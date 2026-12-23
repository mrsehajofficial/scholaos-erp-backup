"use client";

import { ArrowLeft, CheckCircle2, GraduationCap } from "lucide-react";
import Link from "next/link";
import React, { useState } from "react";
import { Alert, Button, Card, Input } from "@/components/ui/primitives";
import { apiRequest } from "@/lib/api-client";
import {
  OASIS_APPOINTMENT_NATURES,
  OASIS_CLASSES_TAUGHT,
  OASIS_DESIGNATIONS,
  OASIS_EVALUATION_MEDIUMS,
  OASIS_SALUTATIONS,
  OASIS_SECONDARY_SUBJECTS,
  OASIS_SENIOR_SECONDARY_SUBJECTS,
  OASIS_SOCIAL_CATEGORIES,
  OASIS_TEACHER_QUALIFICATIONS,
} from "@/lib/cbse-oasis-constants";

function SelectField({
  label,
  required,
  value,
  onChange,
  options,
  placeholder = "Select...",
}: {
  label: string;
  required?: boolean;
  value: string;
  onChange: (val: string) => void;
  options: Array<{ value: string; label: string }>;
  placeholder?: string;
}) {
  return (
    <div className="space-y-1">
      <label className="block text-xs font-semibold text-slate-700">
        {label} {required ? <span className="text-rose-600">*</span> : null}
      </label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required={required}
        className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none"
      >
        <option value="">{placeholder}</option>
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}

export default function TeacherRegisterPage() {
  // Section 1: Teacher Information
  const [teacherCode, setTeacherCode] = useState("");
  const [salutation, setSalutation] = useState("MS");
  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [dob, setDob] = useState("");
  const [gender, setGender] = useState("Female");
  const [panNo, setPanNo] = useState("");
  const [socialCategory, setSocialCategory] = useState("");
  const [designation, setDesignation] = useState("PRT");
  const [typeOfTeacher, setTypeOfTeacher] = useState("PRT");
  const [specialEdRciNo, setSpecialEdRciNo] = useState("");
  const [teacherQualification, setTeacherQualification] = useState("");
  const [natureOfAppointment, setNatureOfAppointment] = useState("");
  const [joiningDate, setJoiningDate] = useState("");
  const [highestQualAcademic, setHighestQualAcademic] = useState("");
  const [trainingDaysBrc, setTrainingDaysBrc] = useState("");
  const [highestQualProfessional, setHighestQualProfessional] = useState("");
  const [trainingDaysCrc, setTrainingDaysCrc] = useState("");
  const [appointedForSubject, setAppointedForSubject] = useState("");
  const [trainingDaysDiet, setTrainingDaysDiet] = useState("");
  const [mainSubjectTaught, setMainSubjectTaught] = useState("");
  const [nonTeachingDays, setNonTeachingDays] = useState("");
  const [additionalSubjectTaught, setAdditionalSubjectTaught] = useState("");
  const [scienceStudiedUpto, setScienceStudiedUpto] = useState("");
  const [trainedComputer, setTrainedComputer] = useState("");
  const [englishStudiedUpto, setEnglishStudiedUpto] = useState("");
  const [disability, setDisability] = useState("");
  const [socialStudiesUpto, setSocialStudiesUpto] = useState("");
  const [bankName, setBankName] = useState("");
  const [presentSchoolSince, setPresentSchoolSince] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [trainedCwsn, setTrainedCwsn] = useState("");
  const [evaluationMediums, setEvaluationMediums] = useState<string[]>([]);
  const [ctetQualified, setCtetQualified] = useState("");
  const [ctetRollNumber, setCtetRollNumber] = useState("");
  const [ctetYear, setCtetYear] = useState("");
  const [ifscCode, setIfscCode] = useState("");
  const [classesTaught, setClassesTaught] = useState<string[]>([]);
  const [address, setAddress] = useState("");

  // Section 2: Secondary Education
  const [secSubj1, setSecSubj1] = useState("");
  const [secSubj2, setSecSubj2] = useState("");
  const [secExp1, setSecExp1] = useState("");
  const [secExp2, setSecExp2] = useState("");
  const [wardClass10Subj1, setWardClass10Subj1] = useState("");

  // Section 3: Senior Secondary Education
  const [srSecSubj1, setSrSecSubj1] = useState("");
  const [srSecSubj2, setSrSecSubj2] = useState("");
  const [srSecExp1, setSrSecExp1] = useState("");
  const [srSecExp2, setSrSecExp2] = useState("");
  const [wardClass12Subj1, setWardClass12Subj1] = useState("");

  // Section 4: Personal, Pay & Training Details
  const [fatherSpouseName, setFatherSpouseName] = useState("");
  const [trainedStatus, setTrainedStatus] = useState("");
  const [confirmationDate, setConfirmationDate] = useState("");
  const [trainingCourseName, setTrainingCourseName] = useState("");
  const [scaleOfPay, setScaleOfPay] = useState("");
  const [trainingDurationDays, setTrainingDurationDays] = useState("");
  const [basicPay, setBasicPay] = useState("");
  const [programmeOrganizedBy, setProgrammeOrganizedBy] = useState("");
  const [otherAllowance, setOtherAllowance] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const isSpecialEducator =
    designation === "SPECIAL EDUCATOR" || typeOfTeacher === "SPECIAL EDUCATOR";

  function toggleValue(list: string[], value: string, setter: (next: string[]) => void) {
    setter(list.includes(value) ? list.filter((v) => v !== value) : [...list, value]);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (panNo && !/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(panNo.trim().toUpperCase())) {
      setError("Invalid PAN number format (expected e.g. ABCDE1234F).");
      return;
    }
    if (ifscCode && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifscCode.trim().toUpperCase())) {
      setError("Invalid IFSC Code format (expected 11 characters e.g. SBIN0001234).");
      return;
    }
    if (ctetQualified === "YES" && ctetYear && !/^\d{4}$/.test(ctetYear.trim())) {
      setError("CTET/TET passing year must be a 4-digit year.");
      return;
    }
    if (evaluationMediums.length === 0) {
      setError("Please select at least one Evaluation Medium.");
      return;
    }

    setSubmitting(true);
    setSuccessMsg(null);
    try {
      const oasisDetails = {
        teacher_code: teacherCode.trim(),
        salutation,
        pan_no: panNo.trim().toUpperCase(),
        social_category: socialCategory,
        type_of_teacher: typeOfTeacher,
        special_ed_rci_no: isSpecialEducator ? specialEdRciNo.trim() : "",
        teacher_qualification: teacherQualification,
        nature_of_appointment: natureOfAppointment,
        highest_qualification_academic: highestQualAcademic.trim(),
        training_days_brc: trainingDaysBrc.trim(),
        highest_qualification_professional: highestQualProfessional.trim(),
        training_days_crc: trainingDaysCrc.trim(),
        appointed_for_subject: appointedForSubject.trim(),
        training_days_diet: trainingDaysDiet.trim(),
        main_subject_taught: mainSubjectTaught.trim(),
        non_teaching_days: nonTeachingDays.trim(),
        additional_subject_taught: additionalSubjectTaught.trim(),
        science_studied_upto: scienceStudiedUpto.trim(),
        trained_computer: trainedComputer,
        english_studied_upto: englishStudiedUpto.trim(),
        disability,
        social_studies_upto: socialStudiesUpto.trim(),
        bank_name: bankName.trim(),
        present_school_since: presentSchoolSince.trim(),
        account_number: accountNumber.trim(),
        trained_cwsn: trainedCwsn,
        evaluation_medium: evaluationMediums,
        ctet_qualified: ctetQualified,
        ctet_roll_number: ctetQualified === "YES" ? ctetRollNumber.trim() : "",
        ctet_year: ctetQualified === "YES" ? ctetYear.trim() : "",
        ifsc_code: ifscCode.trim().toUpperCase(),
        classes_taught: classesTaught,
        secondary_subject_1: secSubj1,
        secondary_subject_2: secSubj2,
        secondary_exp_subject_1: secExp1.trim(),
        secondary_exp_subject_2: secExp2.trim(),
        ward_class_10_subject_1: wardClass10Subj1,
        senior_secondary_subject_1: srSecSubj1,
        senior_secondary_subject_2: srSecSubj2,
        senior_secondary_exp_subject_1: srSecExp1.trim(),
        senior_secondary_exp_subject_2: srSecExp2.trim(),
        ward_class_12_subject_1: wardClass12Subj1,
        father_spouse_name: fatherSpouseName.trim(),
        trained_status: trainedStatus,
        confirmation_date: confirmationDate || null,
        training_course_name: trainingCourseName.trim(),
        scale_of_pay: scaleOfPay.trim(),
        training_duration_days: trainingDurationDays.trim(),
        basic_pay: basicPay.trim(),
        programme_organized_by: programmeOrganizedBy,
        other_allowance: otherAllowance.trim(),
      };

      const res = await apiRequest<{ message: string }>("/register/teacher-registration/public", {
        method: "POST",
        body: JSON.stringify({
          school_slug: "st-cosmonaut",
          full_name: fullName.trim(),
          phone: phone.trim(),
          email: email.trim(),
          designation,
          department: "Academics",
          qualification: teacherQualification || highestQualAcademic.trim(),
          specialization: mainSubjectTaught.trim() || appointedForSubject.trim(),
          gender,
          date_of_birth: dob || null,
          joining_date: joiningDate || null,
          cbse_registration_no: teacherCode.trim(),
          cbse_teacher_id: teacherCode.trim(),
          address: address.trim(),
          oasis_details: oasisDetails,
        }),
      });
      setSuccessMsg(res.message);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not submit registration.");
      window.scrollTo({ top: 0, behavior: "smooth" });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-8 text-slate-900 sm:px-6 lg:py-10">
      <div className="mx-auto max-w-4xl space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-600">
              <GraduationCap className="h-5 w-5 text-white" />
            </div>
            <div>
              <h1 className="text-lg font-extrabold tracking-tight text-slate-900">
                Teacher Registration Form (CBSE OASIS 7.0 Complete)
              </h1>
              <p className="text-xs text-slate-500">
                Cosmonaut International School — Submit full staff details for Admin approval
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

        {error ? <Alert title="Please check the form">{error}</Alert> : null}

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
          <form onSubmit={handleSubmit} className="space-y-5">
            {/* SECTION 1: TEACHER INFORMATION */}
            <Card className="space-y-4 p-5">
              <h2 className="border-b border-slate-200 pb-2 text-sm font-extrabold uppercase tracking-wide text-slate-900">
                1. Teacher Information
              </h2>
              <div className="grid gap-3.5 sm:grid-cols-2">
                <Input
                  label="Teacher Code *"
                  maxLength={15}
                  value={teacherCode}
                  onChange={(e) => setTeacherCode(e.target.value)}
                  placeholder="e.g. T26003496830"
                  required
                />
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700">
                    Teacher Name <span className="text-rose-600">*</span>
                  </label>
                  <div className="flex gap-2">
                    <select
                      aria-label="Salutation"
                      value={salutation}
                      onChange={(e) => setSalutation(e.target.value)}
                      className="h-9 w-24 shrink-0 rounded-lg border border-slate-300 bg-white px-2 text-xs font-semibold text-slate-900"
                    >
                      {OASIS_SALUTATIONS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      maxLength={50}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Full name"
                      required
                      className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>
                </div>

                <Input
                  label="Mobile / WhatsApp Number (10 digits) *"
                  maxLength={10}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))}
                  placeholder="9876543210"
                  required
                />
                <Input
                  label="Email ID (for Login) *"
                  type="email"
                  maxLength={60}
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="teacher@gmail.com"
                  required
                />
                <Input
                  label="Date of Birth *"
                  type="date"
                  value={dob}
                  onChange={(e) => setDob(e.target.value)}
                  required
                />
                <SelectField
                  label="Gender"
                  required
                  value={gender}
                  onChange={setGender}
                  options={[
                    { value: "Male", label: "MALE" },
                    { value: "Female", label: "FEMALE" },
                    { value: "Transgender", label: "TRANSGENDER" },
                  ]}
                />
                <Input
                  label="PAN No. *"
                  maxLength={10}
                  value={panNo}
                  onChange={(e) => setPanNo(e.target.value.toUpperCase())}
                  placeholder="ABCDE1234F"
                  required
                />
                <SelectField
                  label="Social Category"
                  required
                  value={socialCategory}
                  onChange={setSocialCategory}
                  options={OASIS_SOCIAL_CATEGORIES.map((c) => ({ value: c, label: c }))}
                />
                <SelectField
                  label="Designation"
                  required
                  value={designation}
                  onChange={setDesignation}
                  options={OASIS_DESIGNATIONS.map((d) => ({ value: d.value, label: d.label }))}
                />
                <SelectField
                  label="Type of Teacher"
                  required
                  value={typeOfTeacher}
                  onChange={setTypeOfTeacher}
                  options={OASIS_DESIGNATIONS.map((d) => ({ value: d.value, label: d.label }))}
                />
                {isSpecialEducator ? (
                  <div className="sm:col-span-2">
                    <Input
                      label="RCI (Rehabilitation Council of India) Registration Number *"
                      maxLength={7}
                      value={specialEdRciNo}
                      onChange={(e) => setSpecialEdRciNo(e.target.value)}
                      placeholder="e.g. A12345"
                      required
                    />
                  </div>
                ) : null}
                <SelectField
                  label="Teacher Qualification"
                  required
                  value={teacherQualification}
                  onChange={setTeacherQualification}
                  options={OASIS_TEACHER_QUALIFICATIONS.map((q) => ({ value: q, label: q }))}
                />
                <SelectField
                  label="Nature of Appointment"
                  required
                  value={natureOfAppointment}
                  onChange={setNatureOfAppointment}
                  options={OASIS_APPOINTMENT_NATURES.map((n) => ({ value: n, label: n }))}
                />
                <Input
                  label="Date of Joining in Service *"
                  type="date"
                  value={joiningDate}
                  onChange={(e) => setJoiningDate(e.target.value)}
                  required
                />
                <Input
                  label="Highest Qualification (Academic) *"
                  maxLength={100}
                  value={highestQualAcademic}
                  onChange={(e) => setHighestQualAcademic(e.target.value)}
                  required
                />
                <Input
                  label="In-Service Training Days Last Year (BRC) *"
                  maxLength={4}
                  value={trainingDaysBrc}
                  onChange={(e) => setTrainingDaysBrc(e.target.value.replace(/\D/g, ""))}
                  placeholder="0"
                  required
                />
                <Input
                  label="Highest Qualification (Professional) *"
                  maxLength={100}
                  value={highestQualProfessional}
                  onChange={(e) => setHighestQualProfessional(e.target.value)}
                  required
                />
                <Input
                  label="In-Service Training Days Last Year (CRC) *"
                  maxLength={4}
                  value={trainingDaysCrc}
                  onChange={(e) => setTrainingDaysCrc(e.target.value.replace(/\D/g, ""))}
                  placeholder="0"
                  required
                />
                <Input
                  label="Appointed For Subject *"
                  maxLength={100}
                  value={appointedForSubject}
                  onChange={(e) => setAppointedForSubject(e.target.value)}
                  required
                />
                <Input
                  label="In-Service Training Days Last Year (DIET) *"
                  maxLength={4}
                  value={trainingDaysDiet}
                  onChange={(e) => setTrainingDaysDiet(e.target.value.replace(/\D/g, ""))}
                  placeholder="0"
                  required
                />
                <Input
                  label="Main Subject Taught *"
                  maxLength={100}
                  value={mainSubjectTaught}
                  onChange={(e) => setMainSubjectTaught(e.target.value)}
                  required
                />
                <Input
                  label="Working Days Spent on Non-Teaching Assignments *"
                  maxLength={4}
                  value={nonTeachingDays}
                  onChange={(e) => setNonTeachingDays(e.target.value.replace(/\D/g, ""))}
                  placeholder="0"
                  required
                />
                <Input
                  label="Additional Subject Taught *"
                  maxLength={100}
                  value={additionalSubjectTaught}
                  onChange={(e) => setAdditionalSubjectTaught(e.target.value)}
                  required
                />
                <Input
                  label="Maths / Science Studied Upto *"
                  maxLength={50}
                  value={scienceStudiedUpto}
                  onChange={(e) => setScienceStudiedUpto(e.target.value)}
                  placeholder="e.g. Graduate / Class 12"
                  required
                />
                <SelectField
                  label="Trained in Computer / Teaching Through Computer"
                  required
                  value={trainedComputer}
                  onChange={setTrainedComputer}
                  options={[
                    { value: "YES", label: "YES" },
                    { value: "NO", label: "NO" },
                  ]}
                />
                <Input
                  label="English Studied Upto *"
                  maxLength={50}
                  value={englishStudiedUpto}
                  onChange={(e) => setEnglishStudiedUpto(e.target.value)}
                  required
                />
                <SelectField
                  label="Disability (If Any)"
                  required
                  value={disability}
                  onChange={setDisability}
                  options={[
                    { value: "NO", label: "NO" },
                    { value: "YES", label: "YES" },
                  ]}
                />
                <Input
                  label="Social Studies Studied Upto *"
                  maxLength={50}
                  value={socialStudiesUpto}
                  onChange={(e) => setSocialStudiesUpto(e.target.value)}
                  required
                />
                <Input
                  label="Bank Name *"
                  maxLength={50}
                  value={bankName}
                  onChange={(e) => setBankName(e.target.value)}
                  required
                />
                <Input
                  label="Working in Present School Since (Year) *"
                  maxLength={4}
                  value={presentSchoolSince}
                  onChange={(e) => setPresentSchoolSince(e.target.value.replace(/\D/g, ""))}
                  placeholder="e.g. 2024"
                  required
                />
                <Input
                  label="Bank Account Number *"
                  maxLength={17}
                  value={accountNumber}
                  onChange={(e) => setAccountNumber(e.target.value.replace(/\D/g, ""))}
                  required
                />
                <SelectField
                  label="Trained to Teach CWSN"
                  required
                  value={trainedCwsn}
                  onChange={setTrainedCwsn}
                  options={[
                    { value: "YES", label: "YES" },
                    { value: "NO", label: "NO" },
                  ]}
                />
                <Input
                  label="IFSC Code *"
                  maxLength={11}
                  value={ifscCode}
                  onChange={(e) => setIfscCode(e.target.value.toUpperCase())}
                  placeholder="e.g. SBIN0001234"
                  required
                />
                <SelectField
                  label="CTET / TET Qualified"
                  required
                  value={ctetQualified}
                  onChange={setCtetQualified}
                  options={[
                    { value: "YES", label: "YES" },
                    { value: "NO", label: "NO" },
                  ]}
                />
                {ctetQualified === "YES" ? (
                  <>
                    <Input
                      label="CTET / TET Roll Number *"
                      maxLength={50}
                      value={ctetRollNumber}
                      onChange={(e) => setCtetRollNumber(e.target.value)}
                      required
                    />
                    <Input
                      label="Year of Passing CTET / TET *"
                      maxLength={4}
                      value={ctetYear}
                      onChange={(e) => setCtetYear(e.target.value.replace(/\D/g, ""))}
                      placeholder="e.g. 2023"
                      required
                    />
                  </>
                ) : null}

                <div className="space-y-1.5 sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Evaluation Medium <span className="text-rose-600">*</span>{" "}
                    <span className="font-normal text-slate-500">
                      (Bengali Medium only for Tripura State)
                    </span>
                  </label>
                  <div className="flex flex-wrap gap-3 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs">
                    {OASIS_EVALUATION_MEDIUMS.map((m) => (
                      <label key={m} className="inline-flex cursor-pointer items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={evaluationMediums.includes(m)}
                          onChange={() => toggleValue(evaluationMediums, m, setEvaluationMediums)}
                          className="h-3.5 w-3.5 rounded border-slate-300"
                        />
                        <span>{m}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    Select Classes Taught
                  </label>
                  <div className="grid grid-cols-3 gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-xs sm:grid-cols-5">
                    {OASIS_CLASSES_TAUGHT.map((cls) => (
                      <label
                        key={cls.value}
                        className="inline-flex cursor-pointer items-center gap-1.5"
                      >
                        <input
                          type="checkbox"
                          checked={classesTaught.includes(cls.value)}
                          onChange={() => toggleValue(classesTaught, cls.value, setClassesTaught)}
                          className="h-3.5 w-3.5 rounded border-slate-300"
                        />
                        <span>{cls.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="sm:col-span-2">
                  <Input
                    label="Residential Address (Optional)"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="Full residential address"
                  />
                </div>
              </div>
            </Card>

            {/* SECTION 2: SECONDARY EDUCATION */}
            <Card className="space-y-4 p-5">
              <h2 className="border-b border-slate-200 pb-2 text-sm font-extrabold uppercase tracking-wide text-slate-900">
                2. Secondary Education
              </h2>
              <div className="grid gap-3.5 sm:grid-cols-2">
                <SelectField
                  label="Subject - (1) (Currently Teaching)"
                  value={secSubj1}
                  onChange={setSecSubj1}
                  options={OASIS_SECONDARY_SUBJECTS.map((s) => ({ value: s, label: s }))}
                />
                <SelectField
                  label="Subject - (2)"
                  value={secSubj2}
                  onChange={setSecSubj2}
                  options={OASIS_SECONDARY_SUBJECTS.map((s) => ({ value: s, label: s }))}
                />
                <Input
                  label="Experience Subject - (1) (Years)"
                  maxLength={4}
                  value={secExp1}
                  onChange={(e) => setSecExp1(e.target.value.replace(/\D/g, ""))}
                />
                <Input
                  label="Experience Subject - (2) (Years)"
                  maxLength={4}
                  value={secExp2}
                  onChange={(e) => setSecExp2(e.target.value.replace(/\D/g, ""))}
                />
                <SelectField
                  label="Ward Appearing in Class 10 Subject-1 Above"
                  value={wardClass10Subj1}
                  onChange={setWardClass10Subj1}
                  options={[
                    { value: "YES", label: "YES" },
                    { value: "NO", label: "NO" },
                  ]}
                />
              </div>
            </Card>

            {/* SECTION 3: SENIOR SECONDARY EDUCATION */}
            <Card className="space-y-4 p-5">
              <h2 className="border-b border-slate-200 pb-2 text-sm font-extrabold uppercase tracking-wide text-slate-900">
                3. Senior Secondary Education
              </h2>
              <div className="grid gap-3.5 sm:grid-cols-2">
                <SelectField
                  label="Subject - (1) (Currently Teaching)"
                  value={srSecSubj1}
                  onChange={setSrSecSubj1}
                  options={OASIS_SENIOR_SECONDARY_SUBJECTS.map((s) => ({ value: s, label: s }))}
                />
                <SelectField
                  label="Subject - (2)"
                  value={srSecSubj2}
                  onChange={setSrSecSubj2}
                  options={OASIS_SENIOR_SECONDARY_SUBJECTS.map((s) => ({ value: s, label: s }))}
                />
                <Input
                  label="Experience Subject - (1) (Years)"
                  maxLength={4}
                  value={srSecExp1}
                  onChange={(e) => setSrSecExp1(e.target.value.replace(/\D/g, ""))}
                />
                <Input
                  label="Experience Subject - (2) (Years)"
                  maxLength={4}
                  value={srSecExp2}
                  onChange={(e) => setSrSecExp2(e.target.value.replace(/\D/g, ""))}
                />
                <SelectField
                  label="Ward Appearing in Class 12 Subject-1 Above"
                  value={wardClass12Subj1}
                  onChange={setWardClass12Subj1}
                  options={[
                    { value: "YES", label: "YES" },
                    { value: "NO", label: "NO" },
                  ]}
                />
              </div>
            </Card>

            {/* SECTION 4: PERSONAL, PAY & TRAINING DETAILS */}
            <Card className="space-y-4 p-5">
              <h2 className="border-b border-slate-200 pb-2 text-sm font-extrabold uppercase tracking-wide text-slate-900">
                4. Personal Details
              </h2>
              <div className="grid gap-3.5 sm:grid-cols-2">
                <Input
                  label="Father / Spouse Name *"
                  maxLength={50}
                  value={fatherSpouseName}
                  onChange={(e) => setFatherSpouseName(e.target.value)}
                  required
                />
                <SelectField
                  label="Trained or Untrained"
                  required
                  value={trainedStatus}
                  onChange={setTrainedStatus}
                  options={[
                    { value: "Trained", label: "Trained" },
                    { value: "UnTrained", label: "UnTrained" },
                  ]}
                />
                <Input
                  label="Confirmation Date"
                  type="date"
                  value={confirmationDate}
                  onChange={(e) => setConfirmationDate(e.target.value)}
                />
                <Input
                  label="Name of Training Course(s) Attended *"
                  maxLength={500}
                  value={trainingCourseName}
                  onChange={(e) => setTrainingCourseName(e.target.value)}
                  required
                />
                <Input
                  label="Scale of Pay (Rs) *"
                  maxLength={20}
                  value={scaleOfPay}
                  onChange={(e) => setScaleOfPay(e.target.value)}
                  required
                />
                <Input
                  label="Duration in Days *"
                  maxLength={4}
                  value={trainingDurationDays}
                  onChange={(e) => setTrainingDurationDays(e.target.value.replace(/\D/g, ""))}
                  required
                />
                <Input
                  label="Basic Pay (Rs) *"
                  maxLength={9}
                  value={basicPay}
                  onChange={(e) => setBasicPay(e.target.value.replace(/\D/g, ""))}
                  required
                />
                <SelectField
                  label="Training Programme Organized By"
                  required
                  value={programmeOrganizedBy}
                  onChange={setProgrammeOrganizedBy}
                  options={[
                    { value: "CBSE", label: "CBSE" },
                    { value: "Training Institute", label: "Training Institute" },
                  ]}
                />
                <Input
                  label="DA / Other Allowance (Rs) *"
                  maxLength={9}
                  value={otherAllowance}
                  onChange={(e) => setOtherAllowance(e.target.value.replace(/\D/g, ""))}
                  required
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
                <p className="text-[11px] text-slate-500">
                  After Admin approval, your Employee ID &amp; temporary password will be generated
                  and sent to your WhatsApp number.
                </p>
                <Button type="submit" disabled={submitting}>
                  {submitting ? "Submitting..." : "Submit Complete Registration"}
                </Button>
              </div>
            </Card>
          </form>
        )}
      </div>
    </div>
  );
}
