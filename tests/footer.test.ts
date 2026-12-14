import assert from 'node:assert/strict';
import { test } from 'node:test';
import { visibleWidth } from '@earendil-works/pi-tui';
import { pathLabel, registerFooter } from '../packages/src/ui/footer.ts';

test('path left, model and context right, independent of provider and quota', () => {
  const handlers = new Map<string, Function>();
  const on = (key: string, fn: Function) => handlers.set(key, fn);
  const model = { provider: 'devin', id: 'astra', reasoning: true };
  const statuses = new Map<string, string>();
  let percent: number | null = 12.5;
  const footer = registerFooter({ on, getThinkingLevel: () => 'high' } as any);
  handlers.get('session_start')!({}, {
    hasUI: true, cwd: '/work/repo', model, getContextUsage: () => ({ percent }),
    ui: { setFooter(factory: Function) {
      assert.deepEqual(factory({ requestRender() {} }, { fg: (_: string, text: string) => text },
        { getExtensionStatuses: () => statuses }).render(100), []);
    } },
  });
  const render = (width:number) => footer(width,s=>s);
  assert.equal(pathLabel('/work/long-directory-name', 100), '/work/long-directory-name');
  assert.equal(pathLabel('/work/long-directory-name', 30), '…tory-name');
  for (const [provider, id] of [['devin','astra'],['morph','ergo'],['anthropic','opus']]) {
    Object.assign(model, { provider, id });
    handlers.get('model_select')!();
    assert.ok(render(100).startsWith('─── /work/repo '));
    assert.ok(render(100).endsWith(' '+id+'  high  12.5% ───'));
    for (let width=1; width<=150; width++) assert.equal(visibleWidth(render(width)),width);
  }
  statuses.set('codex-fast', 'fast');
  Object.assign(model, { provider: 'openai-codex', id: 'gpt-6.3-astra' });
  assert.ok(render(100).endsWith(' gpt-6.3-astra fast  high  12.5% ───'));
  for (let width=1; width<=150; width++) assert.equal(visibleWidth(render(width)),width);
  statuses.clear();
  assert.ok(!render(100).includes('fast'));
  percent=100;
  assert.ok(render(100).endsWith(' 100.0% ───'));
  percent=null;
  assert.ok(render(100).endsWith(' ? ───'));
});
