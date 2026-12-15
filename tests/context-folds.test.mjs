import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as ai from '@earendil-works/pi-ai';
import { arms, driver, fixture, user } from '../evals/context/fixture.mjs';
import { handoff, respond } from '../evals/context/respond.mjs';
import { audit } from '../evals/context/run.mjs';

test('exact attributed evidence is equally reachable until compaction; only links survive it', async () => {
  for (const seed of ['1', 'late', '別']) {
    const rows = await Promise.all(arms.map(arm => audit(arm, seed)));
    assert.deepEqual(rows.map(r => r.visible), [3, 0, 0, 0, 0]);
    assert.deepEqual(rows.map(r => r.reachable), [3, 3, 3, 0, 3]);
    assert.ok(rows[2].activeBytes < rows[0].activeBytes);
    assert.equal(rows[3].activeBytes, rows[4].activeBytes);
  }
});

test('nested folds resolve to the exact public originals, in order, across compaction', async () => {
  const { manager, probes } = await fixture('fold');
  const { call } = driver(manager);
  const original = await call('load', { original: true });
  const { items } = await call('load');
  assert.equal(items[0].role, 'assistant');
  assert.match(items[0].content, /^\[fold /);
  const catalog = (await call('zoom')).items;
  assert.equal(catalog.length, 5);
  assert.equal(JSON.stringify(catalog).includes(probes[0].answer.split(' ')[0]), false);
  assert.equal(JSON.stringify(manager.getBranch().filter(e => e.customType === 'working-context-fold-v1')).includes('heartbeat'), false);
  manager.appendCompaction('No receipt information', items.at(-2).id, 10000);
  const fresh = driver(manager);
  const before = manager.getLeafId();
  assert.deepEqual((await fresh.call('zoom')).items, catalog);
  const children = (await fresh.call('zoom', { id: catalog[4].fold })).items;
  assert.deepEqual(children, catalog.slice(0, 3));
  const restored = [];
  for (const { fold } of [...children, catalog[3]]) {
    restored.push(...(await fresh.call('zoom', { id: fold })).items);
  }
  assert.deepEqual(restored, original.items.slice(0, 16));
  assert.doesNotMatch(JSON.stringify(restored), /private-(args|thought|details)/);
  assert.equal(manager.getLeafId(), before);
  assert.equal((await fresh.call('load', { original: true })).items.length, 2);
});

test('fork before a fold cannot list or open it even with the ID', async () => {
  const { manager, ranges } = await fixture('full');
  const fork = manager.getLeafId();
  const api = driver(manager);
  const { fold } = await api.call('fold', ranges[0]);
  api.commit();
  const original = manager.getLeafId();
  manager.branch(fork);
  manager.appendMessage(user('Sibling branch'));
  const sibling = driver(manager);
  assert.deepEqual((await sibling.call('zoom')).items, []);
  await assert.rejects(sibling.call('zoom', { id: fold }), /Unknown fold/);
  manager.branch(original);
  assert.equal((await driver(manager).call('zoom', { id: fold })).items.length, 4);
});

test('folds reject broken pairs, invalid anchors, cross-boundary ranges and failed scripts atomically', async () => {
  const { manager, ranges } = await fixture('full');
  const api = driver(manager);
  const original = await api.call('load');
  const { items } = original;
  for (const [change, error] of [
    [{ from: items[2].id }, /Missing tool result/],
    [{ to: items[1].id }, /assistant reply/],
    [{ to: items.at(-1).id }, /latest user/],
    [{ from: items[7].id }, /forward range/],
    [{ summary: ' ' }, /nonempty/],
  ]) {
    await assert.rejects(api.call('fold', { ...ranges[0], ...change }), error);
  }
  for (const failure of [{ isError: true }, { outcome: 'aborted' }]) {
    await api.call('fold', ranges[0]);
    await assert.rejects(api.call('save', original), /Only one/);
    assert.equal((await api.call('zoom')).items.length, 0);
    api.commit(failure);
    assert.deepEqual(await api.call('load'), original);
    assert.deepEqual((await api.call('zoom')).items, []);
  }
  manager.appendCustomMessageEntry('pinned', 'Runtime notice', true);
  const to = manager.appendMessage(ai.fauxAssistantMessage('Acknowledged'));
  manager.appendMessage(user('Next request'));
  await assert.rejects(driver(manager).call('fold', { ...ranges[0], to }), /runtime messages/);
});

const script = code => ai.fauxAssistantMessage(ai.fauxToolCall('codemode', { code }), { stopReason: 'toolUse' });

test('real Codemode: script failure rolls back; next successful fold is visible and zoom is selective', async () => {
  const { manager, ranges, probes } = await fixture('full');
  const mock = ai.fauxProvider({ tokensPerSecond: 100000 });
  const fold = 'await tools.context.fold(' + JSON.stringify(ranges[0]) + ');';
  const snapshots = [];
  mock.setResponses([
    script(fold + ' throw Error("rollback")'),
    script('if ((await tools.context.zoom()).items.length) throw Error("leaked"); ' + fold),
    ctx => {
      snapshots.push(JSON.stringify(ctx.messages));
      return script(`
        const [{ fold }] = (await tools.context.zoom()).items;
        const { items } = await tools.context.zoom({ id: fold });
        return items.find(m => m.role === 'toolResult').content.split('\\n').find(line => line.startsWith('[T1]'));
      `);
    },
    ctx => {
      snapshots.push(JSON.stringify(ctx.messages.at(-1)));
      return ai.fauxAssistantMessage('done');
    },
  ]);
  const result = await respond(manager, true, 'Close this investigation.', mock);
  assert.deepEqual(result.calls, ['context__fold', 'codemode!', 'context__zoom', 'context__fold', 'codemode',
    'context__zoom', 'context__zoom', 'codemode']);
  const receipt = probes[0].answer.split(' ')[0];
  assert.match(snapshots[0], /\[fold f_/);
  assert.ok(!snapshots[0].includes(receipt));
  assert.ok(snapshots[1].includes(receipt));
  assert.doesNotMatch(snapshots[1], /heartbeat/);
});

test('autonomous handoff keeps the question blind and removes the prep script before scoring', async () => {
  const mock = ai.fauxProvider({ tokensPerSecond: 100000 });
  const { probes } = await fixture('full');
  let prepPrompt;
  mock.setResponses([
    ctx => {
      prepPrompt = JSON.stringify(ctx.messages);
      return script(`
        const { items } = await tools.context.load();
        return await tools.context.fold({
          from: items[0].id, to: items[3].id, summary: 'unique-handoff-marker'
        });
      `);
    },
    ai.fauxAssistantMessage('private-prep-answer'),
  ]);
  const { manager, prep } = await handoff('1', true, mock);
  assert.deepEqual(prep.calls, ['context__load', 'context__fold', 'codemode']);
  assert.ok(!prepPrompt.includes(probes[0].question));
  const active = JSON.stringify(manager.buildSessionProjection().messages);
  assert.doesNotMatch(active, /unique-handoff-marker|private-prep-answer|heartbeat/);
  assert.equal((await driver(manager).call('zoom')).items[0].summary, 'unique-handoff-marker');
});

test('blind respondent starts from identical checkpoint text; only the experimental arm can zoom', async () => {
  for (const arm of ['edit-compact', 'fold-compact']) {
    const { manager, probes } = await fixture(arm);
    const mock = ai.fauxProvider({ tokensPerSecond: 100000 });
    const available = arm.startsWith('fold');
    let initial;
    mock.setResponses([
      ctx => {
        initial = JSON.stringify(ctx.messages.filter(m => m.role !== 'system'));
        return script(available ? `
          const index = (await tools.context.zoom()).items;
          const entry = index.find(f => f.summary.includes('Atlas staging migration'));
          return (await tools.context.zoom({id: entry.fold})).items.find(m => m.role === 'toolResult')
            .content.split('\\n').find(l => l.startsWith('[T1]'));
        ` : 'return (await tools.context.load({original:true})).items.map(m => m.content)');
      },
      ctx => {
        const line = JSON.stringify(ctx.messages.at(-1));
        const value = line.match(/\[T1\] staging accepted receipt (\w+)/)?.[1];
        return ai.fauxAssistantMessage(value ? value + ' T1' : 'UNKNOWN');
      },
    ]);
    const result = await respond(manager, available, probes[0].question, mock);
    assert.ok(!initial.includes(probes[0].answer.split(' ')[0]));
    assert.match(initial, /Atlas staging and production accepted/);
    assert.ok(!result.calls.some(c => c.endsWith('!')));
    assert.equal(result.answer, available ? probes[0].answer : 'UNKNOWN');
  }
});
