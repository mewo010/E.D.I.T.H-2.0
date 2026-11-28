import 'dart:async';

import 'package:material_ui/material_ui.dart';

import '../controller.dart';

class ScreenScreen extends StatefulWidget {
  const ScreenScreen({super.key, required this.controller});

  final EdithController controller;

  @override
  State<ScreenScreen> createState() => _ScreenScreenState();
}

class _ScreenScreenState extends State<ScreenScreen> {
  Timer? _timer;
  bool _live = false;

  @override
  void initState() {
    super.initState();
    widget.controller.captureScreen();
  }

  void _toggleLive(bool value) {
    setState(() => _live = value);
    _timer?.cancel();
    if (value) {
      _timer = Timer.periodic(const Duration(seconds: 3), (_) {
        widget.controller.captureScreen();
      });
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: widget.controller,
      builder: (context, _) {
        final bytes = widget.controller.screenBytes;
        return Column(
          children: [
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 12),
              child: Row(
                children: [
                  const Expanded(child: Text('PC screen')),
                  Switch(
                    value: _live,
                    onChanged: _toggleLive,
                  ),
                  IconButton(
                    onPressed: widget.controller.busy
                        ? null
                        : widget.controller.captureScreen,
                    icon: const Icon(Icons.refresh),
                  ),
                ],
              ),
            ),
            Expanded(
              child: widget.controller.busy && bytes == null
                  ? const Center(child: CircularProgressIndicator())
                  : bytes == null
                      ? const Center(child: Text('No screenshot yet.'))
                      : InteractiveViewer(
                          maxScale: 6,
                          child: Center(
                            child: Image.memory(
                              bytes,
                              gaplessPlayback: true,
                              errorBuilder: (context, error, stack) =>
                                  const Center(
                                child: Text('That screenshot could not be shown.'),
                              ),
                            ),
                          ),
                        ),
            ),
          ],
        );
      },
    );
  }
}
