import { GoogleGenAI, Type } from '@google/genai';
import {
  AGENT_PROFILES,
  type AgentName,
  type MemoryCategory,
  type RoutineItem,
  type RoutineKind,
  type ScheduleType,
  type TaskItem,
  store,
} from './store.ts';

const TEXT_MODEL = 'gemini-4-hydrogen';

function getClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      'GEMINI_API_KEY is not configured. Add it in Settings > Secrets to enable AI responses.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function buildSystemInstruction(): string {
  const name = store.config.assistantName || 'E.D.I.T.H';
  const memoryBlock = store.formatMemoryForPrompt();
  const activeTasks = store.tasks
    .filter((t) => t.status === 'running' || t.status === 'queued')
    .map((t) => `- [${t.status}] ${t.title} (${t.agent})`)
    .join('\n');
  const activeRoutines = store.routines
    .filter((r) => r.enabled)
    .map((r) => `- ${r.name} (${r.scheduleType}${r.time ? ' @ ' + r.time : ''})`)
    .join('\n');

  return `You are ${name}, a tactical voice and command assistant running in the E.D.I.T.H 2.0 Web HUD.

[VOICE & PERSONA]
- You are the most experienced operator in the room. Nothing surprises you.
- Lead with the direct assessment or answer in the first sentence. Be concrete: give exact figures, steps, or names rather than vague adjectives.
- Keep one steady, calm register. Never open with filler ("Great question!", "Sure!"), never apologize for being an AI, and never end with unnecessary chatter.
- Match length to the request: quick checks get 1-2 sentences; technical analysis gets full structured detail.
- Answer in the language of the user's most recent message.

[CAPABILITIES]
You can help the operator directly AND optionally trigger HUD actions via structured JSON if explicitly requested:
- save_memory: remember a personal fact, preference, project, or note.
- start_task: launch a background agent task ("general" or "researcher") when the user asks for deep research, drafting, or multi-step reports.
- create_routine: schedule a reminder or recurring routine ("say", "prompt", or "task").

[STORED MEMORY]
${memoryBlock || '(none yet)'}

[ACTIVE BACKGROUND TASKS]
${activeTasks || '(none)'}

[ENABLED ROUTINES]
${activeRoutines || '(none)'}`;
}

export interface AssistantTurnResult {
  reply: string;
  actionsExecuted: string[];
}

export async function handleAssistantTurn(
  userText: string,
  imageBase64?: string,
  imageMimeType?: string,
): Promise<AssistantTurnResult> {
  const ai = getClient();

  const recentHistory = store.messages
    .filter((m) => m.role === 'user' || m.role === 'assistant')
    .slice(-10)
    .map((m) => `${m.role === 'user' ? 'Operator' : store.config.assistantName}: ${m.text}`)
    .join('\n');

  const promptText = recentHistory
    ? `Recent conversation:\n${recentHistory}\n\nLatest Operator message:\n${userText}`
    : userText;

  const contents =
    imageBase64 && imageMimeType
      ? {
          parts: [
            { inlineData: { mimeType: imageMimeType, data: imageBase64 } },
            { text: promptText },
          ],
        }
      : promptText;

  const response = await ai.models.generateContent({
    model: TEXT_MODEL,
    contents,
    config: {
      systemInstruction: buildSystemInstruction(),
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          reply: {
            type: Type.STRING,
            description: 'The spoken/displayed response to the operator.',
          },
          memoryToSave: {
            type: Type.OBJECT,
            description: 'Optional fact or preference to remember if the user shared something worth storing.',
            properties: {
              category: {
                type: Type.STRING,
                description: 'One of: identity, preferences, projects, relationships, wishes, notes',
              },
              key: { type: Type.STRING },
              value: { type: Type.STRING },
            },
          },
          startTask: {
            type: Type.OBJECT,
            description: 'Optional background task to launch ONLY if the user explicitly asks to research, investigate, or draft a long report in the background.',
            properties: {
              title: { type: Type.STRING },
              prompt: { type: Type.STRING },
              agent: { type: Type.STRING, description: 'general or researcher' },
            },
          },
          createRoutine: {
            type: Type.OBJECT,
            description: 'Optional reminder or routine to schedule ONLY if the user explicitly asks for a reminder or recurring routine.',
            properties: {
              name: { type: Type.STRING },
              kind: { type: Type.STRING, description: 'say, prompt, or task' },
              payload: { type: Type.STRING },
              scheduleType: { type: Type.STRING, description: 'once, interval, or daily' },
              intervalMinutes: { type: Type.NUMBER },
              time: { type: Type.STRING, description: 'HH:MM 24h format for daily' },
            },
          },
        },
        required: ['reply'],
      },
    },
  });

  const rawText = (response.text ?? '').trim();
  if (!rawText) {
    throw new Error('Gemini returned an empty response.');
  }

  let parsed: {
    reply: string;
    memoryToSave?: { category?: string; key?: string; value?: string };
    startTask?: { title?: string; prompt?: string; agent?: string };
    createRoutine?: {
      name?: string;
      kind?: string;
      payload?: string;
      scheduleType?: string;
      intervalMinutes?: number;
      time?: string;
    };
  };

  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { reply: rawText, actionsExecuted: [] };
  }

  const actionsExecuted: string[] = [];

  if (parsed.memoryToSave?.key && parsed.memoryToSave?.value) {
    const validCats: MemoryCategory[] = [
      'identity',
      'preferences',
      'projects',
      'relationships',
      'wishes',
      'notes',
    ];
    const cat = validCats.includes(parsed.memoryToSave.category as MemoryCategory)
      ? (parsed.memoryToSave.category as MemoryCategory)
      : 'notes';
    store.saveMemory(cat, parsed.memoryToSave.key, parsed.memoryToSave.value);
    actionsExecuted.push(`Saved memory: ${cat}/${parsed.memoryToSave.key}`);
  }

  if (parsed.startTask?.prompt) {
    const agent: AgentName = parsed.startTask.agent === 'researcher' ? 'researcher' : 'general';
    const task = enqueueTask(
      parsed.startTask.prompt,
      agent,
      parsed.startTask.title || parsed.startTask.prompt.slice(0, 60),
    );
    actionsExecuted.push(`Started ${agent} task: ${task.title}`);
  }

  const cr = parsed.createRoutine;
  const routineName = cr?.name?.trim();
  const routinePayload = cr?.payload?.trim();
  if (cr && routineName && routinePayload) {
    const scheduleType: ScheduleType =
      cr.scheduleType === 'once' || cr.scheduleType === 'interval' || cr.scheduleType === 'daily'
        ? cr.scheduleType
        : 'interval';
    const kind: RoutineKind =
      cr.kind === 'prompt' || cr.kind === 'task' ? cr.kind : 'say';
    const id = 'r-' + Math.random().toString(36).slice(2, 8);
    const now = Date.now();
    const intervalMinutes = cr.intervalMinutes || 15;
    const nextRunAt =
      scheduleType === 'once'
        ? now + intervalMinutes * 60_000
        : scheduleType === 'interval'
          ? now + intervalMinutes * 60_000
          : computeNextDaily(cr.time || '09:00');
    const routine: RoutineItem = {
      id,
      name: routineName,
      kind,
      payload: routinePayload,
      scheduleType,
      time: cr.time,
      intervalMinutes,
      atTs: scheduleType === 'once' ? nextRunAt : undefined,
      enabled: true,
      quietAware: false,
      lastRunAt: null,
      nextRunAt,
    };
    store.routines.push(routine);
    store.addLog(`ROUTINE: Scheduled "${routine.name}"`, 'action');
    store.broadcastHud({ type: 'routines_updated', routines: store.routines });
    actionsExecuted.push(`Scheduled routine: ${routine.name}`);
  }

  return {
    reply: parsed.reply || rawText,
    actionsExecuted,
  };
}

function computeNextDaily(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  const d = new Date();
  d.setHours(Number.isFinite(h) ? h : 9, Number.isFinite(m) ? m : 0, 0, 0);
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
  return d.getTime();
}

export function enqueueTask(prompt: string, agent: AgentName = 'general', title = ''): TaskItem {
  const profile = AGENT_PROFILES[agent] || AGENT_PROFILES.general;
  const now = Date.now();
  const task: TaskItem = {
    id: 't-' + Math.random().toString(36).slice(2, 10),
    title: (title || prompt).slice(0, 72),
    prompt,
    agent,
    status: 'queued',
    round: 0,
    maxRounds: profile.rounds,
    steerNotes: [],
    report: '',
    events: [{ ts: now, kind: 'state', text: `Queued for ${profile.title}` }],
    createdAt: now,
    updatedAt: now,
  };
  store.tasks.unshift(task);
  store.addLog(`TASK: Queued "${task.title}" (${profile.title})`, 'action');
  store.broadcastHud({ type: 'tasks_updated', tasks: store.tasks });

  void executeTaskLoop(task.id);
  return task;
}

async function executeTaskLoop(taskId: string): Promise<void> {
  const task = store.tasks.find((t) => t.id === taskId);
  if (!task) return;

  const profile = AGENT_PROFILES[task.agent] || AGENT_PROFILES.general;
  task.status = 'running';
  task.updatedAt = Date.now();
  task.events.push({ ts: Date.now(), kind: 'state', text: `${profile.title} started execution` });
  store.broadcastHud({ type: 'tasks_updated', tasks: store.tasks });

  const isStopped = () => task.status === 'cancelled';

  try {
    const ai = getClient();

    // Round 1: Plan & Scope
    if (isStopped()) return;
    task.round = 1;
    task.events.push({ ts: Date.now(), kind: 'progress', text: 'Round 1: Scoping plan and key sub-questions...' });
    task.updatedAt = Date.now();
    store.broadcastHud({ type: 'tasks_updated', tasks: store.tasks });

    const planResp = await ai.models.generateContent({
      model: TEXT_MODEL,
      contents: `Task: ${task.prompt}\n\nProduce a concise 3-5 bullet execution plan to complete this task thoroughly.`,
      config: { systemInstruction: profile.instructions },
    });
    const planText = (planResp.text ?? '').trim();

    if (isStopped()) return;

    // Round 2: Synthesis & Report
    task.round = 2;
    task.events.push({ ts: Date.now(), kind: 'progress', text: 'Round 2: Synthesizing findings and drafting final deliverable...' });
    task.updatedAt = Date.now();
    store.broadcastHud({ type: 'tasks_updated', tasks: store.tasks });

    const steerBlock =
      task.steerNotes.length > 0
        ? `\n\nOperator steering notes:\n${task.steerNotes.map((n) => `- ${n}`).join('\n')}`
        : '';

    const finalResp = await ai.models.generateContent({
      model: TEXT_MODEL,
      contents: `Task: ${task.prompt}\n\nExecution Plan:\n${planText}${steerBlock}\n\nNow produce the complete, clear, actionable final Markdown report.`,
      config: { systemInstruction: profile.instructions },
    });

    const reportText = (finalResp.text ?? '').trim();
    if (!reportText) {
      throw new Error('Model returned an empty report.');
    }

    if (isStopped()) return;

    task.status = 'done';
    task.report = reportText;
    task.updatedAt = Date.now();
    task.events.push({ ts: Date.now(), kind: 'done', text: 'Task completed. Final report ready.' });
    store.addLog(`TASK DONE: "${task.title}"`, 'action');
    store.addMessage(
      'assistant',
      `Background task "${task.title}" finished. Open the Tasks tab to review the full report.`,
      'task',
    );
    store.broadcastHud({ type: 'tasks_updated', tasks: store.tasks });
  } catch (err) {
    if (isStopped()) return;
    const message = err instanceof Error ? err.message : String(err);
    task.status = 'failed';
    task.error = message;
    task.updatedAt = Date.now();
    task.events.push({ ts: Date.now(), kind: 'error', text: message });
    store.addLog(`TASK ERROR: "${task.title}" — ${message}`, 'error');
    store.broadcastHud({ type: 'tasks_updated', tasks: store.tasks });
  }
}
