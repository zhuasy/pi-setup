import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createConnection, createServer, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { formatSubagentReply } from '../lib/subagent-artifacts.ts';

const run = promisify(execFile);
const placements = ['tab', 'split', 'background'];
const directions = ['right', 'left', 'above', 'below'];
const levels = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const namespace = {
  name: 'subagents',
  description: 'Delegate independent tasks to concurrent Pi sessions with fresh context. Results arrive automatically.',
};
type Request = {
  task: string;
  name?: string;
  placement?: string;
  direction?: string;
  model?: string;
  thinking?: string;
};
type Status = {
  id: string;
  name: string;
  placement: string;
  status: string;
  session?: string;
  block?: string;
};
const activities = ['running', 'reading', 'editing', 'shell', 'using tools', 'waiting for input'] as const;
type Activity = (typeof activities)[number];
function toolActivity(name: string): Activity {
  if (name === 'ask_user') return 'waiting for input';
  if (['read', 'grep', 'find', 'ls'].includes(name)) return 'reading';
  if (['edit', 'write'].includes(name)) return 'editing';
  if (name === 'bash') return 'shell';
  return 'using tools';
}
type Job = {
  info: Status;
  started: number;
  activity: Activity;
  socket?: Socket;
  queue: string[];
  dispose: () => void;
};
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
  let final = '',
    failed = false,
    delegated = false;
  pi.on('session_start', (_, ctx) => {
    if (socket) return;
    socket = createConnection(path);
    receive(socket, (msg) => {
      if (msg.stop) {
        ctx.abort();
        ctx.shutdown();
        return;
      }
      if (typeof msg.task !== 'string') return;
      delegated = true;
      pi.sendUserMessage(msg.task, { deliverAs: 'steer' });
    });
  });
  // Nested and parallel tools can finish out of order. Only send a change of label.
  const tools = new Map<string, Activity>();
  let last: Activity = 'running';
  function progress() {
    const active = [...tools.values()];
    const activity = active.includes('waiting for input') ? 'waiting for input' : active.at(-1) ?? 'running';
    if (activity === last || !delegated || !socket?.writable) return;
    last = activity;
    socket.write(JSON.stringify({ activity }) + '\n');
  }
  pi.on('tool_execution_start', ({ toolCallId, toolName }) => {
    if (!delegated) return;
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
    failed = message.stopReason === 'error';
  });
  pi.on('agent_settled', ({ aborted }) => {
    if (!delegated || !socket?.writable) return;
    delegated = false;
    tools.clear();
    last = 'running';
    const status = aborted ? 'aborted' : failed ? 'failed' : 'finished';
    const text = formatSubagentReply(final);
    socket.write(JSON.stringify({ status, text }) + '\n');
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
    if (!placements.includes(key) || req.placement)
      throw Error('Use /agent [--tab | --split=right | --background] task');
    req.placement = key;
    if (value) req.direction = value;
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
  const activeJobs = () => [...jobs.values()].filter(({ info }) =>
    info.status === 'starting' || info.status === 'running');
  function refresh() {
    if (!ui) return;
    if (!activeJobs().length) {
      if (redraw) ui.setWidget('rex-agents', undefined);
      return;
    }
    if (redraw) return redraw();
    ui.setWidget('rex-agents', (tui) => {
      redraw = () => tui.requestRender();
      const ticker = setInterval(redraw, 1000);
      ticker.unref();
      return {
        dispose() {
          clearInterval(ticker);
          redraw = undefined;
        },
        invalidate() {},
        render(width) {
          const active = activeJobs().sort((a, b) =>
            Number(b.activity === 'waiting for input') - Number(a.activity === 'waiting for input'));
          const now = Date.now();
          const line = active.map(({ info, started, activity }) => {
            const seconds = Math.max(0, Math.floor((now - started) / 1000));
            const elapsed = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
            return info.name + ' ' + elapsed + ' ' + (info.status === 'starting' ? 'starting' : activity);
          }).join('  |  ');
          if (!line || width < 1) return [];
          return [line.length <= width ? line : line.slice(0, width - 1) + '…'];
        },
      };
    }, { placement: 'aboveEditor' });
  }
  const list = () => Array.from(jobs.values(), (j) => ({ ...j.info }));
  function lookup(id: string) {
    const job = jobs.get(id) ?? [...jobs.values()].find((j) => j.info.name === id);
    if (!job) throw Error('Unknown agent: ' + id);
    return job;
  }
  function send(id: string, message?: string) {
    const job = lookup(id);
    if (['closed', 'stopped', 'disconnected'].includes(job.info.status))
      throw Error('Agent is no longer connected');
    if (message !== undefined && !message.trim()) throw Error('Empty message');
    const data = JSON.stringify(message === undefined ? { stop: true } : { task: message }) + '\n';
    if (message === undefined) {
      job.info.status = 'stopped';
      job.queue = [];
    } else {
      if (job.info.status !== 'running' && job.info.status !== 'starting') {
        job.started = Date.now();
        job.activity = 'running';
      }
      job.info.status = 'running';
    }
    refresh();
    if (job.socket) job.socket.write(data);
    else job.queue.push(data);
    return { ...job.info };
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
    const info: Status = { id, name, placement, status: 'starting' };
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
      info,
      queue: [JSON.stringify({ task: req.task }) + '\n'],
      dispose() {
        cleanup();
        job.socket?.destroy();
      },
    };
    jobs.set(id, job);
    const report = (status: string, text: string) => {
      if (jobs.get(id) !== job || info.status === 'stopped') return;
      info.status = status;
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
    };
    const timer = setTimeout(() => {
      cleanup();
      report('disconnected', 'Child did not connect within 60 seconds. Check Rex.');
    }, 60000);
    server.once('connection', (socket) => {
      cleanup();
      job.socket = socket;
      if (info.status !== 'stopped') info.status = 'running';
      refresh();
      receive(socket, (msg) => {
        if (info.status === 'running' && activities.includes(msg.activity)) {
          job.activity = msg.activity;
          refresh();
        }
        if (['finished', 'failed', 'aborted'].includes(msg.status) && typeof msg.text === 'string')
          report(msg.status, msg.text);
      });
      socket.once('close', () => {
        if (info.status === 'running') report('disconnected', 'Child closed before returning a result.');
        else if (info.status !== 'stopped') info.status = 'closed';
      });
      for (const data of job.queue) socket.write(data);
      job.queue = [];
    });
    try {
      if (ctx.hasUI) ui = ctx.ui;
      refresh();
      await new Promise<void>((ok, fail) => {
        server.once('error', fail);
        server.listen(path, ok);
      });
      const opts = [
        '--json',
        '--shell=none',
        '-c',
        ctx.cwd,
        '--',
        '/usr/bin/env',
        `PI_REX_AGENT_SOCKET=${path}`,
        'PI_REX_CHILD=1',
        'pi',
        '--session-id',
        randomUUID(),
        '--model',
        model,
        '--thinking',
        thinking,
      ];
      if (placement === 'background') {
        const result = JSON.parse(await rex('new', `pi-${name}-${randomUUID().slice(0, 6)}`, ...opts));
        info.session = strip(result.session_id);
        info.block = strip(result.initial_windows[0].block_ids[0]);
      } else {
        const here = JSON.parse(await rex('whoami', '--json'));
        if (!here.session_id || !here.block_id) throw Error('Run Pi in Rex or choose background');
        info.session = strip(here.session_id);
        const split = placement === 'split' ? ['-b', strip(here.block_id), '--split', direction] : [];
        const result = JSON.parse(
          await rex('run', '-s', info.session, ...split, '--focus=false', '--label', name, ...opts),
        );
        info.block = strip(result.block_ids[0]);
      }
      return { ...info };
    } catch (e) {
      jobs.delete(id);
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
      return output(send(args.id, args.message));
    },
  });
  pi.registerTool({
    ...common,
    name: 'subagents__stop',
    label: 'Stop agent',
    description: 'Request cancellation and close the child Pi.',
    parameters: Type.Object({ id }),
    async execute(_, args) {
      return output(send(args.id));
    },
  });
  pi.on('tool_call', (e) => {
    if (e.toolName !== 'codemode' || typeof e.input.code !== 'string' || !/\bsubagents\s*\./.test(e.input.code))
      return;
    e.input.code = e.input.code.replace(
      /^(\/\/\s*@options:[^\n]*\n)?/,
      `$1globalThis.subagents={spawn:o=>tools.subagents.spawn(o),list:()=>tools.subagents.list({}),send:(id,message)=>tools.subagents.send({id,message}),stop:id=>tools.subagents.stop({id})};\n`,
    );
  });
  pi.registerCommand('agent', {
    description: '[--tab | --split=right | --background] task',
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
      const j = lookup(id).info;
      if (action === 'send') send(id, rest.join(' '));
      else if (action === 'stop') send(id);
      else if (action === 'focus' && j.session && j.block)
        await rex('block', 'focus', '-s', j.session, j.block);
      else throw Error('Use /agents [send ID message | stop ID | focus ID]');
    },
  });
}
