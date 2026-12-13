import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { createWeb } from '../web.ts';
import { Cache, limiter } from '../cache.ts';
const query = { type: 'search', query: 'docs' };
const url = 'https://example.org/';
const page = { type: 'open_page', url };
const doc = { url, title: 'Guide', text: 'content', contentType: 'text/plain', links: [] };

test('10m search and 30m page expiry, tracking normalization, preview-independent keys and refresh', async () => {
  let now = 0,
    pages = 0,
    searches = 0;
  const engine = createWeb(
    async () => {
      searches++;
      return { results: [] };
    },
    async () => {
      pages++;
      return doc;
    },
    () => now,
  );
  await Promise.all([
    engine.run(query),
    engine.run({ ...page, url: url + '?utm_campaign=x&fbclid=3#anchor' }),
  ]);
  now = 599999;
  assert.equal((await engine.run({ ...query, maxChars: 301 })).data.cached, true);
  assert.equal((await engine.run(page)).data.cached, true);
  now++;
  assert.equal((await engine.run(query)).data.cached, false);
  assert.equal(searches, 2);
  assert.equal((await engine.run(page)).data.cached, true);
  assert.equal(pages, 1);
  now = 1800000;
  assert.equal((await engine.run(page)).data.cached, false);
  await engine.run({ ...page, refresh: true });
  assert.equal(pages, 3);
  await engine.run(query);
  await engine.run({ ...query, refresh: true });
  assert.equal(searches, 4);
});

test('concurrent misses share one request, cancelled waiter does not interrupt siblings', async () => {
  let reads = 0;
  const gate = Promise.withResolvers();
  let upstream;
  const engine = createWeb(
    async () => ({ results: [] }),
    async (_, signal) => {
      reads++;
      upstream = signal;
      await gate.promise;
      return doc;
    },
  );
  const controller = new AbortController();
  const a = engine.run(page, controller.signal),
    b = engine.run(page);
  await tick();
  controller.abort();
  await assert.rejects(a, { name: 'AbortError' });
  assert.equal(upstream.aborted, false);
  gate.resolve();
  await b;
  assert.equal(reads, 1);
  assert.equal(engine.stats().shared, 1);
  assert.ok((await engine.run(page)).data.cached);
});

test('last cancellation interrupts an active load, never caches a failure', async () => {
  let aborted = 0;
  const engine = createWeb(
    async () => ({ results: [] }),
    async (_, signal) => {
      if (aborted) return doc;
      return new Promise((_, reject) =>
        signal.addEventListener(
          'abort',
          () => {
            aborted++;
            reject(signal.reason);
          },
          { once: true },
        ),
      );
    },
  );
  const ctrl = new AbortController();
  const pending = engine.run(page, ctrl.signal);
  await tick();
  ctrl.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(aborted, 1);
  assert.equal((await engine.run(page)).data.cached, false);
});

test('searches coalesce, including concurrent refreshes', async () => {
  let calls = 0;
  const engine = createWeb(async () => {
    calls++;
    await tick();
    return { results: [] };
  });
  for (const refresh of [false, true])
    await Promise.all(Array.from({ length: 3 }, () => engine.run({ ...query, refresh })));
  assert.equal(calls, 2);
});

test('LRU evicts by size and recency', async () => {
  const c = new Cache(Date.now, 30, 2);
  const get = (k) => c.read(k, 60000, false, new AbortController().signal, async () => k);
  await get('a');
  await get('b');
  await get('a');
  await get('c');
  assert.equal((await get('b')).state, 'miss');
  assert.equal(c.stats().evictions, 2);
  await get('long_entry_1');
  assert.equal(c.stats().entries, 2);
  await get('long_entry_2');
  assert.equal(c.stats().entries, 1);
  assert.ok(c.stats().bytes <= 30);
});

test('FIFO download slots limit concurrency and release after cancellation', async () => {
  const pool = limiter(2),
    ctrl = new AbortController();
  let n = 0,
    max = 0;
  const jobs = Array.from({ length: 6 }, (_, i) =>
    pool(i === 2 ? ctrl.signal : new AbortController().signal, async () => {
      max = Math.max(max, ++n);
      await tick();
      n--;
      return i;
    }),
  );
  ctrl.abort();
  const result = await Promise.allSettled(jobs);
  assert.equal(max, 2);
  assert.equal(result[2].status, 'rejected');
  assert.equal(result[5].value, 5);
});
