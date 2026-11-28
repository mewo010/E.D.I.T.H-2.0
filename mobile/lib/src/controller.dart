/// One place that owns the live connection, so every tab reads the same state
/// and an event from the socket updates all of them.
library;

import 'dart:async';

import 'package:flutter/foundation.dart';

import 'api.dart';
import 'events.dart';
import 'models.dart';
import 'notifications.dart';
import 'store.dart';

class EdithController extends ChangeNotifier {
  EdithController({
    required this.api,
    required this.session,
    required this.notifier,
    this.notificationsEnabled = true,
  });

  final EdithApi api;
  final Session session;
  final Notifier notifier;
  bool notificationsEnabled;

  StreamSubscription<EdithEvent>? _sub;
  final _audio = StreamController<Uint8List>.broadcast();

  String status = 'idle';
  String? error;
  bool busy = false;
  final List<ChatMessage> messages = [];
  Confirmation? confirmation;
  List<TaskItem> tasks = const [];
  List<RoutineItem> routines = const [];
  List<RoutineItem> reminders = const [];
  List<DeviceInfo> devices = const [];
  List<FileEntry> files = const [];
  Uint8List? screenBytes;

  Stream<Uint8List> get audio => _audio.stream;

  Future<void> start() async {
    _sub = api.events.listen(_onEvent);
    try {
      await api.connect();
      await Future.wait([
        refreshActivity(),
        refreshDevices(),
        refreshFiles(),
      ]);
    } catch (e) {
      error = '$e';
      notifyListeners();
    }
  }

  void _onEvent(EdithEvent event) {
    switch (event) {
      case HelloEvent():
        break;
      case StatusEvent(:final state):
        status = state;
      case MessageEvent(:final message):
        messages.add(message);
      case ConfirmationRequestEvent(:final confirmation):
        this.confirmation = confirmation;
        if (notificationsEnabled) {
          unawaited(notifier.show(confirmation.title, confirmation.detail));
        }
      case ConfirmationClearedEvent():
        confirmation = null;
      case AudioOutEvent(:final pcm):
        _audio.add(pcm);
      case FileReceivedEvent(:final name, :final size):
        if (notificationsEnabled) {
          unawaited(notifier.show('File received', '$name (${size ~/ 1024} KB)'));
        }
        unawaited(refreshFiles());
      case TaskUpdateEvent(:final task):
        if (task.status == 'done' && notificationsEnabled) {
          unawaited(notifier.show('Task finished', task.title));
        }
        unawaited(refreshActivity());
    }
    notifyListeners();
  }

  Future<void> send(String text) async {
    final clean = text.trim();
    if (clean.isEmpty) return;
    messages.add(ChatMessage(role: 'user', text: clean));
    notifyListeners();
    try {
      await api.sendText(clean);
    } catch (e) {
      error = '$e';
      notifyListeners();
    }
  }

  Future<void> setNotifications(bool value) async {
    notificationsEnabled = value;
    notifyListeners();
  }

  Future<void> refreshActivity() async {
    try {
      final results = await Future.wait([
        api.tasks(),
        api.routines(),
        api.reminders(),
      ]);
      tasks = results[0] as List<TaskItem>;
      routines = results[1] as List<RoutineItem>;
      reminders = results[2] as List<RoutineItem>;
      notifyListeners();
    } catch (e) {
      error = '$e';
      notifyListeners();
    }
  }

  Future<void> refreshDevices() async {
    try {
      devices = await api.devices();
      notifyListeners();
    } catch (e) {
      error = '$e';
      notifyListeners();
    }
  }

  Future<void> refreshFiles() async {
    try {
      files = await api.files();
      notifyListeners();
    } catch (e) {
      error = '$e';
      notifyListeners();
    }
  }

  Future<void> captureScreen() async {
    busy = true;
    notifyListeners();
    try {
      screenBytes = await api.screen();
      error = null;
    } catch (e) {
      error = '$e';
    }
    busy = false;
    notifyListeners();
  }

  Future<String> runAction(String name, [Map<String, dynamic> args = const {}]) async {
    try {
      final result = await api.action(name, args);
      error = null;
      return result;
    } catch (e) {
      error = '$e';
      notifyListeners();
      return '$e';
    }
  }

  Future<void> answerConfirmation(bool approve) async {
    final current = confirmation;
    if (current == null) return;
    try {
      await api.confirm(current.id, approve: approve);
      confirmation = null;
    } catch (e) {
      error = '$e';
    }
    notifyListeners();
  }

  Future<void> setPermission(DeviceInfo device, Permission permission) async {
    try {
      await api.setPermission(device.id, permission);
      await refreshDevices();
    } catch (e) {
      error = '$e';
      notifyListeners();
    }
  }

  Future<void> revoke(DeviceInfo device) async {
    try {
      await api.revoke(device.id);
      await refreshDevices();
    } catch (e) {
      error = '$e';
      notifyListeners();
    }
  }

  Future<void> revokeAll() async {
    try {
      await api.revokeAll();
      await refreshDevices();
    } catch (e) {
      error = '$e';
      notifyListeners();
    }
  }

  Future<void> upload(String name, Uint8List bytes) async {
    try {
      await api.upload(name, bytes);
      await refreshFiles();
    } catch (e) {
      error = '$e';
      notifyListeners();
    }
  }

  Future<Uint8List?> download(String name) async {
    try {
      return await api.download(name);
    } catch (e) {
      error = '$e';
      notifyListeners();
      return null;
    }
  }

  @override
  void dispose() {
    _sub?.cancel();
    _audio.close();
    unawaited(api.dispose());
    super.dispose();
  }
}
