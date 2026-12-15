import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { agentStrip } from './agent-strip.ts';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createConnection, createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { formatSubagentReply } from './subagent-artifacts.ts';

const run = promisify(execFile);
const placements = ['tab', 'split', 'background'];
const directions = ['right', 'left', 'above', 'below'];
const levels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const namespace = {
  name: 'subagents',
  description:
    'Delegate independent tasks to concurrent Pi sessions with fresh context. Results arrive automatically.',
};
type Request = {
  task: string;
  name?: string;
  placement?: string;
  direction?: string;
  model?: string;
  thinking?: string;
  keepOpen?: boolean;
};
type Outcome = 'finished' | 'failed' | 'aborted';
function isOutcome(status: unknown): status is Outcome {
  return status === 'finished' || status === 'failed' || status === 'aborted';
}
type Identity = { id: string; name: string; placement: string };
type Pane = { session?: string; block?: string };
type Status = Identity & Pane & {
  status: 'starting' | 'running' | Outcome | 'stopped' | 'closed' | 'disconnected';
};
const activities = [
  'running',
  'reading',
  'editing',
  'shell',
  'using tools',
  'waiting for input',
  'research',
  'office',
  'pdf',
] as const;
type Activity = (typeof activities)[number];
function toolActivity(name: string): Activity {
  if (['read', 'grep', 'find', 'ls'].includes(name)) return 'reading';
  if (['edit', 'write'].includes(name)) return 'editing';
  if (name.startsWith('web__')) return 'research';
  if (name.startsWith('pdf__')) return 'pdf';
  if (name.startsWith('office__') || name.startsWith('mcp__reducto_office__')) return 'office';
  if (name === 'bash') return 'shell';
  return 'using tools';
}
// Closing waits for the child's decision. Only a confirmed close permits a resume.
type JobState =
  | { kind: Status['status'] | 'resumable' }
  | { kind: 'closing'; done: Promise<void>; finish(next: 'finished' | 'resumable' | 'closed'): void };
type Job = {
  pane: Pane;
  state: JobState;
  launch: Identity & {
    cwd: string;
    model: string;
    thinking: string;
    direction: string;
    sessionId: string;
    keepOpen: boolean;
  };
  turn: number;
  started: number;
  activity: Activity;
  socket?: Socket;
  queue: string[];
  dispose: () => void;
};
function snapshot({ launch, pane, state }: Job): Status {
  const { id, name, placement } = launch;
  // Internal close negotiation is not a new public result.
  if (state.kind === 'resumable') return { id, name, placement, status: 'finished' };
  const status = state.kind === 'closing' ? 'finished' : state.kind;
  return { id, name, placement, status, ...pane };
}
const isActive = ({ state }: Job) => state.kind === 'starting' || state.kind === 'running';

function beginClose(job: Job, socket: Socket) {
  const { promise, resolve } = Promise.withResolvers<void>();
  const timer = setTimeout(() => socket.destroy(), 5000);
  job.state = {
    kind: 'closing',
    done: promise,
    finish(next) {
      clearTimeout(timer);
      job.state = { kind: next };
      resolve();
    },
  };
}

const strip = (id: string) => id.replace(/^(session|block):/, '');
const rex = async (...args: string[]) => (await run('rex', args, { timeout: 12000 })).stdout.trim();
function receive(socket: Socket, accept: (message: any) => void) {
  socket.on('error', () => socket.destroy());
  const lines = createInterface({ input: socket });
  lines.on('error', () => socket.destroy());
  lines.on('line', (line) => {
    try {
      accept(JSON.parse(line));
    } catch {
      socket.destroy();
    }
  });
}

// Only an explicitly launched child connects. Do not pass its channel to shell commands.
function child(pi: ExtensionAPI, path: string) {
  delete process.env.PI_REX_AGENT_SOCKET;
  let socket: Socket | undefined;
  let delegatedTurn: number | undefined;
  let human = false;
  let pending: { turn: number; acknowledge(close: boolean): void } | undefined;
  const interacted = () => {
    human = true;
  };
  pi.on('input', ({ source }) => {
    if (source !== 'extension') interacted();
  });
  pi.on('user_bash', interacted);
  let final = '',
    failed = false;
  pi.on('session_start', (_, ctx) => {
    if (socket) return;
    socket = createConnection(path);
    socket.once('close', () => pending?.acknowledge(false));
    receive(socket, (msg) => {
      if (msg.ack !== undefined) {
        if (pending && pending.turn === msg.ack) pending.acknowledge(msg.close === true);
        return;
      }
      pending?.acknowledge(false);
      if (msg.stop) {
        ctx.abort();
        ctx.shutdown();
        return;
      }
      if (typeof msg.task !== 'string') return;
      delegatedTurn = msg.turn;
      pi.sendUserMessage(msg.task, { deliverAs: 'steer' });
    });
  });
  // Nested and parallel tools can finish out of order. Only send a change of label.
  const tools = new Map<string, Activity>();
  let last: Activity = 'running';
  let prompts = 0;
  function progress() {
    const activity = prompts > 0 ? 'waiting for input' : ([...tools.values()].at(-1) ?? 'running');
    if (activity === last || delegatedTurn === undefined || !socket?.writable) return;
    last = activity;
    socket.write(JSON.stringify({ activity }) + '\n');
  }
  pi.on('ui_prompt_start', () => {
    interacted();
    prompts++;
    progress();
  });
  pi.on('ui_prompt_end', () => {
    prompts = Math.max(0, prompts - 1);
    progress();
  });
  pi.on('tool_execution_start', ({ toolCallId, toolName }) => {
    if (delegatedTurn === undefined) return;
    tools.set(toolCallId, toolActivity(toolName));
    progress();
  });
  pi.on('tool_execution_end', ({ toolCallId }) => {
    if (tools.delete(toolCallId)) progress();
  });
  pi.on('agent_start', () => {
    final = '';
    failed = false;
  });
  pi.on('message_end', ({ message }) => {
    if (message.role !== 'assistant') return;
    final = message.content.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n');
    failed = message.stopReason !== 'stop';
  });
  pi.on('agent_settled', async ({ aborted }, ctx) => {
    if (delegatedTurn === undefined || !socket?.writable) return;
    const turn = delegatedTurn;
    delegatedTurn = undefined;
    tools.clear();
    last = 'running';
    const status = aborted ? 'aborted' : failed ? 'failed' : 'finished';
    const reply = formatSubagentReply(final);
    const file = ctx.sessionManager.getSessionFile();
    const complete = status === 'finished' && final.trim() && reply.status !== 'truncated';
    const saved =
      complete && !human && file && existsSync(file) ? ctx.sessionManager.getSessionId() : undefined;
    socket.write(JSON.stringify({ status, text: reply.text, turn, saved }) + '\n');
    if (!saved) return;

    // Never retire a pane on a lost acknowledgement or a new task.
    const { promise, resolve } = Promise.withResolvers<boolean>();
    pending = { turn, acknowledge: resolve };
    const timer = setTimeout(() => resolve(false), 2000);
    const accepted = await promise;
    clearTimeout(timer);
    if (pending.turn === turn) pending = undefined;
    if (!socket.writable) return;
    const closing =
      accepted &&
      !human &&
      delegatedTurn === undefined &&
      ctx.isIdle() &&
      !ctx.hasPendingMessages() &&
      !ctx.ui.getEditorText() &&
      ctx.sessionManager.getSessionFile() === file &&
      !!file &&
      existsSync(file);
    socket.write(JSON.stringify({ closing, turn }) + '\n');
    if (closing) ctx.shutdown();
  });
  pi.on('session_shutdown', () => {
    socket?.end();
  });
}

export function parseAgentCommand(line: string): Request {
  const req: Request = { task: line.trim() };
  while (req.task.startsWith('--')) {
    const [flag, ...rest] = req.task.split(/\s+/);
    if (flag === '--') {
      req.task = rest.join(' ');
      break;
    }
    const [key, value] = flag.slice(2).split('=');
    if (flag === '--keep-open') req.keepOpen = true;
    else {
      if (!placements.includes(key) || req.placement)
        throw Error('Use /agent [--keep-open] [--tab | --split=right | --background] task');
      req.placement = key;
      if (value) req.direction = value;
    }
    req.task = req.task.slice(flag.length).trim();
  }
  return req;
}

export default function register(pi: ExtensionAPI) {
  if (process.env.PI_REX_AGENT_SOCKET) return child(pi, process.env.PI_REX_AGENT_SOCKET);
  if (process.env.PI_REX_CHILD === '1') return;
  const jobs = new Map<string, Job>();
  let serial = 0;
  let ui: ExtensionContext['ui'] | undefined;
  let redraw: (() => void) | undefined;
  const activeJobs = () => [...jobs.values()].filter(isActive);
  const focus = (info: Pane) => rex('block', 'focus', '-s', info.session!, info.block!);
  function refresh() {
    if (!ui) return;
    if (!activeJobs().length) {
      if (redraw) ui.setWidget('rex-agents', undefined);
      return;
    }
    if (redraw) return redraw();
    ui.setWidget(
      'rex-agents',
      (tui, theme) => {
        redraw = () => tui.requestRender();
        const ticker = setInterval(redraw, 1000);
        ticker.unref();
        let hits: { y: number; from: number; to: number; info: Status }[] = [];
        let expanded = false,
          grouped = false;
        return {
          dispose() {
            clearInterval(ticker);
            redraw = undefined;
          },
          invalidate() {},
          handleMouse(event) {
            if (event.button !== 'left') return;
            const info = hits.find(
              ({ y, from, to }) => event.y === y && event.x >= from && event.x < to,
            )?.info;
            if (!info && grouped && event.y === 0) {
              if (event.type === 'click') {
                expanded = !expanded;
                tui.requestRender();
              }
              return { handled: true };
            }
            if (!info?.session || !info.block) return;
            if (event.type === 'press') return { handled: true };
            if (event.type !== 'click') return;
            void focus(info).catch((err) => ui?.notify(String(err), 'error'));
            return { handled: true };
          },
          render(width) {
            const active = activeJobs().map((job) => ({
              info: snapshot(job),
              started: job.started,
              activity: job.activity,
            }));
            grouped = active.length > 1;
            if (!grouped) expanded = false;
            const view = agentStrip(active, width, Date.now(), theme, expanded);
            hits = view.hits;
            return view.lines;
          },
        };
      },
      { placement: 'aboveEditor' },
    );
  }
  const list = () => Array.from(jobs.values(), snapshot);
  function lookup(id: string) {
    const job = jobs.get(id) ?? [...jobs.values()].find((j) => j.launch.name === id);
    if (!job) throw Error('Unknown agent: ' + id);
    return job;
  }
  async function dispatch(id: string, command: { task: string } | { stop: true }): Promise<Status> {
    let job = lookup(id);
    if ('task' in command && !command.task.trim()) throw Error('Empty message');

    // Another sender may already have replaced the pane by the time we wake.
    while (job.state.kind === 'closing') {
      await job.state.done;
      job = lookup(id);
    }
    const { kind } = job.state;
    if (kind === 'resumable' && 'task' in command) return launch(job.launch, command.task, job);
    if (!isActive(job) && !isOutcome(kind)) throw Error('Agent is no longer connected');

    let data: string;
    if ('stop' in command) {
      job.state = { kind: 'stopped' };
      job.queue = [];
      data = JSON.stringify(command) + '\n';
    } else {
      if (isOutcome(kind)) {
        job.started = Date.now();
        job.activity = 'running';
      }
      job.state = { kind: 'running' };
      data = JSON.stringify({ task: command.task, turn: ++job.turn }) + '\n';
    }
    if (job.socket) job.socket.write(data);
    else job.queue.push(data);
    refresh();
    return snapshot(job);
  }
  async function spawn(req: Request, ctx: ExtensionContext) {
    const placement = req.placement ?? process.env.PI_AGENT_PLACEMENT ?? 'tab';
    const direction = req.direction ?? 'right';
    const thinking = req.thinking ?? pi.getThinkingLevel();
    const model =
      req.model ??
      (ctx.model?.provider && ctx.model.id ? `${ctx.model.provider}/${ctx.model.id}` : undefined);
    if (!req.task.trim() || !model || model.startsWith('-')) throw Error('Provide a task and select a model');
    if (
      !placements.includes(placement) ||
      !directions.includes(direction) ||
      (req.direction && placement !== 'split') ||
      !levels.includes(thinking)
    )
      throw Error('Invalid placement, direction or thinking level');
    const id = `a${++serial}`,
      name = req.name?.trim() || id;
    if (
      !/^[\w.-]{1,48}$/.test(name) ||
      name.startsWith('-') ||
      (req.name && /^a\d+$/.test(name)) ||
      list().some((j) => j.name === name)
    )
      throw Error('Use a unique short agent name (letters, digits, dot, dash or underscore; aN is reserved)');
    if (ctx.hasUI) ui = ctx.ui;
    return launch(
      {
        id,
        name,
        placement,
        cwd: ctx.cwd,
        model,
        thinking,
        direction,
        sessionId: randomUUID(),
        keepOpen: !!req.keepOpen,
      },
      req.task,
    );
  }
  function report(job: Job, status: Outcome | 'disconnected', text: string) {
    const { id, name } = job.launch;
    refresh();
    pi.sendMessage(
      {
        customType: 'rex-agent-result',
        display: true,
        content: `[Subagent ${name}: ${status}]\n${text || 'No final text.'}`,
        details: { id, status },
      },
      { triggerTurn: true, deliverAs: 'followUp' },
    );
  }
  function disconnect(job: Job, reason: string) {
    if (job.state.kind === 'closing') return job.state.finish('closed');
    if (jobs.get(job.launch.id) !== job) return;
    if (isActive(job)) {
      job.state = { kind: 'disconnected' };
      report(job, 'disconnected', reason);
    } else if (isOutcome(job.state.kind)) {
      job.state = { kind: 'closed' };
    }
  }
  function connect(job: Job, socket: Socket) {
    job.socket = socket;
    if (job.state.kind !== 'stopped') job.state = { kind: 'running' };
    refresh();
    socket.once('close', () => disconnect(job, 'Child closed before returning a result.'));
    receive(socket, (msg) => {
      if (jobs.get(job.launch.id) !== job) return;
      if (job.state.kind === 'closing') {
        if (msg.turn === job.turn && typeof msg.closing === 'boolean')
          job.state.finish(msg.closing ? 'resumable' : 'finished');
        return;
      }
      if (job.state.kind !== 'running') return;
      if (activities.includes(msg.activity)) {
        job.activity = msg.activity;
        refresh();
      }
      if (msg.turn !== job.turn || typeof msg.text !== 'string' || !isOutcome(msg.status)) return;

      const close = !job.launch.keepOpen && msg.status === 'finished' && msg.saved === job.launch.sessionId;
      // Block racing sends before publishing the result, but never ack a failed delivery.
      if (close) beginClose(job, socket);
      else job.state = { kind: msg.status };
      report(job, msg.status, msg.text);
      if (msg.saved) socket.write(JSON.stringify({ ack: msg.turn, close }) + '\n');
    });
    for (const data of job.queue) socket.write(data);
    job.queue = [];
  }
  async function launch(config: Job['launch'], task: string, resume?: Job) {
    const { id, name, placement, cwd, model, thinking, direction, sessionId } = config;
    const pane: Pane = {};
    const dir = mkdtempSync(join(process.env.XDG_RUNTIME_DIR || tmpdir(), 'pi-agent-'));
    const path = join(dir, 'control.sock');
    const server = createServer();
    const removeSocket = () => rmSync(dir, { recursive: true, force: true });
    process.once('exit', removeSocket);
    const cleanup = () => {
      clearTimeout(timer);
      process.off('exit', removeSocket);
      server.close();
      removeSocket();
    };
    const job: Job = {
      started: Date.now(),
      activity: 'running',
      pane,
      state: { kind: 'starting' },
      launch: config,
      turn: 1,
      queue: [JSON.stringify({ task, turn: 1 }) + '\n'],
      dispose() {
        cleanup();
        job.socket?.destroy();
      },
    };
    jobs.set(id, job);
    const timer = setTimeout(() => {
      cleanup();
      disconnect(job, 'Child did not connect within 60 seconds. Check Rex.');
    }, 60000);
    server.once('connection', (socket) => {
      cleanup();
      connect(job, socket);
    });
    try {
      refresh();
      await new Promise<void>((ok, fail) => {
        server.once('error', fail);
        server.listen(path, ok);
      });
      const opts = [
        '--json',
        '--shell=none',
        '-c',
        cwd,
        '--',
        '/usr/bin/env',
        `PI_REX_AGENT_SOCKET=${path}`,
        'PI_REX_CHILD=1',
        'pi',
        resume ? '--session' : '--session-id',
        sessionId,
        '--model',
        model,
        '--thinking',
        thinking,
      ];
      if (placement === 'background') {
        const result = JSON.parse(await rex('new', `pi-${name}-${randomUUID().slice(0, 6)}`, ...opts));
        pane.session = strip(result.session_id);
        pane.block = strip(result.initial_windows[0].block_ids[0]);
      } else {
        const here = JSON.parse(await rex('whoami', '--json'));
        if (!here.session_id || !here.block_id) throw Error('Run Pi in Rex or choose background');
        pane.session = strip(here.session_id);
        const split = placement === 'split' ? ['-b', strip(here.block_id), '--split', direction] : [];
        const result = JSON.parse(
          await rex('run', '-s', pane.session, ...split, '--focus=false', '--label', name, ...opts),
        );
        pane.block = strip(result.block_ids[0]);
      }
      return snapshot(job);
    } catch (e) {
      if (jobs.get(id) === job) {
        if (resume) jobs.set(id, resume);
        else jobs.delete(id);
      }
      job.dispose();
      refresh();
      throw e;
    }
  }
  pi.on('session_shutdown', () => {
    const active = [...jobs.values()];
    jobs.clear();
    refresh();
    ui = undefined;
    for (const job of active) job.dispose();
  });
  const common = { namespace, exposure: 'codemode' as const, outputSchema: Type.Unknown() };
  const output = (value: Status | Status[]) => ({
    content: [{ type: 'text' as const, text: JSON.stringify(value) }],
    structuredContent: value,
    details: undefined,
  });
  const id = Type.String({ description: 'Agent ID or name' });
  pi.registerTool({
    ...common,
    name: 'subagents__spawn',
    label: 'Spawn agent',
    description:
      'Start an independent Pi in the same directory. No parent history. Returns immediately; completion arrives automatically.',
    parameters: Type.Object({
      task: Type.String(),
      keepOpen: Type.Optional(Type.Boolean({ description: 'Leave the pane open after success' })),
      name: Type.Optional(Type.String()),
      placement: Type.Optional(Type.String({ enum: placements })),
      direction: Type.Optional(Type.String({ enum: directions })),
      model: Type.Optional(Type.String({ description: 'provider/model' })),
      thinking: Type.Optional(Type.String({ enum: levels })),
    }),
    async execute(_id, args, _signal, _update, ctx) {
      return output(await spawn(args, ctx));
    },
  });
  pi.registerTool({
    ...common,
    name: 'subagents__list',
    label: 'List agents',
    description: 'List children and their Rex locations.',
    parameters: Type.Object({}),
    async execute() {
      return output(list());
    },
  });
  pi.registerTool({
    ...common,
    name: 'subagents__send',
    label: 'Message agent',
    description: 'Steer a running child or continue a finished one.',
    parameters: Type.Object({ id, message: Type.String() }),
    async execute(_, args) {
      return output(await dispatch(args.id, { task: args.message }));
    },
  });
  pi.registerTool({
    ...common,
    name: 'subagents__stop',
    label: 'Stop agent',
    description: 'Request cancellation and close the child Pi.',
    parameters: Type.Object({ id }),
    async execute(_, args) {
      return output(await dispatch(args.id, { stop: true }));
    },
  });
  pi.registerCommand('agent', {
    description: '[--keep-open] [--tab | --split=right | --background] task',
    async handler(args, ctx) {
      const job = await spawn(parseAgentCommand(args), ctx);
      ctx.ui.notify(`Started ${job.name} (${job.placement})`, 'info');
    },
  });
  pi.registerCommand('agents', {
    description: 'List agents or send, focus, stop by name or ID',
    async handler(args, ctx) {
      const [action, id, ...rest] = args.trim().split(/\s+/);
      if (!action) {
        ctx.ui.notify(
          list()
            .map((j) => `${j.id}  ${j.name}  ${j.status}  ${j.placement}  ${j.session ?? ''}`)
            .join('\n') || 'No agents',
          'info',
        );
        return;
      }
      const j = snapshot(lookup(id));
      if (action === 'send') await dispatch(id, { task: rest.join(' ') });
      else if (action === 'stop') await dispatch(id, { stop: true });
      else if (action === 'focus' && j.session && j.block) await focus(j);
      else throw Error('Use /agents [send ID message | stop ID | focus ID]');
    },
  });
}
