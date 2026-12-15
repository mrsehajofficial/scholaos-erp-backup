import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:scholaos_mobile/app/router.dart';
import 'package:scholaos_mobile/app/theme.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const ProviderScope(child: ScholaOsApp()));
}

class ScholaOsApp extends ConsumerWidget {
  const ScholaOsApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final router = ref.watch(appRouterProvider);
    final role = ref.watch(authNotifierProvider.select((s) => s.user?.primaryRole ?? 'default'));
    final roleTheme = roleThemeFor(role);

    return MaterialApp.router(
      title: 'ScholaOS',
      debugShowCheckedModeBanner: false,
      theme: buildAppTheme(seedColor: roleTheme.seedColor),
      themeMode: ThemeMode.light,
      routerConfig: router,
    );
  }
}
