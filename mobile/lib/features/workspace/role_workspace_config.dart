import 'package:material_ui/material_ui.dart';

class RoleDestination {
  const RoleDestination({
    required this.id,
    required this.label,
    required this.icon,
    required this.description,
    this.section = 'Overview',
  });

  final String id;
  final String label;
  final IconData icon;
  final String description;
  final String section;
}

class MobileRoleWorkspace {
  const MobileRoleWorkspace({
    required this.role,
    required this.experience,
    required this.title,
    required this.attendancePolicy,
    required this.destinations,
  });

  final String role;
  final String experience; // admin | teacher | student
  final String title;
  final String attendancePolicy;
  final List<RoleDestination> destinations;
}

const List<RoleDestination> _adminDestinations = [
  RoleDestination(
    id: 'dashboard',
    label: 'Dashboard',
    icon: Icons.dashboard_outlined,
    description: 'Live school metrics, attendance, fees, and examinations.',
    section: 'Overview',
  ),
  RoleDestination(
    id: 'approvals',
    label: 'Approvals',
    icon: Icons.verified_user_outlined,
    description: 'Review pending behaviour, syllabus, and receipt approvals.',
    section: 'Overview',
  ),
  RoleDestination(
    id: 'students',
    label: 'Students',
    icon: Icons.school_outlined,
    description: 'Student directory, siblings, profiles, gatepass & certificates.',
    section: 'People',
  ),
  RoleDestination(
    id: 'staff',
    label: 'Staff',
    icon: Icons.badge_outlined,
    description: 'Teaching & non-teaching staff directory and attendance.',
    section: 'People',
  ),
  RoleDestination(
    id: 'users',
    label: 'Users',
    icon: Icons.manage_accounts_outlined,
    description: 'User accounts, roles, admin access, and password resets.',
    section: 'People',
  ),
  RoleDestination(
    id: 'academics',
    label: 'Academics',
    icon: Icons.account_tree_outlined,
    description: 'Sessions, classes, sections, subjects, allocations & timetables.',
    section: 'Academics',
  ),
  RoleDestination(
    id: 'syllabus',
    label: 'Syllabus',
    icon: Icons.menu_book_outlined,
    description: 'Two-semester syllabus tracking, chapters, and approvals.',
    section: 'Academics',
  ),
  RoleDestination(
    id: 'attendance',
    label: 'Teacher Attendance',
    icon: Icons.fact_check_outlined,
    description: 'Daily teacher & staff attendance register.',
    section: 'Academics',
  ),
  RoleDestination(
    id: 'behaviour',
    label: 'Behaviour',
    icon: Icons.psychology_outlined,
    description: 'Student behaviour observations, approvals & trajectory.',
    section: 'Academics',
  ),
  RoleDestination(
    id: 'examination',
    label: 'Examination',
    icon: Icons.quiz_outlined,
    description: 'Assessments, class-sheet marks entry, approvals & toppers.',
    section: 'Academics',
  ),
  RoleDestination(
    id: 'promote_students',
    label: 'Promote Students',
    icon: Icons.trending_up_outlined,
    description: 'Filter and promote students to next class/session.',
    section: 'Academics',
  ),
  RoleDestination(
    id: 'fees',
    label: 'Fees',
    icon: Icons.account_balance_wallet_outlined,
    description: 'Fee collection counter, dual-copy receipt & fee structures.',
    section: 'Finance & Operations',
  ),
  RoleDestination(
    id: 'salary',
    label: 'Salary',
    icon: Icons.payments_outlined,
    description: 'Staff salary structures and monthly payroll.',
    section: 'Finance & Operations',
  ),
  RoleDestination(
    id: 'transportation',
    label: 'Transportation',
    icon: Icons.directions_bus_outlined,
    description: 'Buses, routes, stop charges, schedules & student allocations.',
    section: 'Finance & Operations',
  ),
  RoleDestination(
    id: 'hiring',
    label: 'Hiring',
    icon: Icons.work_outline_rounded,
    description: 'Open positions and candidate applications.',
    section: 'Finance & Operations',
  ),
  RoleDestination(
    id: 'gallery',
    label: 'Gallery',
    icon: Icons.photo_library_outlined,
    description: 'Campus event albums and photo gallery.',
    section: 'Campus',
  ),
  RoleDestination(
    id: 'notifications',
    label: 'Notifications',
    icon: Icons.notifications_outlined,
    description: 'Inbox, announcements, events, thoughts & AI assistant.',
    section: 'Communication',
  ),
  RoleDestination(
    id: 'reports',
    label: 'Reports',
    icon: Icons.assessment_outlined,
    description: 'Class, cash/cheque, ledger, receipts & academic reports.',
    section: 'Communication',
  ),
  RoleDestination(
    id: 'settings',
    label: 'Settings',
    icon: Icons.settings_outlined,
    description: 'School profile, security policy & syllabus rules.',
    section: 'Administration',
  ),
  RoleDestination(
    id: 'profile',
    label: 'Profile',
    icon: Icons.person_outline_rounded,
    description: 'Profile, password reset, active sessions & MFA.',
    section: 'Account',
  ),
];

final List<RoleDestination> _superAdminDestinations = [
  _adminDestinations.first,
  const RoleDestination(
    id: 'security_forensics',
    label: 'Security & Forensics',
    icon: Icons.security_outlined,
    description: 'Platform schools, live sessions, audit forensics & IP locks.',
    section: 'Super Admin',
  ),
  ..._adminDestinations.skip(1),
];

const List<RoleDestination> _teacherDestinations = [
  RoleDestination(
    id: 'dashboard',
    label: 'Dashboard',
    icon: Icons.dashboard_outlined,
    description: 'Assigned classes, subjects, syllabus & today’s schedule.',
    section: 'Overview',
  ),
  RoleDestination(
    id: 'my_students',
    label: 'My Students',
    icon: Icons.groups_outlined,
    description: 'Students in your assigned sections & detailed profiles.',
    section: 'Classroom',
  ),
  RoleDestination(
    id: 'behaviour',
    label: 'Behaviour',
    icon: Icons.psychology_outlined,
    description: 'Record student behaviour observations & track approval.',
    section: 'Classroom',
  ),
  RoleDestination(
    id: 'my_attendance',
    label: 'My Attendance',
    icon: Icons.fact_check_outlined,
    description: 'Today’s student attendance + homework/book/uniform checks.',
    section: 'Classroom',
  ),
  RoleDestination(
    id: 'my_schedule',
    label: 'My Schedule',
    icon: Icons.calendar_view_week_outlined,
    description: 'Weekly teaching timetable.',
    section: 'Classroom',
  ),
  RoleDestination(
    id: 'academics',
    label: 'Academics',
    icon: Icons.assignment_outlined,
    description: 'Homework, study materials, and old question papers.',
    section: 'Teaching',
  ),
  RoleDestination(
    id: 'syllabus',
    label: 'Mark Syllabus',
    icon: Icons.menu_book_outlined,
    description: 'Mark chapter reading, notes, test & unit test milestones.',
    section: 'Teaching',
  ),
  RoleDestination(
    id: 'examination',
    label: 'Examination',
    icon: Icons.quiz_outlined,
    description: 'Assessments, class-sheet marks entry & class toppers.',
    section: 'Teaching',
  ),
  RoleDestination(
    id: 'my_performance',
    label: 'My Performance',
    icon: Icons.bar_chart_outlined,
    description: 'Unit test, weekly test, semester & overall analytics.',
    section: 'Analytics',
  ),
  RoleDestination(
    id: 'notifications',
    label: 'Notifications',
    icon: Icons.notifications_outlined,
    description: 'Unread notifications, school announcements & AI assistant.',
    section: 'Communication',
  ),
  RoleDestination(
    id: 'profile',
    label: 'Profile',
    icon: Icons.person_outline_rounded,
    description: 'Profile, password reset, active sessions & MFA.',
    section: 'Account',
  ),
];

const List<RoleDestination> _studentDestinations = [
  RoleDestination(
    id: 'dashboard',
    label: 'Dashboard',
    icon: Icons.dashboard_outlined,
    description: 'Attendance, overall percentage, and fee summary.',
    section: 'Overview',
  ),
  RoleDestination(
    id: 'my_attendance',
    label: 'My Attendance',
    icon: Icons.event_available_outlined,
    description: 'Monthly attendance calendar & homework/book/uniform log.',
    section: 'Academics',
  ),
  RoleDestination(
    id: 'behaviour',
    label: 'My Behaviour',
    icon: Icons.psychology_outlined,
    description: 'Approved behaviour observations & progress trajectory.',
    section: 'Academics',
  ),
  RoleDestination(
    id: 'my_schedule',
    label: 'My Schedule',
    icon: Icons.calendar_today_outlined,
    description: 'Weekly class timetable.',
    section: 'Academics',
  ),
  RoleDestination(
    id: 'my_performance',
    label: 'My Performance',
    icon: Icons.bar_chart_outlined,
    description: 'Unit test, weekly test, semester & overall results.',
    section: 'Academics',
  ),
  RoleDestination(
    id: 'my_fees',
    label: 'My Fees',
    icon: Icons.receipt_long_outlined,
    description: 'Total, paid, and pending fee invoices.',
    section: 'Finance',
  ),
  RoleDestination(
    id: 'academics',
    label: 'Academics',
    icon: Icons.assignment_outlined,
    description: 'Homework, study materials, and old question papers.',
    section: 'Learning',
  ),
  RoleDestination(
    id: 'syllabus',
    label: 'Syllabus',
    icon: Icons.menu_book_outlined,
    description: 'Class & subject syllabus completion tracker.',
    section: 'Learning',
  ),
  RoleDestination(
    id: 'notifications',
    label: 'Notifications',
    icon: Icons.notifications_outlined,
    description: 'School announcements, inbox & AI assistant.',
    section: 'Communication',
  ),
  RoleDestination(
    id: 'profile',
    label: 'Profile',
    icon: Icons.person_outline_rounded,
    description: 'Profile, password reset, active sessions & schedule.',
    section: 'Account',
  ),
];

MobileRoleWorkspace workspaceConfigForRole(String role) {
  switch (role) {
    case 'super_admin':
      return MobileRoleWorkspace(
        role: role,
        experience: 'admin',
        title: 'Super Admin',
        attendancePolicy: 'Full platform security, forensics & school administration.',
        destinations: _superAdminDestinations,
      );
    case 'teacher':
    case 'class_teacher':
      return MobileRoleWorkspace(
        role: role,
        experience: 'teacher',
        title: role == 'class_teacher' ? 'Class Teacher' : 'Teacher',
        attendancePolicy: 'Assigned sections & personal monthly attendance calendar.',
        destinations: _teacherDestinations,
      );
    case 'student':
    case 'parent':
      return MobileRoleWorkspace(
        role: role,
        experience: 'student',
        title: role == 'parent' ? 'Parent Portal' : 'Student Portal',
        attendancePolicy: 'Personal attendance calendar & academic progress.',
        destinations: _studentDestinations,
      );
    default:
      return MobileRoleWorkspace(
        role: role,
        experience: 'admin',
        title: 'School Administration',
        attendancePolicy: 'Full school student & staff attendance management.',
        destinations: _adminDestinations,
      );
  }
}
