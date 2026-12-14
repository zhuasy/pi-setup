import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { pathToFileURL } from 'node:url';

// Resolve the same TypeBox used by the installed Pi, without a project node_modules.
const install = join(homedir(), '.pi/agent/install');
const modules = process.env.PI_MODULES ?? join(install, 'releases',
  readFileSync(join(install, 'current-version'), 'utf8').trim(), 'node_modules');
const typebox = createRequire(import.meta.url).resolve('typebox', { paths: [modules] });
const hook = registerHooks({
  resolve(name, context, next) {
    return name === 'typebox' ? { shortCircuit: true, url: pathToFileURL(typebox).href } : next(name, context);
  },
});
const { default: register, parseAgentCommand } = await import('../packages/src/agents/rex-agents.ts');
hook.deregister();

function fixture(t: TestContext, rejectResult = false) {
  const dir = mkdtempSync(join(homedir(), 'Temp/rex-visibility-'));
  const env = { ...process.env };
  process.env.PATH = dir;
  process.env.XDG_RUNTIME_DIR = dir;
  delete process.env.PI_REX_CHILD;
  delete process.env.PI_REX_AGENT_SOCKET;
  t.after(() => {
    for (const key of ['PATH', 'XDG_RUNTIME_DIR', 'PI_REX_CHILD', 'PI_REX_AGENT_SOCKET']) {
      if (env[key] === undefined) delete process.env[key];
      else process.env[key] = env[key];
    }
    rmSync(dir, { recursive: true, force: true });
  });
  // Fake only the terminal launch. Parent and child use the real control socket.
  writeFileSync(join(dir, 'rex'), `#!/bin/sh
if [ "$1" = block ]; then echo "$*" > "$XDG_RUNTIME_DIR/focus"; exit 0; fi
printf '%s\n' "$@" > "$XDG_RUNTIME_DIR/args"
for arg do
  case "$arg" in PI_REX_AGENT_SOCKET=*) echo "\${arg#*=}" > "$XDG_RUNTIME_DIR/path";; esac
done
echo '{"session_id":"s","initial_windows":[{"block_ids":["b-'"$2"'"]}]}'
`, { mode: 0o700 });
  const parent: Record<string, Function> = {};
  const calls: Record<string, Function> = {};
  const results: any[] = [];
  register({
    on: (event: string, fn: Function) => parent[event] = fn,
    registerTool: (tool: any) => calls[tool.name] = tool.execute,
    registerCommand() {},
    sendMessage(msg: unknown) {
      if (rejectResult) throw Error('parent unavailable');
      results.push(msg);
    },
  } as any);
  t.after(() => parent.session_shutdown());
  return { dir, calls, results };
}

test('delegated tools update one active-only strip without extra turns', { timeout: 5000 }, async (t) => {
  const { dir, calls, results } = fixture(t);
  const child: Record<string, Function> = {};
  t.after(() => child.session_shutdown?.());
  let widget: any, renders = 0;
  const ui = {
    setWidget(_key: string, factory?: Function, options?: any) {
      widget?.dispose();
      if (factory) assert.equal(options.placement, 'aboveEditor');
      widget = factory?.({ requestRender: () => renders++ });
    },
  };
  const line = () => widget?.render(80)[0] ?? '';
  t.mock.timers.enable({ apis: ['Date', 'setInterval'] });
  await calls.subagents__spawn('', {
    task: 'private', name: 'review', placement: 'background', model: 'test', thinking: 'high',
  }, undefined, undefined, { cwd: dir, hasUI: true, ui });
  assert.match(line(), /review +Starting +0:00/);
  process.env.PI_REX_AGENT_SOCKET = readFileSync(join(dir, 'path'), 'utf8').trim();
  const ready = Promise.withResolvers<void>();
  register({
    on: (event: string, fn: Function) => child[event] = fn,
    sendUserMessage: () => ready.resolve(),
  } as any);
  const stopped = Promise.withResolvers<void>();
  child.session_start({}, { abort() {}, shutdown: () => stopped.resolve() });
  await ready.promise;
  const start = (toolName: string) => child.tool_execution_start({
    toolCallId: toolName, toolName, args: { secret: 'private' },
  });
  start('codemode');
  start('ask_user');
  start('bash');
  await t.waitFor(() => assert.match(line(), /Needs input/));
  t.mock.timers.tick(2000);
  assert.match(line(), /! review +Needs input +0:02/);
  assert.equal(widget.render(12)[0].length, 12);
  child.tool_execution_end({ toolCallId: 'ask_user' });
  await t.waitFor(() => assert.match(line(), /review +Running shell +0:02/));
  assert.equal(results.length, 0);
  await child.agent_settled({ aborted: false }, { sessionManager: { getSessionFile: () => undefined } });
  await t.waitFor(() => assert.equal(widget, undefined));
  assert.equal(results.length, 1);
  const before = renders;
  t.mock.timers.tick(2000);
  assert.equal(renders, before);
  await calls.subagents__send('', { id: 'review', message: 'continue' });
  assert.match(line(), /review +Working +0:00/);
  await calls.subagents__stop('', { id: 'review' });
  assert.equal(widget, undefined);
  await stopped.promise;

  const spawn = async (name: string) => (await calls.subagents__spawn('', {
    task: 'private', name, placement: 'background', model: 'test', thinking: 'high',
  }, undefined, undefined, { cwd: dir, hasUI: true, ui })).structuredContent;
  await spawn('first');
  const second = await spawn('second');
  const x = widget.render(80)[1].indexOf('second');
  assert.ok(x > 0);
  const click = (x: number) => widget.handleMouse({ type: 'click', button: 'left', x, y: 1 });
  assert.equal(click(70), undefined);
  assert.ok(click(x).handled);
  await t.waitFor(() => assert.equal(readFileSync(join(dir, 'focus'), 'utf8').trim(), 'block focus -s s ' + second.block));
  widget.render(x);
  assert.equal(click(x), undefined);
});

test('keep-open combines with placement and respects --', () => {
  assert.deepEqual(parseAgentCommand('--split=below --keep-open task'), {
    task: 'task', placement: 'split', direction: 'below', keepOpen: true,
  });
  assert.deepEqual(parseAgentCommand('-- --keep-open'), { task: '--keep-open' });
});

async function lifecycle(t: TestContext, keepOpen = false, rejectResult = false) {
  const { dir, calls, results } = fixture(t, rejectResult);
  const args = () => readFileSync(join(dir, 'args'), 'utf8').trim().split('\n');
  const send = (message: string) => calls.subagents__send('', { id: 'review', message });
  await calls.subagents__spawn('', {
    task: 'private', name: 'review', placement: 'background', model: 'test', thinking: 'high', keepOpen,
  }, undefined, undefined, { cwd: dir });
  assert.ok(args().includes('--session-id'));
  const id = args()[args().indexOf('--session-id') + 1];
  const file = join(dir, id + '.jsonl');
  writeFileSync(file, JSON.stringify({ type: 'session', id }));
  async function connect() {
    const events: Record<string, Function> = {};
    const tasks: string[] = [];
    const state = { closed: false, editor: '' };
    const ctx = {
      sessionManager: { getSessionId: () => id, getSessionFile: () => file },
      ui: { getEditorText: () => state.editor },
      isIdle: () => true, hasPendingMessages: () => false,
      shutdown() {
        assert.ok(results.length, 'result delivered before shutdown');
        state.closed = true;
        events.session_shutdown();
      },
    };
    process.env.PI_REX_AGENT_SOCKET = readFileSync(join(dir, 'path'), 'utf8').trim();
    register({
      on: (event: string, fn: Function) => events[event] = fn,
      sendUserMessage: (task: string) => tasks.push(task),
    } as any);
    assert.equal(process.env.PI_REX_AGENT_SOCKET, undefined);
    t.after(() => events.session_shutdown());
    events.session_start({}, ctx);
    await t.waitFor(() => assert.ok(tasks.length));
    events.input({ source: 'extension' });
    async function settle(stopReason = 'stop') {
      events.message_end({ message: { role: 'assistant', stopReason, content: [{ type: 'text', text: 'done' }] } });
      await events.agent_settled({ aborted: stopReason === 'aborted' }, ctx);
    }
    return { state, events, tasks, settle };
  }
  return { args, connect, id, send, results, file };
}

test('successful child exits after acknowledgement; send resumes its UUID on a fresh socket', { timeout: 5000 }, async (t) => {
  const { args, connect, id, results, send } = await lifecycle(t);
  const first = await connect();
  const original = args();
  assert.deepEqual(first.tasks, ['private']);
  await first.settle();
  assert.equal(first.state.closed, true);
  assert.equal(results[0].content, '[Subagent review: finished]\ndone');
  const next = await send('private followup');
  assert.equal(next.structuredContent.id, 'a1');
  assert.ok(args().includes('--session'));
  assert.equal(args()[args().indexOf('--session') + 1], id);
  assert.ok(!args().includes('--session-id'));
  assert.ok(!args().join(' ').includes('private'));
  assert.notEqual(args().find(a => a.startsWith('PI_REX_AGENT_SOCKET=')), original.find(a => a.startsWith('PI_REX_AGENT_SOCKET=')));
  const second = await connect();
  assert.deepEqual(second.tasks, ['private followup']);
  await second.settle();
  assert.equal(second.state.closed, true);
  assert.equal(results.length, 2);
});

test('unacknowledged success does not close the pane', { timeout: 5000 }, async (t) => {
  const { connect, results } = await lifecycle(t, false, true);
  const { state, settle } = await connect();
  await settle();
  assert.equal(state.closed, false);
  assert.equal(results.length, 0);
});

for (const reason of ['error', 'aborted', 'ask_user', 'interactive', 'prompt', 'editor', 'keepOpen', 'unsaved']) {
  test(reason + ' leaves the child connected', { timeout: 5000 }, async (t) => {
    const { connect, results, send, file } = await lifecycle(t, reason === 'keepOpen');
    const { events, state, settle, tasks } = await connect();
    if (reason === 'ask_user') events.tool_execution_start({ toolName: 'ask_user', toolCallId: 'x' });
    if (reason === 'interactive') events.input({ source: 'interactive' });
    if (reason === 'prompt') events.ui_prompt_start();
    if (reason === 'editor') state.editor = 'draft';
    if (reason === 'unsaved') rmSync(file);
    await settle(['error', 'aborted'].includes(reason) ? reason : 'stop');
    await t.waitFor(() => assert.equal(results.length, 1));
    assert.equal(state.closed, false);
    await send('more');
    await t.waitFor(() => assert.deepEqual(tasks, ['private', 'more']));
  });
}
