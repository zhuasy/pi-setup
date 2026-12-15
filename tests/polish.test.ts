import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stripVTControlCharacters as plain } from 'node:util';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { AssistantMessageComponent, createCodemodeExtension, initTheme, ToolExecutionComponent } from '@earendil-works/pi-coding-agent';
import { visibleWidth } from '@earendil-works/pi-tui';
import compact from '../packages/src/ui/compact-ui.ts';
import { changeFor, changeLines } from '../packages/src/ui/polish.ts';

initTheme('dark');
function fixture(cwd = process.cwd()) {
  const events = new Map<string, Function[]>();
  let renderer!: Function;
  compact({
    registerToolRenderer(fn: Function) { renderer = fn; },
    on(key: string, fn: Function) { events.set(key, [...events.get(key) ?? [], fn]); },
  } as any);
  function emit(key: string, event: any, ctx = {}) {
    for (const fn of events.get(key) ?? []) fn(event, { hasUI: true, cwd, ...ctx });
  }
  function index(...ids: string[]) {
    emit('message_end', { message: { role: 'assistant', content: ids.map(id => ({ type: id ? 'toolCall' : 'text', id })) } });
  }
  function row(id: string, name = 'codemode', args = { code: id }, replay = false) {
    const c = new ToolExecutionComponent(name, id, args, {}, renderer(name, () => undefined), { requestRender() {} } as any, cwd);
    if (!replay) c.setArgsComplete();
    return c;
  }
  return { emit, index, row, renderer };
}
const output = (text = '', details?: any, isError = false) => ({ content: [{ type: 'text', text }], isError, details });
const view = (row: ToolExecutionComponent) => plain(row.render(100).join('\n'));
const read = (path: string) => ({ name: 'read', status: 'ok', args: JSON.stringify({ path }) });

test('the embedded footer leaves messages and non-codemode renderers to Pi', () => {
  const { renderer, emit } = fixture();
  const registered: string[] = [];
  let hiddenLabel: string | undefined;
  const ui = {
    setHiddenThinkingLabel(label: string) { hiddenLabel = label; },
    setFooter() { registered.push('footer'); },
    setEditorComponent() { registered.push('editor'); },
  };
  emit('session_start', {}, { ui, sessionManager: { getBranch: () => [] } });
  assert.deepEqual(registered.sort(), ['editor', 'footer']);
  assert.equal(hiddenLabel, '');
  const message = new AssistantMessageComponent({
    role: 'assistant', content: [{ type: 'thinking', thinking: 'Provider summary' }],
  } as any, true, undefined, hiddenLabel);
  assert.deepEqual(message.render(66), []);
  message.setHideThinkingBlock(false);
  assert.match(plain(message.render(66).join('')), /Provider summary/);
  message.setHideThinkingBlock(true);
  assert.deepEqual(message.render(66), []);
  const native = { renderShell: 'default' };
  for (const name of ['read', 'write', 'edit', 'bash', 'third_party']) {
    assert.equal(renderer(name, () => native), native);
    assert.equal(renderer(name, () => undefined), undefined);
  }
});

test('expansion delegates to Pi for the full codemode script and output', () => {
  const { renderer } = fixture();
  let native: any;
  createCodemodeExtension()({ registerTool(tool: any) { native = tool; }, on() {} } as any);
  const script = { code: 'return 12345' };
  const row = new ToolExecutionComponent('codemode', 'x', script, {}, renderer('codemode', () => native),
    { requestRender() {} } as any, process.cwd());
  row.setArgsComplete();
  row.updateResult(output('full result', { calls: [read('alpha'), read('beta')] }));
  assert.match(view(row), /read ×2/);
  assert.doesNotMatch(view(row), /12345|full result/);
  row.setExpanded(true);
  assert.match(view(row), /return 12345/);
  assert.match(view(row), /full result/);
  assert.match(view(row), /beta/);
  row.setExpanded(false);
  assert.match(view(row), /read ×2/);
});

test('a leading comment labels one script from streaming through expansion and replay', () => {
  const { renderer, row } = fixture();
  let native: any;
  createCodemodeExtension()({ registerTool(tool: any) { native = tool; }, on() {} } as any);
  const script = { code: '// @options: {"timeout_ms":3000}\r\n// Check the browser configuration\r\nreturn 12345' };
  const calls = [{ name: 'bash', args: '{"command":"cd ~/workplace && git status"}', status: 'ok' }];
  const c = new ToolExecutionComponent('codemode', 'x', script, {}, renderer('codemode', () => native),
    { requestRender() {} } as any, process.cwd());
  c.setArgsComplete();
  assert.match(view(c), /… Check the browser configuration/);
  c.updateResult(output('', { calls }), true);
  assert.equal(view(c).match(/Check the browser configuration/g)?.length, 1);
  c.updateResult(output('full result', { calls }));
  assert.match(view(c), /✓ Check the browser configuration · bash$/);
  assert.doesNotMatch(view(c), /@options|workplace|12345|full result/);
  c.setExpanded(true);
  assert.match(view(c), /return 12345/);
  assert.match(view(c), /git status/);
  assert.match(view(c), /full result/);
  c.setExpanded(false);
  const replay = row('old', 'codemode', script, true);
  replay.updateResult(output('full result', { calls }));
  assert.equal(view(replay), view(c));
});

test('labels show observed calls in first-use order, not script text or summed durations', () => {
  const r = fixture().row('x', 'codemode', { code: '// Check 界 and run tests\nreturn 1' });
  const bash = { name: 'bash', status: 'ok', durationMs: 1700, args: '{"command":"npm test"}' };
  const calls = [read('a'), bash, read('b'), { ...bash, name: 'web__open', args: '{}' }];
  r.updateResult(output('', { calls: [read('a'), { ...bash, status: 'running' }] }), true);
  assert.match(view(r), /… Check 界 and run tests · read · bash$/);
  r.updateResult({ ...output('', { calls }), durationMs: 2400 });
  assert.match(view(r), /✓ Check 界 and run tests · read ×2 · bash · web\.open · 2\.4s$/);
  assert.equal(view(r), plain(r.render(146).join('\n')));
  assert.ok(visibleWidth(r.render(100).at(-1)!) < 80);
  assert.doesNotMatch(view(r), /npm test|3\.4s/);
  for (let width = 1; width <= 120; width++) {
    const lines = r.render(width);
    assert.ok(lines.every(line => visibleWidth(line) <= width), 'width ' + width);
    if (width >= 32) assert.match(plain(lines.join('')), /Check 界 and run tests/);
  }
  assert.match(plain(r.render(40).join('')), /4 calls/);
  r.updateResult({ ...output('', { calls: [read('x')] }), durationMs: 25 });
  assert.match(view(r), /Check 界 and run tests · read$/);
  r.updateResult(output('no calls'));
  assert.match(view(r), /Check 界 and run tests$/);
});

test('unlabeled groups preview three arguments, including across adjacent scripts', () => {
  const { row, index } = fixture();
  index('one', 'two');
  const one = row('one'), two = row('two');
  one.updateResult(output('', { calls: ['a.ts', 'b.ts', 'c.ts', 'd.ts'].map(read) }));
  assert.match(view(one), /read ×4 a\.ts, b\.ts, c\.ts \+1/);
  two.updateResult(output('', { calls: [read('e.ts')] }));
  assert.match(view(one), /read ×5 a\.ts, b\.ts, c\.ts \+2/);
  assert.equal(view(two), '');
});

test('only complete numbered diffs report line totals', () => {
  const diff = '  1 context\n- 2 old\n+ 2 new\n+ 3 extra';
  assert.equal(changeFor('edit', {}, { diff })?.totals, '+2 −1');
  assert.equal(changeFor('edit', {}, { diff: diff.repeat(80) })?.totals, undefined);
  assert.equal(changeFor('write', { content: 'fresh' })?.totals, undefined);
  assert.equal(changeFor('edit', { oldText: 'a', newText: 'b' })?.totals, undefined);
  const { row, emit } = fixture();
  emit('tool_result', { parentToolCallId: 'x', toolCallId: 'x/1', toolName: 'edit', details: { diff } });
  const r = row('x', 'codemode', { code: '// Update limits\nreturn 1' });
  r.updateResult(output('', { calls: [{ id: 'x/1', name: 'edit', status: 'ok', args: '{"path":"config.ts"}' }] }));
  assert.match(view(r), /✓ Update limits · edit\s+config\.ts \+2 −1/);
});

test('a label cannot conceal tool failures, cancellations, charges, diffs or script errors', () => {
  const { row } = fixture();
  const r = row('x', 'codemode', { code: '// Update config\nreturn 1' });
  const calls = [
    { name: 'bash', status: 'error', error: 'exit code 1' },
    { name: 'edit', status: 'ok', args: JSON.stringify({ path: 'f', oldText: 'before', newText: 'after' }) },
    { name: 'write', status: 'ok', args: JSON.stringify({ path: 'g', content: 'created' }) },
    { name: 'model', status: 'ok', cost: 0.25 },
  ];
  r.updateResult(output('', { calls }));
  assert.match(view(r), /✗ Update config/);
  assert.match(view(r), /exit code 1/);
  assert.match(view(r), /- before\s+\+ after/);
  assert.match(view(r), /created/);
  assert.match(view(r), /\$0\.25/);
  r.updateResult(output('', { calls: [{ name: 'bash', status: 'cancelled' }] }));
  assert.match(view(r), /⊘ Update config/);
  r.updateResult(output('syntax error', undefined, true));
  assert.match(view(r), /✗ Update config\s+syntax error/);
});

test('a failed action has one marker and wraps the whole diagnostic at split width', () => {
  const error = 'Expected false, received true: priority leaked to another provider';
  const calls = [{ name: 'bash', status: 'error', args: '{"command":"npm test"}', error }];
  for (const code of ['// Test provider switching\nreturn 1', 'return 1']) {
    const r = fixture().row('x', 'codemode', { code });
    r.updateResult(output(error, { calls }, true));
    const text = plain(r.render(66).join('\n'));
    assert.equal(text.match(/✗/g)?.length, 1);
    assert.equal(text.match(/Expected false/g)?.length, 1);
    assert.match(text, /npm test/);
    assert.match(text, /another\s+provider/);
    assert.doesNotMatch(text, /…/);
    assert.ok(view(r).includes(error));
    for (let width = 1; width <= 75; width++) {
      assert.ok(r.render(width).every(line => visibleWidth(line) <= width), 'width ' + width);
    }
    r.setExpanded(true);
    assert.ok(view(r).includes(error));
  }
});

test('each failure stays identifiable when several calls fail in one script', () => {
  const r = fixture().row('x', 'codemode', { code: '// Run both checks\nreturn 1' });
  const calls = ['lint', 'test'].map(name => ({
    name: 'bash', status: 'error', args: JSON.stringify({ command: 'npm ' + name }), error: name + ' failed',
  }));
  r.updateResult(output('', { calls }));
  assert.match(view(r), /✗ bash npm lint\s+lint failed/);
  assert.match(view(r), /✗ bash npm test\s+test failed/);
});

test('very long script errors have a bounded preview and remain available on expansion', () => {
  const r = fixture().row('x', 'codemode', { code: '// Verify config\nreturn 1' });
  const error = 'long detail 界 '.repeat(100) + 'final message';
  r.updateResult(output(error, {}, true));
  assert.ok(r.render(24).length <= 9);
  assert.match(plain(r.render(24).join('')), /…/);
  r.setExpanded(true);
  assert.match(view(r), /final\s*message/);
});

test('only leading, printable comments override grouped calls and distinct labels stay separate', () => {
  const { row, index } = fixture();
  const result = output('', { calls: [read('first'), read('second')] });
  for (const code of ['// @options: {}\nreturn 1', '//  \nreturn 1', 'return 1 // note',
    '//\t\x1b[31mhidden', '// \u202ereverse', '/// reference', '//# sourceURL=test']) {
    const r = row('x', 'codemode', { code });
    r.updateResult(result);
    assert.match(view(r), /read ×2/);
  }
  index('a', 'b');
  const a = row('a', 'codemode', { code: '// Inspect defaults\nreturn 1' });
  const b = row('b', 'codemode', { code: '// Compare user settings\nreturn 2' });
  a.updateResult(result);
  b.updateResult(result);
  assert.match(view(a), /Inspect defaults/);
  assert.match(view(b), /Compare user settings/);
  assert.ok(b.render(12).every(line => visibleWidth(line) <= 12));
});

test('single-child scripts collapse in transcript order, not completion order', () => {
  const { index, row } = fixture();
  index('a', 'b', 'c', 'd', '', 'e');
  const a = row('a'), b = row('b', 'codemode'), c = row('c'), d = row('d'), e = row('e');
  b.updateResult(output('second', { calls: [read('beta')] }));
  c.updateResult(output('permission denied', undefined, true));
  d.updateResult(output('', { calls: [read('d')] }));
  e.updateResult(output('', { calls: [read('e')] }));
  assert.match(view(b), /beta/);
  a.updateResult(output('first', { calls: [read('alpha')] }));
  assert.match(view(a), /read ×2.*beta/);
  assert.equal(view(b), '');
  assert.match(view(c), /permission denied/);
  assert.match(view(d), /read d/);
  assert.match(view(e), /read e/);
  a.setExpanded(true);
  assert.match(view(a), /first/);
  assert.match(view(b), /beta/);
  b.setExpanded(true);
  assert.match(view(b), /second/);
  a.setExpanded(false); b.setExpanded(false);
  assert.equal(view(b), '');
});

test('consecutive homogeneous scripts group across tool results, never across user text', () => {
  const { emit, index, row } = fixture();
  index('a');
  emit('message_end', { message: { role: 'toolResult' } });
  index('b');
  emit('message_end', { message: { role: 'user' } });
  index('c');
  const scripts = ['a', 'b', 'c'].map(id => row(id, 'codemode'));
  for (const r of scripts) r.updateResult(output('', { calls: [read('a'), read('b')] }));
  assert.match(view(scripts[0]), /read ×4/);
  assert.equal(view(scripts[1]), '');
  assert.match(view(scripts[2]), /read ×2/);
});

test('replay uses persisted nested arguments without showing pending placeholders', () => {
  const { emit, row } = fixture();
  const call = { id: 'x/1', name: 'write', status: 'ok', arguments: { content: 'saved' } };
  const branch = [{ type: 'message', message: { role: 'toolResult', nestedCalls: { calls: [call] } } }];
  emit('session_tree', {}, { sessionManager: { getBranch: () => branch } });
  const r = row('x', 'codemode', { code: 'return 1' }, true);
  r.updateResult(output('', { calls: [{ ...call, args: '{' }] }));
  assert.match(view(r), /saved/);
  assert.doesNotMatch(view(r), /preparing|running/);
});

test('nested runs respect errors, cancellation and running boundaries; expand restores detail', () => {
  const r = fixture().row('x', 'codemode');
  const calls = [read('alpha'), read('beta'), { ...read('bad'), status: 'error', error: 'bad path' },
    read('gamma'), { ...read('skip'), status: 'cancelled', error: 'interrupted' }, { ...read('live'), status: 'running' }];
  r.updateResult(output('', { calls }), true);
  assert.match(view(r), /read ×2/);
  assert.match(view(r), /bad path/);
  assert.match(view(r), /interrupted/);
  assert.match(view(r), /live/);
  r.updateResult(output('script exception', { calls }, true));
  assert.match(view(r), /script exception/);
  r.setExpanded(true);
  assert.match(view(r), /beta/);
  assert.doesNotMatch(view(r), /×2/);
});

test('nested edit uses result ID, not truncated preview; failures suppress changes', () => {
  const { emit, row } = fixture();
  emit('tool_result', { parentToolCallId: 'x', toolCallId: 'x/1', toolName: 'edit', details: { diff: '-2 old\n+2 new' } });
  const r = row('x', 'codemode');
  r.updateResult(output('', { calls: [{ id: 'x/1', name: 'edit', status: 'ok', args: '{"path":"f",' }] }));
  assert.match(view(r), /-2 old\s+\+2 new/);
  r.setExpanded(true);
  assert.match(view(r), /\+2 new/);
  const edit = row('e');
  edit.updateResult(output('', { calls: [{ name: 'edit', status: 'error', error: 'rejected',
    args: JSON.stringify({ path: 'f', oldText: 'old', newText: 'secret' }) }] }));
  assert.doesNotMatch(view(edit), /secret/);
  assert.match(view(edit), /rejected/);
});

test('small local write shows before and after; no history falls back to labeled content', t => {
  const cwd = mkdtempSync(join(homedir(), 'Temp/polish-write-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const { emit, row } = fixture(cwd);
  const input = { path: 'f', content: 'new\n' };
  const event = { parentToolCallId: 'script', toolCallId: 'w', toolName: 'write', input };
  writeFileSync(join(cwd, 'f'), 'old\n');
  emit('tool_call', event);
  writeFileSync(join(cwd, 'f'), input.content);
  emit('tool_result', event);
  const w = row('script');
  const call = { id: 'w', name: 'write', status: 'ok', args: JSON.stringify(input) };
  w.updateResult(output('', { calls: [call] }));
  assert.match(view(w), /-1 old\s+\+1 new/);
  const replay = row('other');
  replay.updateResult(output('', { calls: [{ ...call, id: 'other/1' }] }));
  assert.match(view(replay), /written content/);
  assert.doesNotMatch(view(replay), /old/);
});

test('diff palette, controls, preview budget and narrow widths', () => {
  const change = changeFor('edit', { edits: [{ oldText: 'a', newText: 'b\x1b[0m' }] });
  const lines = changeLines(change, { fg: (color: string, s: string) => color + s } as any);
  assert.match(lines[0], /toolDiffRemoved- a/);
  assert.match(lines[1], /toolDiffAdded\+ b/);
  assert.doesNotMatch(lines[1], /\x1b/);
  const { row, emit } = fixture();
  emit('tool_result', { parentToolCallId: 'e', toolCallId: 'e/1', toolName: 'edit',
    details: { diff: '+1 界'.repeat(20).concat('\n').repeat(1000) } });
  const edit = row('e');
  edit.updateResult(output('', { calls: [{ id: 'e/1', name: 'edit', status: 'ok', args: '{}' }] }));
  const rendered = edit.render(12);
  assert.ok(rendered.length < 15);
  assert.ok(rendered.every(line => visibleWidth(line) <= 12));
});
