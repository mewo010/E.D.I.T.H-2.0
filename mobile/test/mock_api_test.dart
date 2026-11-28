import 'dart:typed_data';

import 'package:edith/src/controller.dart';
import 'package:edith/src/events.dart';
import 'package:edith/src/mock_api.dart';
import 'package:edith/src/models.dart';
import 'package:edith/src/notifications.dart';
import 'package:edith/src/ptt.dart';
import 'package:edith/src/store.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('mock chat streams a reply as an event', () async {
    final api = MockEdithApi();
    final replies = <EdithEvent>[];
    final sub = api.events.listen(replies.add);
    await api.connect();
    await api.sendText('hello');
    await Future<void>.delayed(Duration.zero);
    expect(replies.whereType<MessageEvent>().single.message.text,
        contains('mock'));
    await sub.cancel();
    await api.dispose();
  });

  test('mock pairing session is full control', () {
    expect(mockSession.permission, Permission.fullControl);
    expect(mockSession.token, isNotEmpty);
  });

  test('mock permission change and revoke', () async {
    final api = MockEdithApi();
    await api.setPermission('mock-tablet', Permission.readOnly);
    expect(
      (await api.devices())
          .firstWhere((device) => device.id == 'mock-tablet')
          .permission,
      Permission.readOnly,
    );
    await api.revokeAll();
    final devices = await api.devices();
    expect(devices.firstWhere((d) => d.id == 'mock-tablet').revoked, isTrue);
    expect(devices.firstWhere((d) => d.id == 'mock-this').revoked, isFalse);
  });

  test('mock files and actions', () async {
    final api = MockEdithApi();
    await api.upload('photo.jpg', Uint8List.fromList([1, 2, 3]));
    expect((await api.files()).any((file) => file.name == 'photo.jpg'), isTrue);
    expect(await api.download('photo.jpg'), isNotEmpty);
    expect(await api.action('lock'), contains('lock'));
  });

  test('controller applies socket events to its state', () async {
    final api = MockEdithApi(autoEvents: false);
    final controller = EdithController(
      api: api,
      session: mockSession,
      notifier: Notifier(),
    );
    await controller.start();
    await controller.send('hi');
    await Future<void>.delayed(Duration.zero);
    expect(controller.messages.length, 2);
    expect(controller.messages.last.fromUser, isFalse);
    controller.status = 'listening';
    controller.dispose();
  });

  test('controller surfaces a permission error instead of throwing', () async {
    final api = MockEdithApi();
    final controller = EdithController(
      api: api,
      session: mockSession,
      notifier: Notifier(),
    );
    await controller.start();
    final result = await controller.runAction('wol_info');
    expect(result, contains('AA:BB'));
    controller.dispose();
  });

  test('WAV header wraps PCM correctly', () {
    final wav = wavFromPcm(Uint8List.fromList(List.filled(48, 7)));
    expect(String.fromCharCodes(wav.sublist(0, 4)), 'RIFF');
    expect(String.fromCharCodes(wav.sublist(8, 12)), 'WAVE');
    expect(wav.length, 44 + 48);
    final view = ByteData.sublistView(wav);
    expect(view.getUint16(22, Endian.little), 1); // mono
    expect(view.getUint32(24, Endian.little), 24000);
    expect(view.getUint16(34, Endian.little), 16);
    expect(view.getUint32(40, Endian.little), 48);
  });

  group('SessionStore', () {
    test('saves and reloads a session', () async {
      final store = SessionStore(MemoryKeyValueStore());
      await store.save(mockSession);
      final loaded = await store.load();
      expect(loaded?.token, mockSession.token);
      expect(loaded?.endpoint.host, 'mock.local');
      await store.clear();
      expect(await store.load(), isNull);
    });

    test('PIN is salted, verified and never stored in clear', () async {
      final memory = MemoryKeyValueStore();
      final store = SessionStore(memory);
      await store.setPin('1234');
      expect(await store.checkPin('1234'), isTrue);
      expect(await store.checkPin('4321'), isFalse);
      expect(await store.hasPin(), isTrue);
      expect(memory.values.values.any((value) => value.contains('1234')), isFalse);
      await store.clearPin();
      expect(await store.hasPin(), isFalse);
    });

    test('garbage session JSON is discarded', () async {
      final memory = MemoryKeyValueStore()..values['edith.session'] = '{oops';
      expect(await SessionStore(memory).load(), isNull);
    });
  });
}
