/// Token and setting storage. Everything secret goes to the platform keystore
/// through flutter_secure_storage; tests use the in-memory implementation.
library;

import 'dart:convert';
import 'dart:math';

import 'package:crypto/crypto.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

import 'models.dart';

abstract class KeyValueStore {
  Future<String?> read(String key);
  Future<void> write(String key, String value);
  Future<void> delete(String key);
}

class SecureKeyValueStore implements KeyValueStore {
  SecureKeyValueStore([FlutterSecureStorage? storage])
      : _storage = storage ?? const FlutterSecureStorage();

  final FlutterSecureStorage _storage;

  @override
  Future<String?> read(String key) => _storage.read(key: key);

  @override
  Future<void> write(String key, String value) =>
      _storage.write(key: key, value: value);

  @override
  Future<void> delete(String key) => _storage.delete(key: key);
}

class MemoryKeyValueStore implements KeyValueStore {
  final Map<String, String> values = {};

  @override
  Future<String?> read(String key) async => values[key];

  @override
  Future<void> write(String key, String value) async => values[key] = value;

  @override
  Future<void> delete(String key) async => values.remove(key);
}

class Session {
  const Session({
    required this.endpoint,
    required this.token,
    required this.permission,
    required this.deviceName,
  });

  final ServerEndpoint endpoint;
  final String token;
  final Permission permission;
  final String deviceName;

  Map<String, dynamic> toJson() => {
        'host': endpoint.host,
        'port': endpoint.port,
        'tls': endpoint.tls,
        'fp': endpoint.fingerprint,
        'token': token,
        'permission': permissionToWire(permission),
        'name': deviceName,
      };

  static Session? fromJson(Map<String, dynamic> json) {
    final host = '${json['host'] ?? ''}';
    final port = (json['port'] as num?)?.toInt() ?? 0;
    final token = '${json['token'] ?? ''}';
    if (host.isEmpty || port < 1 || token.isEmpty) return null;
    return Session(
      endpoint: ServerEndpoint(
        host: host,
        port: port,
        tls: json['tls'] == true,
        fingerprint: '${json['fp'] ?? ''}',
      ),
      token: token,
      permission: permissionFrom('${json['permission'] ?? 'assistant'}'),
      deviceName: '${json['name'] ?? 'Phone'}',
    );
  }
}

class SessionStore {
  SessionStore(this._store);

  final KeyValueStore _store;
  static const _sessionKey = 'edith.session';
  static const _pinKey = 'edith.pin';
  static const _saltKey = 'edith.pin.salt';
  static const _lockKey = 'edith.lock';
  static const _notifyKey = 'edith.notify';

  Future<Session?> load() async {
    final raw = await _store.read(_sessionKey);
    if (raw == null || raw.isEmpty) return null;
    try {
      return Session.fromJson(jsonDecode(raw) as Map<String, dynamic>);
    } catch (_) {
      await _store.delete(_sessionKey);
      return null;
    }
  }

  Future<void> save(Session session) =>
      _store.write(_sessionKey, jsonEncode(session.toJson()));

  Future<void> clear() => _store.delete(_sessionKey);

  Future<bool> get lockEnabled async => (await _store.read(_lockKey)) == '1';

  Future<void> setLockEnabled(bool value) =>
      _store.write(_lockKey, value ? '1' : '0');

  Future<bool> get notificationsEnabled async =>
      (await _store.read(_notifyKey)) != '0';

  Future<void> setNotificationsEnabled(bool value) =>
      _store.write(_notifyKey, value ? '1' : '0');

  Future<void> setPin(String pin) async {
    final salt = _randomSalt();
    await _store.write(_saltKey, salt);
    await _store.write(_pinKey, hashPin(pin, salt));
  }

  Future<bool> hasPin() async => (await _store.read(_pinKey)) != null;

  Future<bool> checkPin(String pin) async {
    final salt = await _store.read(_saltKey);
    final stored = await _store.read(_pinKey);
    if (salt == null || stored == null) return false;
    return hashPin(pin, salt) == stored;
  }

  Future<void> clearPin() async {
    await _store.delete(_pinKey);
    await _store.delete(_saltKey);
  }
}

String _randomSalt() {
  final random = Random.secure();
  final bytes = List<int>.generate(16, (_) => random.nextInt(256));
  return base64UrlEncode(bytes);
}

/// Salted SHA-256, iterated. Not a password KDF, but the PIN never leaves the
/// keystore and the input is short and rate-limited by the lock screen; document
/// that this is device-deterrent, not server-grade authentication.
String hashPin(String pin, String salt) {
  var digest = sha256.convert(utf8.encode('$salt:$pin'));
  for (var i = 0; i < 1000; i++) {
    digest = sha256.convert([...digest.bytes, ...utf8.encode(salt)]);
  }
  return digest.toString();
}
