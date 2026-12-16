import { describeTests, nodeReport, testReport } from './job-tests.ts';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { Type, type Static } from 'typebox';
import { Text } from '@earendil-works/pi-tui';
import { Value } from 'typebox/value';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import type { JsonValue } from '@earendil-works/pi-ai';

const id = Type.String({ pattern: '^[a-f0-9]{8}-[a-f0-9]{3}$' });
const terminal = Type.Object({
  id,
  state: Type.Enum(['done', 'failed', 'cancelled']),
  exit_code: Type.Union([Type.Integer(), Type.Null()]),
  tests: Type.Optional(testReport),
});
type Terminal = Static<typeof terminal>;
const fields = { ...terminal.properties, state: Type.Enum(['running', ...terminal.properties.state.enum]) };
const strict = { additionalProperties: false };
const common = {
  exposure: 'codemode' as const,
  namespace: { name: 'jobs', description: 'Session-local background Bash jobs. No automatic model wake-up.' },
};

type Job = {
  id: string;
  launch: string;
  bash?: string;
  session: string;
  anchor: string;
  controller: AbortController;
  finished: Promise<void>;
  status?: Terminal;
  output: string;
  truncated: boolean;
};
const summary = (j: Job) => j.status ? { ...j.status } : { id: j.id, state: 'running' as const, exit_code: null };
const line = (s: ReturnType<typeof summary>) =>
  s.id + ' ' + s.state + (s.exit_code === null ? '' : ' exit ' + s.exit_code)
  + ('tests' in s && s.tests ? ' · ' + describeTests(s.tests) : '');
const result = (data: JsonValue) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(data) }],
  structuredContent: data,
  details: {},
});

async function wait(work: Promise<unknown>, ms: number, signal?: AbortSignal) {
  const timer = new AbortController();
  try {
    await Promise.race([
      work,
      delay(ms, undefined, { signal: signal ? AbortSignal.any([signal, timer.signal]) : timer.signal }),
    ]);
  } finally {
    timer.abort();
  }
}

export default function jobs(pi: ExtensionAPI) {
  // Unset enables jobs. Keep existing explicit opt-ins and fail closed on other values.
  if ((process.env.PI_JOBS ?? '1') !== '1') return;

  // Show the same outcome on completion and transcript replay without injecting
  // a message into the model's context. Only render validated status fields.
  pi.registerEntryRenderer('job-receipt', ({ data }, _options, theme) => {
    if (!Value.Check(terminal, data)) return;
    const color = data.state === 'failed' ? 'error' : data.state === 'done' ? 'success' : 'muted';
    return new Text(theme.fg(color, 'Job ' + line(data)), 1, 0);
  });

  const records = new Map<string, Job>();
  let closed = false;
  // Pi can move the leaf before our session_tree handler runs.
  function list({ sessionManager: sm }: ExtensionContext) {
    if (!records.size) return [];
    const session = sm.getSessionId();
    const branch = new Set(sm.getBranch().map(e => e.id));
    return [...records.values()].filter(j => j.session === session && branch.has(j.anchor));
  }
  const get = (id: string, ctx: ExtensionContext) => {
    const j = list(ctx).find(j => j.id === id);
    if (!j) throw Error('Unknown job');
    return j;
  };
  const badge = (ctx: ExtensionContext) => {
    if (!ctx.hasUI) return;
    const n = list(ctx).filter(j => !j.status).length;
    ctx.ui.setStatus('jobs', n ? n + (n === 1 ? ' job' : ' jobs') : undefined);
  };

  // Capture Pi's actual child ID even when shutdown interrupts a permission prompt.
  pi.on('tool_execution_start', ({ toolName, toolCallId, parentToolCallId }) => {
    if (toolName !== 'bash' || !parentToolCallId) return;
    const j = [...records.values()].find(j => !j.status && j.launch === parentToolCallId);
    if (j) j.bash = toolCallId;
  });
  function finish(j: Job, ctx: ExtensionContext, status: Terminal) {
    if (j.status || records.get(j.id) !== j || !list(ctx).includes(j)) return;
    j.status = status;
    // The native nested-call snapshot may say "unfinished". Never rewrite it.
    try {
      pi.appendEntry('job-receipt', { ...status, launch: j.launch, bash: j.bash });
    } catch {
      if (ctx.hasUI) ctx.ui.notify('Job ' + line(status) + ' (receipt not saved)', 'warning');
    }
    if (!closed) badge(ctx);
  }
  const cancelled = (j: Job): Terminal => ({ id: j.id, state: 'cancelled', exit_code: null });

  async function reset(ctx: ExtensionContext, shutdown: boolean) {
    if (shutdown) closed = true;
    const live = [...records.values()].filter(j => !j.status);
    // Shutdown still owns the outgoing branch; navigation has already left it.
    for (const j of live) j.controller.abort();
    if (shutdown) {
      for (const j of live) finish(j, ctx, cancelled(j));
    }
    records.clear();
    badge(ctx);
    // Do not let a stuck permission or result hook hold Pi open. No late writes.
    if (live.length) await wait(Promise.allSettled(live.map(j => j.finished)), 1000);
  }
  pi.on('session_shutdown', (_, ctx) => reset(ctx, true));
  pi.on('session_tree', (_, ctx) => reset(ctx, false));
  pi.on('session_start', (_, ctx) => {
    closed = false;
    return reset(ctx, false);
  });

  pi.registerTool({
    ...common,
    name: 'jobs__start',
    label: 'Start job',
    description: 'Start background Bash (max 4 running). Poll jobs.read. Navigation or shutdown cancels jobs.',
    parameters: Type.Object({
      command: Type.String({ minLength: 1, pattern: '\\S' }),
      timeout: Type.Optional(Type.Number({
        minimum: 1, maximum: 3600,
        description: 'Seconds. Omit for the profile default (120s or PI_BASH_TIMEOUT_SECONDS).',
      })),
    }, strict),
    outputSchema: Type.Object(fields),
    async execute(launch, args, signal, _update, ctx) {
      signal?.throwIfAborted();
      if (closed) throw Error('Jobs are shutting down');
      const anchor = ctx.sessionManager.getLeafId();
      if (!anchor) throw Error('No launch branch');
      const all = [...records.values()];
      if (all.filter(j => !j.status).length >= 4) throw Error('Four jobs are already running');
      if (all.length >= 16) records.delete(all.find(j => j.status)!.id);
      const j: Job = {
        id: randomUUID().slice(0, 12),
        launch,
        session: ctx.sessionManager.getSessionId(),
        anchor,
        controller: new AbortController(),
        output: '',
        truncated: false,
        finished: Promise.resolve(),
      };
      records.set(j.id, j);
      const cancel = () => j.controller.abort();
      signal?.addEventListener('abort', cancel, { once: true });
      j.finished = (async () => {
        let status: Terminal = { id: j.id, state: 'failed', exit_code: null };
        try {
          // Only consume the final, post-hook outcome. Never read updates or temp files.
          const { result: r, isError, toolCall } = await ctx.executeTool('bash', args, { signal: j.controller.signal });
          j.bash = toolCall.id;
          if (j.controller.signal.aborted) return;
          const raw = r.structuredContent;
          const obj = raw && typeof raw === 'object' && ('output' in raw || 'exit_code' in raw)
            ? raw : undefined;
          // Content-only replacements drop structuredContent. Conversely a structured
          // replacement that omits output must not fall back to the original text.
          const text = raw === undefined
            ? r.content.map(p => p.type === 'text' ? p.text : '').join('\n')
            : typeof obj?.output === 'string' ? obj.output : '';
          const code = typeof obj?.exit_code === 'number' && Number.isSafeInteger(obj.exit_code)
            ? obj.exit_code : null;
          j.output = text.slice(-8192).replace(/^[\uDC00-\uDFFF]/, '').toWellFormed();
          j.truncated = obj?.truncated === true || text.length > j.output.length;
          const failed = isError || (code !== null && code !== 0);
          const tests = nodeReport(text);
          status = { id: j.id, state: failed ? 'failed' : 'done', exit_code: code, ...(tests && { tests }) };
        } catch {
          j.output = 'Bash execution failed';
        } finally {
          signal?.removeEventListener('abort', cancel);
          finish(j, ctx, j.controller.signal.aborted ? cancelled(j) : status);
        }
      })().catch(() => {}); // The UI or extension context may already be disposed.
      badge(ctx);
      return result(summary(j));
    },
  });
  pi.registerTool({
    ...common,
    name: 'jobs__read',
    label: 'Read job',
    description: 'Get state, recognized Node test totals and last 8192 characters of completed Bash output. Optionally wait up to 10 seconds.',
    parameters: Type.Object({
      id,
      waitMs: Type.Optional(Type.Integer({ minimum: 0, maximum: 10000 })),
    }, strict),
    outputSchema: Type.Object({ ...fields, output: Type.String(), truncated: Type.Boolean() }),
    async execute(_, { id, waitMs }, signal, _update, ctx) {
      const j = get(id, ctx);
      if (waitMs && !j.status) {
        await wait(j.finished, waitMs, signal);
        signal?.throwIfAborted();
        get(id, ctx); // The handle may have been invalidated while waiting.
      }
      return result({ ...summary(j), output: j.output, truncated: j.truncated });
    },
  });
  pi.registerTool({
    ...common,
    name: 'jobs__list',
    label: 'List jobs',
    description: 'List session job IDs and states (16 most recent, retaining running jobs).',
    parameters: Type.Object({}, strict),
    outputSchema: Type.Array(Type.Object(fields)),
    async execute(_, _args, _signal, _update, ctx) {
      return result(list(ctx).map(summary));
    },
  });
  pi.registerTool({
    ...common,
    name: 'jobs__stop',
    label: 'Stop job',
    description: 'Cancel a running job. If still running after one second, poll jobs.read.',
    parameters: Type.Object({ id }, strict),
    outputSchema: Type.Object(fields),
    async execute(_, { id }, signal, _update, ctx) {
      const j = get(id, ctx);
      if (!j.status) {
        j.controller.abort();
        await wait(j.finished, 1000, signal);
      }
      return result(summary(get(id, ctx)));
    },
  });
  pi.registerCommand('jobs', {
    description: 'List jobs, /jobs stop ID, or /jobs history for branch completion receipts',
    handler: async (args, ctx) => {
      if (args.trim() === 'history') {
        const rows = ctx.sessionManager.getBranch().flatMap(e =>
          e.type === 'custom' && e.customType === 'job-receipt' && Value.Check(terminal, e.data)
            ? [line(e.data)] : []);
        ctx.ui.notify(rows.slice(-16).join('\n') || 'No receipts on this branch', 'info');
        return;
      }
      const m = /^stop\s+(\S+)$/.exec(args.trim());
      const jobs = list(ctx);
      if (m) {
        const j = jobs.find(j => j.id === m[1]);
        if (j && !j.status) j.controller.abort();
        else ctx.ui.notify('No running job with that ID', 'warning');
        return;
      }
      ctx.ui.notify(jobs.map(j => line(summary(j))).join('\n') || 'No jobs', 'info');
    },
  });
}
