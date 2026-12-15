import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve } from 'node:path';
import { discoverAndLoadExtensions } from '@earendil-works/pi-coding-agent';

test('search providers receive the /login devin credential', async () => {
  const { extensions, errors } = await discoverAndLoadExtensions(
    [resolve(import.meta.dirname, 'credential-fixture.ts')],
    import.meta.dirname, import.meta.dirname,
  );
  assert.deepEqual(errors, []);
  const tool = extensions[0].tools.get('web__search').definition;
  const result = await tool.execute(
    'test',
    { query: 'docs' },
    new AbortController().signal,
    undefined,
    {
      modelRegistry: {
        getApiKeyForProvider: async (provider) => (provider === 'devin' ? 'test-key' : undefined),
      },
    },
  );
  assert.equal(result.structuredContent.results[0].snippet, 'test-key');
});
