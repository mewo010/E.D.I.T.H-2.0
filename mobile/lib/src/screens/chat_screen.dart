import 'dart:async';
import 'dart:typed_data';

import 'package:material_ui/material_ui.dart';

import '../controller.dart';
import '../models.dart';
import '../ptt.dart';

class ChatScreen extends StatefulWidget {
  const ChatScreen({super.key, required this.controller});

  final EdithController controller;

  @override
  State<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends State<ChatScreen> {
  final _text = TextEditingController();
  final _scroll = ScrollController();
  late final PttController _ptt;
  StreamSubscription<Uint8List>? _audioSub;
  String _lastStatus = 'idle';
  bool _talking = false;

  @override
  void initState() {
    super.initState();
    _ptt = PttController();
    _audioSub = widget.controller.audio.listen(_ptt.collect);
    widget.controller.addListener(_onController);
  }

  void _onController() {
    final status = widget.controller.status;
    if (_lastStatus == 'speaking' &&
        (status == 'listening' || status == 'idle')) {
      unawaited(_ptt.playReply());
    }
    _lastStatus = status;
    if (_scroll.hasClients) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (_scroll.hasClients) {
          _scroll.animateTo(
            _scroll.position.maxScrollExtent,
            duration: const Duration(milliseconds: 200),
            curve: Curves.easeOut,
          );
        }
      });
    }
  }

  Future<void> _send() async {
    final text = _text.text;
    _text.clear();
    await widget.controller.send(text);
  }

  Future<void> _startTalking() async {
    try {
      await widget.controller.api.startPushToTalk();
      await _ptt.start(widget.controller.api.sendAudio);
      if (mounted) setState(() => _talking = true);
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context)
          .showSnackBar(SnackBar(content: Text('$e')));
    }
  }

  Future<void> _stopTalking() async {
    await _ptt.stop();
    if (mounted) setState(() => _talking = false);
  }

  @override
  void dispose() {
    widget.controller.removeListener(_onController);
    _audioSub?.cancel();
    _ptt.dispose();
    _text.dispose();
    _scroll.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AnimatedBuilder(
      animation: widget.controller,
      builder: (context, _) {
        final controller = widget.controller;
        final messages = controller.messages;
        return Column(
          children: [
            _StatusBar(status: controller.status, busy: controller.busy),
            if (controller.error != null)
              MaterialBanner(
                content: Text(controller.error!),
                actions: [
                  TextButton(
                    onPressed: () {
                      controller.error = null;
                      controller.refreshActivity();
                    },
                    child: const Text('Retry'),
                  ),
                ],
              ),
            Expanded(
              child: messages.isEmpty
                  ? const Center(
                      child: Text('Say something, or hold the microphone.'),
                    )
                  : ListView.builder(
                      controller: _scroll,
                      padding: const EdgeInsets.all(16),
                      itemCount: messages.length,
                      itemBuilder: (context, index) =>
                          _Bubble(message: messages[index]),
                    ),
            ),
            SafeArea(
              top: false,
              child: Padding(
                padding: const EdgeInsets.fromLTRB(12, 4, 12, 12),
                child: Row(
                  children: [
                    GestureDetector(
                      onLongPressStart: (_) => _startTalking(),
                      onLongPressEnd: (_) => _stopTalking(),
                      child: CircleAvatar(
                        radius: 26,
                        backgroundColor: _talking
                            ? Theme.of(context).colorScheme.error
                            : Theme.of(context).colorScheme.primaryContainer,
                        child: Icon(_talking ? Icons.stop : Icons.mic),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: TextField(
                        controller: _text,
                        textInputAction: TextInputAction.send,
                        onSubmitted: (_) => _send(),
                        decoration: const InputDecoration(
                          hintText: 'Message E.D.I.T.H',
                          border: OutlineInputBorder(),
                          isDense: true,
                        ),
                      ),
                    ),
                    IconButton(
                      onPressed: _send,
                      icon: const Icon(Icons.send),
                    ),
                  ],
                ),
              ),
            ),
          ],
        );
      },
    );
  }
}

class _StatusBar extends StatelessWidget {
  const _StatusBar({required this.status, required this.busy});

  final String status;
  final bool busy;

  @override
  Widget build(BuildContext context) {
    final speaking = status == 'speaking';
    final thinking = status == 'thinking';
    final listening = status == 'listening';
    final label = busy
        ? 'working'
        : speaking
            ? 'speaking'
            : thinking
                ? 'thinking'
                : listening
                    ? 'listening'
                    : 'idle';
    final color = speaking
        ? Colors.green
        : thinking
            ? Colors.amber
            : listening
                ? Colors.blue
                : Colors.grey;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
      color: Theme.of(context).colorScheme.surfaceContainerHighest,
      child: Row(
        children: [
          Icon(Icons.circle, size: 10, color: color),
          const SizedBox(width: 8),
          Text('E.D.I.T.H · $label'),
        ],
      ),
    );
  }
}

class _Bubble extends StatelessWidget {
  const _Bubble({required this.message});

  final ChatMessage message;

  @override
  Widget build(BuildContext context) {
    final user = message.fromUser;
    final scheme = Theme.of(context).colorScheme;
    return Align(
      alignment: user ? Alignment.centerRight : Alignment.centerLeft,
      child: Container(
        constraints: const BoxConstraints(maxWidth: 520),
        margin: const EdgeInsets.symmetric(vertical: 4),
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        decoration: BoxDecoration(
          color: user ? scheme.primaryContainer : scheme.surfaceContainerHigh,
          borderRadius: BorderRadius.circular(14),
        ),
        child: Text(message.text),
      ),
    );
  }
}
