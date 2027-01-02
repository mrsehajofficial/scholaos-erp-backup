export interface RoleNavItem {
  id: string;
  label: string;
  section: string;
}

export interface RoleWorkspaceConfig {
  role: string;
  experience: "admin" | "teacher" | "student";
  routeSlug: string;
  displayName: string;
  tagline: string;
  navItems: RoleNavItem[];
}

const ADMIN_NAV: RoleNavItem[] = [
  { id: "dashboard", label: "Dashboard", section: "Overview" },
  { id: "recent_activities", label: "Recent Activities", section: "Overview" },
  { id: "calendar", label: "School Calendar", section: "Overview" },
  { id: "ai_assistant", label: "AI Assistant", section: "Overview" },
  { id: "approvals", label: "Approvals", section: "Overview" },
  { id: "students", label: "Students", section: "People" },
  { id: "staff", label: "Staff", section: "People" },
  { id: "users", label: "Users", section: "People" },
  { id: "academics", label: "Academics", section: "Academics" },
  { id: "homework", label: "Homework", section: "Academics" },
  { id: "syllabus", label: "Syllabus", section: "Academics" },
  { id: "student_attendance", label: "Student Attendance", section: "Academics" },
  { id: "attendance", label: "Teacher Attendance", section: "Academics" },
  { id: "teacher_adjustments", label: "Teacher Adjustments", section: "Academics" },
  { id: "timetable", label: "Timetable", section: "Academics" },
  { id: "teacher_performance", label: "Teacher Performance", section: "Academics" },
  { id: "behaviour", label: "Behaviour", section: "Academics" },
  { id: "examination", label: "Examination", section: "Academics" },
  { id: "promote_students", label: "Promote Students", section: "Academics" },
  { id: "registers", label: "Registers", section: "Registers" },
  { id: "complaint_register", label: "Complaint Register", section: "Registers" },
  { id: "question_papers", label: "Question Papers", section: "Registers" },
  { id: "create_question_paper", label: "Create Question Paper", section: "Registers" },
  { id: "fees", label: "Fees", section: "Finance & Operations" },
  { id: "salary", label: "Salary", section: "Finance & Operations" },
  { id: "transportation", label: "Transportation", section: "Finance & Operations" },
  { id: "hiring", label: "Hiring", section: "Finance & Operations" },
  { id: "appointment_letters", label: "Appointment Letters", section: "Finance & Operations" },
  { id: "gallery", label: "Gallery", section: "Campus" },
  { id: "notifications", label: "Notifications", section: "Communication" },
  { id: "meetings", label: "Meetings", section: "Communication" },
  { id: "reports", label: "Reports", section: "Communication" },
  { id: "settings", label: "Settings", section: "Administration" },
  { id: "profile", label: "Profile", section: "Account" },
];

const TEACHER_NAV: RoleNavItem[] = [
  { id: "dashboard", label: "Dashboard", section: "Overview" },
  { id: "calendar", label: "School Calendar", section: "Overview" },
  { id: "ai_assistant", label: "AI Assistant", section: "Overview" },
  { id: "my_students", label: "My Students", section: "Classroom" },
  { id: "daily_attendance", label: "Daily Attendance", section: "Classroom" },
  { id: "behaviour", label: "Behaviour", section: "Classroom" },
  { id: "my_attendance", label: "My Attendance", section: "Classroom" },
  { id: "my_schedule", label: "My Schedule", section: "Classroom" },
  { id: "my_subjects", label: "My Subjects & Classes", section: "Classroom" },
  { id: "registers", label: "Registers", section: "Registers" },
  { id: "complaint_register", label: "Complaint Register", section: "Registers" },
  { id: "question_papers", label: "Question Papers", section: "Registers" },
  { id: "create_question_paper", label: "Create Question Paper", section: "Registers" },
  { id: "academics", label: "Academics", section: "Teaching" },
  { id: "homework", label: "Homework", section: "Teaching" },
  { id: "syllabus", label: "Mark Syllabus", section: "Teaching" },
  { id: "examination", label: "Examination", section: "Teaching" },
  { id: "fees", label: "Fees", section: "Finance" },
  { id: "my_performance", label: "My Performance", section: "Analytics" },
  { id: "notifications", label: "Notifications", section: "Communication" },
  { id: "meetings", label: "Meetings", section: "Communication" },
  { id: "profile", label: "Profile", section: "Account" },
];

const STUDENT_NAV: RoleNavItem[] = [
  { id: "dashboard", label: "Dashboard", section: "Overview" },
  { id: "calendar", label: "School Calendar", section: "Overview" },
  { id: "ai_assistant", label: "AI Assistant", section: "Overview" },
  { id: "my_attendance", label: "My Attendance", section: "Academics" },
  { id: "behaviour", label: "My Behaviour", section: "Academics" },
  { id: "my_schedule", label: "My Schedule", section: "Academics" },
  { id: "my_performance", label: "My Performance", section: "Academics" },
  { id: "my_fees", label: "My Fees", section: "Finance" },
  { id: "academics", label: "Academics", section: "Learning" },
  { id: "homework", label: "Homework", section: "Learning" },
  { id: "syllabus", label: "Syllabus", section: "Learning" },
  { id: "notifications", label: "Notifications", section: "Communication" },
  { id: "profile", label: "Profile", section: "Account" },
];

const RECEPTIONIST_NAV: RoleNavItem[] = [
  { id: "dashboard", label: "Dashboard", section: "Overview" },
  { id: "calendar", label: "School Calendar", section: "Overview" },
  { id: "students", label: "Students", section: "People" },
  { id: "appointment_letters", label: "Appointment Letters", section: "People" },
  { id: "attendance", label: "Teacher Attendance", section: "Academics" },
  { id: "my_performance", label: "My Performance", section: "Analytics" },
  { id: "notifications", label: "Notifications", section: "Communication" },
  { id: "meetings", label: "Meetings", section: "Communication" },
  { id: "profile", label: "Profile", section: "Account" },
];

const PRINTING_STAFF_NAV: RoleNavItem[] = [
  { id: "printing_register", label: "Printing Register", section: "Printing" },
  { id: "profile", label: "Profile", section: "Account" },
];

const SUPER_ADMIN_NAV: RoleNavItem[] = [
  { id: "overview", label: "Platform Overview", section: "Platform" },
  { id: "schools", label: "Schools Directory", section: "Platform" },
  { id: "billing", label: "Billing & Plans", section: "Platform" },
  { id: "support_access", label: "School Access Grants", section: "Platform" },
  { id: "security_forensics", label: "Security & Forensics", section: "Security" },
  { id: "profile", label: "Profile", section: "Account" },
];

export const ROLE_WORKSPACE_REGISTRY: Record<string, RoleWorkspaceConfig> = {
  super_admin: {
    role: "super_admin",
    experience: "admin",
    routeSlug: "super-admin",
    displayName: "Super Admin",
    tagline: "Multi-school platform console, billing, consent-gated support access, and forensics",
    navItems: SUPER_ADMIN_NAV,
  },
  school_admin: {
    role: "school_admin",
    experience: "admin",
    routeSlug: "school-admin",
    displayName: "Administrator",
    tagline: "School operations, people, academics, finance, and configuration",
    navItems: ADMIN_NAV,
  },
  principal: {
    role: "principal",
    experience: "admin",
    routeSlug: "principal",
    displayName: "Principal",
    tagline: "Academic oversight, attendance, examinations, and school analytics",
    navItems: ADMIN_NAV,
  },
  vice_principal: {
    role: "vice_principal",
    experience: "admin",
    routeSlug: "vice-principal",
    displayName: "Vice Principal",
    tagline: "Academic supervision, attendance, and examination monitoring",
    navItems: ADMIN_NAV,
  },
  exam_controller: {
    role: "exam_controller",
    experience: "admin",
    routeSlug: "exam-controller",
    displayName: "Examination Controller",
    tagline: "Assessment schedules, marks verification, approvals, and result publication",
    navItems: ADMIN_NAV,
  },
  accountant: {
    role: "accountant",
    experience: "admin",
    routeSlug: "accountant",
    displayName: "Accountant",
    tagline: "Fee structures, collections, receipts, salary payroll, and reconciliation",
    navItems: ADMIN_NAV,
  },
  receptionist: {
    role: "receptionist",
    experience: "admin",
    routeSlug: "receptionist",
    displayName: "Receptionist / Clerk",
    tagline: "Front-desk admissions, student directory, staff attendance view, and notices",
    navItems: RECEPTIONIST_NAV,
  },
  printing_staff: {
    role: "printing_staff",
    experience: "admin",
    routeSlug: "printing-staff",
    displayName: "Printing Staff",
    tagline: "Dedicated school printing and photocopy queue",
    navItems: PRINTING_STAFF_NAV,
  },
  teacher: {
    role: "teacher",
    experience: "teacher",
    routeSlug: "teacher",
    displayName: "Teacher",
    tagline: "Assigned classes, daily classroom register, timetable, and student analytics",
    navItems: TEACHER_NAV,
  },
  class_teacher: {
    role: "class_teacher",
    experience: "teacher",
    routeSlug: "class-teacher",
    displayName: "Class Teacher",
    tagline: "Assigned class supervision, daily register, timetable, and analytics",
    navItems: TEACHER_NAV,
  },
  student: {
    role: "student",
    experience: "student",
    routeSlug: "student",
    displayName: "Student",
    tagline: "Personal attendance calendar, timetable, examination performance, and fees",
    navItems: STUDENT_NAV,
  },
  parent: {
    role: "parent",
    experience: "student",
    routeSlug: "parent",
    displayName: "Parent",
    tagline: "Linked child attendance, performance analytics, timetable, and fees",
    navItems: STUDENT_NAV,
  },
};

export function getRoleWorkspaceConfig(role: string | undefined): RoleWorkspaceConfig {
  if (!role) return ROLE_WORKSPACE_REGISTRY.school_admin;
  return ROLE_WORKSPACE_REGISTRY[role] ?? ROLE_WORKSPACE_REGISTRY.school_admin;
}

export function getDefaultRouteForRole(role: string): string {
  const cfg = getRoleWorkspaceConfig(role);
  return `/workspace/${cfg.routeSlug}`;
}
