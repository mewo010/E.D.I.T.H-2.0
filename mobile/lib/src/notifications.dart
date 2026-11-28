/// Local notifications for finished tasks, reminders and confirmation requests.
///
/// The plugin is Android-only here; initialisation failures are swallowed so a
/// missing permission or a test environment can never break the chat screen.
library;

import 'package:flutter_local_notifications/flutter_local_notifications.dart';

class Notifier {
  final FlutterLocalNotificationsPlugin _plugin =
      FlutterLocalNotificationsPlugin();
  bool _ready = false;
  int _nextId = 1;

  Future<void> init() async {
    try {
      const android = AndroidInitializationSettings('@mipmap/ic_launcher');
      await _plugin.initialize(
        settings: const InitializationSettings(android: android),
      );
      final impl = _plugin.resolvePlatformSpecificImplementation<
          AndroidFlutterLocalNotificationsPlugin>();
      await impl?.requestNotificationsPermission();
      _ready = true;
    } catch (_) {
      _ready = false;
    }
  }

  Future<void> show(String title, String body) async {
    if (!_ready) return;
    try {
      await _plugin.show(
        id: _nextId++,
        title: title,
        body: body,
        notificationDetails: const NotificationDetails(
          android: AndroidNotificationDetails(
            'edith_events',
            'E.D.I.T.H events',
            channelDescription: 'Finished tasks, reminders and confirmations',
            importance: Importance.high,
            priority: Priority.high,
          ),
        ),
      );
    } catch (_) {
      // A notification is best-effort; never surface a platform error as chat.
    }
  }
}
