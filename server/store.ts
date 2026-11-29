import crypto from 'node:crypto';
import type { WebSocket } from 'ws';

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
  time?: string; // HH:MM
  intervalMinutes?: number;
  atTs?: number;
  enabled: boolean;
  quietAware: boolean;
  lastRunAt: number | null;
  nextRunAt: number | null;
}

export type PermissionLevel = 'read_only' | 'assistant' | 'full_control';

export const PERMISSION_RANK: Record<PermissionLevel, number> = {
  read_only: 0,
  assistant: 1,
  full_control: 2,
};

export const ACTION_PERMISSION: Record<string, PermissionLevel> = {
  volume_up: 'assistant',
  volume_down: 'assistant',
  volume_mute: 'assistant',
  media_play_pause: 'assistant',
  media_next: 'assistant',
  media_previous: 'assistant',
  wol_info: 'assistant',
  lock: 'full_control',
  open_app: 'full_control',
};

export interface PairedDevice {
  id: string;
  name: string;
  tokenHash: string;
  permission: PermissionLevel;
  sessionKey: string;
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

export interface UploadedFileRecord {
  id: string;
  name: string;
  size: number;
  mimeType: string;
  data: Buffer;
  uploadedAt: number;
}

export interface AgentProfile {
  name: AgentName;
  title: string;
  description: string;
  tools: string[];
  minutes: number;
  rounds: number;
  instructions: string;
}

export const AGENT_PROFILES: Record<AgentName, AgentProfile> = {
  general: {
    name: 'general',
    title: 'General Assistant',
    description:
      'Any long piece of work that is not mainly research — drafting, organising, working through a list, preparing a file.',
    tools: ['search_web', 'fetch_page', 'notes', 'write_file', 'file_processor'],
    minutes: 15,
    rounds: 4,
    instructions:
      'You carry a task through to the end on your own. Start by working out what a finished result looks like for this task, break the work into clear steps, and produce the full usable deliverable (draft, list, table, or plan) rather than a vague summary.',
  },
  researcher: {
    name: 'researcher',
    title: 'Researcher',
    description:
      'Deep research — a structured plan, multiple angles analysed, key findings cited, gaps reviewed, and a full executive report.',
    tools: ['search_web', 'fetch_page', 'file_processor'],
    minutes: 10,
    rounds: 5,
    instructions:
      'You are a careful researcher. Build a structured investigation plan, cross-check claims and competing viewpoints, highlight uncertainties or thin evidence plainly, and finish with a well-structured Markdown report.',
  },
};

const KEY_CHARS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const AES_SALT = 'JARVIS-DASHBOARD-v1';
const KDF_ROUNDS = 200_000;

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(String(token || ''), 'utf8').digest('hex');
}

export function sameSecret(a: string, b: string): boolean {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function deriveAesKey(sessionKey: string): Buffer {
  return crypto.pbkdf2Sync(sessionKey, AES_SALT, KDF_ROUNDS, 32, 'sha256');
}

export function decryptAesGcm(sessionKey: string, encB64: string): string {
  const raw = Buffer.from(encB64, 'base64');
  if (raw.length < 29) {
    throw new Error('Ciphertext too short');
  }
  const nonce = raw.subarray(0, 12);
  const tag = raw.subarray(raw.length - 16);
  const ciphertext = raw.subarray(12, raw.length - 16);
  const key = deriveAesKey(sessionKey);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return plain.toString('utf8');
}

export function safeFilename(raw: string): string {
  const base = raw.split(/[/\\]/).pop() || 'upload';
  const cleaned = base.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/^[. ]+|[. ]+$/g, '');
  return cleaned || 'upload';
}

export function computeNextRun(
  scheduleType: ScheduleType,
  opts: { time?: string; intervalMinutes?: number; atTs?: number },
  fromMs = Date.now(),
): number | null {
  if (scheduleType === 'once') {
    const target = opts.atTs ?? fromMs + 60_000;
    return target > fromMs ? target : null;
  }
  if (scheduleType === 'interval') {
    const mins = Math.max(1, opts.intervalMinutes || 30);
    return fromMs + mins * 60_000;
  }
  if (scheduleType === 'daily') {
    const [hhStr, mmStr] = (opts.time || '09:00').split(':');
    const hh = Math.min(23, Math.max(0, Number(hhStr) || 9));
    const mm = Math.min(59, Math.max(0, Number(mmStr) || 0));
    const d = new Date(fromMs);
    d.setSeconds(0, 0);
    d.setHours(hh, mm, 0, 0);
    if (d.getTime() <= fromMs) {
      d.setDate(d.getDate() + 1);
    }
    return d.getTime();
  }
  return null;
}

class EdithStore {
  public config: AssistantConfig = {
    assistantName: 'E.D.I.T.H',
    uiColor: '#00d4ff',
    hudStyle: 'reactor',
    voiceEnabled: true,
    quietHours: {
      enabled: false,
      start: '23:00',
      end: '07:00',
    },
  };

  public assistantState: 'idle' | 'listening' | 'thinking' | 'speaking' = 'idle';

  public memory: MemoryMap = {
    identity: {
      system: { value: 'E.D.I.T.H 2.0 Web HUD Runtime', updated: new Date().toISOString().slice(0, 10) },
    },
    preferences: {
      response_style: { value: 'Concise, direct operator register', updated: new Date().toISOString().slice(0, 10) },
    },
    projects: {},
    relationships: {},
    wishes: {},
    notes: {},
  };

  public messages: ChatMessage[] = [
    {
      id: 'sys-boot',
      role: 'system',
      text: 'E.D.I.T.H 2.0 tactical HUD online. Voice, task engine, routines, and remote pairing subsystems ready.',
      ts: Date.now(),
      source: 'hud',
    },
  ];

  public logs: LogEntry[] = [
    {
      id: 'log-boot-1',
      ts: Date.now(),
      level: 'info',
      text: 'SYS: E.D.I.T.H 2.0 core initialised on Node.js runtime.',
    },
  ];

  public tasks: TaskItem[] = [];
  public routines: RoutineItem[] = [
    {
      id: 'r-briefing',
      name: 'Morning Briefing',
      kind: 'prompt',
      payload: 'Give a crisp status check and summarize pending tasks and reminders.',
      scheduleType: 'daily',
      time: '08:30',
      enabled: false,
      quietAware: false,
      lastRunAt: null,
      nextRunAt: computeNextRun('daily', { time: '08:30' }),
    },
    {
      id: 'r-hydration',
      name: 'Operator Check-in',
      kind: 'say',
      payload: 'Scheduled check-in: take a short break and review active background tasks.',
      scheduleType: 'interval',
      intervalMinutes: 60,
      enabled: false,
      quietAware: true,
      lastRunAt: null,
      nextRunAt: computeNextRun('interval', { intervalMinutes: 60 }),
    },
  ];

  // Pairing & Remote Dashboard state
  public pendingCodes = new Map<string, { expiresAt: number; sessionKey: string; permission: PermissionLevel }>();
  public devices = new Map<string, PairedDevice>();
  public webSessions = new Map<string, { expiresAt: number; sessionKey: string }>();
  public audit: AuditEntry[] = [];
  public uploads: UploadedFileRecord[] = [];
  public pendingConfirmation: { id: string; title: string; detail: string; createdAt: number } | null = null;

  // Live WebSocket clients
  public hudClients = new Set<WebSocket>();
  public deviceClients = new Map<string, Set<WebSocket>>();

  public addLog(text: string, level: LogEntry['level'] = 'info'): LogEntry {
    const entry: LogEntry = {
      id: 'log-' + crypto.randomBytes(4).toString('hex'),
      ts: Date.now(),
      level,
      text,
    };
    this.logs.push(entry);
    if (this.logs.length > 250) {
      this.logs = this.logs.slice(-250);
    }
    this.broadcastHud({ type: 'log_entry', entry });
    return entry;
  }

  public addMessage(
    role: ChatMessage['role'],
    text: string,
    source: ChatMessage['source'] = 'hud',
    imagePreview?: string,
  ): ChatMessage {
    const msg: ChatMessage = {
      id: 'msg-' + crypto.randomBytes(4).toString('hex'),
      role,
      text,
      ts: Date.now(),
      source,
      imagePreview,
    };
    this.messages.push(msg);
    if (this.messages.length > 200) {
      this.messages = this.messages.slice(-200);
    }
    this.broadcastHud({ type: 'chat_message', message: msg });
    if (role === 'user' || role === 'assistant') {
      this.broadcastDeviceEvent({ type: 'message', role, text }, 'read_only');
    }
    return msg;
  }

  public setAssistantState(state: EdithStore['assistantState']): void {
    this.assistantState = state;
    this.broadcastHud({ type: 'status', state });
    this.broadcastDeviceEvent({ type: 'status', state }, 'read_only');
  }

  public saveMemory(category: MemoryCategory, key: string, value: string): void {
    const cleanKey = key.trim().toLowerCase().replace(/\s+/g, '_').slice(0, 64);
    const cleanVal = value.trim().slice(0, 380);
    if (!cleanKey || !cleanVal) return;
    if (!this.memory[category]) {
      this.memory[category] = {};
    }
    this.memory[category][cleanKey] = {
      value: cleanVal,
      updated: new Date().toISOString().slice(0, 10),
    };
    this.addLog(`MEM: Saved ${category}/${cleanKey}`, 'info');
    this.broadcastHud({ type: 'memory_updated', memory: this.memory });
  }

  public deleteMemory(category: MemoryCategory, key: string): boolean {
    if (this.memory[category] && this.memory[category][key]) {
      delete this.memory[category][key];
      this.addLog(`MEM: Removed ${category}/${key}`, 'info');
      this.broadcastHud({ type: 'memory_updated', memory: this.memory });
      return true;
    }
    return false;
  }

  public formatMemoryForPrompt(): string {
    const lines: string[] = [];
    for (const [cat, items] of Object.entries(this.memory)) {
      const entries = Object.entries(items);
      if (entries.length === 0) continue;
      lines.push(`[${cat.toUpperCase()}]`);
      for (const [k, v] of entries.slice(0, 8)) {
        lines.push(`- ${k}: ${v.value}`);
      }
    }
    return lines.join('\n');
  }

  public generatePairingCode(ttlSeconds = 600, permission: PermissionLevel = 'assistant'): string {
    const now = Date.now();
    for (const [code, info] of this.pendingCodes.entries()) {
      if (info.expiresAt <= now) this.pendingCodes.delete(code);
    }
    let code = '';
    for (let i = 0; i < 8; i++) {
      code += KEY_CHARS[crypto.randomInt(0, KEY_CHARS.length)];
    }
    this.pendingCodes.set(code, {
      expiresAt: now + ttlSeconds * 1000,
      sessionKey: code,
      permission,
    });
    this.addLog(`REMOTE: Issued 8-char pairing key (${permission})`, 'info');
    return code;
  }

  public consumePairingCode(rawCode: string): { sessionKey: string; permission: PermissionLevel } | null {
    const entered = String(rawCode || '').trim().toUpperCase();
    if (!entered) return null;
    const now = Date.now();
    for (const [known, info] of this.pendingCodes.entries()) {
      if (info.expiresAt <= now) {
        this.pendingCodes.delete(known);
        continue;
      }
      if (sameSecret(known, entered)) {
        this.pendingCodes.delete(known);
        return { sessionKey: info.sessionKey, permission: info.permission };
      }
    }
    return null;
  }

  public pairDevice(code: string, name: string): { device: Omit<PairedDevice, 'tokenHash' | 'sessionKey'>; token: string; sessionKey: string } | null {
    const granted = this.consumePairingCode(code);
    if (!granted) return null;
    const token = crypto.randomBytes(32).toString('base64url');
    const device: PairedDevice = {
      id: 'd' + crypto.randomBytes(6).toString('hex'),
      name: (name || 'Phone').slice(0, 64),
      tokenHash: hashToken(token),
      permission: granted.permission,
      sessionKey: granted.sessionKey,
      created: Date.now(),
      lastSeen: Date.now(),
      revoked: false,
    };
    this.devices.set(device.id, device);
    this.recordAudit(device, 'pair', `permission=${device.permission}`, true);
    this.broadcastHud({ type: 'devices_updated', devices: this.listPublicDevices() });
    return {
      device: this.publicDevice(device),
      token,
      sessionKey: device.sessionKey,
    };
  }

  public authenticateDevice(token: string): PairedDevice | null {
    if (!token) return null;
    const digest = hashToken(token);
    for (const dev of this.devices.values()) {
      if (!dev.revoked && sameSecret(dev.tokenHash, digest)) {
        dev.lastSeen = Date.now();
        return dev;
      }
    }
    return null;
  }

  public allows(device: PairedDevice | null, needed: PermissionLevel): boolean {
    if (!device || device.revoked) return false;
    return PERMISSION_RANK[device.permission] >= PERMISSION_RANK[needed];
  }

  public publicDevice(d: PairedDevice) {
    return {
      id: d.id,
      name: d.name,
      permission: d.permission,
      created: d.created,
      lastSeen: d.lastSeen,
      revoked: d.revoked,
    };
  }

  public listPublicDevices() {
    return Array.from(this.devices.values())
      .sort((a, b) => a.created - b.created)
      .map((d) => this.publicDevice(d));
  }

  public recordAudit(device: PairedDevice | null, action: string, detail: string, ok = true): void {
    this.audit.push({
      ts: Date.now(),
      device: device?.id || 'system',
      deviceName: device?.name || 'System',
      action,
      detail: detail.slice(0, 300),
      ok,
    });
    if (this.audit.length > 300) {
      this.audit = this.audit.slice(-300);
    }
    this.broadcastHud({ type: 'audit_updated', audit: this.audit.slice(-50) });
  }

  public isQuietHoursNow(nowMs = Date.now()): boolean {
    if (!this.config.quietHours.enabled) return false;
    const d = new Date(nowMs);
    const cur = d.getHours() * 60 + d.getMinutes();
    const [sh, sm] = this.config.quietHours.start.split(':').map(Number);
    const [eh, em] = this.config.quietHours.end.split(':').map(Number);
    const startMin = (sh || 0) * 60 + (sm || 0);
    const endMin = (eh || 0) * 60 + (em || 0);
    if (startMin <= endMin) {
      return cur >= startMin && cur < endMin;
    }
    return cur >= startMin || cur < endMin;
  }

  public broadcastHud(payload: Record<string, unknown>): void {
    const raw = JSON.stringify(payload);
    for (const ws of this.hudClients) {
      if (ws.readyState === 1) {
        ws.send(raw);
      }
    }
  }

  public broadcastDeviceEvent(payload: Record<string, unknown>, needed: PermissionLevel = 'read_only'): void {
    const raw = JSON.stringify({ ...payload, ts: Date.now() });
    for (const dev of this.devices.values()) {
      if (!this.allows(dev, needed)) continue;
      const sockets = this.deviceClients.get(dev.id);
      if (!sockets) continue;
      for (const ws of sockets) {
        if (ws.readyState === 1) {
          ws.send(raw);
        }
      }
    }
  }

  public snapshot() {
    return {
      config: this.config,
      assistantState: this.assistantState,
      hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
      messages: this.messages,
      logs: this.logs,
      tasks: this.tasks,
      routines: this.routines,
      memory: this.memory,
      devices: this.listPublicDevices(),
      audit: this.audit.slice(-100),
      files: this.uploads.map((f) => ({
        id: f.id,
        name: f.name,
        size: f.size,
        mimeType: f.mimeType,
        uploadedAt: f.uploadedAt,
      })),
      pendingConfirmation: this.pendingConfirmation,
      agentProfiles: Object.values(AGENT_PROFILES),
    };
  }
}

export const store = new EdithStore();
