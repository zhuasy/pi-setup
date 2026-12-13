import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire, registerHooks } from 'node:module';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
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
const { default: register } = await import('../packages/rex-agents.ts');
hook.deregister();

test('delegated tools update one active-only strip without extra turns', { timeout: 5000 }, async (t) => {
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
for arg do
  case "$arg" in PI_REX_AGENT_SOCKET=*) echo "\${arg#*=}" > "$XDG_RUNTIME_DIR/path";; esac
done
echo '{"session_id":"s","initial_windows":[{"block_ids":["b"]}]}'
`, { mode: 0o700 });
  const parent: Record<string, Function> = {}, child: Record<string, Function> = {};
  const calls: Record<string, Function> = {};
  const results: unknown[] = [];
  register({
    on: (event: string, fn: Function) => parent[event] = fn,
    registerTool: (tool: any) => calls[tool.name] = tool.execute,
    registerCommand() {},
    sendMessage: (msg: unknown) => results.push(msg),
  } as any);
  t.after(() => {
    child.session_shutdown?.();
    parent.session_shutdown();
  });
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
  assert.equal(line(), 'review 0:00 starting');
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
  await t.waitFor(() => assert.match(line(), /waiting for input$/));
  t.mock.timers.tick(2000);
  assert.equal(line(), 'review 0:02 waiting for input');
  assert.equal(widget.render(12)[0].length, 12);
  child.tool_execution_end({ toolCallId: 'ask_user' });
  await t.waitFor(() => assert.equal(line(), 'review 0:02 shell'));
  assert.equal(results.length, 0);
  child.agent_settled({ aborted: false });
  await t.waitFor(() => assert.equal(widget, undefined));
  assert.equal(results.length, 1);
  const before = renders;
  t.mock.timers.tick(2000);
  assert.equal(renders, before);
  await calls.subagents__send('', { id: 'review', message: 'continue' });
  assert.equal(line(), 'review 0:00 running');
  await calls.subagents__stop('', { id: 'review' });
  assert.equal(widget, undefined);
  await stopped.promise;
});
