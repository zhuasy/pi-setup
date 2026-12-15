import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';
import { Theme } from '@earendil-works/pi-coding-agent';
import { CURSOR_MARKER, stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';
import { FooterEditor } from '../packages/src/ui/footer-editor.ts';
import { pathLabel, registerFooter } from '../packages/src/ui/footer.ts';
import { registerWorking } from '../packages/src/ui/working.ts';

const rule = '─'.repeat(38);

function editorFixture() {
  const terminal = { rows: 30 };
  const identity = (s: string) => s;
  const editor = new FooterEditor({ terminal, requestRender() {} } as any,
    { borderColor: identity, selectList: { selectedText: identity, description: identity } } as any,
    { matches: () => false } as any, { paddingX: 1 });
  editor.setPaddingX(1);
  editor.palette = { fg: (_k, text) => text };
  const render = () => editor.render(40).map(line => stripTerminalSequences(line).trim());
  const click = (y: number) => editor.handleMouse({
    type: 'click', button: 'left', x: 5, y, width: 40, height: render().length,
  } as any);
  return { editor, terminal, render, click };
}

test('composer keeps the hint out of the draft and aligns multiline clicks with the prompt', () => {
  const { editor, render, click } = editorFixture();
  editor.focused = true;
  assert.deepEqual(render(), [rule, '❯ Ask Pi anything', rule]);
  assert.equal(editor.getText(), '');
  assert.ok(editor.render(40)[1].includes(CURSOR_MARKER));
  for (let w = 1; w < 90; w++) {
    const rows = editor.render(w);
    assert.ok(rows.every(row => visibleWidth(row) <= w), 'width ' + w);
    assert.equal(rows.filter(row => row.includes(CURSOR_MARKER)).length, 1);
  }
  editor.setText('first\nsecond');
  assert.deepEqual(render(), [rule, '❯ first', 'second', rule]);
  click(1);
  assert.deepEqual(editor.getCursor(), { line: 0, col: 2 });
  click(0);
  click(3);
  assert.deepEqual(editor.getCursor(), { line: 0, col: 2 });
  click(2);
  assert.deepEqual(editor.getCursor(), { line: 1, col: 2 });
  editor.setText('x'.repeat(34));
  assert.equal(render().length, 3);
  editor.setText('x'.repeat(35));
  assert.equal(render().length, 4);
  editor.setText(Array.from({ length: 20 }, (_, i) => String(i)).join('\n'));
  assert.match(render()[0], /↑/);
  assert.equal(render().at(-1), rule);
});

test('progress and native retry status stay above the editor without shifting mouse targets', () => {
  const { editor, terminal, render, click } = editorFixture();
  editor.working = () => '✻ Cooking…';
  editor.setText('first\nsecond');
  editor.setWorkingStatusIndicator({ kind: 'working' } as any);
  assert.deepEqual(render(), ['✻ Cooking…', rule, '❯ first', 'second', rule]);
  const rows = editor.render(40).map(line => stripTerminalSequences(line).trimEnd());
  assert.deepEqual(rows, [' ✻ Cooking…', ' ' + rule, ' ❯ first', '   second', ' ' + rule]);
  click(2);
  assert.deepEqual(editor.getCursor(), { line: 0, col: 2 });
  terminal.rows = 12;
  editor.setWorkingStatusIndicator({ kind: 'retry', renderInBorder: () => 'Retrying' } as any);
  assert.deepEqual(render(), ['Retrying', rule, '❯ first', 'second', rule]);
  click(3);
  assert.deepEqual(editor.getCursor(), { line: 1, col: 2 });
  editor.setWorkingStatusIndicator(undefined);
  assert.equal(render().length, 4);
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
  assert.match(render()[5], /two/);
  click(5);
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
  const spec = JSON.parse(readFileSync(new URL('../profile/themes/clean-dark.json', import.meta.url), 'utf8'));
  const colors = Object.fromEntries(Object.entries<string>(spec.colors).map(([key, value]) => [key, spec.vars[value] ?? value]));
  const theme = new Theme(colors as any, {} as any, 'truecolor');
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

test('bottom footer balances model and context against the path, dropping details when narrow', () => {
  const handlers = new Map<string, Function>();
  const on = (key: string, fn: Function) => handlers.set(key, fn);
  const model = { provider: 'devin', id: 'astra', reasoning: true };
  const statuses = new Map<string, string>();
  const terminal = { rows: 30 };
  let percent: number | null = 53;
  let footer!: { render(width: number): string[] };
  registerFooter({ on, getThinkingLevel: () => 'high' } as any);
  handlers.get('session_start')!({}, {
    hasUI: true, cwd: '/work/repo', model, getContextUsage: () => ({ percent }),
    ui: { setFooter(factory: Function) {
      footer = factory({ terminal, requestRender() {} }, { fg: (_: string, text: string) => text },
        { getExtensionStatuses: () => statuses });
    } },
  });
  const render = (width: number) => footer.render(width).at(-1)!;
  assert.equal(pathLabel('/work/long-directory-name', 100), '/work/long-directory-name');
  assert.equal(pathLabel('/work/long-directory-name', 30), '…tory-name');
  assert.equal(footer.render(100).length, 1);
  for (const [provider, id] of [['devin','astra'],['morph','ergo'],['anthropic','opus']]) {
    Object.assign(model, { provider, id });
    handlers.get('model_select')!();
    assert.equal(render(100), '   /work/repo · ' + id + '  high  53.0%');
    assert.equal(render(188), render(100));
  }
  statuses.set('codex-fast', 'fast');
  Object.assign(model, { provider: 'openai-codex', id: 'gpt-6.3-astra' });
  assert.ok(render(100).endsWith('gpt-6.3-astra fast  high  53.0%'));
  for (let width = 1; width <= 150; width++) assert.ok(visibleWidth(render(width)) <= width);
  assert.ok(!render(44).includes('/work/repo'));
  statuses.clear();
  assert.ok(!render(100).includes('fast'));
  percent = 100;
  assert.equal(render(12).trim(), '100.0%');
  percent = null;
  assert.equal(render(12).trim(), '?');
  terminal.rows = 12;
  assert.equal(footer.render(100).length, 1);
});
