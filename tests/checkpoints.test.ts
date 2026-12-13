import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { test, type TestContext } from 'node:test';
import { createEditTool, createWriteTool, SessionManager } from '@earendil-works/pi-coding-agent';
import checkpoints from '../extensions/checkpoints.ts';
import { localPath, snapshot, maxBytes } from '../lib/checkpoint-files.ts';

function setup(t: TestContext, persisted = false) {
  const temp = fs.mkdtempSync(join(homedir(), 'Temp', 'pi-checkpoint-test-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  const cwd = join(temp, 'project');
  fs.mkdirSync(cwd);
  const sm = persisted ? SessionManager.create(cwd, join(temp, 'sessions')) : SessionManager.inMemory(cwd);
  const start = sm.appendMessage({ role: 'user', content: 'start', timestamp: 1 });
  const prompts: string[] = [], notices: string[] = [];
  const ctx = {
    cwd, sessionManager: sm, hasUI: true, isIdle: () => true,
    ui: {
      confirm: async (_: string, msg: string) => { prompts.push(msg); return true; },
      notify: (msg: string) => notices.push(msg),
    },
  };
  const handlers = new Map<string, Function>();
  function load() {
    handlers.clear();
    checkpoints({
      on: (name: string, fn: Function) => handlers.set(name, fn),
      registerCommand: (name: string, cmd: { handler: Function }) => handlers.set(name, cmd.handler),
    } as any);
  }
  load();
  const emit = (name: string, event: unknown) => handlers.get(name)!(event, ctx);
  async function run(toolName: string, toolCallId: string, input: any, parentToolCallId?: string) {
    const event = { toolName, toolCallId, input, parentToolCallId };
    await emit('tool_call', event);
    if (toolName === 'write') await createWriteTool(cwd).execute(toolCallId, input);
    if (toolName === 'edit') await createEditTool(cwd).execute(toolCallId, input);
    await emit('tool_result', { ...event, isError: false });
    await emit('tool_execution_end', event);
  }
  async function end(...ids: string[]) {
    const toolResultEntryIds = ids.map(toolCallId => sm.appendMessage({
      role: 'toolResult', toolCallId, toolName: 'codemode', content: [], isError: false, timestamp: 2,
    }));
    await emit('turn_end', { toolResultEntryIds });
    return sm.getLeafId()!;
  }
  async function tree(id: string) {
    const oldLeafId = ctx.sessionManager.getLeafId();
    ctx.sessionManager.branch(id);
    await emit('session_tree', { oldLeafId, newLeafId: id });
  }
  const file = join(cwd, 'a');
  return { ctx, cwd, file, start, sm, prompts, notices, load, emit, run, end, tree,
    read: () => fs.readFileSync(file, 'utf8'),
    write: (content: string) => run('write', 'w', { path: 'a', content }),
    enable: () => emit('checkpoints', 'on'),
  };
}

test('off by default; no shell or failed-call checkpoints; off forgets', async t => {
  const s = setup(t);
  await s.write('one');
  await s.end('w');
  await s.enable();
  await s.run('bash', 'b', { command: 'not executed' });
  const failed = { toolCallId: 'err', toolName: 'write', input: { path: 'a', content: 'two' } };
  await s.emit('tool_call', failed);
  fs.writeFileSync(s.file, 'two');
  await s.emit('tool_result', { ...failed, isError: true });
  await s.end('b', 'err');
  await s.tree(s.start);
  await s.write('three');
  await s.end('w');
  await s.emit('checkpoints', 'off');
  await s.tree(s.start);
  assert.equal(s.read(), 'three');
  assert.deepEqual(s.prompts, []);
});

test('nested codemode edits share parent result; undo and redo preserve mode, BOM and CRLF', async t => {
  const s = setup(t);
  await s.enable();
  fs.writeFileSync(s.file, '\uFEFFone\r\ntwo\r\n', { mode: 0o750 });
  await s.emit('tool_call', { toolCallId: 'outer', toolName: 'codemode' });
  await s.run('edit', 'outer/1', { path: 'a', edits: [{ oldText: 'one', newText: '1' }] }, 'outer');
  await s.run('edit', 'outer/2', { path: s.file, edits: [{ oldText: 'two', newText: '2' }] }, 'outer');
  await s.run('write', 'outer/3', { path: 'sub/new', content: 'new' }, 'outer');
  const leaf = await s.end('outer');
  await s.tree(s.start);
  assert.equal(s.read(), '\uFEFFone\r\ntwo\r\n');
  assert.equal(fs.existsSync(join(s.cwd, 'sub/new')), false);
  assert.match(s.prompts[0], /Delete sub\/new/);
  await s.tree(leaf);
  assert.equal(s.read(), '\uFEFF1\r\n2\r\n');
  assert.equal(fs.statSync(s.file).mode & 0o777, 0o750);
  assert.equal(fs.readFileSync(join(s.cwd, 'sub/new'), 'utf8'), 'new');
  assert.equal(s.prompts.length, 2);
});

test('sibling branches with reused call IDs; decline and no UI leave files alone', async t => {
  const s = setup(t);
  await s.enable();
  await s.write('left');
  const left = await s.end('w');
  await s.tree(s.start);
  await s.write('right');
  const right = await s.end('w');
  await s.tree(left);
  assert.equal(s.read(), 'left');
  s.ctx.ui.confirm = async () => false;
  await s.tree(right);
  assert.equal(s.read(), 'left');
  s.ctx.hasUI = false;
  await s.tree(left);
  await s.tree(s.start);
  assert.equal(s.read(), 'left');
});

test('a change during confirmation prevents the entire batch', async t => {
  const s = setup(t);
  await s.enable();
  await s.write('pi');
  await s.run('write', 'other', { path: 'b', content: 'b' });
  await s.end('w', 'other');
  s.ctx.ui.confirm = async () => { fs.writeFileSync(s.file, 'editor'); return true; };
  await s.tree(s.start);
  assert.equal(s.read(), 'editor');
  assert.equal(fs.readFileSync(join(s.cwd, 'b'), 'utf8'), 'b');
  assert.match(s.notices.at(-1)!, /External change/);
});

test('does not adopt unexpected postimages or cross untracked edits', async t => {
  const s = setup(t);
  await s.enable();
  const event = { toolName: 'write', toolCallId: 'x', input: { path: 'a', content: 'pi' } };
  await s.emit('tool_call', event);
  fs.writeFileSync(s.file, 'external');
  await s.emit('tool_result', { ...event, isError: false });
  await s.end('x');
  await s.tree(s.start);
  assert.equal(s.read(), 'external');
  await s.write('first');
  await s.end('w');
  fs.writeFileSync(s.file, 'manual');
  await s.write('last');
  await s.end('w');
  await s.tree(s.start);
  assert.equal(s.read(), 'last');
  assert.match(s.notices.at(-1)!, /Untracked/);
  assert.deepEqual(s.prompts, []);
});

test('rejects traversal, symlinks, hard links, special paths, oversized files and swapped parents', async t => {
  const s = setup(t);
  for (const path of ['../outside', '/etc/passwd', '.git/config', '.pi/a', '@a', 'a\nb']) {
    assert.throws(() => localPath(s.cwd, path));
  }
  fs.writeFileSync(s.file, Buffer.alloc(maxBytes + 1));
  assert.throws(() => snapshot(s.cwd, 'a'));
  fs.writeFileSync(s.file, 'small');
  fs.linkSync(s.file, join(s.cwd, 'hard'));
  fs.symlinkSync(s.file, join(s.cwd, 'soft'));
  assert.throws(() => snapshot(s.cwd, 'hard'));
  assert.throws(() => snapshot(s.cwd, 'soft'));
  await s.enable();
  await s.run('write', 'w', { path: 'sub/x', content: 'new' });
  await s.end('w');
  const sub = join(s.cwd, 'sub'), outside = join(s.cwd, '../outside');
  s.ctx.ui.confirm = async () => {
    fs.renameSync(sub, outside);
    fs.symlinkSync(outside, sub);
    return true;
  };
  await s.tree(s.start);
  assert.equal(fs.readFileSync(join(outside, 'x'), 'utf8'), 'new');
});

test('persisted fork transfers only on matching shutdown/start, using the actual new branch', async t => {
  const s = setup(t, true);
  await s.enable();
  await s.write('base');
  const base = await s.end('w');
  await s.write('later');
  await s.end('w');
  const previousSessionFile = s.sm.getSessionFile()!;
  const fork = SessionManager.open(previousSessionFile, s.sm.getSessionDir(), s.cwd);
  const targetSessionFile = fork.createBranchedSession(base)!;
  await s.emit('session_shutdown', { reason: 'fork', targetSessionFile });
  assert.equal(s.read(), 'later');
  s.ctx.sessionManager = fork;
  s.load();
  await s.emit('session_start', { reason: 'fork', previousSessionFile });
  assert.equal(s.read(), 'base');
  await s.tree(s.start);
  assert.equal(fs.existsSync(s.file), false);
  assert.equal(s.prompts.length, 2);
});

test('redo never replaces a file created outside Pi after undo', async t => {
  const s = setup(t);
  await s.enable();
  await s.write('pi');
  const leaf = await s.end('w');
  await s.tree(s.start);
  fs.writeFileSync(s.file, 'external');
  await s.tree(leaf);
  assert.equal(s.read(), 'external');
  assert.equal(s.prompts.length, 1);
  assert.match(s.notices.at(-1)!, /External change/);
});

test('overlapping calls on the same file are not independently reversible', async t => {
  const s = setup(t);
  await s.enable();
  const first = { toolName: 'write', toolCallId: '1', input: { path: 'a', content: 'first' } };
  const last = { toolName: 'write', toolCallId: '2', input: { path: './a', content: 'second' } };
  await s.emit('tool_call', first);
  await s.emit('tool_call', last);
  for (const event of [first, last]) {
    fs.writeFileSync(s.file, event.input.content);
    await s.emit('tool_result', { ...event, isError: false });
  }
  await s.end('1', '2');
  await s.tree(s.start);
  assert.equal(s.read(), 'second');
  assert.deepEqual(s.prompts, []);
});
