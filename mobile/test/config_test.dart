import 'package:edith/src/config.dart';
import 'package:edith/src/models.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('PairingInfo.parse', () {
    test('reads a complete edith:// payload', () {
      final info = PairingInfo.parse(
        'edith://pair?host=192.168.1.20&port=8001&tls=1'
        '&fp=aa:bb:cc:dd&code=abcd2345',
      );
      expect(info, isNotNull);
      expect(info!.host, '192.168.1.20');
      expect(info.port, 8001);
      expect(info.tls, isTrue);
      expect(info.fingerprint, 'AA:BB:CC:DD');
      expect(info.code, 'ABCD2345');
    });

    test('round-trips through toUri', () {
      final original = PairingInfo(
        host: '10.0.0.5',
        port: 8000,
        tls: false,
        fingerprint: '',
        code: 'XYZ12345',
      );
      final parsed = PairingInfo.parse(original.toUri());
      expect(parsed?.host, original.host);
      expect(parsed?.port, original.port);
      expect(parsed?.tls, isFalse);
      expect(parsed?.code, original.code);
    });

    test('refuses an https payload with no fingerprint', () {
      expect(
        PairingInfo.parse('edith://pair?host=h&port=8001&tls=1&code=ABC'),
        isNull,
      );
    });

    test('refuses a bad port and other schemes', () {
      expect(PairingInfo.parse('edith://pair?host=h&port=99999&code=A'), isNull);
      expect(PairingInfo.parse('https://example.com/?host=h&port=1'), isNull);
      expect(PairingInfo.parse(''), isNull);
      expect(PairingInfo.parse('not a uri'), isNull);
    });

    test('refuses a missing code', () {
      expect(PairingInfo.parse('edith://pair?host=h&port=8001&tls=0'), isNull);
    });
  });

  test('fingerprints normalise punctuation and case', () {
    expect(normalizeFingerprint(' aa-bb cc:dd '), 'AA:BB:CC:DD');
    expect(normalizeFingerprint('abc'), '');
  });

  group('address hints', () {
    test('tailscale is 100.64/10', () {
      expect(looksLikeTailscale('100.64.0.1'), isTrue);
      expect(looksLikeTailscale('100.127.255.1'), isTrue);
      expect(looksLikeTailscale('100.128.0.1'), isFalse);
      expect(looksLikeTailscale('192.168.1.4'), isFalse);
      expect(looksLikeVpn('100.90.1.2'), isTrue);
    });

    test('ordinary home LAN is not reported as a VPN', () {
      expect(looksLikeVpn('192.168.1.20'), isFalse);
      expect(looksLikeVpn('10.1.2.3'), isTrue);
      expect(looksLikeVpn('172.20.0.2'), isTrue);
      expect(looksLikeVpn('172.32.0.2'), isFalse);
    });
  });

  group('permissions', () {
    test('rank in the same order as the server', () {
      expect(atLeast(Permission.fullControl, Permission.assistant), isTrue);
      expect(atLeast(Permission.assistant, Permission.fullControl), isFalse);
      expect(atLeast(Permission.readOnly, Permission.readOnly), isTrue);
    });

    test('unknown wire values fall back to assistant', () {
      expect(permissionFrom('root'), Permission.assistant);
      expect(permissionToWire(Permission.fullControl), 'full_control');
    });
  });
}
