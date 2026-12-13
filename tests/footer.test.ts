import assert from 'node:assert/strict';
import { test } from 'node:test';
import { visibleWidth } from '@earendil-works/pi-tui';
import { pathLabel, registerFooter } from '../lib/footer.ts';

test('one footer follows provider switches, branch costs and late quota events', () => {
  const handlers = new Map<string, Function>();
  const on = (key: string, fn: Function) => handlers.set(key, fn);
  const emit = (key: string, value?: unknown) => handlers.get(key)!(value);
  let installs = 0;
  let render!: (width: number) => string[];
  let leaf = 'a';
  const model = { provider: 'devin', id: 'astra', reasoning: true };
  const message = (provider: string, total: number) => ({
    type: 'message', message: { role: 'assistant', provider, usage: { cost: { total } } },
  });
  const footer = registerFooter({ on, events: { on }, getThinkingLevel: () => 'high' } as any);
  emit('devin:quota', { weeklyRemainingPercent: 75 });
  handlers.get('session_start')!({}, {
    hasUI: true, model, cwd: '/work/long-directory-name',
    getContextUsage: () => ({ tokens: 59850, percent: 5.7, contextWindow: 1050000 }),
    sessionManager: {
      getLeafId: () => leaf,
      getBranch: () => leaf === 'a' ? [message('devin', 10), message('morph', 1.24), message('anthropic', 3.82)] : [],
    },
    ui: { setFooter(factory: Function) {
      installs++;
      assert.deepEqual(factory({ requestRender() {} }, { fg: (_: string, text: string) => text }).render(100), []);
      render = width => [footer(width,s=>s)];
    } },
  });
  assert.match(render(100)[0], /astra  high  59,850  wk ━━━━━━── 75% ───$/);
  assert.doesNotMatch(render(100)[0], /long-directory-name/);
  assert.equal(pathLabel('/work/long-directory-name', 100), '/work/long-directory-name');
  assert.equal(pathLabel('/work/long-directory-name', 30), '…tory-name');
  for (const [provider, id, meter] of [['morph', 'ergo', '$1.24'], ['anthropic', 'opus', '$3.82'], ['devin', 'astra', '$42.00 left']]) {
    Object.assign(model, { provider, id });
    emit('model_select');
    emit('devin:quota', { weeklyRemainingPercent: 0, overageBalanceUsd: 42 });
    assert.ok(render(100)[0].endsWith(`${id}  high  59,850  ${meter} ───`));
    for (let width = 1; width <= 150; width++) {
      const lines = render(width);
      assert.equal(lines.length, 1);
      assert.ok(visibleWidth(lines[0]) <= width);
    }
  }
  leaf = 'b';
  model.provider = 'morph';
  assert.doesNotMatch(render(100)[0], /\$|wk /);
  assert.equal(installs, 1);
});
