import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import devin from '../packages/tools/devin.ts';

function fixture() {
  const hooks = new Map<string, () => void>();
  let execute!: Function;
  const prev = process.env.PI_DEVIN_QUOTA;
  try {
    process.env.PI_DEVIN_QUOTA = '1';
    devin({
      registerTool(tool: any) { execute = tool.execute; },
      on(k: string, hook: () => void) { hooks.set(k, hook); },
    } as any);
  } finally {
    if (prev === undefined) delete process.env.PI_DEVIN_QUOTA;
    else process.env.PI_DEVIN_QUOTA = prev;
  }

  let lookups = 0;
  const ctx = {
    hasUI: true, mode: 'tui',
    ui: {
      async select(_title: string, items: string[], opts: any) {
        assert.equal(opts.blockedKind, 'permission');
        assert.deepEqual(items, ['Cancel', 'Share once']);
        return items[1];
      },
    },
    modelRegistry: {
      async getApiKeyForProvider(name: string) {
        assert.equal(name, 'devin');
        return 'synthetic-secret-' + ++lookups;
      },
    },
  };
  const run = async (signal?: AbortSignal) => {
    const response = await execute('1', {}, signal, undefined, ctx);
    assert.doesNotMatch(JSON.stringify(response), /synthetic-secret/);
    return response.structuredContent;
  };
  return { ctx, hooks, run, lookups: () => lookups };
}

test('Devin quota does not access auth in RPC, noninteractive, aborted or unapproved requests', async () => {
  const f = fixture();
  f.ctx.mode = 'rpc';
  assert.equal((await f.run()).status, 'unavailable');
  f.ctx.mode = 'tui';
  f.ctx.hasUI = false;
  assert.equal((await f.run()).status, 'unavailable');
  f.ctx.hasUI = true;
  assert.equal((await f.run(AbortSignal.abort())).status, 'unavailable');
  f.ctx.ui.select = async () => 'Cancel';
  assert.equal((await f.run()).status, 'declined');
  assert.equal(f.lookups(), 0);
});

test('one fresh fixed-origin request per grant, no free-form data in results or errors', async t => {
  const f = fixture();
  const requests: any[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const key = JSON.parse(String(init.body)).metadata.api_key;
    requests.push([url, init.method, init.redirect, key]);
    if (requests.length === 2) return new Response(key, { status: 403 });
    if (requests.length === 3) throw Error(key);
    return Response.json({ userStatus: { planStatus: {
      planInfo: { planName: key, hideWeeklyQuota: true },
      dailyQuotaRemainingPercent: 56.8, weeklyQuotaRemainingPercent: 45,
    } } });
  });
  assert.deepEqual(await f.run(), { status: 'ok', daily: 57, weekly: null });
  for (let i = 0; i < 2; i++) assert.equal((await f.run()).status, 'unavailable');
  assert.deepEqual(requests, [1, 2, 3].map(i => [
    'https://server.codeium.com/exa.seat_management_pb.SeatManagementService/GetUserStatus',
    'POST', 'error', 'synthetic-secret-' + i,
  ]));
});

test('no concurrent grants or late quota delivery after branch change, abort or shutdown', async t => {
  const f = fixture();
  let finish!: () => void;
  t.mock.method(globalThis, 'fetch', async () => {
    await new Promise<void>(done => { finish = done; });
    return Response.json({ userStatus: { planStatus: { dailyQuotaRemainingPercent: 73 } } });
  });
  for (const hook of ['session_tree', 'session_shutdown', 'caller']) {
    const ac = new AbortController();
    const pending = f.run(ac.signal);
    await tick();
    assert.equal((await f.run()).status, 'unavailable');
    if (hook === 'caller') ac.abort();
    else f.hooks.get(hook)!();
    finish();
    assert.deepEqual(await pending, { status: 'unavailable', daily: null, weekly: null });
  }
  assert.equal(f.lookups(), 3);
});
