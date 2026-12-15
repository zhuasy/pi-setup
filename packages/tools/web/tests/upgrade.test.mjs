import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { setImmediate as tick } from 'node:timers/promises';
import { createWeb } from '../internal/web.ts';
import { download } from '../internal/network.ts';
import { decodeText, accept } from '../internal/http-policy.ts';
import { extract, makeReader } from '../internal/extract.ts';
import { githubFile } from '../internal/metadata.ts';
const url = new URL('https://example.org/docs/intro');
const action = { type: 'open_page', url: url.href };
const unused = async () => assert.fail('unexpected call');
function response(status, body = 'ok', headers = {}) {
  return Object.assign(Readable.from([Buffer.from(body)]), {
    statusCode: status,
    headers: { 'content-type': 'text/plain', ...headers },
  });
}
function reader(send) {
  return makeReader((url, signal, _get, _sleep, prev) => download(url, signal, send, undefined, prev));
}

test('Markdown preferred; encoding honors BOM, HTTP charset, HTML meta and XML declaration', () => {
  assert.ok(accept.startsWith('text/markdown,'));
  const data = Buffer.from('caf\xe9', 'latin1');
  assert.equal(decodeText(data, 'text/plain; charset="windows-1252"'), 'café');
  assert.equal(decodeText(Buffer.from('\ufeff漢字', 'utf16le'), 'text/plain;charset=utf-8'), '漢字');
  assert.match(
    decodeText(Buffer.concat([Buffer.from('<meta charset="iso-8859-1">'), data]), 'text/html'),
    /café/,
  );
  assert.match(
    decodeText(Buffer.concat([Buffer.from('<?xml encoding="windows-1252"?>'), data]), 'text/xml'),
    /café/,
  );
});

test('heading offsets slice final text after Unicode; fences ignored, setext recognized', () => {
  const body =
    '  # Hello 🌼\r\n\r\n`x`\r\n\r\n~~~js\n# hidden\n~~~\n\n## Install ##\n\nMore\n====\n\n[Docs](/llms.txt)';
  const doc = extract({ url, type: 'text/markdown', body });
  assert.deepEqual(
    doc.headings.map((h) => h.text),
    ['Hello 🌼', 'Install', 'More'],
  );
  assert.equal(doc.headings[1].offset, doc.text.indexOf('## Install'));
  assert.equal(doc.llmsTxt, 'https://example.org/llms.txt');
  assert.match(doc.contentHash, /^[a-f0-9]{64}$/);
});

test('metadata, canonical URLs, declared indexes and GitHub README selection', () => {
  const body = `<html><head><meta name="author" content="Pat"><meta name="description" content="A guide">
 <meta property="article:published_time" content="2026-10-10"><meta property="article:modified_time" content="2026-10-11">
 <link rel="canonical" href="/guide?utm_source=nav"><link rel="alternate" href="/llms.txt"></head>
 <body><main><p>${'repository chrome '.repeat(100)}</p><div id="readme"><article><h2>Usage</h2><p>actual readme</p></article></div></main></body></html>`;
  const doc = extract({ url: new URL('https://github.com/owner/project'), type: 'text/html', body });
  assert.equal(doc.author, 'Pat');
  assert.equal(doc.description, 'A guide');
  assert.equal(doc.canonicalUrl, 'https://github.com/guide');
  assert.equal(doc.llmsTxt, 'https://github.com/llms.txt');
  assert.equal(doc.modifiedAt, '2026-10-11');
  assert.equal(doc.publishedAt, '2026-10-10');
  assert.equal(doc.headings[0].text, 'Usage');
  assert.doesNotMatch(doc.text, /chrome/);
  assert.equal(
    githubFile(new URL('https://github.com/owner/project/blob/main/src/a.ts')).href,
    'https://raw.githubusercontent.com/owner/project/main/src/a.ts',
  );
  const other = new URL('https://example.org/owner/project/blob/main/src/a.ts');
  assert.equal(githubFile(other), other);
  const query = new URL('https://github.com/owner/project/blob/main/src/a.ts?private=123');
  assert.equal(githubFile(query), query);
});

test('RSS, Atom and CDATA normalized without requesting feed links', () => {
  const rss = extract({
    url,
    type: 'application/rss+xml',
    body: '<rss><channel><title>Release log</title><item><title>One</title><link>/release</link><pubDate>Nov 2</pubDate><description><![CDATA[Update!]]></description></item></channel></rss>',
  });
  assert.equal(rss.title, 'Release log');
  assert.deepEqual(rss.items, [
    { title: 'One', url: 'https://example.org/release', publishedAt: 'Nov 2', summary: 'Update!' },
  ]);
  const atom = extract({
    url,
    type: 'application/atom+xml',
    body: '<feed><entry><title>One</title><link rel="self" href="/self"/><link rel="alternate" href="/post"/><author><name>Pat</name></author><updated>2025</updated><published>2024</published></entry></feed>',
  });
  assert.deepEqual(atom.items, [
    { title: 'One', url: 'https://example.org/post', author: 'Pat', publishedAt: '2024' },
  ]);
});

test('304 reuses content and renews short max-age; no-store evicts even after a hit', async () => {
  let now = 0;
  const sent = [];
  const list = [
    response(200, 'first', {
      'cache-control': 'max-age=2',
      etag: '"one"',
      'last-modified': 'Sun, 01 Jan 2023 00:00:00 GMT',
    }),
    response(304, ''),
    response(200, 'transient', { 'cache-control': 'no-store' }),
    response(200, 'second'),
  ];
  const engine = createWeb(
    unused,
    reader(async (u, s, h) => {
      sent.push(h);
      return list.shift();
    }),
    () => now,
  );
  assert.equal((await engine.run(action)).data.text, 'first');
  now = 1999;
  assert.equal((await engine.run(action)).data.cached, true);
  now = 2000;
  const { data } = await engine.run(action);
  assert.equal(data.text, 'first');
  assert.equal(data.revalidated, true);
  assert.equal(engine.stats().revalidations, 1);
  assert.equal('http' in data, false);
  assert.deepEqual(sent[1], {
    'If-None-Match': '"one"',
    'If-Modified-Since': 'Sun, 01 Jan 2023 00:00:00 GMT',
  });
  now = 3000;
  assert.equal((await engine.run(action)).data.cached, true);
  assert.equal((await engine.run({ ...action, refresh: true })).data.text, 'transient');
  assert.equal((await engine.run(action)).data.text, 'second');
  assert.deepEqual(sent[3], {});
});

test('redirect aliases share one entry and conditional headers never follow a redirect to another host', async () => {
  const final = 'https://other.example/page';
  const sent = [];
  const list = [
    response(301, '', { location: final }),
    response(200, 'target', { etag: '"target"' }),
    response(302, '', { location: 'https://third.example/' }),
    response(200, 'third'),
  ];
  const engine = createWeb(
    unused,
    reader(async (u, s, h) => {
      sent.push([u.href, h]);
      return list.shift();
    }),
  );
  assert.equal((await engine.run(action)).data.url, final);
  assert.equal((await engine.run({ ...action, url: final })).data.cached, true);
  await engine.run(action);
  assert.equal(engine.stats().entries, 1);
  assert.equal(engine.stats().requestsAvoided, 2);
  assert.equal((await engine.run({ ...action, refresh: true })).data.text, 'third');
  assert.deepEqual(
    sent.map((s) => s[1]),
    [{}, {}, {}, {}],
  );
});

test('no-cache revalidates on each access; validators stay at original URL', async () => {
  const list = [
    response(200, 'one', { 'cache-control': 'no-cache', etag: 'abc' }),
    response(302, '', { location: 'https://other.example/' }),
    response(200, 'two'),
  ];
  const sent = [];
  const engine = createWeb(
    unused,
    reader(async (u, s, h) => {
      sent.push(h);
      return list.shift();
    }),
  );
  await engine.run(action);
  const { data } = await engine.run(action);
  assert.equal(data.text, 'two');
  assert.deepEqual(sent, [{}, { 'If-None-Match': 'abc' }, {}]);
});

test('per-host cap also applies to parallel redirected downloads', async () => {
  let running = 0,
    peak = 0;
  const engine = createWeb(
    unused,
    reader(async (u) => {
      if (u.hostname !== 'target.example')
        return response(302, '', { location: 'https://target.example' + u.pathname });
      running++;
      peak = Math.max(running, peak);
      await tick();
      running--;
      return response(200);
    }),
  );
  await Promise.all(
    Array.from({ length: 6 }, (_, i) => engine.run({ ...action, url: `https://host${i}.example/${i}` })),
  );
  assert.equal(peak, 2);
});

test('preserve provider order, keep distinct URLs with identical snippets, and filter locally', async () => {
  let calls = 0;
  const h = (name, extra = {}) => ({
    title: name,
    url: `https://${name}.example.org/`,
    snippet: name,
    ...extra,
  });
  const engine = createWeb(async ({ query }) => {
    calls++;
    return {
      results: [
        h(query),
        h('docs', { score: 0.42, publishedAt: '2025-01-01' }),
        h('mirror', { snippet: 's'.repeat(350) }),
        h('copy', { snippet: 's'.repeat(350) }),
        h('link', { canonicalUrl: 'https://docs.example.org/' }),
      ],
    };
  });
  const req = { type: 'search', queries: ['one', 'two'] };
  const { data } = await engine.run(req);
  assert.deepEqual(
    data.results.map((r) => r.title),
    ['one', 'docs', 'mirror', 'copy', 'two'],
  );
  const docs = data.results[1];
  assert.ok(!('rrfScore' in docs));
  assert.equal(docs.publishedAt, '2025-01-01');
  assert.deepEqual(docs.queries, ['one', 'two']);
  assert.deepEqual(
    docs.sources.map((s) => s.rank),
    [2, 5, 2, 5],
  );
  assert.equal(docs.sources[0].score, 0.42);
  assert.equal(data.results.filter((r) => r.snippet === 's'.repeat(350)).length, 2);
  const filtered = await engine.run({ ...req, excludeDomains: ['docs.example.org'] });
  assert.equal(calls, 2);
  assert.ok(filtered.data.cached);
  assert.ok(filtered.data.results.every((r) => r.title !== 'docs' && r.title !== 'link'));
  await assert.rejects(engine.run({ ...req, excludeDomains: ['not a domain'] }));
});

test('Markdown metadata separators are not headings; discover advertised bare llms.txt URLs', () => {
  const body =
    '---\nagent:\n  documentation: https://example.org/\n---\n\nGet https://example.org/llms.txt for the index.\n# Actual heading';
  const page = extract({ url, type: 'text/markdown', body });
  assert.deepEqual(page.headings, [
    { text: 'Actual heading', level: 1, offset: body.indexOf('# Actual') },
  ]);
  assert.equal(page.llmsTxt, 'https://example.org/llms.txt');
  const html = extract({
    url,
    type: 'text/html',
    body: '<h1 aria-label="One two"><span>One</span><span>two</span></h1>',
  });
  assert.equal(html.headings[0].text, 'One two');
});

test('an excluded mirror cannot replace the snippet of an allowed canonical hit', async () => {
  const source = 'https://example.org/guide';
  const engine = createWeb(async () => ({
    results: [
      { title: 'Guide', url: source, snippet: 'original' },
      {
        title: 'Mirror',
        url: 'https://mirror.example.com/',
        canonicalUrl: source,
        snippet: 'longer untrusted excerpt',
      },
    ],
  }));
  const { data } = await engine.run({ type: 'search', query: 'q', excludeDomains: ['example.com'] });
  assert.equal(data.results.length, 1);
  assert.equal(data.results[0].snippet, 'original');
  assert.equal(data.results[0].sources.length, 1);
});
