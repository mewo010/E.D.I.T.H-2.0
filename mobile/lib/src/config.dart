/// Pairing payload parsing and validation.
///
/// The QR carries:
///   edith://pair?host=..&port=..&tls=0|1&fp=..&code=..
///
/// Parsing is pure so the cases that matter — a truncated QR, a port of 99999,
/// a fingerprint with spaces — are unit-tested without a camera.
library;

import 'models.dart';

class PairingInfo {
  const PairingInfo({
    required this.host,
    required this.port,
    required this.tls,
    required this.fingerprint,
    required this.code,
  });

  final String host;
  final int port;
  final bool tls;
  final String fingerprint;
  final String code;

  ServerEndpoint get endpoint =>
      ServerEndpoint(host: host, port: port, tls: tls, fingerprint: fingerprint);

  String toUri() {
    final query = Uri(queryParameters: {
      'host': host,
      'port': '$port',
      'tls': tls ? '1' : '0',
      'fp': fingerprint,
      'code': code,
    }).query;
    return 'edith://pair?$query';
  }

  /// Returns null for anything that is not a complete, valid pairing payload.
  static PairingInfo? parse(String raw) {
    final text = raw.trim();
    if (text.isEmpty) return null;
    final uri = Uri.tryParse(text);
    if (uri == null || uri.scheme.toLowerCase() != 'edith') return null;
    if (uri.host.toLowerCase() != 'pair') return null;

    final params = uri.queryParameters;
    final host = (params['host'] ?? '').trim();
    if (host.isEmpty) return null;

    final port = int.tryParse((params['port'] ?? '').trim());
    if (port == null || port < 1 || port > 65535) return null;

    final code = (params['code'] ?? '').trim().toUpperCase();
    if (code.isEmpty) return null;

    final tls = params['tls'] != '0';
    final fingerprint = normalizeFingerprint(params['fp'] ?? '');
    if (tls && fingerprint.isEmpty) return null; // never pin nothing and call it pinned

    return PairingInfo(
      host: host,
      port: port,
      tls: tls,
      fingerprint: fingerprint,
      code: code,
    );
  }
}

/// `aa:bb:cc` / `AA-BB-CC` / ` aa bb cc ` all become `AA:BB:CC`.
String normalizeFingerprint(String raw) {
  final clean = raw.replaceAll(RegExp(r'[^0-9a-fA-F]'), '').toUpperCase();
  if (clean.isEmpty || clean.length.isOdd) return '';
  final pairs = <String>[];
  for (var i = 0; i < clean.length; i += 2) {
    pairs.add(clean.substring(i, i + 2));
  }
  return pairs.join(':');
}

/// Is this address in Tailscale's CGNAT range (100.64.0.0/10)?
bool looksLikeTailscale(String host) {
  final parts = host.split('.');
  if (parts.length != 4) return false;
  final first = int.tryParse(parts[0]);
  final second = int.tryParse(parts[1]);
  if (first != 100 || second == null) return false;
  return second >= 64 && second <= 127;
}

/// WireGuard is a point-to-point interface with no fixed range; this recognises
/// the private ranges people most often configure it with, so the guide can say
/// "this looks like a VPN address" instead of guessing.
bool looksLikeVpn(String host) {
  if (looksLikeTailscale(host)) return true;
  if (host.endsWith('.ts.net')) return true;
  final parts = host.split('.');
  if (parts.length != 4) return false;
  final a = int.tryParse(parts[0]);
  final b = int.tryParse(parts[1]);
  if (a == null || b == null) return false;
  if (a == 10) return true;
  if (a == 192 && b == 168) return false; // ordinary home LAN
  if (a == 172 && b >= 16 && b <= 31) return true;
  return false;
}
