import assert from 'node:assert/strict';
import { test } from 'node:test';
import fastMode from '../packages/fast.ts';

const model = { id: 'gpt-6.3-astra', provider: 'openai-codex' };
const payload = { model: model.id, reasoning: { effort: 'high' }, input: [] };

function setup() {
  const events = new Map<string, Function>();
  const statuses = new Map<string, string>();
  const messages: string[] = [];
  let command!: Function;
  const ctx = {
    model,
    ui: {
      setStatus(key: string, text?: string) {
        if (text) statuses.set(key, text);
        else statuses.delete(key);
      },
      notify(text: string) { messages.push(text); },
    },
  };
  fastMode({
    on(name: string, fn: Function) { events.set(name, fn); },
    registerCommand(name: string, spec: { handler: Function }) {
      assert.equal(name, 'fast');
      command = spec.handler;
    },
  } as any);
  return {
    ctx, statuses, messages,
    run: (args = '') => command(args, ctx),
    request: (body: unknown = payload) => events.get('before_provider_request')!({ payload: body }, ctx),
    switchTo(next: typeof model) {
      ctx.model = next;
      events.get('model_select')!({ model: next }, ctx);
    },
    start: () => events.get('session_start')!({}, ctx),
  };
}

test('/fast toggles priority only, without modifying the original request or effort', async () => {
  const { run, request, statuses, messages } = setup();
  assert.equal(request(), undefined);
  await run();
  assert.equal(statuses.get('codex-fast'), 'fast');
  await run('status');
  assert.match(messages.at(-1)!, /increased usage/);
  await run('on');
  await run('invalid');
  assert.match(messages.at(-1)!, /Usage:/);
  assert.deepEqual(request(), { ...payload, service_tier: 'priority' });
  assert.ok(!('service_tier' in payload));
  assert.equal(request({ model: 'other' }), undefined);
  await run();
  assert.equal(request(), undefined);
  assert.equal(statuses.size, 0);
  await run('on');
  await run('off');
  assert.equal(request(), undefined);
});

test('priority is scoped to the selected Codex model and current session', async () => {
  const { ctx, run, request, switchTo, start, statuses, messages } = setup();
  for (const other of [{ ...model, provider: 'devin' }, { ...model, id: 'other' }]) {
    await run('on');
    assert.equal(request().service_tier, 'priority');
    ctx.model = other;
    assert.equal(request(), undefined);
    switchTo(other);
    assert.equal(statuses.size, 0);
    await run('on');
    assert.match(messages.at(-1)!, /openai-codex\/gpt-6\.3-astra/);
    switchTo(model);
    assert.equal(request(), undefined);
  }
  await run('on');
  start();
  assert.equal(request(), undefined);
  assert.equal(statuses.size, 0);
});
