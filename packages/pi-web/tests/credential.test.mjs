import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const modules = process.env.PI_MODULES;

test('search providers receive the /login devin credential', { skip: !modules }, async () => {
  const { loadExtensions } = await import(
    pathToFileURL(
      resolve(modules, '@earendil-works/pi-coding-agent/dist/core/extensions/loader.js'),
    )
  );
  const { extensions, errors } = await loadExtensions(
    [resolve(import.meta.dirname, 'credential-fixture.ts')],
    process.cwd(),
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
