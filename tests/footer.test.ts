import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';
import { Theme } from '@earendil-works/pi-coding-agent';
import { stripTerminalSequences, visibleWidth } from '@earendil-works/pi-tui';
import { FooterEditor } from '../packages/src/ui/footer-editor.ts';
import { pathLabel, registerFooter } from '../packages/src/ui/footer.ts';
import { registerWorking } from '../packages/src/ui/working.ts';

function editorFixture() {
  const terminal = { rows: 30 };
  const identity = (s: string) => s;
  const editor = new FooterEditor({ terminal, requestRender() {} } as any,
    { borderColor: identity, selectList: { selectedText: identity, description: identity } } as any,
    { matches: () => false } as any, { paddingX: 1 });
  editor.footer = (width) => 'footer'.padEnd(width);
  const render = () => editor.render(40).map(line => stripTerminalSequences(line).trim());
  const click = (y: number) => editor.handleMouse({
    type: 'click', button: 'left', x: 3, y, width: 40, height: render().length,
  } as any);
  return { editor, terminal, render, click };
}

test('editor padding leaves text width, mouse clicks and scrolling intact', () => {
  const { editor, terminal, render, click } = editorFixture();
  const rule = '─'.repeat(40);
  editor.setText('first\nsecond');
  assert.deepEqual(render(), [rule, '', 'first', 'second', '', 'footer']);
  click(2);
  assert.deepEqual(editor.getCursor(), { line: 0, col: 2 });
  click(1);
  click(4);
  assert.deepEqual(editor.getCursor(), { line: 0, col: 2 });
  click(3);
  assert.deepEqual(editor.getCursor(), { line: 1, col: 2 });
  editor.setText('x'.repeat(38));
  assert.equal(render().length, 5);
  terminal.rows = 12;
  assert.deepEqual(render(), [rule, 'x'.repeat(38), 'footer']);
  click(1);
  assert.equal(editor.getCursor().col, 2);
  terminal.rows = 30;
  editor.setText(Array.from({ length: 20 }, (_, i) => String(i)).join('\n'));
  assert.match(render()[0], /↑/);
  assert.equal(render().at(-1), 'footer');
});

test('editor suggestions remain clickable below the padded footer', async () => {
  const { editor, render, click } = editorFixture();
  editor.setAutocompleteProvider({
    getSuggestions: async () => ({ prefix: '/', items: ['one', 'two'].map(value => ({ value, label: value })) }),
    applyCompletion: (_lines, _line, _col, item) => ({ lines: [item.value], cursorLine: 0, cursorCol: item.value.length }),
  });
  editor.handleInput('/');
  await new Promise(resolve => setImmediate(resolve));
  const rows = render();
  assert.equal(rows[4], 'footer');
  assert.match(rows[6], /two/);
  click(6);
  assert.equal(editor.getText(), 'two');
});

test('working status spans tool turns and replaces live estimates with output usage', () => {
  const handlers = new Map<string, Function>();
  let ms = 500;
  const working = registerWorking({ on: (k: string, fn: Function) => handlers.set(k, fn) } as any, () => ms);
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

test('the star stays neutral while the verb shimmers without moving the metrics', () => {
  const spec = JSON.parse(readFileSync(new URL('../profile/themes/clean-dark.json', import.meta.url), 'utf8'));
  const colors = Object.fromEntries(Object.entries<string>(spec.colors).map(([key, value]) => [key, spec.vars[value] ?? value]));
  const theme = new Theme(colors as any, {} as any, 'truecolor');
  const handlers = new Map<string, Function>();
  let ms = 0;
  const working = registerWorking({ on: (k: string, fn: Function) => handlers.set(k, fn) } as any, () => ms);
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

test('path left, model and context right, independent of provider and quota', () => {
  const handlers = new Map<string, Function>();
  const on = (key: string, fn: Function) => handlers.set(key, fn);
  const model = { provider: 'devin', id: 'astra', reasoning: true };
  const statuses = new Map<string, string>();
  let percent: number | null = 12.5;
  const footer = registerFooter({ on, getThinkingLevel: () => 'high' } as any);
  handlers.get('session_start')!({}, {
    hasUI: true, cwd: '/work/repo', model, getContextUsage: () => ({ percent }),
    ui: { setFooter(factory: Function) {
      assert.deepEqual(factory({ requestRender() {} }, { fg: (_: string, text: string) => text },
        { getExtensionStatuses: () => statuses }).render(100), []);
    } },
  });
  const render = (width:number) => footer(width,s=>s);
  assert.equal(pathLabel('/work/long-directory-name', 100), '/work/long-directory-name');
  assert.equal(pathLabel('/work/long-directory-name', 30), '…tory-name');
  for (const [provider, id] of [['devin','astra'],['morph','ergo'],['anthropic','opus']]) {
    Object.assign(model, { provider, id });
    handlers.get('model_select')!();
    assert.ok(render(100).startsWith('─── /work/repo '));
    assert.ok(render(100).endsWith(' '+id+'  high  12.5% ───'));
    for (let width=1; width<=150; width++) assert.equal(visibleWidth(render(width)),width);
  }
  statuses.set('codex-fast', 'fast');
  Object.assign(model, { provider: 'openai-codex', id: 'gpt-6.3-astra' });
  assert.ok(render(100).endsWith(' gpt-6.3-astra fast  high  12.5% ───'));
  for (let width=1; width<=150; width++) assert.equal(visibleWidth(render(width)),width);
  statuses.clear();
  assert.ok(!render(100).includes('fast'));
  percent=100;
  assert.ok(render(100).endsWith(' 100.0% ───'));
  percent=null;
  assert.ok(render(100).endsWith(' ? ───'));
});
