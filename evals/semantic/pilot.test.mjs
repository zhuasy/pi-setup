import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cases } from './cases.mjs';
import { grade } from './grade.mjs';
import { prompt } from './prompts.mjs';
import pilot from './pilot.json' with { type: 'json' };

test('re-score the frozen blind pilot, not new model calls', t => {
  let directBytes = 0, parentBytes = 0;
  for (const packet of cases) {
    const id = packet.id;
    const digest = pilot.digests[id];
    assert.ok(grade(packet, JSON.stringify(pilot.direct[id])).pass, id + ': direct');
    assert.ok(grade(packet, JSON.stringify(pilot.parent[id]), digest).pass, id + ': parent');
    directBytes += Buffer.byteLength(prompt(packet, 'direct').messages[0].content);
    parentBytes += Buffer.byteLength(prompt(packet, 'parent', digest).messages[0].content);
  }
  t.diagnostic(JSON.stringify({ cases: cases.length, directBytes, parentBytes }));
});
