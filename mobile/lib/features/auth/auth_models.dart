class SchoolSummary {
  const SchoolSummary({
    required this.id,
    required this.name,
    required this.slug,
    required this.code,
    required this.status,
    required this.currencyCode,
    required this.timezone,
  });

  final String id;
  final String name;
  final String slug;
  final String code;
  final String status;
  final String currencyCode;
  final String timezone;

  factory SchoolSummary.fromJson(Map<String, dynamic> json) {
    return SchoolSummary(
      id: json['id'] as String,
      name: json['name'] as String,
      slug: json['slug'] as String,
      code: json['code'] as String,
      status: json['status'] as String,
      currencyCode: json['currency_code'] as String,
      timezone: json['timezone'] as String,
    );
  }
}

class RoleWorkspaceMeta {
  const RoleWorkspaceMeta({
    required this.role,
    required this.displayName,
    required this.workspaceRoute,
    required this.accentToken,
    required this.headline,
    required this.navigationModules,
  });

  final String role;
  final String displayName;
  final String workspaceRoute;
  final String accentToken;
  final String headline;
  final List<String> navigationModules;

  factory RoleWorkspaceMeta.fromJson(Map<String, dynamic> json) {
    final modules = (json['navigation_modules'] as List<dynamic>? ?? [])
        .map((e) => e.toString())
        .toList();
    return RoleWorkspaceMeta(
      role: json['role'] as String,
      displayName: json['display_name'] as String,
      workspaceRoute: json['workspace_route'] as String,
      accentToken: json['accent_token'] as String,
      headline: json['headline'] as String,
      navigationModules: modules,
    );
  }
}

class UserProfile {
  const UserProfile({
    required this.id,
    required this.schoolId,
    required this.email,
    required this.fullName,
    required this.primaryRole,
    required this.isPlatformAdmin,
    required this.isActive,
    required this.school,
    required this.workspace,
    this.permissions = const [],
  });

  final String id;
  final String? schoolId;
  final String email;
  final String fullName;
  final String primaryRole;
  final bool isPlatformAdmin;
  final bool isActive;
  final SchoolSummary? school;
  final RoleWorkspaceMeta workspace;
  final List<String> permissions;

  factory UserProfile.fromJson(Map<String, dynamic> json) {
    final schoolJson = json['school'] as Map<String, dynamic>?;
    final perms = (json['permissions'] as List<dynamic>? ?? [])
        .map((e) => e.toString())
        .toList();
    return UserProfile(
      id: json['id'] as String,
      schoolId: json['school_id'] as String?,
      email: json['email'] as String,
      fullName: json['full_name'] as String,
      primaryRole: json['primary_role'] as String,
      isPlatformAdmin: json['is_platform_admin'] as bool,
      isActive: json['is_active'] as bool,
      school: schoolJson != null ? SchoolSummary.fromJson(schoolJson) : null,
      workspace: RoleWorkspaceMeta.fromJson(json['workspace'] as Map<String, dynamic>),
      permissions: perms,
    );
  }
}

class LoginResponse {
  const LoginResponse({
    required this.accessToken,
    required this.refreshToken,
    this.user,
    this.mfaRequired = false,
    this.challengeToken,
  });

  final String accessToken;
  final String refreshToken;
  final UserProfile? user;
  final bool mfaRequired;
  final String? challengeToken;

  factory LoginResponse.fromJson(Map<String, dynamic> json) {
    final userJson = json['user'] as Map<String, dynamic>?;
    return LoginResponse(
      accessToken: (json['access_token'] as String?) ?? '',
      refreshToken: (json['refresh_token'] as String?) ?? '',
      user: userJson != null ? UserProfile.fromJson(userJson) : null,
      mfaRequired: (json['mfa_required'] as bool?) ?? false,
      challengeToken: json['challenge_token'] as String?,
    );
  }
}
