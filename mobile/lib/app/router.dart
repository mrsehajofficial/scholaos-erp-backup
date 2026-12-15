import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';
import 'package:scholaos_mobile/features/auth/login_screen.dart';
import 'package:scholaos_mobile/features/workspace/role_workspace_screen.dart';

class _AuthRouterRefresh extends ChangeNotifier {
  _AuthRouterRefresh(Ref ref) {
    ref.listen<AuthState>(authNotifierProvider, (_, _) => notifyListeners());
  }
}

final appRouterProvider = Provider<GoRouter>((ref) {
  final refreshListenable = _AuthRouterRefresh(ref);
  ref.onDispose(refreshListenable.dispose);

  return GoRouter(
    initialLocation: '/login',
    refreshListenable: refreshListenable,
    redirect: (context, state) {
      final authState = ref.read(authNotifierProvider);
      if (authState.isInitializing) {
        return state.matchedLocation == '/splash' ? null : '/splash';
      }
      final loggedIn = authState.isAuthenticated;
      final atLogin = state.matchedLocation == '/login' || state.matchedLocation == '/splash';

      if (!loggedIn) {
        return state.matchedLocation == '/login' ? null : '/login';
      }
      final expectedRoute = authState.user!.workspace.workspaceRoute;
      if (atLogin || state.matchedLocation != expectedRoute) {
        return expectedRoute;
      }
      return null;
    },
    routes: [
      GoRoute(
        path: '/splash',
        builder: (_, _) => const Scaffold(
          body: Center(child: CircularProgressIndicator()),
        ),
      ),
      GoRoute(
        path: '/login',
        builder: (_, _) => const LoginScreen(),
      ),
      GoRoute(
        path: '/workspace/:role',
        builder: (_, _) => const RoleWorkspaceScreen(),
      ),
    ],
  );
});
