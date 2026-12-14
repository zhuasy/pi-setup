import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { beforeEach, test } from 'node:test';
import { formatSubagentReply } from '../packages/src/agents/subagent-artifacts.ts';

beforeEach((t) => {
  const original = process.env.HOME;
  mkdirSync(join(homedir(), 'Temp'), { recursive: true, mode: 0o700 });
  const home = mkdtempSync(join(homedir(), 'Temp', 'subagent-test-'));
  process.env.HOME = home;
  t.after(() => {
    if (original === undefined) delete process.env.HOME;
    else process.env.HOME = original;
    rmSync(home, { recursive: true, force: true });
  });
});

test('short replies including the limit pass through without filesystem writes', () => {
  for (const reply of ['', '  hello\n', 'a'.repeat(6000)]) {
    assert.equal(formatSubagentReply(reply), reply);
  }
  assert.deepEqual(readdirSync(homedir()), []);
});

test('large replies get independent private files and bounded, Unicode-safe previews', () => {
  const paths = new Set<string>();
  for (const reply of ['a'.repeat(6001), '🌍'.repeat(5000), 'x' + '🌍'.repeat(5000)]) {
    const result = formatSubagentReply(reply);
    assert.ok(result.length <= 6000);
    const match = /^(.*)\n\[Full response: (.+)\]$/s.exec(result);
    assert.ok(match);
    const [, preview, path] = match;
    assert.ok(preview.length > 0 && reply.startsWith(preview));
    assert.doesNotMatch(preview, /[\uD800-\uDBFF]$/);
    assert.equal(dirname(dirname(path)), join(homedir(), 'Temp'));
    assert.equal(statSync(dirname(path)).mode & 0o777, 0o700);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    assert.equal(readFileSync(path, 'utf8'), reply);
    paths.add(path);
  }
  assert.equal(paths.size, 3);
});

test('storage failure still returns a bounded preview without claiming a file', () => {
  writeFileSync(join(homedir(), 'Temp'), 'not a directory');
  const result = formatSubagentReply('x'.repeat(7000));
  assert.ok(result.length <= 6000);
  assert.match(result, /^x+\n\[Truncated; could not save/);
});
