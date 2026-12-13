import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { test, type TestContext } from 'node:test';
import { initTheme } from '@earendil-works/pi-coding-agent';
import { getKeybindings } from '@earendil-works/pi-tui';
import modelPick from '../extensions/model-pick.ts';

function setup(t: TestContext) {
  const base = join(homedir(), 'Temp');
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(join(base, 'model-pick-'));
  const original = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = dir;
  t.after(() => {
    if (original === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = original;
    rmSync(dir, { recursive: true, force: true });
  });
  initTheme('dark', false);
  const file = join(dir, 'model-pick.json');
  const models = Array.from({ length: 11 }, (_, i) => ({
    provider: 'p', id: 'm' + i, name: 'Model ' + i, reasoning: true,
  }));
  models.push({ provider: 'q', id: 'm0', name: 'Bright Star', reasoning: true });
  const handlers: Record<string, Function> = {};
  const notices: string[] = [];
  const keys: string[] = [];
  let screen = '';
  const ctx = {
    hasUI: true, model: models[0], modelRegistry: { getAvailable: () => models },
    ui: {
      notify: (message: string) => { notices.push(message); },
      custom(factory: Function) {
        let selected: string | undefined;
        const ui = factory({ requestRender() {} }, { fg: (_: string, s: string) => s }, getKeybindings(),
          (id: string) => { selected = id; });
        for (const data of keys.splice(0)) {
          screen = ui.render(100).join('\n');
          ui.handleInput(data);
        }
        return Promise.resolve(selected);
      },
    },
  };
  const emit = (event: string, data: object) => handlers[event](data, ctx);
  const pi = {
    on: (event: string, handler: Function) => { handlers[event] = handler; },
    registerCommand: (name: string, { handler }: any) => { handlers[name] = handler; },
    registerShortcut: (name: string, { handler }: any) => { handlers[name] = handler; },
    level: 'high', getThinkingLevel: () => pi.level,
    setThinkingLevel(level: string) {
      pi.level = level;
      emit('thinking_level_select', { level });
    },
    async setModel(model: typeof ctx.model) {
      ctx.model = model;
      pi.setThinkingLevel('low'); // Pi applies defaults before model_select
      emit('model_select', { model });
      return true;
    },
  };
  function load() { modelPick(pi as any); emit('session_start', {}); }
  load();
  return { ctx, pi, file, models, notices, load, handlers, keys, state: () => JSON.parse(readFileSync(file, 'utf8')),
    fav: () => handlers.fav('', ctx), async pick(query: string, ...input: string[]) {
      keys.push(...input);
      await handlers.pick(query, ctx);
      return screen;
    } };
}

test('favorite, eight distinct recent, then remaining available models; cancel is inert', async t => {
  const h = setup(t);
  await h.fav();
  for (const model of h.models.slice(1, 11)) await h.pi.setModel(model);
  await h.pi.setModel(h.models[4]);
  h.load();
  const before = h.state();
  assert.equal(before.recent.length, 8);
  const screen = await h.pick('', '\x1b');
  assert.deepEqual(screen.match(/[pq]\/m\d+/g), [0,4,10,9,8,7,6,5,3,1,2].map(i => 'p/m' + i).concat('q/m0'));
  assert.deepEqual(h.state(), before);
  await h.pi.setModel(h.models[0]);
  await h.fav();
  assert.deepEqual(h.state().favorites, []);
});

test('live name search, provider-qualified effort recall, shortcut and navigation', async t => {
  const h = setup(t);
  await h.pick('', ...'star', '\r');
  assert.equal(h.ctx.model.provider, 'q');
  h.pi.setThinkingLevel('max');
  await h.pick('p/m0', '\r');
  assert.equal(h.pi.level, 'high');
  h.load();
  h.keys.push('\x1b[B', '\r');
  await h.handlers['ctrl+shift+m'](h.ctx);
  assert.equal(h.ctx.model.provider, 'q');
  assert.equal(h.pi.level, 'max');
  assert.deepEqual(h.state().effort, { 'p/m0': 'high', 'q/m0': 'max' });
});

test('bad state, no results, failed auth and empty registry do not cause a switch', async t => {
  const h = setup(t);
  writeFileSync(h.file, '{bad');
  h.pi.setModel = async () => false;
  await h.pick('zzzz', '\r', '\x1b');
  assert.equal(h.notices.length, 0);
  await h.pick('star', '\r');
  assert.match(h.notices.pop()!, /unavailable/);
  assert.equal(readFileSync(h.file, 'utf8'), '{bad');
  h.models.length = 0;
  await h.pick('');
  assert.match(h.notices.pop()!, /No available/);
});

test('native switches keep explicit effort; only picking restores it', async t => {
  const h = setup(t);
  h.pi.setThinkingLevel('xhigh');
  await h.pi.setModel(h.models[1]);
  await h.pi.setModel(h.models[0]);
  assert.equal(h.pi.level, 'low');
  await h.pick('star', '\r');
  await h.pick('p/m0', '\r');
  assert.equal(h.pi.level, 'xhigh');
});

test('does not claim a configured keybinding', t => {
  const h = setup(t);
  const kb = getKeybindings();
  const saved = kb.getUserBindings();
  t.after(() => kb.setUserBindings(saved));
  kb.setUserBindings({ 'tui.input.submit': 'ctrl+shift+m' });
  delete h.handlers['ctrl+shift+m'];
  h.load();
  assert.equal(h.handlers['ctrl+shift+m'], undefined);
});
