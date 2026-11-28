/// Push-to-talk: 16 kHz PCM16 up, 24 kHz PCM16 down.
///
/// The recorder and player are thin wrappers so the PCM→WAV conversion (the one
/// part that is easy to get wrong) can be unit-tested without a microphone.
library;

import 'dart:async';
import 'dart:typed_data';

import 'package:audioplayers/audioplayers.dart';
import 'package:record/record.dart';

class PttController {
  PttController({AudioRecorder? recorder, AudioPlayer? player})
      : _recorder = recorder ?? AudioRecorder(),
        _player = player ?? AudioPlayer();

  final AudioRecorder _recorder;
  final AudioPlayer _player;
  StreamSubscription<Uint8List>? _sub;
  final BytesBuilder _reply = BytesBuilder(copy: false);
  bool recording = false;

  Future<bool> hasPermission() => _recorder.hasPermission();

  /// Starts streaming mono PCM16 at 16 kHz into [onChunk].
  Future<void> start(void Function(Uint8List chunk) onChunk) async {
    if (!await _recorder.hasPermission()) {
      throw StateError('Microphone permission is required for push-to-talk.');
    }
    final stream = await _recorder.startStream(const RecordConfig(
      encoder: AudioEncoder.pcm16bits,
      sampleRate: 16000,
      numChannels: 1,
    ));
    recording = true;
    _sub = stream.listen(onChunk);
  }

  Future<void> stop() async {
    recording = false;
    await _sub?.cancel();
    _sub = null;
    await _recorder.stop();
  }

  /// Buffers one `audio_out` frame from the PC.
  void collect(Uint8List pcm) => _reply.add(pcm);

  /// Plays whatever the assistant said since the last call.
  Future<void> playReply() async {
    final pcm = _reply.takeBytes();
    if (pcm.isEmpty) return;
    final wav = wavFromPcm(pcm);
    await _player.play(BytesSource(wav, mimeType: 'audio/wav'));
  }

  Future<void> dispose() async {
    try {
      await stop();
      await _recorder.dispose();
      await _player.dispose();
    } catch (_) {
      // No platform channels in tests; never surface this as a chat error.
    }
  }
}

/// Wraps raw little-endian PCM16 in a 44-byte RIFF/WAVE header.
Uint8List wavFromPcm(Uint8List pcm, {int sampleRate = 24000, int channels = 1}) {
  const bits = 16;
  final byteRate = sampleRate * channels * bits ~/ 8;
  final blockAlign = channels * bits ~/ 8;
  final header = ByteData(44)
    ..setUint32(0, 0x52494646, Endian.big) // "RIFF"
    ..setUint32(4, 36 + pcm.length, Endian.little)
    ..setUint32(8, 0x57415645, Endian.big) // "WAVE"
    ..setUint32(12, 0x666d7420, Endian.big) // "fmt "
    ..setUint32(16, 16, Endian.little)
    ..setUint16(20, 1, Endian.little) // PCM
    ..setUint16(22, channels, Endian.little)
    ..setUint32(24, sampleRate, Endian.little)
    ..setUint32(28, byteRate, Endian.little)
    ..setUint16(32, blockAlign, Endian.little)
    ..setUint16(34, bits, Endian.little)
    ..setUint32(36, 0x64617461, Endian.big) // "data"
    ..setUint32(40, pcm.length, Endian.little);
  return Uint8List.fromList([...header.buffer.asUint8List(), ...pcm]);
}
