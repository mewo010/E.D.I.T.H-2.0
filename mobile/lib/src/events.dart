/// Typed events from `/api/v1/events`, plus the parser used by tests and the
/// real socket. Unknown event types are ignored rather than crashing a stream
/// that may grow new types on the PC side.
library;

import 'dart:convert';
import 'dart:typed_data';

import 'models.dart';

sealed class EdithEvent {
  const EdithEvent();
}

class HelloEvent extends EdithEvent {
  const HelloEvent({required this.permission, required this.deviceName});
  final Permission permission;
  final String deviceName;
}

class StatusEvent extends EdithEvent {
  const StatusEvent(this.state);
  final String state; // listening | thinking | speaking | idle
}

class MessageEvent extends EdithEvent {
  const MessageEvent(this.message);
  final ChatMessage message;
}

class ConfirmationRequestEvent extends EdithEvent {
  const ConfirmationRequestEvent(this.confirmation);
  final Confirmation confirmation;
}

class ConfirmationClearedEvent extends EdithEvent {
  const ConfirmationClearedEvent();
}

class AudioOutEvent extends EdithEvent {
  const AudioOutEvent(this.pcm, this.mime);
  final Uint8List pcm;
  final String mime;
}

class FileReceivedEvent extends EdithEvent {
  const FileReceivedEvent(this.name, this.size);
  final String name;
  final int size;
}

class TaskUpdateEvent extends EdithEvent {
  const TaskUpdateEvent(this.task);
  final TaskItem task;
}

EdithEvent? eventFromJson(Map<String, dynamic> json) {
  switch ('${json['type'] ?? ''}') {
    case 'hello':
      return HelloEvent(
        permission: permissionFrom('${json['permission'] ?? 'assistant'}'),
        deviceName: '${(json['device'] as Map?)?['name'] ?? 'device'}',
      );
    case 'status':
      return StatusEvent('${json['state'] ?? 'idle'}');
    case 'message':
      final text = '${json['text'] ?? ''}';
      if (text.isEmpty) return null;
      return MessageEvent(ChatMessage(
        role: '${json['role'] ?? 'assistant'}',
        text: text,
      ));
    case 'confirmation_request':
      return ConfirmationRequestEvent(Confirmation.fromJson(json));
    case 'confirmation_cleared':
      return const ConfirmationClearedEvent();
    case 'audio_out':
      final data = base64Decode('${json['data'] ?? ''}');
      return AudioOutEvent(data, '${json['mime'] ?? 'audio/pcm;rate=24000'}');
    case 'file_received':
      return FileReceivedEvent(
        '${json['name'] ?? 'file'}',
        (json['size'] as num?)?.toInt() ?? 0,
      );
    case 'task':
      return TaskUpdateEvent(TaskItem.fromJson(json));
    default:
      return null;
  }
}
