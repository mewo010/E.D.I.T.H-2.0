/// Wire models shared by the real API and the in-app mock.
///
/// Kept free of Flutter imports so they can be unit-tested with plain `dart`
/// semantics and reused by any screen.
library;

enum Permission { readOnly, assistant, fullControl }

Permission permissionFrom(String value) {
  switch (value) {
    case 'full_control':
      return Permission.fullControl;
    case 'read_only':
      return Permission.readOnly;
    default:
      return Permission.assistant;
  }
}

String permissionToWire(Permission value) {
  switch (value) {
    case Permission.fullControl:
      return 'full_control';
    case Permission.readOnly:
      return 'read_only';
    case Permission.assistant:
      return 'assistant';
  }
}

String permissionLabel(Permission value) {
  switch (value) {
    case Permission.fullControl:
      return 'Full control';
    case Permission.readOnly:
      return 'Read only';
    case Permission.assistant:
      return 'Assistant';
  }
}

/// True when [have] is at least [needed]. Mirrors the server's single table.
bool atLeast(Permission have, Permission needed) => have.index >= needed.index;

class ServerEndpoint {
  const ServerEndpoint({
    required this.host,
    required this.port,
    required this.tls,
    this.fingerprint = '',
  });

  final String host;
  final int port;
  final bool tls;

  /// SHA-256 of the certificate's DER, colon-separated uppercase hex.
  final String fingerprint;

  String get scheme => tls ? 'https' : 'http';
  String get wsScheme => tls ? 'wss' : 'ws';

  Uri api(String path) => Uri(
        scheme: scheme,
        host: host,
        port: port,
        path: '/api/v1$path',
      );

  Uri socket(String path, String token) => Uri(
        scheme: wsScheme,
        host: host,
        port: port,
        path: '/api/v1$path',
        queryParameters: {'token': token},
      );

  @override
  String toString() => '$scheme://$host:$port';
}

class DeviceInfo {
  const DeviceInfo({
    required this.id,
    required this.name,
    required this.permission,
    required this.revoked,
    this.lastSeen = 0,
  });

  final String id;
  final String name;
  final Permission permission;
  final bool revoked;
  final double lastSeen;

  factory DeviceInfo.fromJson(Map<String, dynamic> json) => DeviceInfo(
        id: '${json['id'] ?? ''}',
        name: '${json['name'] ?? 'Device'}',
        permission: permissionFrom('${json['permission'] ?? 'assistant'}'),
        revoked: json['revoked'] == true,
        lastSeen: (json['last_seen'] as num?)?.toDouble() ?? 0,
      );
}

class ChatMessage {
  const ChatMessage({
    required this.role,
    required this.text,
    this.pending = false,
  });

  final String role; // 'user' or 'assistant'
  final String text;
  final bool pending;

  bool get fromUser => role == 'user';
}

class TaskItem {
  const TaskItem({
    required this.id,
    required this.title,
    required this.status,
    this.agent = '',
  });

  final String id;
  final String title;
  final String status;
  final String agent;

  factory TaskItem.fromJson(Map<String, dynamic> json) => TaskItem(
        id: '${json['id'] ?? ''}',
        title: '${json['title'] ?? json['task'] ?? 'Task'}',
        status: '${json['status'] ?? 'unknown'}',
        agent: '${json['agent'] ?? ''}',
      );
}

class RoutineItem {
  const RoutineItem({
    required this.id,
    required this.name,
    required this.kind,
    required this.enabled,
    this.nextTs = 0,
    this.lastResult = '',
  });

  final String id;
  final String name;
  final String kind;
  final bool enabled;
  final double nextTs;
  final String lastResult;

  bool get isReminder => kind == 'say';

  factory RoutineItem.fromJson(Map<String, dynamic> json) => RoutineItem(
        id: '${json['id'] ?? ''}',
        name: '${json['name'] ?? 'Routine'}',
        kind: '${json['kind'] ?? ''}',
        enabled: json['enabled'] != false,
        nextTs: (json['next_ts'] as num?)?.toDouble() ?? 0,
        lastResult: '${json['last_result'] ?? ''}',
      );

  String get when {
    if (nextTs <= 0) return 'not scheduled';
    final at = DateTime.fromMillisecondsSinceEpoch((nextTs * 1000).round());
    final local = at.toLocal();
    return '${local.day.toString().padLeft(2, '0')}.'
        '${local.month.toString().padLeft(2, '0')} '
        '${local.hour.toString().padLeft(2, '0')}:'
        '${local.minute.toString().padLeft(2, '0')}';
  }
}

class Confirmation {
  const Confirmation({
    required this.id,
    required this.title,
    required this.detail,
    this.expiresIn = 90,
  });

  final String id;
  final String title;
  final String detail;
  final double expiresIn;

  factory Confirmation.fromJson(Map<String, dynamic> json) => Confirmation(
        id: '${json['id'] ?? ''}',
        title: '${json['title'] ?? 'Confirmation needed'}',
        detail: '${json['detail'] ?? ''}',
        expiresIn: (json['expires_in'] as num?)?.toDouble() ?? 90,
      );
}

class FileEntry {
  const FileEntry({required this.name, required this.size});

  final String name;
  final int size;

  String get prettySize {
    if (size < 1024) return '$size B';
    if (size < 1024 * 1024) return '${(size / 1024).toStringAsFixed(1)} KB';
    return '${(size / (1024 * 1024)).toStringAsFixed(1)} MB';
  }

  factory FileEntry.fromJson(Map<String, dynamic> json) => FileEntry(
        name: '${json['name'] ?? ''}',
        size: (json['size'] as num?)?.toInt() ?? 0,
      );
}
