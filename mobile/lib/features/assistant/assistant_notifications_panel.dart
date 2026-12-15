import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:scholaos_mobile/core/network/dio_client.dart';
import 'package:scholaos_mobile/features/auth/auth_provider.dart';

class AssistantNotificationsPanel extends ConsumerStatefulWidget {
  const AssistantNotificationsPanel({super.key});

  @override
  ConsumerState<AssistantNotificationsPanel> createState() =>
      _AssistantNotificationsPanelState();
}

class _AssistantNotificationsPanelState
    extends ConsumerState<AssistantNotificationsPanel> {
  final _promptCtrl = TextEditingController();
  bool _asking = false;
  String? _answer;
  String? _error;
  String? _convId;
  List<Map<String, dynamic>> _notifications = const [];

  @override
  void initState() {
    super.initState();
    _loadNotifications();
  }

  @override
  void dispose() {
    _promptCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadNotifications() async {
    try {
      final dio = ref.read(authDioClientProvider).client;
      final res = await dio.get<List<dynamic>>('/notifications');
      if (mounted) {
        setState(() {
          _notifications = (res.data ?? []).cast<Map<String, dynamic>>();
        });
      }
    } catch (_) {
      // Optional for roles without notification permission
    }
  }

  Future<void> _askAI() async {
    final text = _promptCtrl.text.trim();
    if (text.isEmpty) return;
    setState(() {
      _asking = true;
      _error = null;
    });
    try {
      final dio = ref.read(authDioClientProvider).client;
      if (_convId == null) {
        final conv = await dio.post<Map<String, dynamic>>('/ai/conversations');
        _convId = conv.data?['id']?.toString();
      }
      final res = await dio.post<Map<String, dynamic>>(
        '/ai/conversations/$_convId/ask',
        data: {'prompt': text},
      );
      if (mounted) {
        setState(() {
          _answer = res.data?['answer']?.toString();
        });
      }
    } catch (err) {
      if (mounted) setState(() => _error = mapDioError(err).detail);
    } finally {
      if (mounted) setState(() => _asking = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              'ScholaOS AI Assistant & Inbox (${_notifications.length})',
              style: theme.textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w700),
            ),
            const SizedBox(height: 8),
            TextField(
              controller: _promptCtrl,
              decoration: const InputDecoration(
                labelText: 'Ask about authorized ERP data',
                border: OutlineInputBorder(),
              ),
            ),
            const SizedBox(height: 8),
            FilledButton(
              onPressed: _asking ? null : _askAI,
              child: Text(_asking ? 'Thinking...' : 'Ask AI'),
            ),
            if (_error != null) ...[
              const SizedBox(height: 8),
              Text(_error!, style: TextStyle(color: theme.colorScheme.error)),
            ],
            if (_answer != null) ...[
              const SizedBox(height: 8),
              Text(_answer!, style: theme.textTheme.bodyMedium),
            ],
          ],
        ),
      ),
    );
  }
}
