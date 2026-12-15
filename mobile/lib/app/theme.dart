import 'package:material_ui/material_ui.dart';

class RoleThemeSpec {
  const RoleThemeSpec({
    required this.seedColor,
    required this.label,
  });

  final Color seedColor;
  final String label;
}

RoleThemeSpec roleThemeFor(String role) {
  switch (role) {
    case 'super_admin':
    case 'school_admin':
      return const RoleThemeSpec(seedColor: Color(0xFF2563EB), label: 'Administrator');
    case 'principal':
      return const RoleThemeSpec(seedColor: Color(0xFF2563EB), label: 'Principal');
    case 'vice_principal':
      return const RoleThemeSpec(seedColor: Color(0xFF2563EB), label: 'Vice Principal');
    case 'teacher':
      return const RoleThemeSpec(seedColor: Color(0xFF2563EB), label: 'Teacher');
    case 'class_teacher':
      return const RoleThemeSpec(seedColor: Color(0xFF2563EB), label: 'Class Teacher');
    case 'exam_controller':
      return const RoleThemeSpec(seedColor: Color(0xFF2563EB), label: 'Examination Controller');
    case 'accountant':
      return const RoleThemeSpec(seedColor: Color(0xFF2563EB), label: 'Accountant');
    case 'student':
      return const RoleThemeSpec(seedColor: Color(0xFF1D4ED8), label: 'Student');
    case 'parent':
      return const RoleThemeSpec(seedColor: Color(0xFF0F766E), label: 'Parent / Guardian');
    default:
      return const RoleThemeSpec(seedColor: Color(0xFF2563EB), label: 'ScholaOS');
  }
}

ThemeData buildAppTheme({
  Color seedColor = const Color(0xFF2563EB),
}) {
  final scheme = ColorScheme.fromSeed(
    seedColor: seedColor,
    brightness: Brightness.light,
  );
  return ThemeData(
    useMaterial3: true,
    colorScheme: scheme,
    scaffoldBackgroundColor: const Color(0xFFF8FAFC),
    appBarTheme: const AppBarTheme(
      elevation: 0,
      scrolledUnderElevation: 0,
      backgroundColor: Colors.white,
      foregroundColor: Color(0xFF0F172A),
      shape: Border(
        bottom: BorderSide(
          color: Color(0xFFE2E8F0),
        ),
      ),
    ),
    cardTheme: CardThemeData(
      elevation: 0,
      color: Colors.white,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(10),
        side: const BorderSide(
          color: Color(0xFFE2E8F0),
        ),
      ),
    ),
    inputDecorationTheme: InputDecorationTheme(
      filled: true,
      fillColor: Colors.white,
      border: OutlineInputBorder(
        borderRadius: BorderRadius.circular(8),
        borderSide: const BorderSide(
          color: Color(0xFFCBD5E1),
        ),
      ),
      enabledBorder: OutlineInputBorder(
        borderRadius: BorderRadius.circular(8),
        borderSide: const BorderSide(
          color: Color(0xFFCBD5E1),
        ),
      ),
    ),
  );
}
