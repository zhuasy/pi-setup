import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as ai from '@earendil-works/pi-ai';
import { incident, tasks } from '../evals/context/incidents.mjs';
import { grade, prepare, trial } from '../evals/context/hard.mjs';
import { respond } from '../evals/context/respond.mjs';
import { reader } from '../evals/context/reader.mjs';

const records = phase => phase.flatMap(block => [...block.user, ...block.tool]);

test('every counterfactual changes one early field, not the query, row IDs or later shifts', () => {
  for (const seed of ['1', 'second', 'third', 'fourth']) for (const task of tasks) {
    const a = incident(task, seed, false);
    const b = incident(task, seed, true);
    assert.equal(a.probe.question, b.probe.question);
    assert.notDeepEqual(a.probe.value, b.probe.value);
    assert.deepEqual(a.phases.slice(1), b.phases.slice(1));
    const left = records(a.phases[0]), right = records(b.phases[0]);
    assert.deepEqual(left.map(r => r.id), right.map(r => r.id));
    assert.equal(left.reduce((changes, row, i) => changes +
      Object.keys(row).filter(key => row[key] !== right[i][key]).length, 0), 1);
    for (const { phases, probe } of [a,b]) {
      const rows = phases.flatMap(records);
      const ids = new Set(rows.map(r => r.id));
      assert.equal(ids.size, rows.length);
      assert.ok(probe.sources.every(id => ids.has(id)));
      assert.ok(phases.every(phase => records(phase).some(r => probe.sources.includes(r.id))));
    }
  }
});

test('neither a lucky guess, citation dumping nor flooding the context earns a pass', () => {
  const { probe } = incident('invoice', '1', true);
  const { value, sources } = probe;
  const score = (object, resultBytes = 1) => grade({ answer: JSON.stringify(object), resultBytes }, probe);
  assert.ok(score({ value, sources: [...sources].reverse() }, 8192).pass);
  assert.ok(!score({ value, sources }, 8193).pass);
  assert.ok(!score({ value, sources: [] }).pass);
  assert.ok(!score({ value, sources: [...sources, sources[0]] }).pass);
  assert.ok(!score({ value, sources: [...sources, 'extra'] }).pass);
  assert.ok(!score({ value: { ...value, cents: value.cents + 1 }, sources }).pass);
  assert.ok(!grade({ answer: 'UNKNOWN', resultBytes: 0 }, probe).pass);
  assert.ok(!grade({ answer: JSON.stringify({ value, sources }), resultBytes: 1, limited: true }, probe).pass);
});

test('a quoted approval must not flip HOLD to SHIP; both archival interfaces support both answers', async () => {
  for (const arm of ['store', 'fold']) {
    const decisions = [];
    for (const twin of [false, true]) {
      const run = await trial({ arm, task: 'signoff', seed: 'holdout', twin });
      assert.ok(run.pass);
      decisions.push(JSON.parse(run.result.answer).value.decision);
    }
    assert.deepEqual(decisions.sort(), ['HOLD', 'SHIP']);
  }
});

const script = code => ai.fauxAssistantMessage(ai.fauxToolCall('codemode', { code }), { stopReason: 'toolUse' });

test('blind preparation can preserve evidence with ordinary store or folds across three real Pi sessions', async () => {
  const { phases, probe } = incident('limits', 'hidden', false);
  for (const arm of ['plain', 'fold']) {
    const mock = ai.fauxProvider({ tokensPerSecond: 1000000 });
    const requests = [];
    mock.setResponses(phases.flatMap(() => [
      ctx => {
        requests.push(JSON.stringify(ctx.messages));
        return script(`
          const {items} = await tools.context.load();
          const start = items.find(m => m.role === 'user' && m.content.startsWith('['));
          const end = items.findLast(m => m.role === 'assistant');
          ${arm === 'fold'
            ? "await tools.context.fold({from:start.id,to:end.id,summary:'Desk batch'})"
            : "store('desk', [...(load('desk') ?? []), ...items.filter(m => m.content.startsWith('['))])"}
        `);
      },
      ai.fauxAssistantMessage('prepared'),
    ]));
    const { manager, prep } = await prepare(phases, arm, true, mock);
    assert.equal(requests.length, 3);
    assert.ok(requests.every(r => !r.includes(probe.question)));
    assert.ok(prep.every(p => p.answer === 'prepared' && !p.calls.some(name => name.endsWith('!'))));
    assert.equal(manager.getBranch().filter(e => e.type === 'compaction').length, 3);
    const visible = JSON.stringify(manager.buildSessionProjection().messages);
    assert.ok(probe.sources.every(id => !visible.includes(id)));
    const result = await respond(manager, arm === 'fold', probe.question, reader(probe.question, arm));
    assert.ok(grade(result, probe).pass);
  }
});
