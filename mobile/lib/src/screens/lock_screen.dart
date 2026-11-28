import 'package:material_ui/material_ui.dart';
import 'package:local_auth/local_auth.dart';

import '../store.dart';

/// Biometric unlock first, PIN as the fallback (and the only option on devices
/// without enrolled biometrics).
class LockScreen extends StatefulWidget {
  const LockScreen({
    super.key,
    required this.store,
    required this.child,
  });

  final SessionStore store;
  final Widget child;

  @override
  State<LockScreen> createState() => _LockScreenState();
}

class _LockScreenState extends State<LockScreen> {
  final _pin = TextEditingController();
  final _auth = LocalAuthentication();
  bool _unlocked = false;
  bool _checking = true;
  bool _biometrics = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _boot();
  }

  Future<void> _boot() async {
    final enabled = await widget.store.lockEnabled;
    if (!enabled) {
      setState(() {
        _unlocked = true;
        _checking = false;
      });
      return;
    }
    try {
      _biometrics = await _auth.canCheckBiometrics;
    } catch (_) {
      _biometrics = false;
    }
    setState(() => _checking = false);
    if (_biometrics) await _tryBiometrics();
  }

  Future<void> _tryBiometrics() async {
    try {
      final ok = await _auth.authenticate(
        localizedReason: 'Unlock E.D.I.T.H',
        biometricOnly: true,
        persistAcrossBackgrounding: true,
      );
      if (ok && mounted) setState(() => _unlocked = true);
    } catch (_) {
      // Fall through to PIN.
    }
  }

  Future<void> _submitPin() async {
    final ok = await widget.store.checkPin(_pin.text);
    if (!mounted) return;
    if (ok) {
      setState(() => _unlocked = true);
    } else {
      setState(() => _error = 'Wrong PIN');
      _pin.clear();
    }
  }

  @override
  void dispose() {
    _pin.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    if (_checking) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }
    if (_unlocked) return widget.child;
    return Scaffold(
      body: Center(
        child: ConstrainedBox(
          constraints: const BoxConstraints(maxWidth: 320),
          child: Padding(
            padding: const EdgeInsets.all(24),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Icon(Icons.lock_outline, size: 56),
                const SizedBox(height: 16),
                Text('E.D.I.T.H is locked',
                    style: Theme.of(context).textTheme.titleLarge),
                const SizedBox(height: 16),
                TextField(
                  controller: _pin,
                  obscureText: true,
                  keyboardType: TextInputType.number,
                  maxLength: 8,
                  onSubmitted: (_) => _submitPin(),
                  decoration: InputDecoration(
                    labelText: 'PIN',
                    errorText: _error,
                  ),
                ),
                FilledButton(onPressed: _submitPin, child: const Text('Unlock')),
                if (_biometrics)
                  TextButton(
                    onPressed: _tryBiometrics,
                    child: const Text('Use biometrics'),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
