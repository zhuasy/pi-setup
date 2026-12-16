import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'node:test';
import type { ExtensionAPI, ExtensionToolContext, ToolDefinition } from '@earendil-works/pi-coding-agent';
import { getKeybindings, visibleWidth, type Component } from '@earendil-works/pi-tui';
import { Value } from 'typebox/value';
import choose from '../packages/tools/choose.ts';

function registered(flag?: string) {
  const saved = process.env.PI_CHOOSER;
  const definitions: ToolDefinition[] = [];
  try {
    if (flag === undefined) delete process.env.PI_CHOOSER;
    else process.env.PI_CHOOSER = flag;
    choose({ registerTool(tool: ToolDefinition) { definitions.push(tool); } } as ExtensionAPI);
    return definitions;
  } finally {
    if (saved === undefined) delete process.env.PI_CHOOSER;
    else process.env.PI_CHOOSER = saved;
  }
}

const [tool] = registered('1');
const question = { prompt: 'Which fruit?', options: ['Apple', 'Pear', 'Kiwi'] };
const down = '\x1b[B', up = '\x1b[A', enter = '\r', esc = '\x1b', back = '\x7f';

async function run(context: object, signal?: AbortSignal, multi = false) {
  const reply = await tool.execute('choose', { ...question, multi }, signal, undefined, context as ExtensionToolContext);
  assert.ok(Value.Check(tool.outputSchema!, reply.structuredContent));
  assert.deepEqual(reply.content, [{ type: 'text', text: JSON.stringify(reply.structuredContent) }]);
  return reply.structuredContent;
}

function open(multi = false, signal?: AbortSignal) {
  let view: Component & { dispose?(): void };
  let closed = 0;
  const result = run({
    mode: 'tui',
    hasUI: true,
    ui: {
      custom: (factory: Function) => new Promise(resolve => {
        const done = (answer: unknown) => {
          closed++;
          view.dispose?.();
          resolve(answer);
        };
        view = factory({ requestRender() {} }, { fg: (_: string, s: string) => s }, getKeybindings(), done);
      }),
    },
  }, signal, multi);
  return {
    result,
    send(...keys: string[]) { for (const key of keys) view.handleInput!(key); },
    screen(width = 80) {
      const lines = view.render(width);
      assert.ok(lines.every(line => visibleWidth(line) <= width));
      return lines.join('\n');
    },
    pending() {
      assert.equal(closed, 0);
      assert.equal(view.handleMouse, undefined);
    },
    closes: () => closed,
  };
}

test('choose requires exact opt-in and exposes one codemode-only tool', () => {
  for (const value of [undefined, '0', 'true']) assert.deepEqual(registered(value), []);
  assert.equal(registered('1').length, 1);
  assert.equal(tool.name, 'choose');
  assert.equal(tool.exposure, 'codemode');
  assert.ok(Value.Check(tool.parameters, question));
  for (const options of [[], ['A', 'A'], [' '], ['\x1b[2J']]) {
    assert.ok(!Value.Check(tool.parameters, { ...question, options }));
  }
});

test('single: focus is not selection; review, edit and explicitly submit', async () => {
  const ui = open();
  ui.send(enter, 's', down);
  assert.match(ui.screen(28), /› \[ \] Pear/);
  ui.send(' ', enter, enter, '\x1b[<0;5;5M');
  assert.match(ui.screen(), /Review.*Pear.*Submit/s);
  ui.pending();
  ui.send(back, up, ' ', enter, 's');
  assert.deepEqual(await ui.result, { status: 'answered', selected: ['Apple'] });
});

test('multi: toggle labels and add custom text, preserving option order', async () => {
  const ui = open(true);
  ui.send(up, ' ', down, ' ', down, ' ', ' ', 't', '  Mango 🥭  ', enter);
  assert.match(ui.screen(30), /Apple.*Kiwi.*Other: Mango 🥭/s);
  ui.pending();
  ui.send('s');
  assert.deepEqual(await ui.result, { status: 'answered', selected: ['Apple', 'Kiwi'], custom: 'Mango 🥭' });
});

test('custom can replace a single choice; empty text cannot submit', async () => {
  const ui = open();
  ui.send('t', '  ', enter, 's');
  ui.pending();
  ui.send(' ', 't', 'Other fruit', enter, 's');
  assert.deepEqual(await ui.result, { status: 'answered', selected: [], custom: 'Other fruit' });
});

test('Escape backs out of text, then cancels without partial answers', async () => {
  const ui = open(true);
  ui.send(' ', 't', 'draft', esc);
  assert.doesNotMatch(ui.screen(), /draft/);
  ui.pending();
  ui.send(esc);
  assert.deepEqual(await ui.result, { status: 'cancelled' });
});

test('Escape from review discards the answer and detaches the abort listener', async () => {
  const controller = new AbortController();
  const ui = open(false, controller.signal);
  ui.send(' ', enter, esc);
  assert.deepEqual(await ui.result, { status: 'cancelled' });
  assert.deepEqual(getEventListeners(controller.signal, 'abort'), []);
  controller.abort();
  assert.equal(ui.closes(), 1);
});

test('headless, RPC and absent custom results are unavailable, not approval', async () => {
  for (const mode of ['print', 'json', 'rpc']) {
    assert.deepEqual(await run({ mode, hasUI: mode === 'rpc' }), { status: 'unavailable' });
  }
  const ui = { custom: async () => undefined };
  assert.deepEqual(await run({ mode: 'tui', hasUI: true, ui }), { status: 'unavailable' });
});

test('abort before opening or during review closes once and ignores late submission', async () => {
  assert.deepEqual(await run({ mode: 'tui', hasUI: true }, AbortSignal.abort()), { status: 'cancelled' });
  const context = { mode: 'tui', hasUI: true, signal: AbortSignal.abort() };
  assert.deepEqual(await run(context, new AbortController().signal), { status: 'cancelled' });
  const controller = new AbortController();
  const ui = open(false, controller.signal);
  ui.send(' ', enter);
  controller.abort();
  ui.send('s');
  assert.equal(ui.closes(), 1);
  assert.deepEqual(await ui.result, { status: 'cancelled' });
  assert.deepEqual(getEventListeners(controller.signal, 'abort'), []);
});
