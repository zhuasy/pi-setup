import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ExtensionAPI, ProviderConfig } from '@earendil-works/pi-coding-agent';
import registerDevin from '../extensions/index.js';
import { encodeMessage, encodeString } from '../src/cloud-direct/wire.js';
import { FALLBACK_MODELS } from '../src/models.js';
import { fakeJwt } from './helpers.js';

function fixture(apiKey: string) {
  const registrations: ProviderConfig[] = [];
  const lookups: string[] = [];
  const modelRegistry = {
    async getApiKeyForProvider(provider: string) {
      lookups.push(provider);
      return apiKey;
    },
  };
  type Model = { provider: string };
  type Hook = (
    event: { model: Model },
    ctx: { model: Model; modelRegistry: typeof modelRegistry },
  ) => void | Promise<void>;
  const hooks = new Map<string, Hook>();
  registerDevin({
    registerProvider(name: string, config: ProviderConfig) {
      assert.equal(name, 'devin');
      registrations.push(config);
    },
    registerCommand() {},
    on(name: string, handler: Hook) {
      hooks.set(name, handler);
    },
  } as unknown as ExtensionAPI);
  return {
    registrations,
    lookups,
    emit(name: 'session_start' | 'model_select', provider: string) {
      const model = { provider };
      return hooks.get(name)!({ model }, { model, modelRegistry });
    },
  };
}

test('Codex startup skips Devin auth but switching to Devin loads the live catalog', async (t) => {
  const f = fixture('switch-test');
  const calls: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    const rpc = url.split('/').pop()!;
    calls.push(rpc);
    const body =
      rpc === 'GetUserJwt'
        ? encodeString(1, fakeJwt())
        : encodeMessage(1, encodeString(22, 'swe-2-1-medium'));
    return new Response(new Uint8Array(body));
  });

  await f.emit('session_start', 'openai-codex');
  assert.equal(f.registrations[0].models, FALLBACK_MODELS);
  assert.deepEqual(f.lookups, []);
  assert.deepEqual(calls, []);

  await f.emit('model_select', 'devin');
  assert.deepEqual(f.lookups, ['devin']);
  assert.deepEqual(calls, ['GetUserJwt', 'GetCliModelConfigs']);
  assert.deepEqual(
    f.registrations[1].models?.map((m) => m.id),
    ['swe-2-1', 'swe-2-1-medium'],
  );
});

test('Devin startup still warms auth and retains fallback models on failure', async (t) => {
  const f = fixture('startup-test');
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('offline');
  });
  await f.emit('session_start', 'devin');
  assert.deepEqual(f.lookups, ['devin']);
  assert.equal(fetch.mock.callCount(), 1);
  assert.equal(f.registrations.length, 1);
  assert.equal(f.registrations[0].models, FALLBACK_MODELS);
});
