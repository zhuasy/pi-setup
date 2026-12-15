import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';
import { Theme } from '@earendil-works/pi-coding-agent';
import { CURSOR_MARKER, stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';
import { FooterEditor } from '../packages/src/ui/footer-editor.ts';
import { registerFooter } from '../packages/src/ui/footer.ts';
import { registerWorking } from '../packages/src/ui/working.ts';

const graphite = '\x1b[48;2;40;40;42m';

function graphiteTheme() {
  const spec = JSON.parse(readFileSync(new URL('../profile/themes/clean-dark.json', import.meta.url), 'utf8'));
  const colors = Object.fromEntries(Object.entries<string>(spec.colors).map(([key, value]) => [key, spec.vars[value] ?? value]));
  return new Theme(colors as any, {} as any, 'truecolor');
}

function editorFixture() {
  const terminal = { rows: 30 };
  const identity = (s: string) => s;
  const editor = new FooterEditor({ terminal, requestRender() {} } as any,
    { borderColor: identity, selectList: { selectedText: identity, description: identity } } as any,
    { matches: () => false } as any, { paddingX: 1 });
  editor.setPaddingX(1);
  editor.palette = graphiteTheme();
  editor.modelLine = width => width >= 8 ? 'Pi · gpt' : '';
  const render = () => editor.render(40).map(line => stripTerminalSequences(line).trim());
  const click = (y: number) => editor.handleMouse({
    type: 'click', button: 'left', x: 6, y, width: 40, height: render().length,
  } as any);
  return { editor, terminal, render, click };
}

test('composer keeps the hint out of the draft and aligns multiline clicks with the prompt', () => {
  const { editor, render, click } = editorFixture();
  editor.focused = true;
  assert.deepEqual(render().slice(0, 4), ['┃', '┃  Ask Pi anything', '┃', '┃  Pi · gpt']);
  assert.equal(render()[4], '╹' + '▀'.repeat(37));
  for (const line of editor.render(40).slice(0, 4)) {
    assert.ok(line.includes(graphite));
    assert.match(stripTerminalSequences(line), /^ ┃/);
    assert.equal(visibleWidth(line), 39);
  }
  assert.equal(editor.getText(), '');
  assert.ok(editor.render(40)[1].includes(CURSOR_MARKER));
  for (let w = 1; w < 90; w++) {
    const rows = editor.render(w);
    assert.ok(rows.every(row => visibleWidth(row) <= w), 'width ' + w);
    assert.equal(rows.filter(row => row.includes(CURSOR_MARKER)).length, 1);
  }
  editor.setText('first\nsecond');
  assert.deepEqual(render().slice(0, 4), ['┃', '┃  first', '┃  second', '┃']);
  click(1);
  assert.deepEqual(editor.getCursor(), { line: 0, col: 2 });
  click(0);
  click(3);
  click(4);
  click(5);
  assert.deepEqual(editor.getCursor(), { line: 0, col: 2 });
  click(2);
  assert.deepEqual(editor.getCursor(), { line: 1, col: 2 });
  editor.setText('x'.repeat(32));
  assert.equal(render().length, 5);
  editor.setText('x'.repeat(33));
  assert.equal(render().length, 6);
  editor.setText(Array.from({ length: 20 }, (_, i) => String(i)).join('\n'));
  assert.match(render()[0], /↑/);
  assert.equal(render().at(-3), '┃');
});

test('editor suggestions remain clickable below the composer during a run', async () => {
  const { editor, render, click } = editorFixture();
  editor.working = () => 'Working';
  editor.setWorkingStatusIndicator({ kind: 'working' } as any);
  editor.setAutocompleteProvider({
    getSuggestions: async () => ({ prefix: '/', items: ['one', 'two'].map(value => ({ value, label: value })) }),
    applyCompletion: (_lines, _line, _col, item) => ({ lines: [item.value], cursorLine: 0, cursorCol: item.value.length }),
  });
  editor.handleInput('/');
  await new Promise(resolve => setImmediate(resolve));
  assert.match(render()[6], /two/);
  assert.ok(!editor.render(40)[6].includes(graphite));
  click(3);
  click(4);
  assert.equal(editor.getText(), '/');
  click(6);
  assert.equal(editor.getText(), 'two');
});

test('working status spans tool turns and replaces live estimates with output usage', (t) => {
  t.mock.method(Math, 'random', () => 0);
  const handlers = new Map<string, Function>();
  let ms = 500;
  const working = registerWorking({ registerCommand() {}, on: (k: string, fn: Function) => handlers.set(k, fn) } as any, () => ms);
  const render = (width = 80) => working({ fg: (_: string, s: string) => s } as any, width);
  const delta = (type: string) => handlers.get('message_update')!({ assistantMessageEvent: { type, delta: 'abcd' } });
  const finish = (output: number) => handlers.get('message_end')!({ message: {
    role: 'assistant', usage: { output }, content: [{ type: 'text', text: 'abcd' }],
  } });
  handlers.get('agent_start')!();
  assert.match(render(), /Cooking… \(0s\)$/);
  const initial = render();
  ms += 160;
  assert.notEqual(render(), initial);
  for (const type of ['thinking_delta', 'text_delta', 'toolcall_delta']) delta(type);
  assert.match(render(), /↓ 3 tokens/);
  finish(61);
  handlers.get('message_end')!({ message: { role: 'toolResult' } });
  ms += 10000;
  assert.match(render(), /Tinkering… \(10s · ↓ 61 tokens\)/);
  delta('toolcall_delta');
  assert.match(render(), /↓ 62 tokens/);
  finish(3039);
  ms = 106500;
  assert.match(render(), /1m 46s · ↓ 3.1k tokens/);
  for (let w = 1; w < 80; w++) assert.ok(visibleWidth(render(w)) <= w);
  handlers.get('agent_start')!();
  assert.match(render(), /Tinkering… \(0s\)$/);
  finish(0);
  assert.match(render(), /↓ 1 token\)/);
});

test('the star stays neutral while the verb shimmers without moving the metrics', (t) => {
  t.mock.method(Math, 'random', () => 0);
  const theme = graphiteTheme();
  const handlers = new Map<string, Function>();
  let ms = 0;
  const working = registerWorking({ registerCommand() {}, on: (k: string, fn: Function) => handlers.set(k, fn) } as any, () => ms);
  handlers.get('agent_start')!();
  const render = (at: number) => { ms = at; return working(theme, 80); };
  const idle = render(500);
  const sweep = render(1100);
  assert.ok(idle.includes(theme.fg('muted', 'Cooking…')));
  assert.ok(sweep.startsWith(theme.fg('text', '✳') + ' '));
  assert.ok(sweep.endsWith(theme.fg('muted', ' (1s)')));
  assert.ok(!sweep.includes(theme.fg('muted', 'Cooking…')));
  assert.equal(stripVTControlCharacters(sweep), '✳ Cooking… (1s)');
  assert.equal(working(theme, 1), theme.fg('text', '✳'));
  assert.ok(render(1700).includes(theme.fg('muted', 'Cooking…')));
  assert.equal(render(5100).split(' ')[1], sweep.split(' ')[1]);
});

function footerFixture(cwd = '/work/repo') {
  const handlers = new Map<string, Function>();
  const on = (key: string, fn: Function) => handlers.set(key, fn);
  const model = { provider: 'devin', id: 'astra', reasoning: true };
  const statuses = new Map<string, string>();
  const tui = { terminal: { rows: 30 }, requestRender() {} };
  const theme = graphiteTheme();
  const usage = { percent: 8.5 as number | null, tokens: 74000 as number | null, contextWindow: 872000 };
  let footer!: { render(width: number): string[] };
  let editor!: FooterEditor;
  registerFooter({ on, registerCommand() {}, getThinkingLevel: () => 'high' } as any);
  handlers.get('session_start')!({}, {
    hasUI: true, cwd, model, getContextUsage: () => usage,
    ui: {
      theme,
      setEditorComponent(factory: Function) {
        editor = factory(tui, { borderColor: (s: string) => s }, { matches: () => false });
      },
      setFooter(factory: Function) {
        footer = factory(tui, theme, { getExtensionStatuses: () => statuses });
      },
    },
  });
  const render = (width: number) => stripTerminalSequences(footer.render(width).join('\n'));
  const strip = (width: number) => stripTerminalSequences(editor.render(width).at(-2)!).trimEnd();
  return { editor, model, handlers, statuses, usage, render, strip };
}

test('model strip follows provider, Fast and reasoning changes without moving the draft', () => {
  const { editor, model, handlers, statuses, strip } = footerFixture();
  for (const [provider, id] of [['devin','astra'],['morph','ergo'],['anthropic','opus']]) {
    Object.assign(model, { provider, id });
    handlers.get('model_select')!();
    assert.equal(strip(100), ' ┃  Pi · ' + id + '  high');
  }
  statuses.set('codex-fast', 'fast');
  Object.assign(model, { provider: 'openai-codex', id: 'gpt-6.3-astra' });
  assert.equal(strip(100), ' ┃  Pi · gpt-6.3-astra  fast · high');
  assert.equal(strip(36), ' ┃  gpt-6.3-astra  fast · high');
  for (let width = 1; width <= 150; width++) {
    assert.ok(editor.render(width).every(row => visibleWidth(row) <= width), 'width ' + width);
  }
  statuses.clear();
  model.reasoning = false;
  assert.equal(strip(100), ' ┃  Pi · gpt-6.3-astra');
});

test('footer swaps the path for working and retry status, with usage fixed at the right edge', () => {
  const { editor, render, usage } = footerFixture();
  const line = (text: string) => ('  ' + text).padEnd(81) + '74k / 872k · 8.5%';
  assert.equal(render(100), line('/work/repo'));
  editor.working = () => '✻ Cooking…';
  editor.setWorkingStatusIndicator({ kind: 'working' } as any);
  assert.equal(render(100), line('✻ Cooking…'));
  editor.setWorkingStatusIndicator({ kind: 'retry', renderInBorder: () => 'Retrying' } as any);
  assert.equal(render(100), line('Retrying'));
  editor.setWorkingStatusIndicator(undefined);
  assert.equal(render(100), line('/work/repo'));
  assert.equal(render(36), '  /work/repo'.padEnd(30) + '8.5%');
  usage.percent = 100;
  assert.ok(render(12).endsWith('100.0%'));
  usage.tokens = usage.percent = null;
  assert.equal(render(100).trimEnd().slice(-1), '?');
  assert.ok(!render(100).includes('872k'));
});

test('the footer keeps the directory tail and percent without overflowing narrow windows', () => {
  const { render } = footerFixture('/work/非常に長い/long-directory-name');
  assert.match(render(30), /^  ….*tory-name  8.5%$/);
  for (let width = 1; width <= 188; width++) {
    const line = render(width);
    assert.ok(visibleWidth(line) <= width, 'width ' + width);
    if (width >= 4) assert.ok(line.endsWith('8.5%'));
  }
});
