import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/features/academics/academic_structure_panel.dart';
import 'package:scholaos_mobile/features/academics/academics_homework_panel.dart';
import 'package:scholaos_mobile/features/academics/behaviour_panel.dart';
import 'package:scholaos_mobile/features/academics/syllabus_tracking_panel.dart';
import 'package:scholaos_mobile/features/admin/admin_dashboard_panel.dart';
import 'package:scholaos_mobile/features/admin/school_admin_panel.dart';
import 'package:scholaos_mobile/features/admin/settings_panel.dart';
import 'package:scholaos_mobile/features/admin/users_access_panel.dart';
import 'package:scholaos_mobile/features/approvals/approvals_panel.dart';
import 'package:scholaos_mobile/features/assistant/assistant_notifications_panel.dart';
import 'package:scholaos_mobile/features/attendance/parent_student_attendance_panel.dart';
import 'package:scholaos_mobile/features/attendance/teacher_attendance_panel.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';
import 'package:scholaos_mobile/features/examinations/examinations_panel.dart';
import 'package:scholaos_mobile/features/finance/accountant_panel.dart';
import 'package:scholaos_mobile/features/finance/reports_panel.dart';
import 'package:scholaos_mobile/features/operations/operations_panels.dart';
import 'package:scholaos_mobile/features/performance/performance_explorer_panel.dart';
import 'package:scholaos_mobile/features/platform/security_forensics_panel.dart';
import 'package:scholaos_mobile/features/profile/profile_hub_panel.dart';
import 'package:scholaos_mobile/features/schedule/weekly_schedule_panel.dart';
import 'package:scholaos_mobile/features/staff/staff_directory_panel.dart';
import 'package:scholaos_mobile/features/students/promote_students_panel.dart';
import 'package:scholaos_mobile/features/students/students_directory_panel.dart';
import 'package:scholaos_mobile/features/workspace/role_workspace_config.dart';
import 'package:scholaos_mobile/features/workspace/student_dashboard_panel.dart';
import 'package:scholaos_mobile/features/workspace/teacher_dashboard_panel.dart';

class RoleWorkspaceScreen extends ConsumerStatefulWidget {
  const RoleWorkspaceScreen({super.key});

  @override
  ConsumerState<RoleWorkspaceScreen> createState() => _RoleWorkspaceScreenState();
}

class _RoleWorkspaceScreenState extends ConsumerState<RoleWorkspaceScreen> {
  int _selectedIndex = 0;

  void _navigateToId(MobileRoleWorkspace config, String destId) {
    final idx = config.destinations.indexWhere((d) => d.id == destId);
    if (idx >= 0) {
      setState(() => _selectedIndex = idx);
    }
  }

  @override
  Widget build(BuildContext context) {
    final user = ref.watch(authNotifierProvider).user;
    if (user == null) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }

    final config = workspaceConfigForRole(user.primaryRole);
    final safeIndex = _selectedIndex.clamp(0, config.destinations.length - 1);
    final activeDest = config.destinations[safeIndex];
    final theme = Theme.of(context);
    final isWide = MediaQuery.sizeOf(context).width >= 760;

    Widget buildBody() {
      switch (activeDest.id) {
        case 'dashboard':
          if (config.experience == 'teacher') {
            return TeacherDashboardPanel(onNavigate: (id) => _navigateToId(config, id));
          }
          if (config.experience == 'student') {
            return StudentDashboardPanel(
              isParent: user.primaryRole == 'parent',
              onNavigate: (id) => _navigateToId(config, id),
            );
          }
          return AdminDashboardPanel(onNavigate: (id) => _navigateToId(config, id));

        case 'security_forensics':
          return const SecurityForensicsPanel();

        case 'approvals':
          return const ApprovalsPanel();

        case 'students':
        case 'my_students':
          return const StudentsDirectoryPanel();

        case 'staff':
          return const StaffDirectoryPanel();

        case 'users':
          return const UsersAccessPanel();

        case 'academics':
          return config.experience == 'admin'
              ? const AcademicStructurePanel()
              : const AcademicsHomeworkPanel();

        case 'syllabus':
          return SyllabusTrackingPanel(roleMode: config.experience);

        case 'attendance':
          return const StaffDirectoryPanel();

        case 'behaviour':
          return BehaviourPanel(roleMode: config.experience);

        case 'promote_students':
          return const PromoteStudentsPanel();

        case 'my_attendance':
          if (config.experience == 'teacher') {
            return ListView(
              padding: const EdgeInsets.all(16),
              children: const [TeacherAttendancePanel()],
            );
          }
          return ListView(
            padding: const EdgeInsets.all(16),
            children: [ParentStudentAttendancePanel(isParent: user.primaryRole == 'parent')],
          );

        case 'my_schedule':
          return ListView(
            padding: const EdgeInsets.all(16),
            children: [
              WeeklySchedulePanel(
                mode: config.experience == 'student' ? 'student' : 'teacher',
                ownerName: user.fullName,
              ),
            ],
          );

        case 'my_performance':
          return ListView(
            padding: const EdgeInsets.all(16),
            children: [PerformanceExplorerPanel(mode: config.experience)],
          );

        case 'examination':
        case 'examinations':
          return const ExaminationsPanel();

        case 'fees':
        case 'my_fees':
          return AccountantPanel(isStudentView: config.experience == 'student');

        case 'salary':
          return const SalaryPanel();

        case 'transportation':
          return const TransportationPanel();

        case 'hiring':
          return const HiringPanel();

        case 'gallery':
          return const GalleryPanel();

        case 'reports':
          return const ReportsPanel();

        case 'settings':
          return const SettingsPanel();

        case 'notifications':
          return ListView(
            padding: const EdgeInsets.all(16),
            children: const [AssistantNotificationsPanel()],
          );

        case 'profile':
          return ListView(
            padding: const EdgeInsets.all(16),
            children: [
              ProfileHubPanel(
                experience: config.experience,
                onNavigateToId: (id) => _navigateToId(config, id),
              ),
              if (config.experience == 'admin') ...[
                const SizedBox(height: 16),
                const SchoolAdminPanel(),
              ],
            ],
          );

        default:
          return AdminDashboardPanel(onNavigate: (id) => _navigateToId(config, id));
      }
    }

    List<Widget> buildDrawerItems() {
      final items = <Widget>[];
      String? lastSection;
      for (var i = 0; i < config.destinations.length; i++) {
        final d = config.destinations[i];
        if (d.section != lastSection) {
          lastSection = d.section;
          items.add(
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
              child: Text(
                d.section.toUpperCase(),
                style: theme.textTheme.labelSmall?.copyWith(
                  color: theme.colorScheme.onSurfaceVariant,
                  fontWeight: FontWeight.w700,
                  letterSpacing: 0.6,
                ),
              ),
            ),
          );
        }
        items.add(
          ListTile(
            dense: true,
            leading: Icon(d.icon, size: 20),
            title: Text(d.label),
            selected: i == safeIndex,
            onTap: () {
              setState(() => _selectedIndex = i);
              if (!isWide) Navigator.pop(context);
            },
          ),
        );
      }
      return items;
    }

    return Scaffold(
      appBar: AppBar(
        title: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              activeDest.label,
              style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
            ),
            Text(
              '${config.title} • ${user.fullName}',
              style: theme.textTheme.bodySmall?.copyWith(
                color: theme.colorScheme.onSurfaceVariant,
                fontSize: 11,
              ),
            ),
          ],
        ),
        actions: [
          IconButton(
            tooltip: 'Notifications',
            onPressed: () => _navigateToId(config, 'notifications'),
            icon: const Icon(Icons.notifications_outlined),
          ),
          IconButton(
            tooltip: 'Sign out',
            onPressed: () => ref.read(authNotifierProvider.notifier).logout(),
            icon: const Icon(Icons.logout_rounded),
          ),
        ],
      ),
      drawer: isWide
          ? null
          : Drawer(
              child: SafeArea(
                child: ListView(
                  padding: const EdgeInsets.symmetric(vertical: 12),
                  children: [
                    ListTile(
                      leading: CircleAvatar(
                        backgroundColor: theme.colorScheme.primary,
                        foregroundColor: theme.colorScheme.onPrimary,
                        child: Text(user.fullName.isNotEmpty ? user.fullName[0].toUpperCase() : 'S'),
                      ),
                      title: Text(user.fullName, style: const TextStyle(fontWeight: FontWeight.w700)),
                      subtitle: Text('${config.title}\n${user.email}'),
                      isThreeLine: true,
                    ),
                    const Divider(),
                    ...buildDrawerItems(),
                    const Divider(),
                    ListTile(
                      leading: const Icon(Icons.logout_rounded),
                      title: const Text('Sign out'),
                      onTap: () {
                        Navigator.pop(context);
                        ref.read(authNotifierProvider.notifier).logout();
                      },
                    ),
                  ],
                ),
              ),
            ),
      body: isWide
          ? Row(
              children: [
                SizedBox(
                  width: 240,
                  child: Material(
                    color: Colors.white,
                    child: ListView(
                      padding: const EdgeInsets.symmetric(vertical: 8),
                      children: buildDrawerItems(),
                    ),
                  ),
                ),
                const VerticalDivider(width: 1),
                Expanded(child: buildBody()),
              ],
            )
          : buildBody(),
    );
  }
}
