import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Lock,
  Paperclip,
  Send,
  ShieldCheck,
  Volume2,
  VolumeX,
  Volume1,
  Play,
  SkipForward,
  SkipBack,
  Download,
} from 'lucide-react';
import type { FileSummary, PermissionLevel } from '../types';

interface RemoteClientViewProps {
  initialKey?: string;
  onExitRemote: () => void;
}

const AES_SALT = 'JARVIS-DASHBOARD-v1';
const KDF_ROUNDS = 200_000;

async function deriveWebAesKey(sessionKey: string): Promise<CryptoKey | null> {
  if (!window.crypto?.subtle) return null;
  try {
    const enc = new TextEncoder();
    const base = await crypto.subtle.importKey(
      'raw',
      enc.encode(sessionKey),
      'PBKDF2',
      false,
      ['deriveKey'],
    );
    return await crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt: enc.encode(AES_SALT),
        iterations: KDF_ROUNDS,
        hash: 'SHA-256',
      },
      base,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt'],
    );
  } catch {
    return null;
  }
}

async function encryptPayload(key: CryptoKey | null, plaintext: string): Promise<string | null> {
  if (!key) return null;
  try {
    const nonce = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv: nonce },
        key,
        new TextEncoder().encode(plaintext),
      ),
    );
    const out = new Uint8Array(nonce.length + ct.length);
    out.set(nonce, 0);
    out.set(ct, nonce.length);
    let bin = '';
    for (const b of out) bin += String.fromCharCode(b);
    return btoa(bin);
  } catch {
    return null;
  }
}

export const RemoteClientView: React.FC<RemoteClientViewProps> = ({
  initialKey = '',
  onExitRemote,
}) => {
  const [pairingCode, setPairingCode] = useState(initialKey.toUpperCase());
  const [deviceName, setDeviceName] = useState('Web Remote Client');
  const [token, setToken] = useState<string>(() => sessionStorage.getItem('edith_remote_token') || '');
  const [permission, setPermission] = useState<PermissionLevel>(
    () => (sessionStorage.getItem('edith_remote_perm') as PermissionLevel) || 'assistant',
  );
  const [aesKey, setAesKey] = useState<CryptoKey | null>(null);
  const [authError, setAuthError] = useState('');
  const [pairingLoading, setPairingLoading] = useState(false);

  const [wsConnected, setWsConnected] = useState(false);
  const [feed, setFeed] = useState<{ role: string; text: string; ts: number }[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [files, setFiles] = useState<FileSummary[]>([]);
  const [actionToast, setActionToast] = useState('');

  useEffect(() => {
    const savedSessionKey = sessionStorage.getItem('edith_remote_key');
    if (savedSessionKey) {
      void deriveWebAesKey(savedSessionKey).then(setAesKey);
    }
  }, []);

  useEffect(() => {
    if (initialKey && !token) {
      void handlePair(initialKey);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialKey]);

  useEffect(() => {
    if (!token) return;
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    const ws = new WebSocket(`${proto}://${window.location.host}/api/v1/events?token=${encodeURIComponent(token)}`);

    ws.onopen = () => {
      setWsConnected(true);
      void refreshFiles(token);
    };
    ws.onclose = () => {
      setWsConnected(false);
    };
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'message') {
          setFeed((prev) => [...prev, { role: msg.role, text: msg.text, ts: msg.ts || Date.now() }]);
        } else if (msg.type === 'file_received') {
          void refreshFiles(token);
        }
      } catch {
        // ignore malformed event
      }
    };

    return () => ws.close();
  }, [token]);

  async function refreshFiles(tok: string) {
    try {
      const res = await fetch('/api/v1/files', {
        headers: { Authorization: `Bearer ${tok}` },
      });
      if (res.ok) {
        const data = await res.json();
        setFiles(data.files || []);
      }
    } catch {
      // ignore
    }
  }

  async function handlePair(overrideCode?: string) {
    const code = (overrideCode ?? pairingCode).trim().toUpperCase();
    if (code.length < 6) {
      setAuthError('Enter the 8-character pairing code from the HUD.');
      return;
    }
    setPairingLoading(true);
    setAuthError('');
    try {
      const res = await fetch('/api/v1/pair', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, name: deviceName }),
      });
      const data = await res.json();
      if (!res.ok) {
        setAuthError(data.error || 'Invalid or expired code.');
        return;
      }
      sessionStorage.setItem('edith_remote_token', data.token);
      sessionStorage.setItem('edith_remote_key', data.sessionKey || code);
      sessionStorage.setItem('edith_remote_perm', data.permission);
      setToken(data.token);
      setPermission(data.permission);
      const derived = await deriveWebAesKey(data.sessionKey || code);
      setAesKey(derived);
    } catch {
      setAuthError('Connection error while pairing.');
    } finally {
      setPairingLoading(false);
    }
  }

  function disconnect() {
    sessionStorage.removeItem('edith_remote_token');
    sessionStorage.removeItem('edith_remote_key');
    sessionStorage.removeItem('edith_remote_perm');
    setToken('');
    setAesKey(null);
    setFeed([]);
  }

  async function sendCommand(e: React.FormEvent) {
    e.preventDefault();
    const txt = input.trim();
    if (!txt || sending) return;
    setSending(true);
    setInput('');
    try {
      const enc = await encryptPayload(aesKey, txt);
      const res = await fetch('/api/v1/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(enc ? { enc } : { text: txt }),
      });
      const data = await res.json();
      if (!res.ok) {
        setFeed((prev) => [
          ...prev,
          { role: 'system', text: `Error: ${data.error || 'Command failed'}`, ts: Date.now() },
        ]);
      }
    } catch {
      setFeed((prev) => [
        ...prev,
        { role: 'system', text: 'Connection error sending command.', ts: Date.now() },
      ]);
    } finally {
      setSending(false);
    }
  }

  async function triggerQuickAction(name: string) {
    try {
      const res = await fetch(`/api/v1/actions/${name}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: '{}',
      });
      const data = await res.json();
      setActionToast(data.message || data.error || 'Action sent');
      setTimeout(() => setActionToast(''), 3000);
    } catch {
      setActionToast('Failed to send quick action');
    }
  }

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch('/api/v1/files', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: fd,
    });
    if (res.ok) {
      setActionToast(`Uploaded ${file.name}`);
      await refreshFiles(token);
      setTimeout(() => setActionToast(''), 3000);
    }
    e.target.value = '';
  }

  if (!token) {
    return (
      <div className="min-h-screen bg-[#07090f] text-[#dde3ed] flex flex-col items-center justify-center p-4">
        <button
          onClick={onExitRemote}
          className="mb-6 flex items-center gap-2 text-xs uppercase tracking-widest text-[#5e6a7e] hover:text-white transition"
        >
          <ArrowLeft className="w-4 h-4" /> Back to Main HUD
        </button>
        <div className="w-full max-w-sm rounded-2xl bg-white/[0.04] border border-white/[0.08] p-8 text-center">
          <div className="text-2xl font-bold tracking-[0.35em] mb-1">
            <span className="text-indigo-400">E</span>DITH
          </div>
          <div className="text-[11px] uppercase tracking-[0.25em] text-[#5e6a7e] mb-6">
            Phone & Remote Access
          </div>
          <p className="text-xs text-[#5e6a7e] mb-5 leading-relaxed">
            Open <strong className="text-[#dde3ed]">Remote Pairing</strong> in the main HUD to generate a one-time 8-character pairing code.
          </p>
          <input
            type="text"
            value={deviceName}
            onChange={(e) => setDeviceName(e.target.value)}
            placeholder="Device Name"
            className="w-full mb-3 px-3 py-2 rounded-lg bg-white/[0.05] border border-white/10 text-xs text-center outline-none focus:border-indigo-500"
          />
          <input
            type="text"
            maxLength={8}
            value={pairingCode}
            onChange={(e) => setPairingCode(e.target.value.toUpperCase().replace(/[^A-Z2-9]/g, ''))}
            placeholder="8-CHAR KEY"
            className="w-full mb-3 px-3 py-4 rounded-xl bg-white/[0.05] border border-white/10 text-2xl font-mono font-bold tracking-[0.3em] text-center uppercase outline-none focus:border-indigo-500"
          />
          {authError && <div className="text-xs text-red-400 mb-3">{authError}</div>}
          <button
            onClick={() => void handlePair()}
            disabled={pairingLoading}
            className="w-full py-3 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-bold tracking-[0.25em] uppercase transition disabled:opacity-50"
          >
            {pairingLoading ? 'PAIRING...' : 'CONNECT'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#07090f] text-[#dde3ed] flex flex-col">
      <header className="flex items-center justify-between px-4 py-3 border-b border-white/[0.07] bg-[#07090f]/95">
        <div className="flex items-center gap-3">
          <button
            onClick={onExitRemote}
            className="p-1.5 rounded-lg border border-white/10 text-[#5e6a7e] hover:text-white"
            title="Return to Main HUD"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <span className="font-bold tracking-[0.28em] text-sm">
            <span className="text-indigo-400">E</span>DITH REMOTE
          </span>
          <span
            className={`text-[10px] px-2.5 py-0.5 rounded-full font-semibold uppercase tracking-wider border ${
              wsConnected
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
                : 'bg-white/5 border-white/10 text-[#5e6a7e]'
            }`}
          >
            {wsConnected ? 'Live' : 'Connecting'}
          </span>
          <span className="text-[10px] px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/25 text-emerald-400 font-mono flex items-center gap-1">
            <ShieldCheck className="w-3 h-3" /> {aesKey ? 'AES-GCM' : 'TLS'}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-mono uppercase px-2 py-1 rounded bg-white/5 text-indigo-300">
            {permission}
          </span>
          <button
            onClick={disconnect}
            className="text-[10px] uppercase tracking-wider px-2.5 py-1 rounded border border-red-500/30 text-red-400 hover:bg-red-500/10"
          >
            Disconnect
          </button>
        </div>
      </header>

      {actionToast && (
        <div className="mx-auto mt-2 px-4 py-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-xs">
          {actionToast}
        </div>
      )}

      <div className="flex-1 max-w-3xl w-full mx-auto flex flex-col p-4 gap-4 overflow-hidden">
        {/* Quick actions bar */}
        <div className="grid grid-cols-4 sm:grid-cols-7 gap-2">
          {[
            { id: 'volume_down', icon: Volume1, label: 'Vol -' },
            { id: 'volume_mute', icon: VolumeX, label: 'Mute' },
            { id: 'volume_up', icon: Volume2, label: 'Vol +' },
            { id: 'media_previous', icon: SkipBack, label: 'Prev' },
            { id: 'media_play_pause', icon: Play, label: 'Play' },
            { id: 'media_next', icon: SkipForward, label: 'Next' },
            { id: 'lock', icon: Lock, label: 'Lock' },
          ].map((act) => {
            const Icon = act.icon;
            return (
              <button
                key={act.id}
                onClick={() => void triggerQuickAction(act.id)}
                className="flex flex-col items-center justify-center gap-1 py-2 px-1 rounded-xl bg-white/[0.04] border border-white/[0.07] hover:border-indigo-400/50 text-xs text-[#9aa8bf] hover:text-white transition"
              >
                <Icon className="w-4 h-4" />
                <span className="text-[10px]">{act.label}</span>
              </button>
            );
          })}
        </div>

        {/* Feed */}
        <div className="flex-1 overflow-y-auto rounded-xl bg-white/[0.02] border border-white/[0.06] p-4 flex flex-col gap-3 min-h-[240px]">
          {feed.length === 0 && (
            <div className="text-center text-xs text-[#5e6a7e] my-auto">
              Remote session active. Send an encrypted command below or upload a file.
            </div>
          )}
          {feed.map((m, idx) => (
            <div
              key={idx}
              className={`max-w-[82%] px-3.5 py-2.5 rounded-xl text-sm leading-relaxed ${
                m.role === 'user'
                  ? 'self-end bg-white/[0.06] border border-white/10'
                  : m.role === 'assistant'
                    ? 'self-start bg-indigo-500/15 border border-indigo-400/25'
                    : 'self-center text-xs text-[#5e6a7e]'
              }`}
            >
              {m.role !== 'system' && (
                <div className="text-[9px] uppercase tracking-widest opacity-50 mb-1">
                  {m.role === 'user' ? 'You (Remote)' : 'E.D.I.T.H'}
                </div>
              )}
              <div className="whitespace-pre-wrap">{m.text}</div>
            </div>
          ))}
        </div>

        {/* Shared files strip */}
        {files.length > 0 && (
          <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-3">
            <div className="text-[10px] uppercase tracking-widest text-[#5e6a7e] mb-2">
              Shared Files ({files.length})
            </div>
            <div className="flex flex-wrap gap-2">
              {files.map((f) => (
                <a
                  key={f.id}
                  href={`/api/v1/files/${encodeURIComponent(f.name)}?token=${encodeURIComponent(token)}`}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white/[0.05] border border-white/10 text-xs hover:border-indigo-400"
                >
                  <Download className="w-3 h-3 text-indigo-400" />
                  <span className="truncate max-w-[160px]">{f.name}</span>
                </a>
              ))}
            </div>
          </div>
        )}

        {/* Composer */}
        <form onSubmit={sendCommand} className="flex items-center gap-2">
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Send encrypted command to E.D.I.T.H..."
            className="flex-1 px-4 py-3 rounded-xl bg-white/[0.04] border border-white/10 text-sm outline-none focus:border-indigo-500"
          />
          <label className="p-3 rounded-xl bg-white/[0.04] border border-white/10 text-[#9aa8bf] hover:text-white cursor-pointer">
            <Paperclip className="w-4 h-4" />
            <input type="file" className="hidden" onChange={handleFileUpload} />
          </label>
          <button
            type="submit"
            disabled={sending}
            className="px-4 py-3 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-bold tracking-wider uppercase flex items-center gap-1.5 disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" /> Send
          </button>
        </form>
      </div>
    </div>
  );
};
