import React, { useEffect, useMemo, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Activity,
  Bot,
  Check,
  Clock,
  Copy,
  Database,
  Download,
  ExternalLink,
  FileUp,
  ImagePlus,
  ListChecks,
  Mic,
  MicOff,
  Palette,
  Play,
  Plus,
  QrCode,
  Send,
  ShieldAlert,
  Smartphone,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { ReactorHud } from './components/ReactorHud';
import { RemoteClientView } from './components/RemoteClientView';
import type {
  AgentName,
  HudSnapshot,
  MemoryCategory,
  PermissionLevel,
  RoutineKind,
  ScheduleType,
  TaskItem,
} from './types';

type SideTab = 'activity' | 'tasks' | 'routines' | 'memory' | 'remote' | 'customise';

const ACCENT_PRESETS = [
  { label: 'Arc Cyan', hex: '#00d4ff' },
  { label: 'Stark Amber', hex: '#ff6b00' },
  { label: 'Bio Green', hex: '#00ff88' },
  { label: 'Cobalt', hex: '#6366f1' },
  { label: 'Crimson', hex: '#ff3355' },
];

const MEMORY_CATEGORIES: MemoryCategory[] = [
  'identity',
  'preferences',
  'projects',
  'relationships',
  'wishes',
  'notes',
];

function fmtBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function fmtTime(ts: number | null): string {
  if (!ts) return '—';
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function App() {
  const initialParams = useMemo(() => new URLSearchParams(window.location.search), []);
  const [remoteMode, setRemoteMode] = useState(initialParams.get('mode') === 'remote');
  const [remoteInitialKey] = useState(initialParams.get('key') || '');

  const [snapshot, setSnapshot] = useState<HudSnapshot | null>(null);
  const [activeTab, setActiveTab] = useState<SideTab>('activity');
  const [chatInput, setChatInput] = useState('');
  const [chatSending, setChatSending] = useState(false);
  const [chatError, setChatError] = useState('');
  const [attachedImage, setAttachedImage] = useState<{ base64: string; mimeType: string; preview: string } | null>(
    null,
  );
  const [micActive, setMicActive] = useState(false);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);

  // Tasks state
  const [taskPrompt, setTaskPrompt] = useState('');
  const [taskAgent, setTaskAgent] = useState<AgentName>('general');
  const [selectedTask, setSelectedTask] = useState<TaskItem | null>(null);
  const [steerText, setSteerText] = useState('');

  // Routines state
  const [routineName, setRoutineName] = useState('');
  const [routineKind, setRoutineKind] = useState<RoutineKind>('say');
  const [routineSchedule, setRoutineSchedule] = useState<ScheduleType>('interval');
  const [routineInterval, setRoutineInterval] = useState(30);
  const [routineTime, setRoutineTime] = useState('09:00');
  const [routinePayload, setRoutinePayload] = useState('');
  const [routineQuietAware, setRoutineQuietAware] = useState(false);

  // Memory state
  const [memCat, setMemCat] = useState<MemoryCategory>('notes');
  const [memKey, setMemKey] = useState('');
  const [memVal, setMemVal] = useState('');

  // Remote pairing state
  const [pairingInfo, setPairingInfo] = useState<{
    code: string;
    remoteUrl: string;
    qrDataUrl: string;
    permission: PermissionLevel;
  } | null>(null);
  const [pairPerm, setPairPerm] = useState<PermissionLevel>('assistant');
  const [copiedUrl, setCopiedUrl] = useState(false);

  const feedBottomRef = useRef<HTMLDivElement | null>(null);

  // Apply dynamic HUD color CSS variable
  useEffect(() => {
    const pri = snapshot?.config.uiColor || '#00d4ff';
    document.documentElement.style.setProperty('--hud-pri', pri);
  }, [snapshot?.config.uiColor]);

  // Initial state fetch + WebSocket subscription
  useEffect(() => {
    let active = true;
    async function load() {
      const res = await fetch('/api/state');
      if (res.ok && active) {
        const data: HudSnapshot = await res.json();
        setSnapshot(data);
      }
    }
    void load();

    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${window.location.host}/ws`);
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        setSnapshot((prev) => {
          if (!prev) return prev;
          if (msg.type === 'status') {
            return { ...prev, assistantState: msg.state };
          }
          if (msg.type === 'chat_message') {
            if (prev.messages.some((m) => m.id === msg.message.id)) return prev;
            const nextMsgs = [...prev.messages, msg.message];
            if (
              msg.message.role === 'assistant' &&
              prev.config.voiceEnabled &&
              typeof window.speechSynthesis !== 'undefined'
            ) {
              try {
                window.speechSynthesis.cancel();
                const utter = new SpeechSynthesisUtterance(msg.message.text);
                window.speechSynthesis.speak(utter);
              } catch {
                // ignore TTS failure
              }
            }
            return { ...prev, messages: nextMsgs };
          }
          if (msg.type === 'log_entry') {
            return { ...prev, logs: [...prev.logs.slice(-249), msg.entry] };
          }
          if (msg.type === 'tasks_updated') {
            return { ...prev, tasks: msg.tasks };
          }
          if (msg.type === 'routines_updated') {
            return { ...prev, routines: msg.routines };
          }
          if (msg.type === 'memory_updated') {
            return { ...prev, memory: msg.memory };
          }
          if (msg.type === 'devices_updated') {
            return { ...prev, devices: msg.devices };
          }
          if (msg.type === 'audit_updated') {
            return { ...prev, audit: msg.audit };
          }
          if (msg.type === 'files_updated') {
            return { ...prev, files: msg.files };
          }
          if (msg.type === 'config_updated') {
            return { ...prev, config: msg.config };
          }
          return prev;
        });
      } catch {
        // ignore
      }
    };

    return () => {
      active = false;
      ws.close();
    };
  }, []);

  useEffect(() => {
    feedBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [snapshot?.messages.length]);

  useEffect(() => {
    if (selectedTask && snapshot) {
      const updated = snapshot.tasks.find((t) => t.id === selectedTask.id);
      if (updated) setSelectedTask(updated);
    }
  }, [snapshot, selectedTask]);

  if (remoteMode) {
    return (
      <RemoteClientView
        initialKey={remoteInitialKey}
        onExitRemote={() => {
          setRemoteMode(false);
          window.history.replaceState({}, '', '/');
        }}
      />
    );
  }

  const config = snapshot?.config;
  const accentColor = config?.uiColor || '#00d4ff';

  async function sendChat(e?: React.FormEvent) {
    if (e) e.preventDefault();
    const text = chatInput.trim();
    if ((!text && !attachedImage) || chatSending) return;
    setChatSending(true);
    setChatError('');
    setChatInput('');
    const imgPayload = attachedImage;
    setAttachedImage(null);

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          imageBase64: imgPayload?.base64,
          imageMimeType: imgPayload?.mimeType,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setChatError(data.error || 'Failed to get response from E.D.I.T.H.');
      }
    } catch {
      setChatError('Network error communicating with E.D.I.T.H. backend.');
    } finally {
      setChatSending(false);
    }
  }

  function handleAttachImage(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const base64 = result.split(',')[1] || '';
      setAttachedImage({
        base64,
        mimeType: file.type || 'image/png',
        preview: result,
      });
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  }

  function toggleVoiceMic() {
    if (micActive) {
      recognitionRef.current?.stop();
      setMicActive(false);
      return;
    }
    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SR = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SR) {
      setChatError('Browser SpeechRecognition is not supported in this browser.');
      return;
    }
    const rec = new SR();
    rec.lang = 'en-US';
    rec.interimResults = false;
    rec.continuous = false;
    rec.onresult = (ev) => {
      const transcript = ev.results[0]?.[0]?.transcript || '';
      if (transcript) {
        setChatInput((prev) => (prev ? `${prev} ${transcript}` : transcript));
      }
    };
    rec.onerror = () => setMicActive(false);
    rec.onend = () => setMicActive(false);
    recognitionRef.current = rec;
    setMicActive(true);
    rec.start();
  }

  async function updateConfig(patch: Partial<NonNullable<typeof config>>) {
    await fetch('/api/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    });
  }

  async function createTask(e: React.FormEvent) {
    e.preventDefault();
    if (!taskPrompt.trim()) return;
    const res = await fetch('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt: taskPrompt.trim(), agent: taskAgent }),
    });
    if (res.ok) {
      const data = await res.json();
      setTaskPrompt('');
      setSelectedTask(data.task);
    }
  }

  async function steerTask(taskId: string) {
    if (!steerText.trim()) return;
    await fetch(`/api/tasks/${taskId}/steer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note: steerText.trim() }),
    });
    setSteerText('');
  }

  async function cancelTask(taskId: string) {
    await fetch(`/api/tasks/${taskId}/cancel`, { method: 'POST' });
  }

  async function createRoutine(e: React.FormEvent) {
    e.preventDefault();
    if (!routineName.trim() || !routinePayload.trim()) return;
    const res = await fetch('/api/routines', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: routineName.trim(),
        kind: routineKind,
        payload: routinePayload.trim(),
        scheduleType: routineSchedule,
        intervalMinutes: routineInterval,
        time: routineTime,
        quietAware: routineQuietAware,
      }),
    });
    if (res.ok) {
      setRoutineName('');
      setRoutinePayload('');
    }
  }

  async function toggleRoutine(id: string, enabled: boolean) {
    await fetch(`/api/routines/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    });
  }

  async function triggerRoutine(id: string) {
    await fetch(`/api/routines/${id}/trigger`, { method: 'POST' });
  }

  async function deleteRoutine(id: string) {
    await fetch(`/api/routines/${id}`, { method: 'DELETE' });
  }

  async function saveMemory(e: React.FormEvent) {
    e.preventDefault();
    if (!memKey.trim() || !memVal.trim()) return;
    const res = await fetch('/api/memory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category: memCat, key: memKey.trim(), value: memVal.trim() }),
    });
    if (res.ok) {
      setMemKey('');
      setMemVal('');
    }
  }

  async function deleteMemory(category: MemoryCategory, key: string) {
    await fetch(`/api/memory/${category}/${encodeURIComponent(key)}`, { method: 'DELETE' });
  }

  async function uploadSharedFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    await fetch('/api/upload', { method: 'POST', body: fd });
    e.target.value = '';
  }

  async function deleteSharedFile(id: string) {
    await fetch(`/api/files/${id}`, { method: 'DELETE' });
  }

  async function generatePairingCode() {
    const res = await fetch('/api/remote/code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ permission: pairPerm }),
    });
    if (res.ok) {
      const data = await res.json();
      const qrDataUrl = await QRCode.toDataURL(data.remoteUrl, {
        width: 180,
        margin: 1,
        color: { dark: '#00060a', light: '#d8f8ff' },
      });
      setPairingInfo({
        code: data.code,
        remoteUrl: data.remoteUrl,
        qrDataUrl,
        permission: data.permission,
      });
    }
  }

  async function changeDevicePermission(id: string, permission: PermissionLevel) {
    await fetch(`/api/remote/devices/${id}/permission`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ permission }),
    });
  }

  async function revokeDevice(id: string) {
    await fetch(`/api/remote/devices/${id}/revoke`, { method: 'POST' });
  }

  async function revokeAllDevices() {
    await fetch('/api/remote/revoke-all', { method: 'POST' });
  }

  const tabs: { id: SideTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'activity', label: 'Log', icon: Activity },
    { id: 'tasks', label: 'Tasks', icon: ListChecks },
    { id: 'routines', label: 'Routines', icon: Clock },
    { id: 'memory', label: 'Memory', icon: Database },
    { id: 'remote', label: 'Remote', icon: Smartphone },
    { id: 'customise', label: 'HUD', icon: Palette },
  ];

  return (
    <div className="h-screen flex flex-col bg-[#00060a] text-[#8ffcff] overflow-hidden">
      {/* Top HUD Header Bar */}
      <header className="shrink-0 h-13 px-4 border-b border-[var(--hud-border)] bg-[#010d14] flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className="w-3 h-3 rounded-full shrink-0 shadow-[0_0_10px_currentColor]"
            style={{ backgroundColor: accentColor, color: accentColor }}
          />
          <span className="font-bold tracking-[0.25em] text-sm uppercase text-[#d8f8ff] truncate">
            {config?.assistantName || 'E.D.I.T.H'} <span className="text-[11px] font-normal opacity-60">2.0</span>
          </span>
          <span
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded border text-[10px] font-mono uppercase tracking-widest"
            style={{
              borderColor: `${accentColor}55`,
              color: accentColor,
              backgroundColor: `${accentColor}12`,
            }}
          >
            {snapshot?.assistantState || 'idle'}
          </span>
          {snapshot && !snapshot.hasGeminiKey && (
            <span className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded border border-amber-500/40 bg-amber-500/10 text-amber-300 text-[10px] font-mono">
              <ShieldAlert className="w-3 h-3" /> GEMINI_API_KEY unset
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => void updateConfig({ voiceEnabled: !config?.voiceEnabled })}
            className="px-2.5 py-1.5 rounded border border-[var(--hud-border)] bg-[#00090f] hover:border-[var(--hud-pri)] text-xs flex items-center gap-1.5 transition"
            title="Toggle spoken voice responses"
          >
            {config?.voiceEnabled ? (
              <Volume2 className="w-3.5 h-3.5 text-[#00ff88]" />
            ) : (
              <VolumeX className="w-3.5 h-3.5 text-[var(--hud-dim)]" />
            )}
            <span className="hidden sm:inline text-[11px] font-mono uppercase">
              {config?.voiceEnabled ? 'Voice On' : 'Muted'}
            </span>
          </button>

          <button
            onClick={() => setRemoteMode(true)}
            className="px-3 py-1.5 rounded border border-[var(--hud-border-bright)] bg-[#011622] hover:bg-[#022335] text-[#d8f8ff] text-[11px] font-mono uppercase tracking-wider flex items-center gap-1.5 transition"
          >
            <Smartphone className="w-3.5 h-3.5" style={{ color: accentColor }} />
            <span>Remote Client</span>
          </button>
        </div>
      </header>

      {/* Main Split Workspace */}
      <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-3 p-3">
        {/* Left/Center: Core Reactor + Command Console */}
        <section className="lg:col-span-7 flex flex-col gap-3 min-h-0">
          <ReactorHud
            state={snapshot?.assistantState || 'idle'}
            color={accentColor}
            styleMode={config?.hudStyle || 'reactor'}
            assistantName={config?.assistantName || 'E.D.I.T.H'}
            micActive={micActive}
          />

          {/* Conversation Panel */}
          <div className="flex-1 min-h-0 flex flex-col rounded border border-[var(--hud-border)] bg-[#010d14] overflow-hidden">
            <div className="px-3.5 py-2 border-b border-[var(--hud-border)] flex items-center justify-between text-[10px] font-mono uppercase tracking-[0.2em] text-[var(--hud-dim)]">
              <span>Command & Response Feed</span>
              <span>{snapshot?.messages.length || 0} entries</span>
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 flex flex-col gap-2.5">
              {snapshot?.messages.map((m) => (
                <div
                  key={m.id}
                  className={`max-w-[88%] rounded px-3.5 py-2.5 text-sm leading-relaxed border ${
                    m.role === 'user'
                      ? 'self-end bg-[#021b29] border-[var(--hud-border-bright)] text-[#d8f8ff]'
                      : m.role === 'assistant'
                        ? 'self-start bg-[#01131d] border-[var(--hud-border)] text-[#8ffcff]'
                        : 'self-center bg-transparent border-transparent text-[11px] font-mono text-[var(--hud-dim)] text-center'
                  }`}
                >
                  {m.role !== 'system' && (
                    <div className="flex items-center justify-between gap-4 text-[9px] font-mono uppercase tracking-widest opacity-60 mb-1">
                      <span>
                        {m.role === 'user'
                          ? m.source === 'remote'
                            ? 'Operator (Remote)'
                            : 'Operator'
                          : config?.assistantName || 'E.D.I.T.H'}
                      </span>
                      <span>{fmtTime(m.ts)}</span>
                    </div>
                  )}
                  {m.imagePreview && (
                    <img
                      src={m.imagePreview}
                      alt="Uploaded visual context"
                      className="max-h-40 rounded mb-2 border border-[var(--hud-border)]"
                    />
                  )}
                  <div className="whitespace-pre-wrap">{m.text}</div>
                </div>
              ))}
              <div ref={feedBottomRef} />
            </div>

            {chatError && (
              <div className="mx-3.5 mb-2 px-3 py-2 rounded border border-red-500/40 bg-red-500/10 text-red-300 text-xs flex items-center justify-between gap-2">
                <span>{chatError}</span>
                <button onClick={() => setChatError('')} className="hover:text-white">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {attachedImage && (
              <div className="mx-3.5 mb-2 flex items-center gap-2 px-2.5 py-1.5 rounded border border-[var(--hud-border)] bg-[#00090f] w-fit">
                <img src={attachedImage.preview} alt="Attachment" className="h-8 w-8 object-cover rounded" />
                <span className="text-[11px] font-mono text-[var(--hud-text)]">Visual frame attached</span>
                <button onClick={() => setAttachedImage(null)} className="text-red-400 hover:text-red-300">
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <form onSubmit={sendChat} className="p-2.5 border-t border-[var(--hud-border)] bg-[#00090f] flex items-center gap-2">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder={`Issue command to ${config?.assistantName || 'E.D.I.T.H'}...`}
                className="flex-1 px-3 py-2 rounded border border-[var(--hud-border)] bg-[#010d14] text-sm text-[#d8f8ff] placeholder-[#3a8a9a] outline-none focus:border-[var(--hud-pri)]"
              />
              <label
                className="p-2 rounded border border-[var(--hud-border)] bg-[#010d14] text-[var(--hud-dim)] hover:text-[#d8f8ff] hover:border-[var(--hud-pri)] cursor-pointer transition"
                title="Attach image for vision analysis"
              >
                <ImagePlus className="w-4 h-4" />
                <input type="file" accept="image/*" className="hidden" onChange={handleAttachImage} />
              </label>
              <button
                type="button"
                onClick={toggleVoiceMic}
                className={`p-2 rounded border transition ${
                  micActive
                    ? 'border-[#00ff88] bg-[#00ff88]/15 text-[#00ff88]'
                    : 'border-[var(--hud-border)] bg-[#010d14] text-[var(--hud-dim)] hover:text-[#d8f8ff]'
                }`}
                title="Dictate command via microphone"
              >
                {micActive ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
              </button>
              <button
                type="submit"
                disabled={chatSending}
                style={{ backgroundColor: accentColor }}
                className="px-3.5 py-2 rounded text-[#00060a] font-bold text-xs font-mono uppercase tracking-wider flex items-center gap-1.5 hover:opacity-90 disabled:opacity-50 transition"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{chatSending ? '...' : 'Send'}</span>
              </button>
            </form>
          </div>
        </section>

        {/* Right Column: Subsystems Inspector */}
        <aside className="lg:col-span-5 flex flex-col min-h-0 rounded border border-[var(--hud-border)] bg-[#010d14] overflow-hidden">
          <nav className="shrink-0 grid grid-cols-6 border-b border-[var(--hud-border)] bg-[#00090f]">
            {tabs.map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => setActiveTab(t.id)}
                  className={`py-2.5 px-1 flex flex-col items-center justify-center gap-1 text-[10px] font-mono uppercase tracking-wider border-b-2 transition ${
                    active
                      ? 'text-[#d8f8ff] bg-[#01131d]'
                      : 'text-[var(--hud-dim)] border-transparent hover:text-[#8ffcff]'
                  }`}
                  style={active ? { borderBottomColor: accentColor } : undefined}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="flex-1 overflow-y-auto p-3.5 space-y-3">
            {/* TAB: ACTIVITY LOG */}
            {activeTab === 'activity' && (
              <div className="space-y-1.5 font-mono text-xs">
                {snapshot?.logs
                  .slice()
                  .reverse()
                  .map((entry) => (
                    <div
                      key={entry.id}
                      className="px-2.5 py-1.5 rounded bg-[#00090f] border border-[var(--hud-border)]/60 flex items-start gap-2"
                    >
                      <span className="text-[10px] text-[var(--hud-dim)] shrink-0 mt-0.5">
                        {fmtTime(entry.ts)}
                      </span>
                      <span
                        className={
                          entry.level === 'error'
                            ? 'text-red-400'
                            : entry.level === 'warn'
                              ? 'text-amber-300'
                              : entry.level === 'action'
                                ? 'text-[#00ff88]'
                                : 'text-[#8ffcff]'
                        }
                      >
                        {entry.text}
                      </span>
                    </div>
                  ))}
              </div>
            )}

            {/* TAB: BACKGROUND TASKS */}
            {activeTab === 'tasks' && (
              <div className="space-y-3">
                <form onSubmit={createTask} className="p-3 rounded border border-[var(--hud-border)] bg-[#00090f] space-y-2.5">
                  <div className="text-[10px] font-mono uppercase tracking-widest text-[var(--hud-dim)] flex items-center gap-1.5">
                    <Bot className="w-3.5 h-3.5" /> Launch Background Agent
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {(['general', 'researcher'] as AgentName[]).map((ag) => (
                      <button
                        key={ag}
                        type="button"
                        onClick={() => setTaskAgent(ag)}
                        className={`px-2.5 py-1.5 rounded border text-xs font-mono uppercase text-left transition ${
                          taskAgent === ag
                            ? 'border-[var(--hud-pri)] bg-[#011826] text-[#d8f8ff]'
                            : 'border-[var(--hud-border)] text-[var(--hud-dim)]'
                        }`}
                      >
                        {ag}
                      </button>
                    ))}
                  </div>
                  <textarea
                    rows={2}
                    value={taskPrompt}
                    onChange={(e) => setTaskPrompt(e.target.value)}
                    placeholder="Describe the research, draft, or analysis task..."
                    className="w-full px-2.5 py-2 rounded border border-[var(--hud-border)] bg-[#010d14] text-xs text-[#d8f8ff] outline-none focus:border-[var(--hud-pri)]"
                  />
                  <button
                    type="submit"
                    style={{ backgroundColor: accentColor }}
                    className="w-full py-1.5 rounded text-[#00060a] font-mono font-bold text-xs uppercase tracking-wider"
                  >
                    Start Task
                  </button>
                </form>

                {selectedTask ? (
                  <div className="p-3 rounded border border-[var(--hud-border-bright)] bg-[#00090f] space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#d8f8ff] truncate">{selectedTask.title}</span>
                      <button
                        onClick={() => setSelectedTask(null)}
                        className="text-[10px] font-mono uppercase text-[var(--hud-dim)] hover:text-white"
                      >
                        Close
                      </button>
                    </div>
                    <div className="flex items-center gap-2 text-[10px] font-mono uppercase">
                      <span className="px-1.5 py-0.5 rounded bg-white/5">{selectedTask.agent}</span>
                      <span
                        className={
                          selectedTask.status === 'done'
                            ? 'text-[#00ff88]'
                            : selectedTask.status === 'failed'
                              ? 'text-red-400'
                              : 'text-amber-300'
                        }
                      >
                        {selectedTask.status}
                      </span>
                      <span className="text-[var(--hud-dim)]">
                        Round {selectedTask.round}/{selectedTask.maxRounds}
                      </span>
                    </div>

                    {(selectedTask.status === 'running' || selectedTask.status === 'queued') && (
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={steerText}
                          onChange={(e) => setSteerText(e.target.value)}
                          placeholder="Steer note..."
                          className="flex-1 px-2 py-1 rounded border border-[var(--hud-border)] bg-[#010d14] text-xs outline-none"
                        />
                        <button
                          onClick={() => void steerTask(selectedTask.id)}
                          className="px-2 py-1 rounded border border-[var(--hud-border)] text-[10px] font-mono uppercase hover:border-[var(--hud-pri)]"
                        >
                          Steer
                        </button>
                        <button
                          onClick={() => void cancelTask(selectedTask.id)}
                          className="px-2 py-1 rounded border border-red-500/40 text-red-400 text-[10px] font-mono uppercase"
                        >
                          <Square className="w-3 h-3" />
                        </button>
                      </div>
                    )}

                    <div className="space-y-1 text-[11px] font-mono text-[var(--hud-dim)]">
                      {selectedTask.events.map((ev, i) => (
                        <div key={i}>
                          [{fmtTime(ev.ts)}] {ev.text}
                        </div>
                      ))}
                    </div>

                    {selectedTask.error && (
                      <div className="p-2 rounded border border-red-500/40 bg-red-500/10 text-red-300 text-xs">
                        {selectedTask.error}
                      </div>
                    )}

                    {selectedTask.report && (
                      <div className="p-3 rounded border border-[var(--hud-border)] bg-[#010d14] text-xs text-[#d8f8ff] whitespace-pre-wrap max-h-64 overflow-y-auto leading-relaxed">
                        {selectedTask.report}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-2">
                    {snapshot?.tasks.length === 0 && (
                      <div className="text-center text-xs text-[var(--hud-dim)] py-6">
                        No background tasks yet.
                      </div>
                    )}
                    {snapshot?.tasks.map((t) => (
                      <button
                        key={t.id}
                        onClick={() => setSelectedTask(t)}
                        className="w-full text-left p-2.5 rounded border border-[var(--hud-border)] bg-[#00090f] hover:border-[var(--hud-pri)] transition space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#d8f8ff] truncate">{t.title}</span>
                          <span
                            className={`text-[10px] font-mono uppercase ${
                              t.status === 'done'
                                ? 'text-[#00ff88]'
                                : t.status === 'failed'
                                  ? 'text-red-400'
                                  : 'text-amber-300'
                            }`}
                          >
                            {t.status}
                          </span>
                        </div>
                        <div className="text-[10px] font-mono text-[var(--hud-dim)] flex justify-between">
                          <span>Agent: {t.agent}</span>
                          <span>{fmtTime(t.updatedAt)}</span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* TAB: ROUTINES */}
            {activeTab === 'routines' && (
              <div className="space-y-3">
                <form onSubmit={createRoutine} className="p-3 rounded border border-[var(--hud-border)] bg-[#00090f] space-y-2">
                  <div className="text-[10px] font-mono uppercase tracking-widest text-[var(--hud-dim)]">
                    New Routine / Reminder
                  </div>
                  <input
                    type="text"
                    value={routineName}
                    onChange={(e) => setRoutineName(e.target.value)}
                    placeholder="Routine name (e.g. Standup Check)"
                    className="w-full px-2.5 py-1.5 rounded border border-[var(--hud-border)] bg-[#010d14] text-xs text-[#d8f8ff] outline-none"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={routineKind}
                      onChange={(e) => setRoutineKind(e.target.value as RoutineKind)}
                      className="px-2 py-1.5 rounded border border-[var(--hud-border)] bg-[#010d14] text-xs text-[#d8f8ff]"
                    >
                      <option value="say">Speak / Notify</option>
                      <option value="prompt">Ask E.D.I.T.H</option>
                      <option value="task">Start Task</option>
                    </select>
                    <select
                      value={routineSchedule}
                      onChange={(e) => setRoutineSchedule(e.target.value as ScheduleType)}
                      className="px-2 py-1.5 rounded border border-[var(--hud-border)] bg-[#010d14] text-xs text-[#d8f8ff]"
                    >
                      <option value="interval">Every N mins</option>
                      <option value="daily">Daily at HH:MM</option>
                      <option value="once">Once in N mins</option>
                    </select>
                  </div>
                  {routineSchedule === 'daily' ? (
                    <input
                      type="time"
                      value={routineTime}
                      onChange={(e) => setRoutineTime(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded border border-[var(--hud-border)] bg-[#010d14] text-xs text-[#d8f8ff]"
                    />
                  ) : (
                    <input
                      type="number"
                      min={1}
                      max={1440}
                      value={routineInterval}
                      onChange={(e) => setRoutineInterval(Number(e.target.value) || 1)}
                      className="w-full px-2.5 py-1.5 rounded border border-[var(--hud-border)] bg-[#010d14] text-xs text-[#d8f8ff]"
                      placeholder="Minutes"
                    />
                  )}
                  <input
                    type="text"
                    value={routinePayload}
                    onChange={(e) => setRoutinePayload(e.target.value)}
                    placeholder="Reminder text or instruction..."
                    className="w-full px-2.5 py-1.5 rounded border border-[var(--hud-border)] bg-[#010d14] text-xs text-[#d8f8ff] outline-none"
                  />
                  <label className="flex items-center gap-2 text-[11px] text-[var(--hud-dim)]">
                    <input
                      type="checkbox"
                      checked={routineQuietAware}
                      onChange={(e) => setRoutineQuietAware(e.target.checked)}
                    />
                    Hold during Quiet Hours
                  </label>
                  <button
                    type="submit"
                    style={{ backgroundColor: accentColor }}
                    className="w-full py-1.5 rounded text-[#00060a] font-mono font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Routine
                  </button>
                </form>

                {/* Quiet hours toggle */}
                {config && (
                  <div className="p-2.5 rounded border border-[var(--hud-border)] bg-[#00090f] flex items-center justify-between text-xs">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={config.quietHours.enabled}
                        onChange={(e) =>
                          void updateConfig({
                            quietHours: { ...config.quietHours, enabled: e.target.checked },
                          })
                        }
                      />
                      <span className="font-mono text-[11px]">Quiet Hours</span>
                    </label>
                    <div className="flex items-center gap-1 text-[11px] font-mono">
                      <input
                        type="time"
                        value={config.quietHours.start}
                        onChange={(e) =>
                          void updateConfig({
                            quietHours: { ...config.quietHours, start: e.target.value },
                          })
                        }
                        className="bg-[#010d14] border border-[var(--hud-border)] rounded px-1 py-0.5"
                      />
                      <span>–</span>
                      <input
                        type="time"
                        value={config.quietHours.end}
                        onChange={(e) =>
                          void updateConfig({
                            quietHours: { ...config.quietHours, end: e.target.value },
                          })
                        }
                        className="bg-[#010d14] border border-[var(--hud-border)] rounded px-1 py-0.5"
                      />
                    </div>
                  </div>
                )}

                <div className="space-y-2">
                  {snapshot?.routines.map((r) => (
                    <div
                      key={r.id}
                      className="p-2.5 rounded border border-[var(--hud-border)] bg-[#00090f] space-y-1.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#d8f8ff]">{r.name}</span>
                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => void triggerRoutine(r.id)}
                            title="Run now"
                            className="p-1 rounded border border-[var(--hud-border)] hover:border-[var(--hud-pri)] text-[var(--hud-text)]"
                          >
                            <Play className="w-3 h-3" />
                          </button>
                          <button
                            onClick={() => void toggleRoutine(r.id, !r.enabled)}
                            className={`px-2 py-0.5 rounded text-[10px] font-mono uppercase border ${
                              r.enabled
                                ? 'border-[#00ff88]/50 text-[#00ff88] bg-[#00ff88]/10'
                                : 'border-[var(--hud-border)] text-[var(--hud-dim)]'
                            }`}
                          >
                            {r.enabled ? 'On' : 'Off'}
                          </button>
                          <button
                            onClick={() => void deleteRoutine(r.id)}
                            className="p-1 text-red-400 hover:text-red-300"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                      <div className="text-[11px] text-[#8ffcff]/80">{r.payload}</div>
                      <div className="text-[10px] font-mono text-[var(--hud-dim)] flex justify-between">
                        <span>
                          {r.kind} · {r.scheduleType}
                          {r.time ? ` @ ${r.time}` : r.intervalMinutes ? ` / ${r.intervalMinutes}m` : ''}
                        </span>
                        <span>Next: {fmtTime(r.nextRunAt)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* TAB: MEMORY & FILES */}
            {activeTab === 'memory' && (
              <div className="space-y-4">
                <form onSubmit={saveMemory} className="p-3 rounded border border-[var(--hud-border)] bg-[#00090f] space-y-2">
                  <div className="text-[10px] font-mono uppercase tracking-widest text-[var(--hud-dim)]">
                    Long-Term Context Memory
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={memCat}
                      onChange={(e) => setMemCat(e.target.value as MemoryCategory)}
                      className="px-2 py-1.5 rounded border border-[var(--hud-border)] bg-[#010d14] text-xs text-[#d8f8ff]"
                    >
                      {MEMORY_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={memKey}
                      onChange={(e) => setMemKey(e.target.value)}
                      placeholder="Key (e.g. timezone)"
                      className="px-2 py-1.5 rounded border border-[var(--hud-border)] bg-[#010d14] text-xs text-[#d8f8ff] outline-none"
                    />
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={memVal}
                      onChange={(e) => setMemVal(e.target.value)}
                      placeholder="Remembered value..."
                      className="flex-1 px-2.5 py-1.5 rounded border border-[var(--hud-border)] bg-[#010d14] text-xs text-[#d8f8ff] outline-none"
                    />
                    <button
                      type="submit"
                      style={{ backgroundColor: accentColor }}
                      className="px-3 py-1.5 rounded text-[#00060a] font-mono font-bold text-xs uppercase"
                    >
                      Save
                    </button>
                  </div>
                </form>

                <div className="space-y-2">
                  {snapshot &&
                    MEMORY_CATEGORIES.map((cat) => {
                      const entries = Object.entries(snapshot.memory[cat] || {});
                      if (entries.length === 0) return null;
                      return (
                        <div key={cat} className="space-y-1">
                          <div className="text-[10px] font-mono uppercase tracking-widest text-[var(--hud-dim)]">
                            {cat}
                          </div>
                          {entries.map(([k, v]) => (
                            <div
                              key={k}
                              className="px-2.5 py-1.5 rounded bg-[#00090f] border border-[var(--hud-border)] flex items-center justify-between gap-2 text-xs"
                            >
                              <div className="min-w-0">
                                <span className="font-mono text-[#d8f8ff]">{k}:</span>{' '}
                                <span className="text-[#8ffcff]">{v.value}</span>
                              </div>
                              <button
                                onClick={() => void deleteMemory(cat, k)}
                                className="text-red-400 hover:text-red-300 shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      );
                    })}
                </div>

                {/* File transfer section */}
                <div className="pt-2 border-t border-[var(--hud-border)] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-mono uppercase tracking-widest text-[var(--hud-dim)]">
                      Shared Transfer Vault ({snapshot?.files.length || 0})
                    </span>
                    <label className="px-2.5 py-1 rounded border border-[var(--hud-border)] bg-[#00090f] hover:border-[var(--hud-pri)] text-[11px] font-mono cursor-pointer flex items-center gap-1">
                      <FileUp className="w-3.5 h-3.5" /> Upload
                      <input type="file" className="hidden" onChange={uploadSharedFile} />
                    </label>
                  </div>
                  {snapshot?.files.map((f) => (
                    <div
                      key={f.id}
                      className="px-2.5 py-2 rounded bg-[#00090f] border border-[var(--hud-border)] flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0 truncate">
                        <div className="text-[#d8f8ff] truncate">{f.name}</div>
                        <div className="text-[10px] font-mono text-[var(--hud-dim)]">{fmtBytes(f.size)}</div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <a
                          href={`/api/files/${f.id}/download`}
                          className="text-[var(--hud-pri)] hover:opacity-80"
                          title="Download"
                        >
                          <Download className="w-4 h-4" />
                        </a>
                        <button
                          onClick={() => void deleteSharedFile(f.id)}
                          className="text-red-400 hover:text-red-300"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* TAB: REMOTE PAIRING */}
            {activeTab === 'remote' && (
              <div className="space-y-3">
                <div className="p-3 rounded border border-[var(--hud-border)] bg-[#00090f] space-y-2.5">
                  <div className="text-[10px] font-mono uppercase tracking-widest text-[var(--hud-dim)] flex items-center gap-1.5">
                    <QrCode className="w-3.5 h-3.5" /> One-Time Pairing Key
                  </div>
                  <div className="flex gap-2">
                    <select
                      value={pairPerm}
                      onChange={(e) => setPairPerm(e.target.value as PermissionLevel)}
                      className="flex-1 px-2 py-1.5 rounded border border-[var(--hud-border)] bg-[#010d14] text-xs text-[#d8f8ff]"
                    >
                      <option value="read_only">read_only</option>
                      <option value="assistant">assistant</option>
                      <option value="full_control">full_control</option>
                    </select>
                    <button
                      onClick={() => void generatePairingCode()}
                      style={{ backgroundColor: accentColor }}
                      className="px-3 py-1.5 rounded text-[#00060a] font-mono font-bold text-xs uppercase"
                    >
                      Generate Key
                    </button>
                  </div>

                  {pairingInfo && (
                    <div className="pt-2 flex flex-col items-center gap-2 text-center border-t border-[var(--hud-border)]">
                      <img
                        src={pairingInfo.qrDataUrl}
                        alt="Remote Pairing QR"
                        className="w-36 h-36 rounded border border-[var(--hud-border)]"
                      />
                      <div className="text-lg font-mono font-bold tracking-[0.28em] text-[#d8f8ff]">
                        {pairingInfo.code}
                      </div>
                      <div className="flex gap-2">
                        <button
                          onClick={() => {
                            void navigator.clipboard?.writeText(pairingInfo.remoteUrl);
                            setCopiedUrl(true);
                            setTimeout(() => setCopiedUrl(false), 2000);
                          }}
                          className="px-2.5 py-1 rounded border border-[var(--hud-border)] text-[11px] font-mono flex items-center gap-1"
                        >
                          {copiedUrl ? <Check className="w-3 h-3 text-[#00ff88]" /> : <Copy className="w-3 h-3" />}
                          Copy URL
                        </button>
                        <button
                          onClick={() => {
                            window.open(pairingInfo.remoteUrl, '_blank', 'noopener');
                          }}
                          className="px-2.5 py-1 rounded border border-[var(--hud-border)] text-[11px] font-mono flex items-center gap-1"
                        >
                          <ExternalLink className="w-3 h-3" /> Open Tab
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Paired Devices */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-mono uppercase tracking-widest text-[var(--hud-dim)]">
                      Paired Devices ({snapshot?.devices.length || 0})
                    </span>
                    {(snapshot?.devices.length || 0) > 0 && (
                      <button
                        onClick={() => void revokeAllDevices()}
                        className="text-[10px] font-mono uppercase text-red-400 hover:text-red-300"
                      >
                        Revoke All
                      </button>
                    )}
                  </div>
                  {snapshot?.devices.map((d) => (
                    <div
                      key={d.id}
                      className="p-2.5 rounded border border-[var(--hud-border)] bg-[#00090f] flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="text-[#d8f8ff] font-semibold truncate">{d.name}</div>
                        <div className="text-[10px] font-mono text-[var(--hud-dim)]">
                          {d.revoked ? 'REVOKED' : `Last seen ${fmtTime(d.lastSeen)}`}
                        </div>
                      </div>
                      {!d.revoked && (
                        <div className="flex items-center gap-1.5">
                          <select
                            value={d.permission}
                            onChange={(e) =>
                              void changeDevicePermission(d.id, e.target.value as PermissionLevel)
                            }
                            className="px-1.5 py-1 rounded border border-[var(--hud-border)] bg-[#010d14] text-[10px] font-mono"
                          >
                            <option value="read_only">read_only</option>
                            <option value="assistant">assistant</option>
                            <option value="full_control">full_control</option>
                          </select>
                          <button
                            onClick={() => void revokeDevice(d.id)}
                            className="px-2 py-1 rounded border border-red-500/40 text-red-400 text-[10px] font-mono uppercase"
                          >
                            Revoke
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>

                {/* Audit Trail */}
                {(snapshot?.audit.length || 0) > 0 && (
                  <div className="space-y-1">
                    <div className="text-[10px] font-mono uppercase tracking-widest text-[var(--hud-dim)]">
                      Remote Audit Log
                    </div>
                    {snapshot?.audit
                      .slice(-12)
                      .reverse()
                      .map((a, i) => (
                        <div
                          key={i}
                          className="px-2 py-1 rounded bg-[#00090f] border border-[var(--hud-border)]/50 text-[10px] font-mono flex justify-between gap-2"
                        >
                          <span className="truncate">
                            [{a.deviceName}] {a.action}: {a.detail}
                          </span>
                          <span className={a.ok ? 'text-[#00ff88]' : 'text-red-400'}>
                            {a.ok ? 'OK' : 'ERR'}
                          </span>
                        </div>
                      ))}
                  </div>
                )}
              </div>
            )}

            {/* TAB: CUSTOMISE HUD */}
            {activeTab === 'customise' && config && (
              <div className="space-y-4">
                <div className="p-3 rounded border border-[var(--hud-border)] bg-[#00090f] space-y-2">
                  <div className="text-[10px] font-mono uppercase tracking-widest text-[var(--hud-dim)]">
                    Assistant Designation
                  </div>
                  <input
                    type="text"
                    value={config.assistantName}
                    onChange={(e) => void updateConfig({ assistantName: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded border border-[var(--hud-border)] bg-[#010d14] text-xs text-[#d8f8ff] outline-none"
                  />
                </div>

                <div className="p-3 rounded border border-[var(--hud-border)] bg-[#00090f] space-y-2.5">
                  <div className="text-[10px] font-mono uppercase tracking-widest text-[var(--hud-dim)]">
                    HUD Accent Colour
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {ACCENT_PRESETS.map((p) => (
                      <button
                        key={p.hex}
                        onClick={() => void updateConfig({ uiColor: p.hex })}
                        className="px-2.5 py-1.5 rounded border text-[11px] font-mono flex items-center gap-1.5"
                        style={{
                          borderColor: config.uiColor === p.hex ? p.hex : 'var(--hud-border)',
                        }}
                      >
                        <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: p.hex }} />
                        {p.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="p-3 rounded border border-[var(--hud-border)] bg-[#00090f] space-y-2">
                  <div className="text-[10px] font-mono uppercase tracking-widest text-[var(--hud-dim)]">
                    Core Centrepiece Style
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {(['reactor', 'face'] as const).map((st) => (
                      <button
                        key={st}
                        onClick={() => void updateConfig({ hudStyle: st })}
                        className={`py-2 rounded border text-xs font-mono uppercase ${
                          config.hudStyle === st
                            ? 'border-[var(--hud-pri)] bg-[#011826] text-[#d8f8ff]'
                            : 'border-[var(--hud-border)] text-[var(--hud-dim)]'
                        }`}
                      >
                        {st === 'reactor' ? 'Arc Reactor' : 'Holo Lattice'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

export default App;
