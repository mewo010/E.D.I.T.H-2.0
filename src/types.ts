export type MemoryCategory =
  | 'identity'
  | 'preferences'
  | 'projects'
  | 'relationships'
  | 'wishes'
  | 'notes';

export interface MemoryEntry {
  value: string;
  updated: string;
}

export type MemoryMap = Record<MemoryCategory, Record<string, MemoryEntry>>;

export interface AssistantConfig {
  assistantName: string;
  uiColor: string;
  hudStyle: 'reactor' | 'face';
  voiceEnabled: boolean;
  quietHours: {
    enabled: boolean;
    start: string;
    end: string;
  };
}

export type AssistantState = 'idle' | 'listening' | 'thinking' | 'speaking';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
  ts: number;
  source: 'hud' | 'remote' | 'routine' | 'task';
  imagePreview?: string;
}

export interface LogEntry {
  id: string;
  ts: number;
  level: 'info' | 'warn' | 'action' | 'error';
  text: string;
}

export type AgentName = 'general' | 'researcher';
export type TaskStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

export interface TaskEvent {
  ts: number;
  kind: 'state' | 'progress' | 'steer' | 'error' | 'done';
  text: string;
}

export interface TaskItem {
  id: string;
  title: string;
  prompt: string;
  agent: AgentName;
  status: TaskStatus;
  round: number;
  maxRounds: number;
  steerNotes: string[];
  report: string;
  error?: string;
  events: TaskEvent[];
  createdAt: number;
  updatedAt: number;
}

export type RoutineKind = 'say' | 'prompt' | 'task';
export type ScheduleType = 'once' | 'interval' | 'daily';

export interface RoutineItem {
  id: string;
  name: string;
  kind: RoutineKind;
  payload: string;
  scheduleType: ScheduleType;
  time?: string;
  intervalMinutes?: number;
  atTs?: number;
  enabled: boolean;
  quietAware: boolean;
  lastRunAt: number | null;
  nextRunAt: number | null;
}

export type PermissionLevel = 'read_only' | 'assistant' | 'full_control';

export interface PublicDevice {
  id: string;
  name: string;
  permission: PermissionLevel;
  created: number;
  lastSeen: number;
  revoked: boolean;
}

export interface AuditEntry {
  ts: number;
  device: string;
  deviceName: string;
  action: string;
  detail: string;
  ok: boolean;
}

export interface FileSummary {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  uploadedAt: number;
}

export interface AgentProfile {
  name: AgentName;
  title: string;
  description: string;
  tools: string[];
  minutes: number;
  rounds: number;
}

export interface HudSnapshot {
  config: AssistantConfig;
  assistantState: AssistantState;
  hasGeminiKey: boolean;
  messages: ChatMessage[];
  logs: LogEntry[];
  tasks: TaskItem[];
  routines: RoutineItem[];
  memory: MemoryMap;
  devices: PublicDevice[];
  audit: AuditEntry[];
  files: FileSummary[];
  agentProfiles: AgentProfile[];
}
