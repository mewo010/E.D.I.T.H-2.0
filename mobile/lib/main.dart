import 'package:material_ui/material_ui.dart';

import 'src/api.dart';
import 'src/controller.dart';
import 'src/mock_api.dart';
import 'src/notifications.dart';
import 'src/screens/activity_screen.dart';
import 'src/screens/chat_screen.dart';
import 'src/screens/files_screen.dart';
import 'src/screens/lock_screen.dart';
import 'src/screens/more_screen.dart';
import 'src/screens/pairing_screen.dart';
import 'src/screens/screen_screen.dart';
import 'src/store.dart';

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  runApp(const EdithApp());
}

class EdithApp extends StatelessWidget {
  const EdithApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'E.D.I.T.H',
      debugShowCheckedModeBanner: false,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF4FC3F7),
          brightness: Brightness.dark,
        ),
        useMaterial3: true,
      ),
      home: const AppRoot(),
    );
  }
}

class AppRoot extends StatefulWidget {
  const AppRoot({super.key});

  @override
  State<AppRoot> createState() => _AppRootState();
}

class _AppRootState extends State<AppRoot> {
  final _store = SessionStore(SecureKeyValueStore());
  final _notifier = Notifier();
  Session? _session;
  bool _demo = false;
  bool _loading = true;

  @override
  void initState() {
    super.initState();
    _notifier.init();
    _store.load().then((session) {
      if (!mounted) return;
      setState(() {
        _session = session;
        _loading = false;
      });
    });
  }

  Future<void> _onPaired(Session session) async {
    final demo = identical(session, mockSession);
    if (!demo) {
      await _store.save(session);
    }
    if (!mounted) return;
    setState(() {
      _session = session;
      _demo = demo;
    });
  }

  Future<void> _unpair() async {
    await _store.clear();
    if (!mounted) return;
    setState(() {
      _session = null;
      _demo = false;
    });
  }

  @override
  Widget build(BuildContext context) {
    if (_loading) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }
    final session = _session;
    if (session == null) {
      return PairingScreen(onPaired: _onPaired);
    }
    return LockScreen(
      store: _store,
      child: HomeShell(
        key: ValueKey('${session.endpoint}${session.token}'),
        session: session,
        demo: _demo,
        store: _store,
        notifier: _notifier,
        onUnpair: _unpair,
      ),
    );
  }
}

class HomeShell extends StatefulWidget {
  const HomeShell({
    super.key,
    required this.session,
    required this.demo,
    required this.store,
    required this.notifier,
    required this.onUnpair,
  });

  final Session session;
  final bool demo;
  final SessionStore store;
  final Notifier notifier;
  final VoidCallback onUnpair;

  @override
  State<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends State<HomeShell> {
  late final EdithController _controller;
  int _tab = 0;

  @override
  void initState() {
    super.initState();
    final api = widget.demo ? MockEdithApi(autoEvents: true) : HttpEdithApi(widget.session);
    _controller = EdithController(
      api: api,
      session: widget.session,
      notifier: widget.notifier,
    );
    widget.store.notificationsEnabled.then((value) {
      if (mounted) _controller.setNotifications(value);
    });
    _controller.start();
  }

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  static const _titles = ['Chat', 'Activity', 'Files', 'Screen', 'Settings'];

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Row(
          children: [
            const Icon(Icons.hexagon_outlined),
            const SizedBox(width: 8),
            Text(_titles[_tab]),
            if (widget.demo) ...[
              const SizedBox(width: 8),
              const Chip(label: Text('DEMO'), visualDensity: VisualDensity.compact),
            ],
          ],
        ),
      ),
      body: IndexedStack(
        index: _tab,
        children: [
          ChatScreen(controller: _controller),
          ActivityScreen(controller: _controller),
          FilesScreen(controller: _controller),
          ScreenScreen(controller: _controller),
          MoreScreen(
            controller: _controller,
            store: widget.store,
            onUnpair: widget.onUnpair,
          ),
        ],
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _tab,
        onDestinationSelected: (index) => setState(() => _tab = index),
        destinations: const [
          NavigationDestination(icon: Icon(Icons.chat_bubble_outline), label: 'Chat'),
          NavigationDestination(icon: Icon(Icons.checklist), label: 'Activity'),
          NavigationDestination(icon: Icon(Icons.folder_outlined), label: 'Files'),
          NavigationDestination(icon: Icon(Icons.desktop_windows_outlined), label: 'Screen'),
          NavigationDestination(icon: Icon(Icons.tune), label: 'Settings'),
        ],
      ),
    );
  }
}
