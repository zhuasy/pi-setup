import { randomUUID } from 'node:crypto';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import { Type, type Static } from 'typebox';
import { Value } from 'typebox/value';

export const foldKey = 'working-context-fold-v1';
export const link = Type.Object({ fold: Type.String(), summary: Type.String() });
const record = Type.Object({
  ...link.properties,
  anchor: Type.String(),
  sources: Type.Array(Type.String()),
});
type Fold = Static<typeof record>;
type Line = { id: string; role: string; content: string; calls?: unknown };

// The catalog is derived on demand from the frozen branch, NOT the active
// projection (which stops at compaction), and never from sibling branches.
export function catalog(branch: SessionEntry[]) {
  const folds = new Map<string, Fold>();
  const messages = new Map<string, Extract<SessionEntry, { type: 'message' }>['message']>();
  for (const entry of branch) {
    if (entry.type === 'message') messages.set(entry.id, entry.message);
    if (entry.type === 'custom' && entry.customType === foldKey && Value.Check(record, entry.data)) {
      folds.set(entry.data.fold, entry.data);
    }
  }
  return { folds, messages };
}

function label({ fold, summary }: Fold) {
  return '[fold ' + fold + '] ' + summary;
}

export function collapse<T extends Line>(
  items: T[], segments: Map<string, number>, folds: Map<string, Fold>,
  { from, to, summary }: { from: string; to: string; summary: string },
) {
  const start = items.findIndex(m => m.id === from);
  const end = items.findIndex(m => m.id === to);
  if (start < 0 || end <= start || !summary.trim()) throw Error('Expected a nonempty summary and a forward range of at least two active messages');
  const anchor = items[end];
  if (anchor.role !== 'assistant' || anchor.calls) throw Error('End a fold at an assistant reply without tool calls');
  if (end >= items.findLastIndex(m => m.role === 'user')) throw Error('Fold only exchanges before the latest user request');
  if (segments.get(from) !== segments.get(to)) throw Error('Cannot fold across runtime messages');

  // Preserve children by ID. A user quoting a marker is not a child fold.
  const sources = items.slice(start, end + 1).map(m => {
    const child = folds.get(/^\[fold ([^\]]+)\]/.exec(m.content)?.[1] ?? '');
    return child?.anchor === m.id && label(child) === m.content ? child.fold : m.id;
  });
  const data = { fold: 'f_' + randomUUID().slice(0, 12), summary: summary.trim(), anchor: to, sources };
  const next = [...items.slice(0, start), { ...anchor, content: label(data) }, ...items.slice(end + 1)];
  return { next, data };
}

export function zoom<T>(
  { folds, messages }: ReturnType<typeof catalog>,
  expose: (id: string, message: Extract<SessionEntry, { type: 'message' }>['message']) => T,
  id?: string,
) {
  const ref = ({ fold, summary }: Fold) => ({ fold, summary });
  if (id === undefined) return [...folds.values()].map(ref);
  const parent = folds.get(id);
  if (!parent) throw Error('Unknown fold on this branch');
  return parent.sources.map(source => {
    const child = folds.get(source);
    if (child) return ref(child);
    const message = messages.get(source);
    if (!message) throw Error('Fold source unavailable');
    return expose(source, message);
  });
}
