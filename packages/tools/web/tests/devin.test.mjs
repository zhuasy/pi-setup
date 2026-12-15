import assert from 'node:assert/strict';
import test from 'node:test';
import { devinSearch } from '../internal/devin.ts';

const signal = () => new AbortController().signal;
const credential = {
  getApiKey: async (provider) => (provider === 'devin' ? 'test-key' : undefined),
};

test('devin search uses the /login credential and maps results', async (t) => {
  let request;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    request = { url, init };
    return new Response(
      JSON.stringify({
        results: [
          { url: 'https://pi.dev/', title: 'Pi', summary: 'Coding agent' },
          { url: 'https://example.org/', summary: 'No title' },
          { title: 'missing url' },
        ],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  });

  const result = await devinSearch(
    { query: 'pi agent', limit: 2, domain: 'pi.dev' },
    signal(),
    credential,
  );

  assert.deepEqual(result, {
    results: [
      { url: 'https://pi.dev/', title: 'Pi', snippet: 'Coding agent' },
      { url: 'https://example.org/', title: 'https://example.org/', snippet: 'No title' },
    ],
  });
  assert.equal(
    request.url,
    'https://server.codeium.com/exa.api_server_pb.ApiServerService/GetWebSearchResults',
  );
  assert.equal(request.init.method, 'POST');
  assert.equal(request.init.redirect, 'error');
  assert.equal(request.init.headers['content-type'], 'application/json');
  assert.equal(request.init.headers['connect-protocol-version'], '1');
  assert.deepEqual(JSON.parse(request.init.body), {
    metadata: {
      apiKey: 'test-key',
      ideName: 'windsurf',
      ideVersion: '1.9600.41',
      extensionName: 'windsurf',
      extensionVersion: '1.9600.41',
      locale: 'en',
    },
    query: 'pi agent',
    limit: 2,
    domain: 'pi.dev',
  });
});

test('devin search requires the /login devin credential', async () => {
  await assert.rejects(
    devinSearch({ query: 'pi', limit: 5 }, signal(), { getApiKey: async () => undefined }),
    /\/login devin/,
  );
});

test('devin search reports HTTP failures', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response('no', { status: 401 }));
  await assert.rejects(devinSearch({ query: 'pi', limit: 5 }, signal(), credential), /HTTP 401/);
});
