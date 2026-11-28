/// In-app stand-in for the PC, used by the demo mode, widget tests and anyone
/// evaluating the app without a desktop. It implements the same contract and
/// emits the same event shapes, so the UI cannot tell the difference.
library;

import 'dart:async';
import 'dart:typed_data';

import 'api.dart';
import 'events.dart';
import 'models.dart';
import 'store.dart';

const mockSession = Session(
  endpoint: ServerEndpoint(host: 'mock.local', port: 1, tls: false),
  token: 'mock-token',
  permission: Permission.fullControl,
  deviceName: 'Mock phone',
);

/// 1×1 PNG so the screen tab has something real to decode.
final Uint8List mockScreenPng = Uint8List.fromList(const [
  0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0x00, 0x00, 0x00, 0x0D,
  0x49, 0x48, 0x44, 0x52, 0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
  0x08, 0x06, 0x00, 0x00, 0x00, 0x1F, 0x15, 0xC4, 0x89, 0x00, 0x00, 0x00,
  0x0A, 0x49, 0x44, 0x41, 0x54, 0x78, 0x9C, 0x63, 0x00, 0x01, 0x00, 0x00,
  0x05, 0x00, 0x01, 0x0D, 0x0A, 0x2D, 0xB4, 0x00, 0x00, 0x00, 0x00, 0x49,
  0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82,
]);

class MockEdithApi implements EdithApi {
  MockEdithApi({this.autoEvents = false});

  /// When true, a "thinking → speaking → listening" loop runs after each
  /// message so the demo feels alive. Tests leave it off for determinism.
  final bool autoEvents;

  final _events = StreamController<EdithEvent>.broadcast();
  final List<ChatMessage> messages = [];
  final List<DeviceInfo> _devices = [
    const DeviceInfo(
      id: 'mock-this',
      name: 'This phone',
      permission: Permission.fullControl,
      revoked: false,
    ),
    const DeviceInfo(
      id: 'mock-tablet',
      name: 'Kitchen tablet',
      permission: Permission.assistant,
      revoked: false,
    ),
  ];
  final List<FileEntry> _files = [
    const FileEntry(name: 'receipt.pdf', size: 48213),
  ];
  final List<Uint8List> audio = [];
  final List<String> requestedActions = [];
  bool disposed = false;

  @override
  Stream<EdithEvent> get events => _events.stream;

  @override
  Future<void> connect() async {
    scheduleMicrotask(() => _events.add(const HelloEvent(
          permission: Permission.fullControl,
          deviceName: 'Mock phone',
        )));
  }

  @override
  Future<void> dispose() async {
    disposed = true;
    await _events.close();
  }

  @override
  Future<void> startPushToTalk() async {}

  @override
  Future<void> sendText(String text) async {
    final clean = text.trim();
    if (clean.isEmpty) return;
    messages.add(ChatMessage(role: 'user', text: clean));
    if (!autoEvents) {
      _events.add(const MessageEvent(ChatMessage(
        role: 'assistant',
        text: '(mock) I heard you. The real assistant would answer here.',
      )));
      return;
    }
    _events.add(const StatusEvent('thinking'));
    await Future<void>.delayed(const Duration(milliseconds: 600));
    _events.add(MessageEvent(ChatMessage(
      role: 'assistant',
      text: '(mock) You said: $clean',
    )));
    _events.add(const StatusEvent('speaking'));
    await Future<void>.delayed(const Duration(milliseconds: 500));
    _events.add(const StatusEvent('listening'));
  }

  @override
  Future<List<DeviceInfo>> devices() async => List.of(_devices);

  @override
  Future<void> setPermission(String deviceId, Permission permission) async {
    final index = _devices.indexWhere((device) => device.id == deviceId);
    if (index < 0) throw EdithApiException(404, 'No such device.');
    final old = _devices[index];
    _devices[index] = DeviceInfo(
      id: old.id,
      name: old.name,
      permission: permission,
      revoked: old.revoked,
    );
  }

  @override
  Future<void> revoke(String deviceId) async {
    final index = _devices.indexWhere((device) => device.id == deviceId);
    if (index < 0) throw EdithApiException(404, 'No such device.');
    final old = _devices[index];
    _devices[index] = DeviceInfo(
      id: old.id,
      name: old.name,
      permission: old.permission,
      revoked: true,
    );
  }

  @override
  Future<void> revokeAll() async {
    for (var i = 0; i < _devices.length; i++) {
      final old = _devices[i];
      if (old.id == 'mock-this') continue;
      _devices[i] = DeviceInfo(
        id: old.id,
        name: old.name,
        permission: old.permission,
        revoked: true,
      );
    }
  }

  @override
  Future<List<TaskItem>> tasks() async => const [
        TaskItem(id: 't1', title: 'Summarise inbox', status: 'done', agent: 'mail'),
        TaskItem(id: 't2', title: 'Index documents', status: 'running', agent: 'files'),
      ];

  @override
  Future<List<RoutineItem>> routines() async => const [
        RoutineItem(
          id: 'r1',
          name: 'Morning briefing',
          kind: 'say',
          enabled: true,
          lastResult: 'Spoke 3 lines',
        ),
        RoutineItem(
          id: 'r2',
          name: 'Health check',
          kind: 'agent',
          enabled: true,
        ),
      ];

  @override
  Future<List<RoutineItem>> reminders() async => [
        RoutineItem(
          id: 'rem1',
          name: 'Call the dentist',
          kind: 'say',
          enabled: true,
          nextTs: DateTime.now()
              .add(const Duration(hours: 2))
              .millisecondsSinceEpoch /
              1000,
        ),
      ];

  @override
  Future<Uint8List> screen() async => mockScreenPng;

  @override
  Future<String> action(String name, [Map<String, dynamic> args = const {}]) async {
    requestedActions.add(name);
    if (name == 'wol_info') {
      return 'AA:BB:CC:DD:EE:FF · wake from the same LAN';
    }
    return '(mock) $name sent';
  }

  @override
  Future<void> confirm(String id, {required bool approve}) async {
    _events.add(const ConfirmationClearedEvent());
  }

  @override
  Future<List<FileEntry>> files() async => List.of(_files);

  @override
  Future<void> upload(String name, Uint8List bytes) async {
    _files.add(FileEntry(name: name, size: bytes.length));
  }

  @override
  Future<Uint8List> download(String name) async =>
      Uint8List.fromList('(mock) $name'.codeUnits);

  @override
  void sendAudio(Uint8List pcm) => audio.add(pcm);
}
