import 'package:material_ui/material_ui.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../api.dart';
import '../config.dart';
import '../mock_api.dart';
import '../store.dart';

class PairingScreen extends StatefulWidget {
  const PairingScreen({super.key, required this.onPaired});

  final ValueChanged<Session> onPaired;

  @override
  State<PairingScreen> createState() => _PairingScreenState();
}

class _PairingScreenState extends State<PairingScreen> {
  final _host = TextEditingController();
  final _port = TextEditingController(text: '8001');
  final _fingerprint = TextEditingController();
  final _code = TextEditingController();
  bool _scanning = false;
  bool _https = true;
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _host.dispose();
    _port.dispose();
    _fingerprint.dispose();
    _code.dispose();
    super.dispose();
  }

  Future<void> _pair(PairingInfo info) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final session = await pairWithPc(info, _defaultName());
      if (!mounted) return;
      widget.onPaired(session);
    } on EdithApiException catch (e) {
      setState(() => _error = e.message);
    } catch (e) {
      setState(() => _error = 'Pairing failed: $e');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _defaultName() {
    final platform = Theme.of(context).platform;
    return platform == TargetPlatform.android ? 'Android phone' : 'Phone';
  }

  void _onScanned(BarcodeCapture capture) {
    if (_busy) return;
    for (final barcode in capture.barcodes) {
      final raw = barcode.rawValue;
      if (raw == null) continue;
      final info = PairingInfo.parse(raw);
      if (info == null) continue;
      setState(() => _scanning = false);
      _pair(info);
      return;
    }
  }

  Future<void> _pairManual() async {
    final port = int.tryParse(_port.text.trim());
    if (_host.text.trim().isEmpty || port == null) {
      setState(() => _error = 'Enter the PC address and port.');
      return;
    }
    if (_https && port == 8000) {
      setState(() => _error =
          'Port 8000 is only the browser redirect. The app uses the port '
          'shown on the PC (normally 8001).');
      return;
    }
    final fingerprint = normalizeFingerprint(_fingerprint.text);
    if (_https && fingerprint.isEmpty) {
      setState(() => _error = 'HTTPS needs the fingerprint shown under the QR code on the PC.');
      return;
    }
    await _pair(PairingInfo(
      host: _host.text.trim(),
      port: port,
      tls: _https,
      fingerprint: fingerprint,
      code: _code.text.trim().toUpperCase(),
    ));
  }

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text('Pair with E.D.I.T.H')),
      body: ListView(
        padding: const EdgeInsets.all(20),
        children: [
          Text('Scan the QR on the PC', style: theme.textTheme.titleLarge),
          const SizedBox(height: 8),
          Text(
            'SETUP → REMOTE CONTROL → SHOW QR. The certificate fingerprint in '
            'that code is pinned, so there is no browser warning to accept.',
            style: theme.textTheme.bodySmall,
          ),
          const SizedBox(height: 16),
          AspectRatio(
            aspectRatio: 1,
            child: _scanning
                ? ClipRRect(
                    borderRadius: BorderRadius.circular(16),
                    child: MobileScanner(onDetect: _onScanned),
                  )
                : Center(
                    child: OutlinedButton.icon(
                      onPressed: () => setState(() => _scanning = true),
                      icon: const Icon(Icons.qr_code_scanner),
                      label: const Text('Open camera'),
                    ),
                  ),
          ),
          const SizedBox(height: 24),
          Text('Or type the details', style: theme.textTheme.titleMedium),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                flex: 3,
                child: TextField(
                  controller: _host,
                  decoration: const InputDecoration(
                    labelText: 'Host',
                    hintText: '192.168.1.20',
                  ),
                ),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: TextField(
                  controller: _port,
                  keyboardType: TextInputType.number,
                  decoration: const InputDecoration(labelText: 'Port'),
                ),
              ),
            ],
          ),
          const SizedBox(height: 12),
          TextField(
            controller: _code,
            textCapitalization: TextCapitalization.characters,
            decoration: const InputDecoration(labelText: 'Pairing code'),
          ),
          const SizedBox(height: 12),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: _https,
            onChanged: (value) => setState(() => _https = value),
            title: const Text('HTTPS (recommended)'),
            subtitle: const Text('Requires the pinned fingerprint'),
          ),
          if (_https)
            TextField(
              controller: _fingerprint,
              decoration: const InputDecoration(
                labelText: 'Certificate fingerprint',
                hintText: 'AA:BB:CC:…',
              ),
            ),
          if (_error != null) ...[
            const SizedBox(height: 12),
            Text(_error!, style: TextStyle(color: theme.colorScheme.error)),
          ],
          const SizedBox(height: 16),
          FilledButton(
            onPressed: _busy ? null : _pairManual,
            child: _busy
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(strokeWidth: 2),
                  )
                : const Text('Pair'),
          ),
          const SizedBox(height: 8),
          TextButton(
            onPressed: _busy
                ? null
                : () => widget.onPaired(mockSession),
            child: const Text('Continue in demo mode (no PC)'),
          ),
        ],
      ),
    );
  }
}
