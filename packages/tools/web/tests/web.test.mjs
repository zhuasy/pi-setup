import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import { createWeb } from '../internal/web.ts';
const url = 'https://docs.example.org/guide';
const unexpected = async () => assert.fail('Unexpected I/O');
const makePage = (text) => ({ url, title: 'Guide', text, contentType: 'text/plain', links: [] });

test('search caches each query, merges URLs, and returns full snippets', async () => {
  const calls = [];
  const engine = createWeb(async (req) => {
    calls.push(req);
    const { query } = req;
    return {
      query,
      results: [
        { title: 'Guide', url: url + '#' + query, snippet: query.repeat(700) },
        { title: 'Ignore', url: 'https://notexample.org', snippet: 'skip' },
        { title: 'See also', url: url + '/' + query, snippet: 'other' },
      ],
    };
  }, unexpected);
  const request = {
    type: 'search',
    queries: ['ab', 'cde', 'ab'],
    limit: 2,
    domain: 'Example.org',
  };
  const first = await engine.run(request);
  const second = await engine.run(request);
  assert.deepEqual(
    calls.map((c) => c.query),
    ['ab', 'cde'],
  );
  assert.deepEqual(calls[0], { query: 'ab', limit: 2, domain: 'example.org' });
  assert.deepEqual(
    first.data.results.map((r) => r.url),
    [url, url + '/ab', url + '/cde'],
  );
  assert.deepEqual(first.data.results[0].queries, ['ab', 'cde']);
  assert.equal(first.data.results[0].snippet, 'ab'.repeat(700));
  assert.deepEqual(second.data.results, first.data.results);
  assert.equal(first.data.results[0].domain, 'docs.example.org');
  assert.equal(first.data.cached, false);
  assert.equal(second.data.cached, true);
  assert.equal(engine.stats().hits, 2);
  assert.equal(engine.stats().misses, 2);
});

test('search reports partial failures and can retry failed queries', async () => {
  let tries = 0;
  const engine = createWeb(async ({ query }) => {
    if (query === 'bad') {
      tries++;
      throw Error('unavailable');
    }
    return { query, results: [] };
  }, unexpected);
  const { data } = await engine.run({ type: 'search', queries: ['bad', 'none'] });
  assert.deepEqual(data.errors, ['Query 1: search failed.']);
  assert.deepEqual(data.results, []);
  await assert.rejects(engine.run({ type: 'search', query: 'bad' }), /search failed/);
  assert.equal(tries, 2);
});

const mixed = { type: 'search', queries: ['fast', 'stalled'] };
async function slowSearch({ query }, signal) {
  if (query === 'fast') return { results: [{ url, title: 'Guide', snippet: 'found' }] };
  return new Promise((_, reject) =>
    signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
  );
}

test('search keeps completed hits and reports the stalled query on internal timeout', async (t) => {
  const deadline = new AbortController();
  t.mock.method(AbortSignal, 'timeout', () => deadline.signal);
  const engine = createWeb(slowSearch);
  const pending = engine.run(mixed);
  await tick();
  deadline.abort(new DOMException('private detail', 'TimeoutError'));
  const { data } = await pending;
  assert.deepEqual(data.results.map((r) => r.url), [url]);
  assert.deepEqual(data.errors, ['Query 2: search timed out.']);
  assert.equal(data.cached, false);
  assert.equal(engine.stats().pending, 0);
  assert.equal(engine.stats().entries, 1);
});

test('search with no completed queries still propagates the internal timeout', async (t) => {
  const deadline = new AbortController();
  t.mock.method(AbortSignal, 'timeout', () => deadline.signal);
  const engine = createWeb(slowSearch);
  const pending = engine.run({ type: 'search', query: 'stalled' });
  await tick();
  deadline.abort(new DOMException('deadline', 'TimeoutError'));
  await assert.rejects(pending, (error) => error === deadline.signal.reason);
});

test('caller cancellation and shutdown reject even after a query succeeded', async () => {
  const engine = createWeb(slowSearch);
  const caller = new AbortController();
  const pending = engine.run(mixed, caller.signal);
  await tick();
  caller.abort(new DOMException('caller deadline', 'TimeoutError'));
  await assert.rejects(pending, (error) => error === caller.signal.reason);
  const next = engine.run(mixed);
  await tick();
  engine.close();
  await assert.rejects(next, { name: 'AbortError' });
});

test('open_page returns the full document to codemode and a bounded preview to the model', async () => {
  const full = 'a'.repeat(5000) + ' needle ' + 'b'.repeat(5000);
  const engine = createWeb(unexpected, async () => makePage(full));
  const page = await engine.run({ type: 'open_page', url });
  assert.equal(page.data.text, full);
  assert.equal(page.data.length, full.length);
  assert.match(page.text, /Preview: 8000 of/);
  assert.ok(page.text.length < 8100);
  assert.equal('fullText' in page.data, false);
  assert.equal('nextOffset' in page.data, false);
});

test('open_page rejects search-only fields and invalid input before I/O', async () => {
  let accesses = 0;
  const io = () => {
    accesses++;
    throw Error('unexpected I/O');
  };
  const engine = createWeb(io, io);
  for (const args of [
    {},
    { type: 'find_in_page', url },
    { type: 'open_page' },
    { type: 'open_page', url, pattern: 'bad' },
    { type: 'open_page', url, offset: 0 },
    { type: 'open_page', url: 'http://localhost' },
    { type: 'search', query: 'hi', refresh: 1 },
    { type: 'search', query: 'hi', maxChars: 0 },
    { type: 'search', query: 'hi', unknown: true },
    { type: 'search', query: 'a', queries: ['a'] },
    { type: 'search', queries: [] },
    { type: 'search', query: 'a', limit: 11 },
    { type: 'search', query: 'a', domain: 'bad' },
    { type: 'search', queries: ['valid', '   '] },
    { type: 'search', query: 'a', url },
    { type: 'search', query: 'a', limit: null },
    { type: 'open_page', url: 'http://localhost:8080' },
    { type: 'open_page', url, query: 'x' },
  ])
    await assert.rejects(engine.run(args));
  await assert.rejects(engine.run({ type: 'open_page', url }, AbortSignal.abort()), {
    name: 'AbortError',
  });
  assert.equal(accesses, 0);
});

test('sessions have independent caches', async () => {
  let reads = 0;
  const reader = async () => {
    reads++;
    return makePage('full page');
  };
  const engine = createWeb(
    async ({ query }) => ({ query, results: [{ url, title: 'Guide', snippet: 'preview' }] }),
    reader,
  );
  await engine.run({ type: 'search', query: 'guide' });
  await engine.run({ type: 'search', query: 'guide' });
  assert.equal((await engine.run({ type: 'open_page', url })).data.text, 'full page');
  await createWeb(unexpected, reader).run({ type: 'open_page', url });
  assert.equal(reads, 2);
});

test('transport errors are not echoed; partial results retain only safe diagnostic fields', async () => {
  const engine = createWeb(async ({ query }) => {
    if (query === 'a') throw Error('secret value HTTP 429 ?key=do-not-log');
    return { results: [] };
  }, unexpected);
  const result = await engine.run({ type: 'search', queries: ['a', 'b'] });
  assert.doesNotMatch(JSON.stringify(result), /secret|do-not-log/);
  assert.match(result.text, /HTTP 429/);
});

test('Unicode preview never splits an emoji, structured result retains it', async () => {
  const full = 'x'.repeat(7999) + '🌈' + 'a'.repeat(100000);
  const engine = createWeb(unexpected, async () => makePage(full));
  const result = await engine.run({ type: 'open_page', url });
  assert.equal(result.data.text, full);
  assert.ok(result.text.isWellFormed());
  assert.match(result.text, /Preview: 7999/);
});

test('completion order and a higher score cannot displace the first hit, including on cache hits', async () => {
  const gate = Promise.withResolvers();
  const engine = createWeb(async ({ query }) => {
    if (query === 'first') await gate.promise;
    else gate.resolve();
    return {
      results: [
        {
          title: query,
          url: url + '?utm_source=' + query,
          snippet: query,
          score: query === 'first' ? 0.1 : 0.9,
        },
        { title: 'Later ' + query, url: url + '/' + query, snippet: 'same', score: 1 },
      ],
    };
  });
  const run = async (queries) => (await engine.run({ type: 'search', queries })).data;
  const forward = await run(['first', 'second']);
  assert.deepEqual(
    forward.results.map((r) => r.title),
    ['first', 'Later first', 'Later second'],
  );
  assert.equal(forward.results[0].snippet, 'first');
  const reverse = await run(['second', 'first']);
  assert.equal(reverse.cached, true);
  assert.deepEqual(
    reverse.results.map((r) => r.title),
    ['second', 'Later second', 'Later first'],
  );
  assert.deepEqual(reverse.results[0].queries, ['second', 'first']);
  assert.deepEqual(
    reverse.results[0].sources.map((s) => s.score),
    [0.9, 0.1],
  );
});

test('an optional canonical hint does not duplicate the same URL', async () => {
  const hit = { title: 'Guide', url, snippet: 'first' };
  const engine = createWeb(async () => ({
    results: [hit, { ...hit, canonicalUrl: url + '/canonical', snippet: 'later' }],
  }));
  const { data } = await engine.run({ type: 'search', query: 'guide' });
  assert.equal(data.results.length, 1);
  assert.equal(data.results[0].snippet, 'first');
});
