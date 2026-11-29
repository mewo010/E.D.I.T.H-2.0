import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import multer from 'multer';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  ACTION_PERMISSION,
  type AgentName,
  type MemoryCategory,
  type PairedDevice,
  type PermissionLevel,
  type RoutineItem,
  computeNextRun,
  decryptAesGcm,
  safeFilename,
  store,
} from './server/store.ts';
import { enqueueTask, handleAssistantTurn } from './server/gemini.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES },
});

function bearerToken(req: Request): string {
  const auth = req.headers.authorization || '';
  if (auth.toLowerCase().startsWith('bearer ')) {
    return auth.slice(7).trim();
  }
  const alt = req.headers['x-device-token'];
  return typeof alt === 'string' ? alt.trim() : '';
}

function guardDevice(
  req: Request,
  res: Response,
  needed: PermissionLevel,
): PairedDevice | null {
  const token = bearerToken(req);
  const device = store.authenticateDevice(token);
  if (!device) {
    res.status(401).json({ error: 'unauthorized' });
    return null;
  }
  if (!store.allows(device, needed)) {
    res.status(403).json({ error: 'forbidden', needs: needed });
    return null;
  }
  return device;
}

async function processUserTurn(
  text: string,
  source: 'hud' | 'remote' | 'routine',
  imageBase64?: string,
  imageMimeType?: string,
) {
  const preview =
    imageBase64 && imageMimeType
      ? `data:${imageMimeType};base64,${imageBase64}`
      : undefined;
  store.addMessage('user', text, source, preview);
  store.setAssistantState('thinking');

  try {
    const result = await handleAssistantTurn(text, imageBase64, imageMimeType);
    for (const act of result.actionsExecuted) {
      store.addLog(`ACTION: ${act}`, 'action');
    }
    store.setAssistantState('speaking');
    const replyMsg = store.addMessage('assistant', result.reply, source);
    setTimeout(() => {
      if (store.assistantState === 'speaking') {
        store.setAssistantState('idle');
      }
    }, 1500);
    return { ok: true, reply: replyMsg.text, actions: result.actionsExecuted };
  } catch (err) {
    store.setAssistantState('idle');
    const message = err instanceof Error ? err.message : String(err);
    store.addLog(`GEMINI ERROR: ${message}`, 'error');
    throw err;
  }
}

async function fireRoutine(r: RoutineItem): Promise<void> {
  const now = Date.now();
  r.lastRunAt = now;
  if (r.scheduleType === 'once') {
    r.enabled = false;
    r.nextRunAt = null;
  } else {
    r.nextRunAt = computeNextRun(
      r.scheduleType,
      { time: r.time, intervalMinutes: r.intervalMinutes, atTs: r.atTs },
      now,
    );
  }
  store.addLog(`ROUTINE FIRED: ${r.name}`, 'action');
  store.broadcastHud({ type: 'routines_updated', routines: store.routines });

  if (r.kind === 'say') {
    store.addMessage('assistant', r.payload, 'routine');
    store.broadcastHud({ type: 'routine_alert', routine: r });
    return;
  }

  if (r.kind === 'task') {
    enqueueTask(r.payload, 'general', r.name);
    return;
  }

  if (r.kind === 'prompt') {
    try {
      await processUserTurn(r.payload, 'routine');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      store.addMessage(
        'system',
        `Routine "${r.name}" could not run AI prompt: ${msg}`,
        'routine',
      );
    }
  }
}

function startRoutineScheduler() {
  setInterval(() => {
    const now = Date.now();
    const quiet = store.isQuietHoursNow(now);
    for (const r of store.routines) {
      if (!r.enabled || !r.nextRunAt) continue;
      if (r.quietAware && quiet) continue;
      if (now >= r.nextRunAt) {
        void fireRoutine(r);
      }
    }
  }, 5000);
}

async function createServer() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '15mb' }));

  // ── Core HUD Routes ────────────────────────────────────────────────────────
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      assistantName: store.config.assistantName,
      hasGeminiKey: Boolean(process.env.GEMINI_API_KEY),
    });
  });

  app.get('/api/state', (_req, res) => {
    res.json(store.snapshot());
  });

  app.post('/api/chat', async (req, res) => {
    const text = String(req.body?.text || '').trim();
    const imageBase64 = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64 : undefined;
    const imageMimeType =
      typeof req.body?.imageMimeType === 'string' ? req.body.imageMimeType : undefined;

    if (!text && !imageBase64) {
      res.status(400).json({ error: 'Message text or image is required.' });
      return;
    }

    try {
      const result = await processUserTurn(
        text || 'Describe and analyze this image.',
        'hud',
        imageBase64,
        imageMimeType,
      );
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const status = message.includes('GEMINI_API_KEY') ? 503 : 500;
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/config', (req, res) => {
    const body = req.body || {};
    if (typeof body.assistantName === 'string' && body.assistantName.trim()) {
      store.config.assistantName = body.assistantName.trim().slice(0, 32);
    }
    if (typeof body.uiColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.uiColor.trim())) {
      store.config.uiColor = body.uiColor.trim();
    }
    if (body.hudStyle === 'reactor' || body.hudStyle === 'face') {
      store.config.hudStyle = body.hudStyle;
    }
    if (typeof body.voiceEnabled === 'boolean') {
      store.config.voiceEnabled = body.voiceEnabled;
    }
    if (body.quietHours && typeof body.quietHours === 'object') {
      store.config.quietHours = {
        enabled: Boolean(body.quietHours.enabled),
        start: String(body.quietHours.start || '23:00'),
        end: String(body.quietHours.end || '07:00'),
      };
    }
    store.addLog('CFG: HUD configuration updated', 'info');
    store.broadcastHud({ type: 'config_updated', config: store.config });
    res.json({ ok: true, config: store.config });
  });

  // ── Memory ─────────────────────────────────────────────────────────────────
  app.post('/api/memory', (req, res) => {
    const category = String(req.body?.category || 'notes') as MemoryCategory;
    const key = String(req.body?.key || '').trim();
    const value = String(req.body?.value || '').trim();
    const validCats: MemoryCategory[] = [
      'identity',
      'preferences',
      'projects',
      'relationships',
      'wishes',
      'notes',
    ];
    if (!validCats.includes(category) || !key || !value) {
      res.status(400).json({ error: 'Valid category, key, and value are required.' });
      return;
    }
    store.saveMemory(category, key, value);
    res.json({ ok: true, memory: store.memory });
  });

  app.delete('/api/memory/:category/:key', (req, res) => {
    const category = req.params.category as MemoryCategory;
    const key = req.params.key;
    const removed = store.deleteMemory(category, key);
    if (!removed) {
      res.status(404).json({ error: 'Memory entry not found.' });
      return;
    }
    res.json({ ok: true, memory: store.memory });
  });

  // ── Background Tasks ───────────────────────────────────────────────────────
  app.get('/api/tasks', (_req, res) => {
    res.json({ tasks: store.tasks });
  });

  app.post('/api/tasks', (req, res) => {
    const prompt = String(req.body?.prompt || '').trim();
    const agent: AgentName = req.body?.agent === 'researcher' ? 'researcher' : 'general';
    const title = String(req.body?.title || '').trim();
    if (!prompt) {
      res.status(400).json({ error: 'Task prompt is required.' });
      return;
    }
    const task = enqueueTask(prompt, agent, title);
    res.json({ ok: true, task });
  });

  app.post('/api/tasks/:id/steer', (req, res) => {
    const task = store.tasks.find((t) => t.id === req.params.id);
    if (!task) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    const note = String(req.body?.note || '').trim();
    if (!note) {
      res.status(400).json({ error: 'Steering note is required.' });
      return;
    }
    task.steerNotes.push(note);
    task.events.push({ ts: Date.now(), kind: 'steer', text: `Steering: ${note}` });
    task.updatedAt = Date.now();
    store.broadcastHud({ type: 'tasks_updated', tasks: store.tasks });
    res.json({ ok: true, task });
  });

  app.post('/api/tasks/:id/cancel', (req, res) => {
    const task = store.tasks.find((t) => t.id === req.params.id);
    if (!task) {
      res.status(404).json({ error: 'Task not found.' });
      return;
    }
    if (task.status === 'queued' || task.status === 'running') {
      task.status = 'cancelled';
      task.updatedAt = Date.now();
      task.events.push({ ts: Date.now(), kind: 'state', text: 'Cancelled by operator.' });
      store.addLog(`TASK CANCELLED: "${task.title}"`, 'warn');
      store.broadcastHud({ type: 'tasks_updated', tasks: store.tasks });
    }
    res.json({ ok: true, task });
  });

  // ── Routines ───────────────────────────────────────────────────────────────
  app.get('/api/routines', (_req, res) => {
    res.json({ routines: store.routines });
  });

  app.post('/api/routines', (req, res) => {
    const name = String(req.body?.name || '').trim();
    const payload = String(req.body?.payload || '').trim();
    const kind =
      req.body?.kind === 'prompt' || req.body?.kind === 'task' ? req.body.kind : 'say';
    const scheduleType =
      req.body?.scheduleType === 'once' ||
      req.body?.scheduleType === 'daily' ||
      req.body?.scheduleType === 'interval'
        ? req.body.scheduleType
        : 'interval';
    const intervalMinutes = Number(req.body?.intervalMinutes) || 30;
    const time = typeof req.body?.time === 'string' ? req.body.time : '09:00';
    const quietAware = Boolean(req.body?.quietAware);

    if (!name || !payload) {
      res.status(400).json({ error: 'Routine name and payload are required.' });
      return;
    }

    const routine: RoutineItem = {
      id: 'r-' + crypto.randomBytes(3).toString('hex'),
      name,
      kind,
      payload,
      scheduleType,
      time: scheduleType === 'daily' ? time : undefined,
      intervalMinutes: scheduleType !== 'daily' ? intervalMinutes : undefined,
      atTs: scheduleType === 'once' ? Date.now() + intervalMinutes * 60_000 : undefined,
      enabled: true,
      quietAware,
      lastRunAt: null,
      nextRunAt: computeNextRun(scheduleType, {
        time,
        intervalMinutes,
        atTs: scheduleType === 'once' ? Date.now() + intervalMinutes * 60_000 : undefined,
      }),
    };
    store.routines.push(routine);
    store.addLog(`ROUTINE: Created "${routine.name}"`, 'action');
    store.broadcastHud({ type: 'routines_updated', routines: store.routines });
    res.json({ ok: true, routine });
  });

  app.patch('/api/routines/:id', (req, res) => {
    const routine = store.routines.find((r) => r.id === req.params.id);
    if (!routine) {
      res.status(404).json({ error: 'Routine not found.' });
      return;
    }
    if (typeof req.body?.enabled === 'boolean') {
      routine.enabled = req.body.enabled;
      if (routine.enabled) {
        routine.nextRunAt = computeNextRun(routine.scheduleType, {
          time: routine.time,
          intervalMinutes: routine.intervalMinutes,
          atTs: routine.atTs,
        });
      }
    }
    store.broadcastHud({ type: 'routines_updated', routines: store.routines });
    res.json({ ok: true, routine });
  });

  app.post('/api/routines/:id/trigger', async (req, res) => {
    const routine = store.routines.find((r) => r.id === req.params.id);
    if (!routine) {
      res.status(404).json({ error: 'Routine not found.' });
      return;
    }
    await fireRoutine(routine);
    res.json({ ok: true, routine });
  });

  app.delete('/api/routines/:id', (req, res) => {
    const idx = store.routines.findIndex((r) => r.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Routine not found.' });
      return;
    }
    const [removed] = store.routines.splice(idx, 1);
    store.addLog(`ROUTINE: Deleted "${removed.name}"`, 'info');
    store.broadcastHud({ type: 'routines_updated', routines: store.routines });
    res.json({ ok: true });
  });

  // ── Remote Key Generation (HUD Control) ────────────────────────────────────
  app.post('/api/remote/code', (req, res) => {
    const perm = req.body?.permission;
    const permission: PermissionLevel =
      perm === 'read_only' || perm === 'full_control' ? perm : 'assistant';
    const code = store.generatePairingCode(600, permission);
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
    const proto = forwardedProto || req.protocol || 'http';
    const host = req.get('x-forwarded-host') || req.get('host');
    const origin = `${proto}://${host}`;
    res.json({
      ok: true,
      code,
      permission,
      expiresInSeconds: 600,
      remoteUrl: `${origin}/?mode=remote&key=${code}`,
      pairUri: `edith://pair?url=${encodeURIComponent(origin)}&code=${code}`,
    });
  });

  app.post('/api/remote/devices/:id/permission', (req, res) => {
    const dev = store.devices.get(req.params.id);
    if (!dev) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    const perm = req.body?.permission;
    if (perm !== 'read_only' && perm !== 'assistant' && perm !== 'full_control') {
      res.status(400).json({ error: 'Invalid permission' });
      return;
    }
    dev.permission = perm;
    store.recordAudit(dev, 'permission', perm, true);
    store.broadcastHud({ type: 'devices_updated', devices: store.listPublicDevices() });
    res.json({ ok: true, devices: store.listPublicDevices() });
  });

  app.post('/api/remote/devices/:id/revoke', (req, res) => {
    const dev = store.devices.get(req.params.id);
    if (!dev) {
      res.status(404).json({ error: 'Device not found' });
      return;
    }
    dev.revoked = true;
    store.recordAudit(dev, 'revoke', 'Revoked from HUD', true);
    store.broadcastHud({ type: 'devices_updated', devices: store.listPublicDevices() });
    res.json({ ok: true, devices: store.listPublicDevices() });
  });

  app.post('/api/remote/revoke-all', (_req, res) => {
    let count = 0;
    for (const dev of store.devices.values()) {
      if (!dev.revoked) {
        dev.revoked = true;
        count++;
      }
    }
    store.webSessions.clear();
    store.recordAudit(null, 'revoke_all', `${count} devices revoked from HUD`, true);
    store.broadcastHud({ type: 'devices_updated', devices: store.listPublicDevices() });
    res.json({ ok: true, revoked: count });
  });

  // ── Shared File Upload / Download (HUD & Remote) ───────────────────────────
  app.get('/api/files', (_req, res) => {
    res.json({
      files: store.uploads.map((f) => ({
        id: f.id,
        name: f.name,
        size: f.size,
        mimeType: f.mimeType,
        uploadedAt: f.uploadedAt,
      })),
    });
  });

  app.post('/api/upload', upload.single('file'), (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: 'No file provided.' });
      return;
    }
    const cleanName = safeFilename(req.file.originalname);
    const record = {
      id: 'f-' + crypto.randomBytes(4).toString('hex'),
      name: cleanName,
      size: req.file.size,
      mimeType: req.file.mimetype || 'application/octet-stream',
      data: req.file.buffer,
      uploadedAt: Date.now(),
    };
    store.uploads.unshift(record);
    store.addLog(`FILE: Stored "${cleanName}" (${req.file.size} bytes)`, 'info');
    store.broadcastHud({
      type: 'files_updated',
      files: store.uploads.map((f) => ({
        id: f.id,
        name: f.name,
        size: f.size,
        mimeType: f.mimeType,
        uploadedAt: f.uploadedAt,
      })),
    });
    store.broadcastDeviceEvent({ type: 'file_received', name: cleanName, size: req.file.size }, 'read_only');
    res.json({ ok: true, id: record.id, name: record.name, size: record.size });
  });

  app.get('/api/files/:id/download', (req, res) => {
    const file = store.uploads.find((f) => f.id === req.params.id || f.name === req.params.id);
    if (!file) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    res.setHeader('Content-Type', file.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${file.name}"`);
    res.send(file.data);
  });

  app.delete('/api/files/:id', (req, res) => {
    const idx = store.uploads.findIndex((f) => f.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: 'File not found.' });
      return;
    }
    store.uploads.splice(idx, 1);
    store.broadcastHud({
      type: 'files_updated',
      files: store.uploads.map((f) => ({
        id: f.id,
        name: f.name,
        size: f.size,
        mimeType: f.mimeType,
        uploadedAt: f.uploadedAt,
      })),
    });
    res.json({ ok: true });
  });

  // ── Ported Phone Dashboard /api/v1/* API (dashboard/api_v1.py) ─────────────
  app.post('/api/v1/pair', (req, res) => {
    const code = String(req.body?.code || '');
    const name = String(req.body?.name || req.body?.device_name || 'Phone Browser');
    const paired = store.pairDevice(code, name);
    if (!paired) {
      res.status(401).json({ error: 'invalid or expired code' });
      return;
    }
    res.json({
      ok: true,
      device: paired.device,
      token: paired.token,
      sessionKey: paired.sessionKey,
      permission: paired.device.permission,
    });
  });

  app.get('/api/v1/info', (req, res) => {
    const device = guardDevice(req, res, 'read_only');
    if (!device) return;
    res.json({
      version: 'v1',
      permission: device.permission,
      device: store.publicDevice(device),
    });
  });

  app.get('/api/v1/devices', (req, res) => {
    const device = guardDevice(req, res, 'read_only');
    if (!device) return;
    res.json({ devices: store.listPublicDevices() });
  });

  app.patch('/api/v1/devices/:id', (req, res) => {
    const caller = guardDevice(req, res, 'full_control');
    if (!caller) return;
    const target = store.devices.get(req.params.id);
    if (!target) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    const perm = req.body?.permission;
    if (perm !== 'read_only' && perm !== 'assistant' && perm !== 'full_control') {
      res.status(400).json({ error: 'unknown permission' });
      return;
    }
    target.permission = perm;
    store.recordAudit(target, 'permission', perm, true);
    store.broadcastHud({ type: 'devices_updated', devices: store.listPublicDevices() });
    res.json({ ok: true, permission: perm });
  });

  app.delete('/api/v1/devices/:id', (req, res) => {
    const caller = guardDevice(req, res, 'full_control');
    if (!caller) return;
    const target = store.devices.get(req.params.id);
    if (!target) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    target.revoked = true;
    store.recordAudit(target, 'revoke', '', true);
    store.broadcastHud({ type: 'devices_updated', devices: store.listPublicDevices() });
    res.json({ ok: true });
  });

  app.post('/api/v1/devices/revoke-all', (req, res) => {
    const caller = guardDevice(req, res, 'full_control');
    if (!caller) return;
    let count = 0;
    for (const dev of store.devices.values()) {
      if (dev.id !== caller.id && !dev.revoked) {
        dev.revoked = true;
        count++;
      }
    }
    store.recordAudit(caller, 'revoke_all', `${count} devices`, true);
    store.broadcastHud({ type: 'devices_updated', devices: store.listPublicDevices() });
    res.json({ ok: true, revoked: count });
  });

  app.get('/api/v1/audit', (req, res) => {
    const device = guardDevice(req, res, 'read_only');
    if (!device) return;
    res.json({ audit: store.audit.slice(-200) });
  });

  app.post('/api/v1/chat', async (req, res) => {
    const device = guardDevice(req, res, 'assistant');
    if (!device) return;
    let text = String(req.body?.text || '').trim();
    const enc = String(req.body?.enc || '').trim();
    if (enc) {
      try {
        text = decryptAesGcm(device.sessionKey, enc).trim();
      } catch {
        store.recordAudit(device, 'chat', 'decryption failed', false);
        res.status(400).json({ error: 'decryption failed' });
        return;
      }
    }
    if (!text) {
      res.status(400).json({ error: 'empty message' });
      return;
    }
    store.recordAudit(device, 'chat', text.slice(0, 120), true);
    try {
      const result = await processUserTurn(text, 'remote');
      res.json({ ok: true, reply: result.reply, actions: result.actions });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(503).json({ error: message });
    }
  });

  app.get('/api/v1/files', (req, res) => {
    const device = guardDevice(req, res, 'read_only');
    if (!device) return;
    res.json({
      files: store.uploads.map((f) => ({
        id: f.id,
        name: f.name,
        size: f.size,
        mimeType: f.mimeType,
        uploadedAt: f.uploadedAt,
      })),
    });
  });

  app.post('/api/v1/files', upload.single('file'), (req, res) => {
    const device = guardDevice(req, res, 'assistant');
    if (!device) return;
    if (!req.file) {
      res.status(400).json({ error: 'no file' });
      return;
    }
    const cleanName = safeFilename(req.file.originalname);
    const record = {
      id: 'f-' + crypto.randomBytes(4).toString('hex'),
      name: cleanName,
      size: req.file.size,
      mimeType: req.file.mimetype || 'application/octet-stream',
      data: req.file.buffer,
      uploadedAt: Date.now(),
    };
    store.uploads.unshift(record);
    store.recordAudit(device, 'upload', cleanName, true);
    store.addLog(`REMOTE FILE: ${device.name} uploaded "${cleanName}"`, 'info');
    store.broadcastHud({
      type: 'files_updated',
      files: store.uploads.map((f) => ({
        id: f.id,
        name: f.name,
        size: f.size,
        mimeType: f.mimeType,
        uploadedAt: f.uploadedAt,
      })),
    });
    store.broadcastDeviceEvent({ type: 'file_received', name: cleanName, size: req.file.size }, 'read_only');
    res.json({ ok: true, id: record.id, name: record.name, size: record.size });
  });

  app.get('/api/v1/files/:name', (req, res) => {
    const token = String(req.query.token || bearerToken(req) || '');
    const device = store.authenticateDevice(token);
    if (!device) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    const file = store.uploads.find(
      (f) => f.name === req.params.name || f.id === req.params.name,
    );
    if (!file) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    store.recordAudit(device, 'download', file.name, true);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Disposition', `attachment; filename="${file.name}"`);
    res.send(file.data);
  });

  app.get('/api/v1/tasks', (req, res) => {
    const device = guardDevice(req, res, 'read_only');
    if (!device) return;
    res.json({ tasks: store.tasks });
  });

  app.get('/api/v1/routines', (req, res) => {
    const device = guardDevice(req, res, 'read_only');
    if (!device) return;
    res.json({ routines: store.routines });
  });

  app.post('/api/v1/actions/:name', (req, res) => {
    const device = guardDevice(req, res, 'read_only');
    if (!device) return;
    const actionName = req.params.name;
    const needed = ACTION_PERMISSION[actionName];
    if (!needed) {
      res.status(404).json({ error: 'unknown action' });
      return;
    }
    if (!store.allows(device, needed)) {
      res.status(403).json({ error: 'forbidden', needs: needed });
      return;
    }
    const msg = `Remote action "${actionName}" acknowledged in Web HUD (OS hardware controls require the desktop host).`;
    store.recordAudit(device, `action:${actionName}`, msg, true);
    store.addLog(`REMOTE ACTION: ${device.name} -> ${actionName}`, 'action');
    res.json({ ok: true, message: msg });
  });

  // ── Vite / Static Serving ──────────────────────────────────────────────────
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  // ── HTTP + WebSocket Server ────────────────────────────────────────────────
  const server = http.createServer(app);
  const hudWss = new WebSocketServer({ noServer: true });
  const deviceWss = new WebSocketServer({ noServer: true });

  hudWss.on('connection', (ws: WebSocket) => {
    store.hudClients.add(ws);
    ws.send(JSON.stringify({ type: 'hello', state: store.assistantState }));
    ws.on('close', () => {
      store.hudClients.delete(ws);
    });
  });

  deviceWss.on('connection', (ws: WebSocket, _req: http.IncomingMessage, device: PairedDevice) => {
    let set = store.deviceClients.get(device.id);
    if (!set) {
      set = new Set();
      store.deviceClients.set(device.id, set);
    }
    set.add(ws);
    ws.send(
      JSON.stringify({
        type: 'hello',
        version: 'v1',
        permission: device.permission,
        device: store.publicDevice(device),
      }),
    );
    ws.on('close', () => {
      set?.delete(ws);
    });
  });

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (url.pathname === '/ws') {
      hudWss.handleUpgrade(req, socket, head, (ws) => {
        hudWss.emit('connection', ws, req);
      });
      return;
    }
    if (url.pathname === '/api/v1/events') {
      const token = url.searchParams.get('token') || '';
      const device = store.authenticateDevice(token);
      if (!device) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }
      deviceWss.handleUpgrade(req, socket, head, (ws) => {
        deviceWss.emit('connection', ws, req, device);
      });
      return;
    }
    socket.destroy();
  });

  startRoutineScheduler();

  server.listen(PORT, HOST, () => {
    console.log(`[E.D.I.T.H 2.0] Server running on http://${HOST}:${PORT}`);
  });
}

void createServer();
