import 'package:material_ui/material_ui.dart';

import '../config.dart';
import '../controller.dart';
import '../models.dart';
import '../store.dart';

class MoreScreen extends StatelessWidget {
  const MoreScreen({
    super.key,
    required this.controller,
    required this.store,
    required this.onUnpair,
  });

  final EdithController controller;
  final SessionStore store;
  final VoidCallback onUnpair;

  static const _actions = <(String, String, IconData)>[
    ('volume_up', 'Volume +', Icons.volume_up),
    ('volume_down', 'Volume −', Icons.volume_down),
    ('volume_mute', 'Mute', Icons.volume_off),
    ('media_play_pause', 'Play/pause', Icons.play_arrow),
    ('media_next', 'Next', Icons.skip_next),
    ('media_previous', 'Previous', Icons.skip_previous),
    ('wol_info', 'Wake info', Icons.power_settings_new),
    ('lock', 'Lock PC', Icons.lock),
  ];

  Future<void> _run(BuildContext context, String name) async {
    final result = await controller.runAction(name);
    if (!context.mounted) return;
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(result)));
  }

  Future<void> _openApp(BuildContext context) async {
    final text = TextEditingController();
    final name = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Open an app on the PC'),
        content: TextField(
          controller: text,
          autofocus: true,
          decoration: const InputDecoration(hintText: 'notepad'),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, text.text.trim()),
            child: const Text('Open'),
          ),
        ],
      ),
    );
    if (name == null || name.isEmpty || !context.mounted) return;
    final result = await controller.runAction('open_app', {'app': name});
    if (!context.mounted) return;
    ScaffoldMessenger.of(context)
        .showSnackBar(SnackBar(content: Text(result)));
  }

  Future<void> _setPin(BuildContext context) async {
    final pin = TextEditingController();
    final saved = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Set a PIN'),
        content: TextField(
          controller: pin,
          obscureText: true,
          keyboardType: TextInputType.number,
          maxLength: 8,
          decoration: const InputDecoration(labelText: '4–8 digits'),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(context, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(context, true),
            child: const Text('Save'),
          ),
        ],
      ),
    );
    if (saved != true) return;
    if (pin.text.length < 4 || int.tryParse(pin.text) == null) return;
    await store.setPin(pin.text);
    await store.setLockEnabled(true);
    if (!context.mounted) return;
    ScaffoldMessenger.of(context)
        .showSnackBar(const SnackBar(content: Text('PIN saved. Relock on next launch.')));
  }

  @override
  Widget build(BuildContext context) {
    final host = controller.session.endpoint.host;
    final vpn = looksLikeVpn(host);
    final tailscale = looksLikeTailscale(host);
    return AnimatedBuilder(
      animation: controller,
      builder: (context, _) {
        return ListView(
          padding: const EdgeInsets.all(16),
          children: [
            Text('Quick actions', style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                for (final (name, label, icon) in _actions)
                  ActionChip(
                    avatar: Icon(icon, size: 18),
                    label: Text(label),
                    onPressed: () => _run(context, name),
                  ),
                ActionChip(
                  avatar: const Icon(Icons.apps, size: 18),
                  label: const Text('Open app'),
                  onPressed: () => _openApp(context),
                ),
              ],
            ),
            const SizedBox(height: 24),
            Row(
              children: [
                Expanded(
                  child: Text('Paired devices',
                      style: Theme.of(context).textTheme.titleMedium),
                ),
                IconButton(
                  onPressed: controller.refreshDevices,
                  icon: const Icon(Icons.refresh),
                ),
              ],
            ),
            for (final device in controller.devices)
              ListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(device.name),
                subtitle: Text(device.revoked ? 'revoked' : permissionLabel(device.permission)),
                trailing: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    DropdownButton<Permission>(
                      value: device.permission,
                      onChanged: device.revoked
                          ? null
                          : (value) {
                              if (value != null) {
                                controller.setPermission(device, value);
                              }
                            },
                      items: [
                        for (final permission in Permission.values)
                          DropdownMenuItem(
                            value: permission,
                            child: Text(permissionLabel(permission)),
                          ),
                      ],
                    ),
                    IconButton(
                      icon: const Icon(Icons.link_off),
                      tooltip: 'Revoke',
                      onPressed: device.revoked
                          ? null
                          : () => controller.revoke(device),
                    ),
                  ],
                ),
              ),
            OutlinedButton.icon(
              onPressed: controller.revokeAll,
              icon: const Icon(Icons.block),
              label: const Text('Disconnect all devices'),
            ),
            const SizedBox(height: 24),
            Text('Remote access', style: Theme.of(context).textTheme.titleMedium),
            const SizedBox(height: 8),
            Card(
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      tailscale
                          ? 'Tailscale address detected ($host).'
                          : vpn
                              ? 'Private VPN address detected ($host).'
                              : 'This looks like a normal LAN address ($host).',
                      style: Theme.of(context).textTheme.bodyMedium,
                    ),
                    const SizedBox(height: 8),
                    const Text(
                      'Do not open a router port. Install Tailscale on the PC and '
                      'the phone, sign both into the same tailnet, then pair with '
                      'the PC\'s 100.x address. WireGuard works the same way: put '
                      'both devices on the tunnel and pair with the tunnel address. '
                      'The API has no public exposure either way.',
                    ),
                  ],
                ),
              ),
            ),
            const SizedBox(height: 24),
            Text('Security', style: Theme.of(context).textTheme.titleMedium),
            _LockSwitch(store: store),
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text('Set or change PIN'),
              trailing: const Icon(Icons.chevron_right),
              onTap: () => _setPin(context),
            ),
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text('Notifications'),
              subtitle: const Text('Finished tasks, reminders, confirmations'),
              value: controller.notificationsEnabled,
              onChanged: (value) async {
                await controller.setNotifications(value);
                await store.setNotificationsEnabled(value);
              },
            ),
            const Divider(),
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: const Text('Unpair this phone'),
              subtitle: const Text('Forgets the token and server on this device'),
              trailing: const Icon(Icons.logout),
              onTap: onUnpair,
            ),
            const SizedBox(height: 12),
            Text(
              'E.D.I.T.H mobile · connected to ${controller.session.endpoint}',
              style: Theme.of(context).textTheme.bodySmall,
            ),
          ],
        );
      },
    );
  }
}

class _LockSwitch extends StatefulWidget {
  const _LockSwitch({required this.store});

  final SessionStore store;

  @override
  State<_LockSwitch> createState() => _LockSwitchState();
}

class _LockSwitchState extends State<_LockSwitch> {
  bool? _value;

  @override
  void initState() {
    super.initState();
    widget.store.lockEnabled.then((value) {
      if (mounted) setState(() => _value = value);
    });
  }

  @override
  Widget build(BuildContext context) {
    return SwitchListTile(
      contentPadding: EdgeInsets.zero,
      title: const Text('App lock'),
      subtitle: const Text('Biometric unlock, PIN fallback'),
      value: _value ?? false,
      onChanged: _value == null
          ? null
          : (value) async {
              setState(() => _value = value);
              await widget.store.setLockEnabled(value);
            },
    );
  }
}
