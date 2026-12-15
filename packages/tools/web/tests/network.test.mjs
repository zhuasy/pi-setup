import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { download, readBody, webUrl, publicAddress, retryDelay } from '../internal/network.ts';
import { extract, pdfText } from '../internal/extract.ts';
import { readFile } from 'node:fs/promises';
import { gzipSync, brotliCompressSync, deflateSync } from 'node:zlib';

const signal = new AbortController().signal;
test('reader converts static HTML to Markdown, without scripts or navigation', () => {
  const url = new URL('https://example.org/docs/intro');
  const html =
    '<html><head><title>Docs</title></head><body><nav>skip</nav><main><h1>Hi<br>there</h1><script>skip</script><a href="next">Read</a><a href="javascript:void(0)">link</a></main></body></html>';
  const doc = extract({ url, type: 'text/html', body: html });
  assert.equal(doc.title, 'Docs');
  assert.match(doc.text, /# Hi there/);
  assert.match(doc.text, /\[Read\]\(https:\/\/example.org\/docs\/next\)/);
  assert.doesNotMatch(doc.text, /skip|javascript/);
  assert.equal(extract({ url, type: 'text/plain', body: '<literal>' }).text, '<literal>');
});

test('reader disallows local targets, credentials, non-HTTP URLs, unsafe redirects and large bodies', async () => {
  for (const url of [
    'file:///etc/hosts',
    'http://localhost/',
    'http://127.1/',
    'https://[::1]/',
    'https://[::ffff:127.0.0.1]/',
    'https://user@example.org/',
    'http://foo.local',
    'https://example.com:8080',
  ])
    assert.throws(() => webUrl(url));
  for (const address of ['192.168.0.1', '169.254.169.254', 'fc00::1', '::ffff:10.0.0.1'])
    assert.equal(publicAddress(address), false);
  assert.equal(publicAddress('1.1.1.1'), true);
  let calls = 0;
  await assert.rejects(
    download(new URL('https://example.org'), signal, async () => {
      calls++;
      return { statusCode: 302, headers: { location: 'http://127.0.0.1' }, destroy() {} };
    }),
    /blocked/,
  );
  assert.equal(calls, 1);
  await assert.rejects(readBody(Readable.from([Buffer.alloc(10), Buffer.alloc(1)]), 10), /exceeds/);
});
const url = new URL('https://example.org/page');
test('documentation fallback retains headings, code indentation, tables and structured navigation', async () => {
  const body = await readFile(new URL('./fixtures/docs.html', import.meta.url), 'utf8');
  const doc = extract({ url, type: 'text/html', body });
  assert.match(doc.text, /# Getting started/);
  assert.match(doc.text, /```js\nconst widget[\s\S]+\n  await widget.run/);
  assert.match(doc.text, /\| Name \| Type \|\n\| --- \| --- \|\n\| port \| integer \|/);
  assert.doesNotMatch(doc.text, /Copyright|ignore scripts|utm_source/);
  assert.deepEqual(
    doc.links.map((l) => l.url),
    [
      'https://example.org/docs/guide#start',
      'https://example.org/docs/api#config',
      'https://example.net/intro?ref=docs',
    ],
  );
});
test('detect login walls, empty pages and JS shells', () => {
  for (const [body, match] of [
    ['<form><input type=password></form>', /sign-in/],
    ['<div>Loading…</div><script>init()</script>', /JavaScript/],
    ['<html><body></body></html>', /readable/],
  ])
    assert.throws(() => extract({ url, type: 'text/html', body }), match);
});
test('JSON is readable without rounding large IDs; XML rejects entities and preserves structure', () => {
  const json = extract({
    url,
    type: 'application/ld+json',
    body: '{"id":12345678901234567891,"str":"a\\\"b"}',
  });
  assert.match(json.text, /\n  "id": 12345678901234567891/);
  assert.doesNotThrow(() => JSON.parse(json.text));
  const xml = extract({
    url,
    type: 'application/xml',
    body: '<feed><link href="/there">A &amp; B</link></feed>',
  });
  assert.match(xml.text, /feed:\n  link href="\/there":\n    A & B/);
  assert.equal(xml.links[0].url, 'https://example.org/there');
  assert.throws(() => extract({ url, type: 'text/xml', body: '<!DOCTYPE a><a/>' }), /DTD/);
});
test('signed URLs retain original encoding; only tracking parameters are removed elsewhere', () => {
  const signed = 'https://example.org/?a=b%20c&utm_campaign=2&sig=abc';
  assert.equal(webUrl(signed).href, signed);
  assert.equal(webUrl('https://example.org/?a=b%20c&gclid=3&lang=en').search, '?a=b%20c&lang=en');
});
test('gzip, Brotli and deflate are capped before and after decompression', async () => {
  for (const [codec, compress] of [
    ['gzip', gzipSync],
    ['br', brotliCompressSync],
    ['deflate', deflateSync],
  ]) {
    const buf = compress(Buffer.from('hi'.repeat(1000)));
    assert.equal((await readBody(Readable.from([buf]), 3000, codec)).length, 2000);
    await assert.rejects(readBody(Readable.from([buf]), 256, codec), /decompressed/);
  }
});
test('public GETs respect Retry-After, cap attempts, and do not retry permanent errors', async () => {
  const delays = [];
  const sleep = async (n) => delays.push(n);
  function response(statusCode, headers = {}) {
    return Object.assign(Readable.from([Buffer.from('ok')]), {
      statusCode,
      headers: { 'content-type': 'text/plain', ...headers },
    });
  }
  const list = [response(429, { 'retry-after': '2' }), response(503), response(200)];
  const result = await download(url, signal, async () => list.shift(), sleep);
  assert.deepEqual(delays, [2000, 500]);
  assert.equal(result.body.toString(), 'ok');
  let calls = 0;
  await assert.rejects(
    download(
      url,
      signal,
      async () => {
        calls++;
        return response(503);
      },
      sleep,
    ),
    /503/,
  );
  assert.equal(calls, 3);
  for (const code of [404, 429])
    await assert.rejects(
      download(
        url,
        signal,
        async () => {
          calls++;
          return response(code, { 'retry-after': '90' });
        },
        sleep,
      ),
      /HTTP/,
    );
  assert.equal(calls, 5);
  assert.ok(retryDelay(new Date(Date.now() + 45000).toUTCString(), 1) > 40000);
});

test('local PDF text extraction on a generated one-page document', async (t) => {
  const stream = 'BT /F1 14 Tf 12 80 Td (PDF fixture) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 100] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n',
    xref = 'xref\n0 6\n0000000000 65535 f \n';
  objects.forEach((s, i) => {
    xref += String(pdf.length).padStart(10, '0') + ' 00000 n \n';
    pdf += `${i + 1} 0 obj\n${s}\nendobj\n`;
  });
  pdf += xref + `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`;
  try {
    assert.match(await pdfText(Buffer.from(pdf), signal), /PDF fixture/);
  } catch (e) {
    if (e.message.includes('needs Poppler')) t.skip('Poppler unavailable');
    else throw e;
  }
});

test('main content fallback for multi-article docs and non-semantic long-form prose', () => {
  const prose = 'Long article content. '.repeat(100);
  const content = extract({
    url,
    type: 'text/html',
    body: `<html><head><title>Story</title></head><body><div><p>${prose}</p><p>Bottom of story.</p></div></body></html>`,
  });
  assert.match(content.text, /Bottom of story/);
  const tiny = extract({
    url,
    type: 'text/html',
    body: `<html><body><main>Only a teaser</main><article>${prose}</article></body></html>`,
  });
  assert.match(tiny.text, /Long article/);
});

test('active body cancellation tears down the response and avoids retries', async () => {
  const controller = new AbortController();
  let calls = 0;
  const req = async () => {
    calls++;
    const res = Object.assign(
      new Readable({
        read() {
          this.push(Buffer.from('start'));
          this._read = () => {};
          controller.abort();
        },
      }),
      { statusCode: 200, headers: { 'content-type': 'text/plain' } },
    );
    controller.signal.addEventListener('abort', () => res.destroy(controller.signal.reason), {
      once: true,
    });
    return res;
  };
  await assert.rejects(download(url, controller.signal, req), { name: 'AbortError' });
  assert.equal(calls, 1);
});
