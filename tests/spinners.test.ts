import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';
import { frameAt, registerSpinner, spinners } from '../packages/src/ui/spinners/index.ts';
import { registerWorking } from '../packages/src/ui/working.ts';

test('all selectable frames occupy exactly one terminal cell and loop in place', () => {
  assert.equal(spinners.length, 10);
  assert.equal(new Set(spinners.map(item => item.frames.join(''))).size, spinners.length);
  assert.equal(spinners[0].label, 'Star');
  for (const item of spinners) {
    assert.ok(new Set(item.frames).size >= 4);
    for (const [j, expected] of item.frames.entries()) {
      const frame = frameAt(item, j * 160);
      assert.equal(frame, expected);
      assert.ok(frame.trim());
      assert.doesNotMatch(frame, /[\x00-\x1f\x7f]/);
      assert.equal(visibleWidth(frame), 1, 'spinner ' + item.label);
    }
    assert.equal(frameAt(item, item.frames.length * 160), item.frames[0]);
  }
});

test('picker pages, confirms, wraps, and preserves the selection on cancel', async () => {
  let command!: Function;
  const pick = registerSpinner({
    on() {},
    registerCommand(_name: string, spec: { handler: Function }) { command = spec.handler; },
  } as any);
  async function select(...keys: string[]) {
    await command('', { hasUI: true, ui: { custom(factory: Function) {
      let result;
      const menu = factory({ terminal: { rows: 15 }, requestRender() {} },
        { fg: (_: string, s: string) => s },
        { matches: (key: string, name: string) => name === 'tui.select.' + key },
        (value: unknown) => { result = value; });
      try {
        assert.equal(menu.capturesViewportInput, true);
        for (const key of keys) {
          menu.handleInput(key);
          assert.ok(menu.render(16).every((line: string) => visibleWidth(line) <= 16));
        }
        return result;
      } finally { menu.dispose(); }
    } } });
  }
  await select('pageDown', 'confirm');
  assert.equal(pick().label, '53');
  await select('pageUp', 'cancel');
  assert.equal(pick().label, '53');
  await select('pageUp', 'up', 'confirm');
  assert.equal(pick().label, '58');
});

test('text-only mode persists without an icon gap and shuffle restores icons', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-spinner-'));
  const previous = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(() => {
    if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previous;
    rmSync(dir, { recursive: true, force: true });
  });
  const events = new Map<string, Function>();
  let command!: Function;
  const working = registerWorking({
    on(k: string, handler: Function) { events.set(k, handler); },
    registerCommand(_: string, spec: { handler: Function }) { command = spec.handler; },
  } as any, () => 0);
  const render = (width = 60) => working({ fg: (_: string, s: string) => s } as any, width);
  const choose = (arg: string) => command(arg, { ui: { notify() {} } });
  const restart = () => { events.get('session_start')!(); events.get('agent_start')!(); };
  await choose('off');
  restart();
  assert.equal(render(), 'Cooking… (0s)');
  assert.equal(stripTerminalSequences(render(3)), 'Coo');
  events.get('message_update')!({ assistantMessageEvent: { type: 'text_delta', delta: 'abcd' } });
  assert.equal(render(), 'Cooking… (0s · ↓ 1 token)');
  await choose('shuffle');
  restart();
  assert.match(render(), /^. Tinkering…/u);
});

test('shuffle once per run; a pin applies to subsequent runs only', async (t) => {
  const events = new Map<string, Function>();
  let command!: Function;
  const notices: string[] = [];
  let random = 0;
  t.mock.method(Math, 'random', () => random);
  const working = registerWorking({
    on(k: string, handler: Function) { events.set(k, handler); },
    registerCommand(name: string, spec: { handler: Function }) {
      assert.equal(name, 'spinner');
      command = spec.handler;
    },
  } as any, () => 0);
  const theme = { fg: (_key: string, text: string) => text };
  const view = () => working(theme as any, 80);
  const start = () => events.get('agent_start')!();
  const choose = (arg: string) => command(arg, { ui: { notify(text: string) { notices.push(text); } } });
  start();
  assert.ok(view().startsWith('✳ '));
  random = 0.999;
  events.get('message_update')!({ assistantMessageEvent: { type: 'toolcall_delta', delta: 'go' } });
  assert.ok(view().startsWith('✳ '));
  start();
  assert.ok(view().startsWith('⢄ '));
  await choose('53');
  assert.ok(view().startsWith('⢄ '));
  start();
  assert.ok(view().startsWith('✶ '));
  for (const id of ['0', '12', '15', '85', '90', '92']) {
    await choose(id);
    assert.match(notices.at(-1)!, /Usage/);
    start();
    assert.ok(view().startsWith('✶ '));
  }
  await choose('star');
  start();
  assert.ok(view().startsWith('✳ '));
  await choose('14');
  start();
  assert.ok(view().startsWith('⠋ '));
  await choose('shuffle');
  start();
  assert.ok(view().startsWith('⢄ '));
  await choose('53');
  events.get('session_start')!();
  start();
  assert.ok(view().startsWith('⢄ '));
});
