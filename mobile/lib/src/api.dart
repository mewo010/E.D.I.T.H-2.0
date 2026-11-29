/// The real client for `/api/v1`.
///
/// Only `dart:io` is used for TLS so the self-signed certificate can be pinned:
/// the handshake is refused unless the SHA-256 of the presented DER equals the
/// fingerprint from the QR. There is no "proceed anyway" path.
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:crypto/crypto.dart';
import 'package:http/http.dart' as http;
import 'package:http/io_client.dart';

import 'config.dart';
import 'events.dart';
import 'models.dart';
import 'store.dart';

class EdithApiException implements Exception {
  EdithApiException(this.status, this.message);
  final int status;
  final String message;

  @override
  String toString() => message;
}

abstract class EdithApi {
  Stream<EdithEvent> get events;
  Future<void> connect();
  Future<void> dispose();
  Future<void> sendText(String text);
  Future<List<DeviceInfo>> devices();
  Future<void> setPermission(String deviceId, Permission permission);
  Future<void> revoke(String deviceId);
  Future<void> revokeAll();
  Future<List<TaskItem>> tasks();
  Future<List<RoutineItem>> routines();
  Future<List<RoutineItem>> reminders();
  Future<Uint8List> screen();
  Future<String> action(String name, [Map<String, dynamic> args]);
  Future<void> confirm(String id, {required bool approve});
  Future<List<FileEntry>> files();
  Future<void> upload(String name, Uint8List bytes);
  Future<Uint8List> download(String name);
  Future<void> startPushToTalk();
  void sendAudio(Uint8List pcm);
}

/// Raw HTTP pairing, before a token exists.
Future<Session> pairWithPc(PairingInfo info, String deviceName) async {
  final endpoint = info.endpoint;
  final client = _pinnedClient(endpoint);
  try {
    final response = await client.post(
      endpoint.api('/pair'),
      headers: {'Content-Type': 'application/json'},
      body: jsonEncode({'code': info.code, 'name': deviceName}),
    );
    if (response.statusCode != 200) {
      throw EdithApiException(
        response.statusCode,
        response.statusCode == 401
            ? 'That pairing code is wrong or has expired. Show a new one on the PC.'
            : 'The PC refused pairing (${response.statusCode}).',
      );
    }
    final body = jsonDecode(response.body) as Map<String, dynamic>;
    final device = (body['device'] as Map?)?.cast<String, dynamic>() ?? {};
    return Session(
      endpoint: endpoint,
      token: '${body['token'] ?? ''}',
      permission: permissionFrom('${device['permission'] ?? 'assistant'}'),
      deviceName: deviceName,
    );
  } on SocketException {
    throw EdithApiException(
      0,
      'Cannot reach ${endpoint.host}:${endpoint.port}. Check that the phone is '
      'on the same Wi-Fi (not mobile data or a VPN) and that Windows Firewall '
      'allows ports 8000 and 8001 on the PC.',
    );
  } on TlsException {
    throw EdithApiException(
      0,
      'Reached ${endpoint.host}:${endpoint.port}, but the secure connection '
      'failed. The app port is usually 8001 (8000 is only the browser '
      'redirect), and the fingerprint must match the one on the PC screen.',
    );
  } finally {
    client.close();
  }
}

http.Client _pinnedClient(ServerEndpoint endpoint) {
  final socket = HttpClient()..connectionTimeout = const Duration(seconds: 8);
  if (endpoint.tls) {
    final expected = endpoint.fingerprint.toUpperCase();
    socket.badCertificateCallback = (cert, host, port) {
      if (expected.isEmpty) return false; // unpinned HTTPS is refused
      final actual = _fingerprint(cert.der);
      return actual == expected;
    };
  }
  return IOClient(socket);
}

String _fingerprint(List<int> der) {
  final digest = sha256.convert(der).bytes;
  return digest
      .map((byte) => byte.toRadixString(16).padLeft(2, '0').toUpperCase())
      .join(':');
}

class HttpEdithApi implements EdithApi {
  HttpEdithApi(this.session) : _client = _pinnedClient(session.endpoint);

  final Session session;
  final http.Client _client;
  final _events = StreamController<EdithEvent>.broadcast();
  WebSocket? _socket;
  WebSocket? _audio;
  bool _closed = false;
  Timer? _retry;

  @override
  Stream<EdithEvent> get events => _events.stream;

  @override
  Future<void> connect() async {
    _closed = false;
    await _openSocket();
  }

  Future<void> _openSocket() async {
    if (_closed) return;
    try {
      _socket = await WebSocket.connect(
        session.endpoint.socket('/events', session.token).toString(),
        customClient: _wsClient(session.endpoint),
      );
      _socket!.listen(
        (data) {
          if (data is! String) return;
          try {
            final json = jsonDecode(data) as Map<String, dynamic>;
            final event = eventFromJson(json);
            if (event != null) _events.add(event);
          } catch (_) {
            // A malformed frame must not kill the stream.
          }
        },
        onDone: _scheduleRetry,
        onError: (_) => _scheduleRetry(),
        cancelOnError: true,
      );
    } on Exception {
      _scheduleRetry();
    }
  }

  void _scheduleRetry() {
    if (_closed) return;
    _retry?.cancel();
    _retry = Timer(const Duration(seconds: 4), _openSocket);
  }

  HttpClient _wsClient(ServerEndpoint endpoint) {
    final socket = HttpClient()..connectionTimeout = const Duration(seconds: 8);
    if (endpoint.tls) {
      final expected = endpoint.fingerprint.toUpperCase();
      socket.badCertificateCallback =
          (cert, host, port) => _fingerprint(cert.der) == expected;
    }
    return socket;
  }

  Future<http.Response> _send(String method, String path,
      {Object? body, Map<String, String>? headers}) async {
    final uri = session.endpoint.api(path);
    final allHeaders = {
      'Authorization': 'Bearer ${session.token}',
      'Accept': 'application/json',
      if (body != null) 'Content-Type': 'application/json',
      ...?headers,
    };
    try {
      late http.Response response;
      switch (method) {
        case 'GET':
          response = await _client.get(uri, headers: allHeaders);
        case 'POST':
          response = await _client.post(uri,
              headers: allHeaders, body: body == null ? null : jsonEncode(body));
        case 'PATCH':
          response = await _client.patch(uri,
              headers: allHeaders, body: body == null ? null : jsonEncode(body));
        case 'DELETE':
          response = await _client.delete(uri, headers: allHeaders);
        default:
          throw EdithApiException(0, 'Unsupported method $method');
      }
      if (response.statusCode == 401) {
        throw EdithApiException(401, 'This phone was disconnected from the PC.');
      }
      if (response.statusCode == 403) {
        throw EdithApiException(403, 'Your device permission does not allow that.');
      }
      if (response.statusCode >= 400) {
        throw EdithApiException(response.statusCode, 'The PC returned ${response.statusCode}.');
      }
      return response;
    } on SocketException {
      throw EdithApiException(0, 'Lost the connection to the PC.');
    }
  }

  Map<String, dynamic> _json(http.Response response) =>
      jsonDecode(response.body) as Map<String, dynamic>;

  @override
  Future<void> sendText(String text) async {
    await _send('POST', '/chat', body: {'text': text});
  }

  @override
  Future<List<DeviceInfo>> devices() async {
    final body = _json(await _send('GET', '/devices'));
    return ((body['devices'] as List?) ?? [])
        .map((row) => DeviceInfo.fromJson((row as Map).cast<String, dynamic>()))
        .toList();
  }

  @override
  Future<void> setPermission(String deviceId, Permission permission) async {
    await _send('PATCH', '/devices/$deviceId',
        body: {'permission': permissionToWire(permission)});
  }

  @override
  Future<void> revoke(String deviceId) async {
    await _send('DELETE', '/devices/$deviceId');
  }

  @override
  Future<void> revokeAll() async {
    await _send('POST', '/devices/revoke-all');
  }

  @override
  Future<List<TaskItem>> tasks() async {
    final body = _json(await _send('GET', '/tasks'));
    return ((body['tasks'] as List?) ?? [])
        .map((row) => TaskItem.fromJson((row as Map).cast<String, dynamic>()))
        .toList();
  }

  @override
  Future<List<RoutineItem>> routines() async {
    final body = _json(await _send('GET', '/routines'));
    return ((body['routines'] as List?) ?? [])
        .map((row) => RoutineItem.fromJson((row as Map).cast<String, dynamic>()))
        .toList();
  }

  @override
  Future<List<RoutineItem>> reminders() async {
    final body = _json(await _send('GET', '/reminders'));
    return ((body['reminders'] as List?) ?? [])
        .map((row) => RoutineItem.fromJson((row as Map).cast<String, dynamic>()))
        .toList();
  }

  @override
  Future<Uint8List> screen() async {
    final response = await _send('GET', '/screen.jpg');
    return response.bodyBytes;
  }

  @override
  Future<String> action(String name, [Map<String, dynamic> args = const {}]) async {
    final body = _json(await _send('POST', '/actions/$name', body: args));
    return '${body['result'] ?? 'done'}';
  }

  @override
  Future<void> confirm(String id, {required bool approve}) async {
    await _send('POST', '/confirm/$id', body: {'approve': approve});
  }

  @override
  Future<List<FileEntry>> files() async {
    final body = _json(await _send('GET', '/files'));
    return ((body['files'] as List?) ?? [])
        .map((row) => FileEntry.fromJson((row as Map).cast<String, dynamic>()))
        .toList();
  }

  @override
  Future<void> upload(String name, Uint8List bytes) async {
    final request = http.MultipartRequest(
      'POST',
      session.endpoint.api('/files'),
    )
      ..headers['Authorization'] = 'Bearer ${session.token}'
      ..files.add(http.MultipartFile.fromBytes('file', bytes, filename: name));
    final streamed = await _client.send(request);
    if (streamed.statusCode >= 400) {
      throw EdithApiException(streamed.statusCode, 'Upload refused.');
    }
  }

  @override
  Future<Uint8List> download(String name) async {
    final uri = session.endpoint.api('/files/${Uri.encodeComponent(name)}')
        .replace(queryParameters: {'token': session.token});
    final response = await _client.get(uri);
    if (response.statusCode >= 400) {
      throw EdithApiException(response.statusCode, 'Download refused.');
    }
    return response.bodyBytes;
  }

  @override
  void sendAudio(Uint8List pcm) {
    final socket = _audio;
    if (socket != null && socket.readyState == WebSocket.open) {
      socket.add(pcm);
    }
  }

  @override
  Future<void> startPushToTalk() async {
    _audio ??= await WebSocket.connect(
      session.endpoint.socket('/audio', session.token).toString(),
      customClient: _wsClient(session.endpoint),
    );
  }

  @override
  Future<void> dispose() async {
    _closed = true;
    _retry?.cancel();
    await _socket?.close();
    await _audio?.close();
    await _events.close();
    _client.close();
  }
}
