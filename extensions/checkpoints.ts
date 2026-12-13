import { createEditTool, isToolCallEventType, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent';
import { apply, localPath, maxBytes, same, snapshot, type Change } from '../lib/checkpoint-files.ts';

type History = Map<string, Change[]>;
type Pending = Pick<Change, 'path' | 'before'> & { expected?: Buffer; parent: string; overlap: boolean };

// Pi reloads the extension on fork. Only hand off between matching persisted
// sessions in this process, after shutdown and successful replacement.
type Transfer = { source: string; root: string; branch: string[]; history: History };
const key = Symbol.for('pi-setup.checkpoints.forks');
const global = globalThis as typeof globalThis & { [key]?: Map<string, Transfer> };
const forks = global[key] ??= new Map<string, Transfer>();

function branch(ctx: ExtensionContext, leaf = ctx.sessionManager.getLeafId()) {
  return leaf ? ctx.sessionManager.getBranch(leaf).map(entry => entry.id) : [];
}

// Undo back to the common ancestor, then replay forward. Never bridge a
// discontinuity (e.g. a shell or editor changed a file between two calls).
function plan(history: History, from: string[], to: string[]) {
  let i = 0;
  while (i < from.length && from[i] === to[i]) i++;
  const changes = new Map<string, Change>();
  function add(change: Change) {
    const previous = changes.get(change.path);
    if (previous && !same(previous.after, change.before)) throw new Error('Untracked changes to ' + change.path);
    changes.set(change.path, previous ? { ...previous, after: change.after } : change);
  }
  for (const id of from.slice(i).reverse()) {
    for (const { path, before, after } of (history.get(id) ?? []).slice().reverse()) {
      add({ path, before: after, after: before });
    }
  }
  for (const id of to.slice(i)) for (const change of history.get(id) ?? []) add(change);
  return [...changes.values()].filter(c => !same(c.before, c.after));
}

export default function checkpoints(pi: ExtensionAPI) {
  let history: History | undefined;
  const pending = new Map<string, Pending>();
  const completed = new Map<string, Change[]>();
  const parents = new Map<string, string>();
  let restoring = false;
  let bytes = 0, count = 0;

  function clearTurn() {
    parents.clear();
    pending.clear();
    completed.clear();
  }

  pi.registerCommand('checkpoints', {
    description: 'In-memory edit/write checkpoints for /tree and /fork: on | off (forget) | status',
    async handler(args, ctx) {
      if (!ctx.hasUI) return;
      if (args.trim() === 'off') {
        history = undefined;
        clearTurn();
        bytes = count = 0;
      } else if (args.trim() === 'on') {
        if (process.platform !== 'linux' || ctx.cwd === '/') {
          ctx.ui.notify('Checkpoints require a Linux workspace below /.', 'warning');
          return;
        }
        history ??= new Map();
      }
      ctx.ui.notify(history ? 'Checkpoints on (memory only, edit/write, ' + history.size + ' results). /checkpoints off to forget.'
        : 'Checkpoints off. /checkpoints on to track future edit/write calls.', 'info');
    },
  });

  pi.on('tool_call', async (event, ctx) => {
    if (!history) return;
    const id = event.toolCallId;
    if (event.parentToolCallId) parents.set(id, parents.get(event.parentToolCallId) ?? event.parentToolCallId);
    if (!isToolCallEventType('write', event) && !isToolCallEventType('edit', event)) return;
    try {
      const path = localPath(ctx.cwd, event.input.path);
      // Reserve worst-case space while parallel previews are outstanding.
      let reserved = bytes;
      let overlap = false;
      for (const other of pending.values()) {
        reserved += (other.before?.data.length ?? 0) + (other.expected?.length ?? maxBytes);
        if (other.path === path) other.overlap = overlap = true;
      }
      if (overlap || count + pending.size >= 512 || reserved + 2 * maxBytes > 32 * maxBytes) throw new Error();
      const before = snapshot(ctx.cwd, path);
      const call: Pending = { path, before, parent: parents.get(id) ?? id, overlap };
      pending.set(id, call);
      if (isToolCallEventType('write', event)) {
        if (Buffer.byteLength(event.input.content) > maxBytes) throw new Error();
        call.expected = Buffer.from(event.input.content);
      } else {
        if (!before) throw new Error();
        // Compute the exact postimage (including BOM, CRLF and fuzzy edits)
        // with Pi's own algorithm against memory, never a second disk write.
        const preview = createEditTool(ctx.cwd, { operations: {
          access: async () => {}, readFile: async () => before.data,
          writeFile: async (_, content) => {
            if (Buffer.byteLength(content) > maxBytes) throw new Error();
            call.expected = Buffer.from(content);
          },
        } });
        await preview.execute(id, event.input);
      }
    } catch {
      pending.delete(id);
      ctx.ui.notify('Checkpoint skipped (unsafe, unsupported, overlapping or over limit).', 'warning');
    }
  });

  pi.on('tool_result', (event, ctx) => {
    const call = pending.get(event.toolCallId);
    pending.delete(event.toolCallId);
    if (!history || !call || call.overlap || event.isError) return;
    const { path, before, parent, expected } = call;
    try {
      const after = snapshot(ctx.cwd, path);
      if (!after || !expected?.equals(after.data) || (before && before.mode !== after.mode)) throw new Error();
      if (same(before, after)) return;
      const changes = completed.get(parent) ?? [];
      changes.push({ path, before, after });
      completed.set(parent, changes);
      bytes += (before?.data.length ?? 0) + after.data.length;
      count++;
    } catch {
      ctx.ui.notify('Checkpoint skipped: unexpected file state for ' + path, 'warning');
    }
  });

  pi.on('tool_execution_end', event => {
    pending.delete(event.toolCallId); // blocked/aborted calls can lack tool_result
    parents.delete(event.toolCallId);
  });

  // An interrupted turn may never acquire persisted tool-result IDs.
  pi.on('turn_start', clearTurn);
  pi.on('turn_end', (event, ctx) => {
    if (!history) return;
    for (const id of event.toolResultEntryIds) {
      const entry = ctx.sessionManager.getEntry(id);
      if (entry?.type !== 'message' || entry.message.role !== 'toolResult') continue;
      const changes = completed.get(entry.message.toolCallId);
      if (changes) history.set(id, changes);
    }
    clearTurn();
  });

  async function restore(ctx: ExtensionContext, from: string[]) {
    if (!history || restoring || !ctx.hasUI || !ctx.isIdle()) return;
    restoring = true;
    const active = history, leaf = ctx.sessionManager.getLeafId();
    let applied = 0;
    try {
      const changes = plan(history, from, branch(ctx));
      if (!changes.length) return;
      function validate() {
        for (const { path, before } of changes) {
          if (!same(snapshot(ctx.cwd, path), before)) throw new Error('External change: ' + path);
        }
      }
      validate();
      const list = changes.map(c => (!c.after ? 'Delete ' : !c.before ? 'Create ' : 'Replace ') + c.path);
      const confirmed = await ctx.ui.confirm('Restore checkpoint files?',
        list.join('\n') + '\nOnly Pi edits/writes are tracked. Decline to keep current files.');
      if (confirmed !== true) return;
      if (history !== active || !ctx.isIdle() || ctx.sessionManager.getLeafId() !== leaf) return;
      validate();
      for (const change of changes) {
        apply(ctx.cwd, change);
        applied++;
      }
      ctx.ui.notify('Restored ' + applied + ' file(s).', 'info');
    } catch (error) {
      ctx.ui.notify('Checkpoint restore stopped (' + applied + ' applied): ' + String(error), 'warning');
    } finally {
      restoring = false;
    }
  }

  pi.on('session_tree', async (event, ctx) => {
    if (history) await restore(ctx, branch(ctx, event.oldLeafId));
  });

  pi.on('session_shutdown', (event, ctx) => {
    if (!history) return;
    const source = ctx.sessionManager.getSessionFile();
    if (event.reason === 'fork' && source && event.targetSessionFile && !restoring) {
      const target = event.targetSessionFile;
      forks.set(target, { source, root: ctx.cwd, branch: branch(ctx), history });
      setTimeout(() => forks.delete(target), 60_000).unref();
    }
    history = undefined;
    clearTurn();
  });

  pi.on('session_start', async (event, ctx) => {
    if (event.reason !== 'fork') return;
    const file = ctx.sessionManager.getSessionFile();
    if (!file) return;
    const transfer = forks.get(file);
    forks.delete(file);
    if (!transfer || transfer.source !== event.previousSessionFile || transfer.root !== ctx.cwd) return;
    history = transfer.history;
    await restore(ctx, transfer.branch);
    if (history !== transfer.history) return;
    for (const [id, changes] of history) {
      if (!ctx.sessionManager.getEntry(id)) history.delete(id);
      else for (const c of changes) {
        count++;
        bytes += (c.before?.data.length ?? 0) + (c.after?.data.length ?? 0);
      }
    }
  });
}
