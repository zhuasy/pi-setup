import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentStrip } from '../packages/tools/subagents/agent-strip.ts';
const items = ['reader', 'review', 'docs', 'picker', 'testing', 'deploy'].map((name, i) => ({
  info: { name, status: 'running' },
  started: 0,
  activity: i === 4 ? 'waiting for input' : 'reading',
}));
test('bounded, expandable strip prioritizes blocked agents and maps click regions', () => {
  for (let w = 1; w <= 160; w++) {
    const { lines, hits } = agentStrip(items, w, 92000);
    assert.ok(lines.every((l) => l.length <= w));
    assert.equal(lines.length, 3);
    assert.equal(hits[0].info.name, 'testing');
    assert.equal(hits[0].y, 1);
    assert.equal(agentStrip(items, w, 92000, undefined, true).hits.length, 6);
  }
  assert.deepEqual(agentStrip([], 80, 0).lines, []);
});
