import assert from 'node:assert/strict';
import test from 'node:test';
import { createModels, fauxAssistantMessage, fauxProvider, fauxToolCall } from '@earendil-works/pi-ai';
import { probes, skills } from './fixture.mjs';
import { audit, surface } from './run.mjs';
import { trial } from './behavior.mjs';

test('all labels exist and both exhaustive arms expose all declarations', () => {
  const names = skills.map(s => s.name);
  assert.equal(new Set(names).size, names.length);
  assert.equal(new Set(probes.map(p => p.id)).size, probes.length);
  for (const name of probes.flatMap(p => p.required)) assert.ok(names.includes(name));
  for (const skill of skills) assert.ok(surface('eager').hint.includes(skill.filePath));
  for (const arm of ['eager', 'list']) {
    for (const row of audit(arm).rows) assert.deepEqual(row.shown, names);
  }
});

test('search is bounded and does not pad unrelated results', () => {
  const top3 = surface('top3').lookup;
  assert.deepEqual(top3({ query: 'xyzzy' }), []);
  assert.equal(top3({ query: 'Slack' }).length, 3);
  for (const { prompt } of probes) {
    assert.deepEqual(surface('top1').lookup({ query: prompt }), top3({ query: prompt }).slice(0, 1));
  }
});

test('offline faux replies exercise lookup, virtual reads and negative grading', async () => {
  const models = createModels(), faux = fauxProvider();
  models.setProvider(faux.provider);
  const run = (id, ...steps) => {
    faux.setResponses([...steps, 'Plan.'].map(step => fauxAssistantMessage(step)));
    return trial(models, faux.getModel(), probes.find(p => p.id === id), surface('top3'));
  };
  const lookup = fauxToolCall('lookup', { query: 'Block Kit' });
  const read = fauxToolCall('read', { path: skills[0].filePath });
  const good = await run('layout', lookup, read);
  assert.equal(good.calls[0].returned[0], 'block-kit');
  assert.equal(good.pass, true);
  assert.equal((await run('layout', lookup)).pass, false);
  assert.equal((await run('math')).pass, true);
  assert.equal((await run('math', read)).pass, false);
  assert.equal((await run('math', fauxToolCall('read', { path: '/other' }))).pass, false);
});
