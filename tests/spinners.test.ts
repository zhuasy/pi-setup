import assert from 'node:assert/strict';
import { test } from 'node:test';
import { visibleWidth } from '@earendil-works/pi-tui';
import { frameAt, registerSpinner, spinners } from '../packages/src/ui/spinners/index.ts';
import { registerWorking } from '../packages/src/ui/working.ts';

test('all 92 upstream sets plus Pi star have stable widths and a narrow fallback', () => {
  assert.equal(spinners.length, 93);
  assert.equal(spinners[38].frames.length, 12);
  assert.equal(spinners[39].frames.length, 24);
  for (const [i, item] of spinners.entries()) {
    assert.equal(item.label, i === 0 ? 'Star' : String(i - 1));
    assert.ok(item.frames.length > 1);
    for (let j = 0; j < item.frames.length; j++) {
      const frame = frameAt(item, j * 160, 80);
      assert.equal(frame, item.frames[j]);
      assert.doesNotMatch(frame, /[\x00-\x1f\x7f]/);
      assert.equal(visibleWidth(frame), item.width);
      assert.equal(visibleWidth(frameAt(item, j * 160, 1)), 1);
    }
    assert.equal(frameAt(item, item.frames.length * 160, 80), item.frames[0]);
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
      const menu = factory({ terminal: { rows: 24 }, requestRender() {} },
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
  assert.equal(pick().label, '8');
  await select('pageUp', 'cancel');
  assert.equal(pick().label, '8');
  await select('pageUp', 'up', 'confirm');
  assert.equal(pick().label, '91');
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
  assert.ok(view().startsWith('[               ] '));
  await choose('12');
  assert.ok(view().startsWith('[               ] '));
  start();
  assert.ok(view().startsWith(">))'>"));
  await choose('92');
  assert.match(notices.at(-1)!, /Usage/);
  start();
  assert.ok(view().startsWith(">))'>"));
  await choose('star');
  start();
  assert.ok(view().startsWith('✳ '));
  await choose('0');
  start();
  assert.ok(view().startsWith('← '));
  await choose('shuffle');
  start();
  assert.ok(view().startsWith('['));
  await choose('53');
  events.get('session_start')!();
  start();
  assert.ok(view().startsWith('['));
});
