import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { visibleWidth } from '@earendil-works/pi-tui';
import register from '../extensions/feedback.ts';
import { feedback, parseDiff, readDiff } from '../lib/feedback.ts';

test('old/new positions, header-like content, control bytes, deleted files and multiple hunks', () => {
  const rows = parseDiff([
    'diff --git a a', '--- a', '+++ a', '@@ -2,2 +2,2 @@', ' same', '--- old', '+++ new',
    '@@ -30 +30 @@', '-x', '+\x1b[31my', '\\ No newline at end of file',
    'diff --git b b', '--- b', '+++ /dev/null', '@@ -1 +0,0 @@', '-gone',
  ].join('\n'));
  assert.deepEqual(rows.map(r => [r.path, r.old, r.current, r.hunk]), [
    ['a', 2, 2, 1], ['a', 3, undefined, 1], ['a', undefined, 3, 1],
    ['a', 30, undefined, 2], ['a', undefined, 30, 2], ['b', 1, undefined, 3],
  ]);
  assert.equal(feedback(rows, 'all'), '');
  rows[4].comment = 'why?';
  rows[5].comment = 'keep';
  assert.match(feedback(rows, 'all'), /a:30\n> \+�\[31my\nwhy\?\n\nb:1 \(old\)\n> -gone\nkeep$/);
});

function fixture(t: TestContext) {
  const cwd = mkdtempSync(join(homedir(), 'Temp/feedback-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', args, { cwd, timeout: 3000 });
  git('init', '-q', '--template=');
  const path = join(cwd, 'a file');
  writeFileSync(path, 'old\n');
  git('add', '--', 'a file');
  writeFileSync(path, 'new 界\n');
  writeFileSync(join(cwd, 'untracked'), 'ignore');
  return { cwd, path, git };
}

test('local Git scopes on unborn branch; no index, worktree or helper side effects', async t => {
  const { cwd, path, git } = fixture(t);
  git('config', 'diff.external', 'false');
  git('config', 'filter.check.clean', 'touch side-effect; cat');
  writeFileSync(join(cwd, '.gitattributes'), '* filter=check\n');
  const index = join(cwd, '.git/index');
  const before = readFileSync(index);
  const staged = await readDiff(cwd, 'staged');
  assert.deepEqual(staged.map(r => r.text), ['+old']);
  assert.deepEqual(await readDiff(cwd, 'all'), staged);
  assert.deepEqual((await readDiff(cwd, 'unstaged')).map(r => r.text), ['-old', '+new 界']);
  assert.deepEqual(readFileSync(index), before);
  assert.equal(readFileSync(path, 'utf8'), 'new 界\n');
  assert.equal(existsSync(join(cwd, 'side-effect')), false);
});

async function runReview(cwd: string, keys: string[], answers: (string | undefined)[]) {
  let handler!: Function;
  register({ registerCommand(name: string, cmd: any) {
    assert.equal(name, 'feedback');
    handler = cmd.handler;
  } } as any);
  const drafts: string[] = [];
  const ui = {
    notify: assert.fail,
    getEditorText: () => 'existing',
    setEditorText: (s: string) => drafts.push(s),
    editor: () => answers.shift(),
    confirm: () => true,
    custom(factory: Function) {
      let result: string | undefined;
      const theme = { fg: (_: string, s: string) => s, bold: (s: string) => s };
      const view = factory({ requestRender() {}, terminal: { rows: 12 } }, theme, {}, (s: string) => { result = s; });
      while (!result) {
        for (const width of [8, 30, 80]) {
          assert.ok(view.render(width).every((s: string) => visibleWidth(s) <= width));
        }
        assert.ok(keys.length, 'unexpected extra input');
        view.handleInput(keys.shift());
      }
      return result;
    },
  };
  await handler('unstaged', { cwd, mode: 'tui', hasUI: true, ui });
  assert.equal(keys.length, 0);
  return drafts;
}

test('Pi review edits, cancels and batches comments into the existing draft only', async t => {
  const { cwd } = fixture(t);
  const drafts = await runReview(cwd, ['\r', 'j', 'c', 'n', 'c', 'c', 'd'], ['first', 'second', 'edited', undefined]);
  assert.deepEqual(drafts, ['existing\n\nPlease address this Git review (unstaged):\n\na file:1 (old)\n> -old\nedited\n\na file:1\n> +new 界\nsecond']);
  assert.deepEqual(await runReview(cwd, ['c', 'q'], ['discard']), []);
  assert.deepEqual(await runReview(cwd, ['c', 'c', 'd', 'q'], ['delete', ' ']), []);
});
