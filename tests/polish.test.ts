import assert from 'node:assert/strict';
import { test } from 'node:test';
import { stripVTControlCharacters as plain } from 'node:util';
import { writeFileSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { createCodemodeExtension, initTheme, ToolExecutionComponent } from '@earendil-works/pi-coding-agent';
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
  const ui = {
    setFooter() { registered.push('footer'); },
    setEditorComponent() { registered.push('editor'); },
  };
  emit('session_start', {}, { ui, sessionManager: { getBranch: () => [] } });
  assert.deepEqual(registered.sort(), ['editor', 'footer']);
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
