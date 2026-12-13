import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getAgentDir, getSelectListTheme, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import { fuzzyFilter, getKeybindings, Input, SelectList, truncateToWidth } from '@earendil-works/pi-tui';

type Model = NonNullable<ExtensionContext['model']>;
type Effort = ReturnType<ExtensionAPI['getThinkingLevel']>;
type State = { favorites: string[]; recent: string[]; effort: Record<string, Effort> };
const levels: Effort[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const key = (model: Model) => model.provider + '/' + model.id;
const limit = 8;

function readState(file: string): State {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    const ids = (values: unknown) => Array.isArray(values)
      ? [...new Set(values.filter((v): v is string => typeof v === 'string'))] : [];
    return {
      favorites: ids(data.favorites), recent: ids(data.recent).slice(0, limit),
      effort: Object.fromEntries(Object.entries(data.effort ?? {}).filter((entry): entry is [string, Effort] => levels.includes(entry[1] as Effort))),
    };
  } catch {
    return { favorites: [], recent: [], effort: {} };
  }
}

function choose(ctx: ExtensionContext, models: Map<string, Model>, state: State, initial: string) {
  const favorites = new Set(state.favorites);
  const recent = new Set(state.recent);
  const current = ctx.model && key(ctx.model);
  const ordered = [...new Set([...favorites, ...recent, ...Array.from(models.keys()).sort()])]
    .filter(id => models.has(id));
  return ctx.ui.custom<string | undefined>((tui, theme, kb, done) => {
    const input = new Input({ prompt: 'Pick model: ' });
    input.setValue(initial);
    function results() {
      const matches = fuzzyFilter(ordered, input.getValue(), id => id + ' ' + models.get(id)!.name);
      // Keep the groups while letting Pi rank search results within each group.
      const rank = (id: string) => favorites.has(id) ? 0 : recent.has(id) ? 1 : 2;
      if (input.getValue().trim()) matches.sort((a, b) => rank(a) - rank(b));
      const list = new SelectList(matches.map(value => {
        const group = favorites.has(value) ? '★' : recent.has(value) ? '↻' : ' ';
        const effort = state.effort[value];
        return { value, label: group + (value === current ? ' ✓ ' : '   ') + value + (effort ? ' · ' + effort : '') };
      }), 12, getSelectListTheme());
      list.onSelect = item => done(item.value);
      list.onCancel = () => done(undefined);
      return list;
    }
    let list = results();
    return {
      capturesViewportInput: true,
      get focused() { return input.focused; },
      set focused(value: boolean) { input.focused = value; },
      invalidate() { input.invalidate(); list.invalidate(); },
      render(width: number) {
        const hint = '★ favorite  ↻ recent  ✓ current   ↑↓ move · Enter select · Esc cancel';
        return [...input.render(width), ...list.render(width), theme.fg('dim', truncateToWidth(hint, width))];
      },
      handleInput(data: string) {
        const actions = ['tui.select.up', 'tui.select.down', 'tui.select.pageUp', 'tui.select.pageDown',
          'tui.select.confirm', 'tui.select.cancel'] as const;
        if (actions.some(action => kb.matches(data, action))) list.handleInput(data);
        else {
          const before = input.getValue();
          input.handleInput(data);
          if (input.getValue() !== before) list = results();
        }
        tui.requestRender();
      },
    };
  });
}

export default function modelPick(pi: ExtensionAPI) {
  const dir = getAgentDir();
  const file = join(dir, 'model-pick.json');
  let active: string | undefined;
  let switching = false;

  function update(ctx: ExtensionContext, change: (state: State) => void) {
    const state = readState(file);
    change(state);
    const tmp = file + '.' + process.pid + '.tmp';
    try {
      mkdirSync(dir, { recursive: true });
      writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600 });
      renameSync(tmp, file);
      return true;
    } catch {
      ctx.ui.notify('Could not save ' + file, 'warning');
      return false;
    } finally {
      try { rmSync(tmp, { force: true }); } catch { /* best effort */ }
    }
  }

  function touch(state: State, id: string) {
    if (!state.favorites.includes(id)) {
      state.recent = [id, ...state.recent.filter(other => other !== id)].slice(0, limit);
    }
  }

  pi.on('session_start', (_, ctx) => { active = ctx.model && key(ctx.model); });
  pi.on('model_select', ({ model }, ctx) => {
    active = key(model);
    if (ctx.hasUI && !switching) update(ctx, state => touch(state, key(model)));
  });
  pi.on('thinking_level_select', ({ level }, ctx) => {
    // Pi applies the new model's default before model_select. Don't learn that as a user change.
    const id = ctx.model && key(ctx.model);
    if (ctx.hasUI && !switching && id && active === id && level === pi.getThinkingLevel()) update(ctx, state => { state.effort[id] = level; });
  });

  pi.registerCommand('fav', {
    description: 'Toggle favorite for the current model',
    handler: async (_, ctx) => {
      if (!ctx.model) return ctx.ui.notify('No current model', 'warning');
      const id = key(ctx.model);
      let added = false;
      const saved = update(ctx, state => {
        added = !state.favorites.includes(id);
        if (added) {
          state.favorites.push(id);
          state.recent = state.recent.filter(other => other !== id);
        } else state.favorites = state.favorites.filter(other => other !== id);
      });
      if (saved) ctx.ui.notify((added ? 'Favorited ' : 'Unfavorited ') + id, 'info');
    },
  });

  async function pick(ctx: ExtensionContext, query = '') {
    if (!ctx.hasUI) return ctx.ui.notify('/pick requires interactive mode', 'warning');
    const models = new Map(ctx.modelRegistry.getAvailable().map(model => [key(model), model]));
    if (!models.size) return ctx.ui.notify('No available models. Try /login.', 'warning');
    const state = readState(file);
    const id = await choose(ctx, models, state, query);
    if (!id) return;
    const model = models.get(id)!;
    const previous = ctx.model && key(ctx.model);
    const effort = pi.getThinkingLevel();
    try {
      switching = true;
      if (previous !== id && !await pi.setModel(model)) {
        return ctx.ui.notify('Model unavailable: ' + id, 'error');
      }
      if (model.reasoning && state.effort[id]) pi.setThinkingLevel(state.effort[id]);
      update(ctx, latest => {
        if (previous && previous !== id) {
          // Explicit edits are saved by thinking_level_select. A restored session
          // or native model switch may instead have supplied a temporary default.
          latest.effort[previous] ??= effort;
          touch(latest, previous);
        }
        latest.effort[id] = pi.getThinkingLevel();
        touch(latest, id);
      });
      ctx.ui.notify('Selected ' + id + ' · ' + pi.getThinkingLevel(), 'info');
    } catch (error) {
      ctx.ui.notify('Could not select ' + id + ': ' + error, 'error');
    } finally {
      switching = false;
    }
  }
  pi.registerCommand('pick', { description: 'Search available models', handler: (args, ctx) => pick(ctx, args.trim()) });
  const shortcut = 'ctrl+shift+m';
  if (!Object.values(getKeybindings().getResolvedBindings()).flat().includes(shortcut)) {
    pi.registerShortcut(shortcut, { description: 'Pick model', handler: ctx => pick(ctx) });
  }
}
