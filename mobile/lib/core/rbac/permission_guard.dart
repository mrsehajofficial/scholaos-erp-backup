import 'package:scholaos_mobile/features/auth/auth_models.dart';

bool hasPermission(UserProfile? user, String permissionCode) {
  if (user == null) return false;
  return user.permissions.contains(permissionCode);
}
