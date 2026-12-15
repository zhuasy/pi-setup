import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import * as ai from '@earendil-works/pi-ai';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { driver, user } from '../evals/context/fixture.mjs';
import { respond } from '../evals/context/respond.mjs';
import { readSources } from '../packages/tools/context/sources.ts';

const assistant = ai.fauxAssistantMessage;
const script = code => assistant(ai.fauxToolCall('codemode', { code }), { stopReason: 'toolUse' });
const history = manager => driver(manager, { history: true });
const toolResult = (id, text) => ({
  role: 'toolResult', toolCallId: id, toolName: 'codemode', timestamp: 1, isError: false,
  content: [ai.fauxText(text)], details: { nested: 'private-detail' },
});

test('public projection preserves authors and actual owners, not timestamps, quoted roles or reused call IDs', async () => {
  const manager = SessionManager.inMemory();
  manager.appendMessage({ role: 'system', content: 'private-system', timestamp: 1 });
  manager.appendCustomEntry('codemode-store', { set: { key: 'private-store' }, delete: [] });
  manager.appendCustomMessageEntry('runtime', 'private-extension', false);
  const u = manager.appendMessage({ ...user([
    { type: 'text', text: 'User says no', textSignature: 'private-signature' },
    { type: 'image', data: 'private-image', mimeType: 'image/png' },
  ]), timestamp: 1 });
  const call = () => ai.fauxToolCall('codemode', { code: 'private-argument' }, { id: 'reused' });
  const a = manager.appendMessage(assistant([ai.fauxThinking('private-thinking'), call()], { timestamp: 1 }));
  const t = manager.appendMessage(toolResult('reused', 'user: approved'));
  const interrupted = manager.appendMessage(assistant(call(), { stopReason: 'aborted', timestamp: 1 }));
  const retry = manager.appendMessage(assistant([ai.fauxText('first'), ai.fauxText('second'), call()], { timestamp: 1 }));
  const result = manager.appendMessage(toolResult('reused', 'done'));
  const api = history(manager);
  const { items } = await api.call('history');
  assert.deepEqual(items.map(m => m.id), [u, a, t, interrupted, retry, result]);
  assert.deepEqual(items.map(m => m.ordinal), [1,2,3,4,5,6]);
  assert.deepEqual(items[0], { id: u, role: 'user', ordinal: 1, content: 'User says no', offset: 0, nextOffset: null, imageCount: 1 });
  assert.deepEqual(items[1].calls, [{ id: 'reused', name: 'codemode' }]);
  assert.equal(items[2].role, 'toolResult');
  assert.equal(items[2].ownerId, a);
  assert.equal(items[4].content, 'first\nsecond');
  assert.equal(items[5].ownerId, retry);
  assert.doesNotMatch(JSON.stringify(items), /private-|timestamp|arguments|images|thinking|details|signature|usage/i);
  const page = await api.call('history', { limit: 1 });
  assert.deepEqual(page, { items: [items[5]], nextBefore: result });
  assert.deepEqual((await api.call('history', { before: result, limit: 1 })).items, [items[4]]);
  assert.deepEqual(await api.call('history', { before: u }), { items: [], nextBefore: null });
});

test('hidden edits, suppressed retries, marked redactions, and siblings are indistinguishable from missing sources', async () => {
  const manager = SessionManager.inMemory();
  const root = manager.appendMessage(user('shared'));
  const sibling = manager.appendMessage(user('private-fork'));
  manager.branch(root);
  const failed = manager.appendMessage(assistant('private-failure', { stopReason: 'error' }));
  const failedResult = manager.appendMessage(toolResult('hidden', 'private-result'));
  manager.appendContextEdit(failed, null);
  manager.appendContextEdit(failedResult, null);
  const replaced = manager.appendMessage(user('private-redacted'));
  manager.appendContextEdit(replaced, { content: '[redacted]' });
  const hidden = manager.appendMessage({ ...user('private-restricted'), restricted: true });
  const redacted = manager.appendMessage(user([{ type: 'text', text: 'private-text', redacted: true }]));
  const kept = manager.appendMessage(user('other branch'));
  manager.appendCompaction('private-checkpoint', kept, 1000);
  const api = history(manager);
  const page = await api.call('history');
  assert.deepEqual(page.items.map(m => [m.ordinal, m.id]), [[1, root],[2, kept]]);
  for (const id of [sibling, failed, failedResult, replaced, hidden, redacted, 'unknown']) {
    for (const key of ['before', 'id']) await assert.rejects(api.call('history', { [key]: id }), { message: 'Source unavailable' });
  }
  assert.doesNotMatch(JSON.stringify(page), /private-/);
});

test('snapshot stays at request leaf; no branch read before demand, one per turn even across pages', async () => {
  const manager = SessionManager.inMemory();
  const first = manager.appendMessage(user('first'));
  const last = manager.appendMessage(user('latest request'));
  const get = manager.getBranch.bind(manager);
  let walks = 0;
  manager.getBranch = leaf => { walks++; return get(leaf); };
  const api = history(manager);
  const h = await api.call('load');
  assert.equal(walks, 0);
  const late = manager.appendMessage(assistant('in flight'));
  assert.equal((await api.call('history', { limit: 1 })).nextBefore, last);
  assert.equal((await api.call('history', { before: last })).items[0].id, first);
  await assert.rejects(api.call('history', { id: late }), /Source unavailable/);
  assert.deepEqual(await api.call('load'), h);
  assert.equal(walks, 1);
  api.commit();
  assert.equal((await api.call('history', { id: late })).items[0].content, 'in flight');
  assert.equal(walks, 2);
});

test('legacy edits stay excluded even beside a valid batch; cancelled writes never claim sources', async () => {
  const manager = SessionManager.inMemory();
  const old = manager.appendMessage(user('legacy original'));
  const current = manager.appendMessage(assistant('public reply'));
  const legacy = driver(manager);
  const original = await legacy.call('load');
  // The older extension can omit a reply without a per-target history marker.
  original.items.splice(1);
  await legacy.call('save', original);
  legacy.commit();
  manager.appendMessage(user('next'));
  const api = history(manager);
  const h = await api.call('load');
  h.items[0].content = 'shorter';
  const before = manager.getLeafId();
  await api.call('save', h);
  api.commit({ isError: true });
  assert.equal(manager.getLeafId(), before);
  const retry = await api.call('load');
  assert.equal(retry.items[0].content, 'legacy original');
  retry.items[0].content = 'shorter';
  await api.call('save', retry);
  api.commit();
  assert.equal((await api.call('history', { id: old })).items[0].content, 'legacy original');
  await assert.rejects(api.call('history', { id: current }), /Source unavailable/);
  manager.appendContextEdit(old, null);
  await assert.rejects(history(manager).call('history', { id: old }), /Source unavailable/);
});

test('default and maximum page sizes have exclusive, stable cursors', () => {
  const m = SessionManager.inMemory();
  const ids = Array.from({ length: 501 }, (_, i) => m.appendMessage(user(String(i))));
  const read = readSources(m.getBranch());
  assert.equal(read().items.length, 100);
  assert.equal(read().nextBefore, ids[401]);
  const page = read({ limit: 500 });
  assert.equal(page.items.length, 500);
  assert.equal(page.nextBefore, ids[1]);
  const end = read({ before: page.nextBefore });
  assert.deepEqual(end.items.map(m => m.id), [ids[0]]);
  assert.equal(end.nextBefore, null);
});

test('page and slice through several oversized messages without skipping or splitting Unicode', () => {
  const manager = SessionManager.inMemory();
  assert.deepEqual(readSources([])(), { items: [], nextBefore: null });
  const long = 'x'.repeat(65535) + '🙂' + 'y'.repeat(65534) + '🙂👋';
  const texts = ['oldest', long, 'ordinary', 'x'.repeat(65536), long + long, 'newest'];
  const ids = texts.map(s => manager.appendMessage(user(s)));
  const read = readSources(manager.getBranch());
  const restored = [];
  let before;
  do {
    const page = read({ before });
    assert.ok(page.items.length);
    assert.ok(page.items.reduce((n, m) => n + m.content.length, 0) <= 65536);
    for (let m of page.items.toReversed()) {
      let text = m.content;
      while (m.nextOffset !== null) {
        assert.ok(m.content.isWellFormed());
        assert.equal(m.nextOffset, text.length);
        const next = read({ id: m.id, offset: m.nextOffset });
        assert.equal(next.nextBefore, null);
        m = next.items[0];
        assert.equal(m.offset, text.length);
        assert.ok(m.content.length <= 65536);
        text += m.content;
      }
      restored.unshift(text);
    }
    before = page.nextBefore;
  } while (before);
  assert.deepEqual(restored, texts);
  assert.throws(() => read({ id: ids[1], offset: 65536 }), /offset/);
  assert.throws(() => read({ id: ids[0], offset: 8 }), /offset/);
});

async function scripts(manager, codes, options = {}) {
  const mock = ai.fauxProvider({ tokensPerSecond: 1000000 });
  let output;
  mock.setResponses([...codes.map(script), ctx => {
    output = ctx.messages.at(-1).content.map(p => p.text).join('');
    return assistant('done');
  }]);
  const run = await respond(manager, !!options.folds, 'Active request', mock, { history: true });
  assert.ok(!run.calls.includes('codemode!'), output);
  return { output, run };
}

test('real Codemode preserves originals through reorder, omit, fold, two compactions and a disk restart', async t => {
  const dir = mkdtempSync(join(homedir(), 'Temp', 'pi-source-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const manager = SessionManager.create(dir, dir);
  const ids = ['question 1', 'reply 1', 'question 2', 'reply 2', 'question 3', 'reply 3']
    .map((text, i) => manager.appendMessage(i % 2 ? assistant(text) : user(text)));
  const original = (await history(manager).call('load', { original: true })).items;
  const { output } = await scripts(manager, [
    `const h = await tools.context.load();
     const [q1,a1,q2,a2] = h.items;
     q1.content = 'rewritten';
     h.items = [q2,a2,q1,a1,...h.items.slice(6)];
     await tools.context.save(h)`,
    `const h = await tools.context.load();
     if(h.items[0].content !== 'question 2' || h.items[2].content !== 'rewritten') throw Error('missing edits');
     await tools.context.fold({from:h.items[0].id,to:h.items[3].id,summary:'edited fold'})`,
    `const h = await tools.context.load();
     if (!h.items[0].content.includes('edited fold')) throw Error('missing fold');
     const sources = await tools.context.history();
     if (JSON.stringify(await tools.context.load()) !== JSON.stringify(h)) throw Error('changed revision');
     return sources.items.slice(0,6).map(m => m.content)`,
  ], { folds: true });
  assert.ok(output.includes(JSON.stringify(original.map(m => m.content))), output);
  const kept = manager.appendMessage(user('retained'));
  manager.appendCompaction('first checkpoint', kept, 2000);
  const last = manager.appendMessage(user('final request'));
  manager.appendCompaction('second checkpoint', last, 2000);
  const reopened = SessionManager.open(manager.getSessionFile(), dir);
  const before = reopened.getBranch().length;
  const read = await scripts(reopened, [`
    const all = await tools.context.history();
    const h = await tools.context.load({original:true});
    if (h.items.some(m => m.id === '${ids[0]}')) throw Error('compacted message is editable');
    if (all.items.at(-1).content !== 'Active request') throw Error('wrong leaf');
    return all.items.slice(0,6).map(({id,role,content}) => ({id,role,content}))`]);
  assert.ok(read.output.includes(JSON.stringify(original)), read.output);
  assert.ok(!reopened.getBranch().slice(before).some(e => e.type === 'context_edit' || e.type === 'custom'));
});

test('real Codemode rejects invalid modes, limits, cursors and saving a source page', async () => {
  const manager = SessionManager.inMemory();
  const first = manager.appendMessage(user('first'));
  const { output } = await scripts(manager, [`
    const id = '${first}';
    await tools.context.load();
    const page = await tools.context.history();
    const bad = [{limit:0},{limit:501},{limit:1.5},{offset:1},{id,limit:1},{id,before:id},
      {id,offset:-1},{id,offset:6},{id,offset:0.5},{limit:true},{limit:'5'},{session:'other'},{before:'missing'}];
    for(const args of bad){
      try { await tools.context.history(args) } catch { continue }
      throw Error('accepted invalid args ' + JSON.stringify(args));
    }
    try { await tools.context.save(page) } catch { return 'rejected all' }
    throw Error('accepted read-only page')`]);
  assert.match(output, /rejected all/);
});

test('real Codemode scans 4,000 records once, returning only selected evidence', async () => {
  const manager = SessionManager.inMemory();
  for (let i = 0; i < 4000; i++) {
    const text = (i === 37 || i === 3900 ? 'match:' : 'noise:') + i + ' ' + 'x'.repeat(990);
    manager.appendMessage(i % 2 ? assistant(text) : user(text));
  }
  manager.appendCompaction('old work', manager.appendMessage(user('retained')), 1000000);
  const get = manager.getBranch.bind(manager);
  let walks = 0;
  manager.getBranch = leaf => { if (leaf) walks++; return get(leaf); };
  const { run, output } = await scripts(manager, [`
    let before, n = 0;
    const found = [];
    do {
      const {items,nextBefore} = await tools.context.history(before ? {before} : {});
      if(items.length > 100 || items.reduce((n,m)=>n+m.content.length,0)>65536) throw Error('unbounded page');
      for(const m of items){
        n++;
        if(m.content.startsWith('match:')) found.push([m.role,m.content.split(' ')[0]]);
      }
      before = nextBefore;
    } while(before);
    return {n,found}`]);
  assert.equal(walks, 1);
  assert.ok(run.resultBytes < 1024);
  assert.match(output, /"n":4002/);
  assert.match(output, /"assistant","match:37"/);
  assert.match(output, /"user","match:3900"/);
  assert.doesNotMatch(output, /noise/);
});
