import { isDeepStrictEqual as equal } from 'node:util';
import type { SessionBoundaryDraft, SessionEntry } from '@earendil-works/pi-coding-agent';
import { Type, type Static } from 'typebox';
import { expose, id, item, type Message } from './messages.ts';

export const orderKey = 'working-context-order-v1';
const editKey = 'working-context-sources-v1';
const budget = 65_536;

export const historyQuery = Type.Object({
  before: Type.Optional(id),
  limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 500 })),
  id: Type.Optional(id),
  offset: Type.Optional(Type.Integer({ minimum: 0 })),
}, { additionalProperties: false });
const source = Type.Object({
  ...Type.Omit(item, ['images']).properties,
  ordinal: Type.Integer(),
  imageCount: Type.Integer(),
  ownerId: Type.Optional(id),
  offset: Type.Integer(),
  nextOffset: Type.Union([Type.Integer(), Type.Null()]),
}, { additionalProperties: false });
export const historyPage = Type.Object({
  items: Type.Array(source),
  nextBefore: Type.Union([id, Type.Null()]),
});
type Source = Static<typeof source>;
type Row = { id: string; message: Message; ownerId?: string };

// A null replacement is also how Pi suppresses failed attempts. A non-null
// replacement could be a redaction. Only claim our own successful edit batch,
// including content-only saves, never a neighboring extension's edits.
export function editMarker(drafts: SessionBoundaryDraft[]) {
  const targets = drafts.flatMap(d => d.type === 'context_edit' ? [d.targetId] : []);
  if (targets.length) drafts.push({ type: 'custom', customType: editKey, data: targets });
}

function exclusions(branch: SessionEntry[]) {
  const hidden = new Set<string>();
  const batch: string[] = [];
  for (const e of branch) {
    if (e.type === 'context_edit') {
      batch.push(e.targetId);
      continue;
    }
    if (e.type === 'custom' && e.customType === orderKey) continue;
    if (!batch.length) continue;
    if (e.type !== 'custom' || e.customType !== editKey || !equal(e.data, batch)) {
      for (const target of batch) hidden.add(target);
    }
    batch.length = 0;
  }
  for (const target of batch) hidden.add(target);
  return hidden;
}

function restricted(value: object) {
  return ('redacted' in value && value.redacted === true) || ('restricted' in value && value.restricted === true);
}

// Index references, not a copy of the transcript. Resolve a result against its
// actual preceding call group, before paging. A retry can reuse a call ID.
function indexSources(branch: SessionEntry[]) {
  const hidden = exclusions(branch);
  const rows: Row[] = [];
  const positions = new Map<string, number>();
  let owner: Row | undefined;
  for (const entry of branch) {
    if (entry.type !== 'message') continue;
    const { id, message } = entry;
    if (message.role !== 'toolResult') owner = undefined;
    if (message.role !== 'user' && message.role !== 'assistant' && message.role !== 'toolResult') continue;
    if (hidden.has(id) || restricted(entry) || restricted(message) || message.content == null) continue;
    if (Array.isArray(message.content) && message.content.some(p => p.type !== 'thinking' && restricted(p))) continue;
    const row: Row = { id, message };
    if (message.role === 'assistant') owner = row;
    if (message.role === 'toolResult' && owner?.message.role === 'assistant' &&
        owner.message.content.some(p => p.type === 'toolCall' && p.id === message.toolCallId && p.name === message.toolName)) {
      row.ownerId = owner.id;
    }
    positions.set(id, rows.length);
    rows.push(row);
  }
  return { rows, positions };
}

function splitsPair(text: string, at: number) {
  return at > 0 && at < text.length && text.codePointAt(at - 1)! > 0xffff;
}

function slice(row: Row, index: number, offset = 0): Source {
  const { content, images, ...fields } = expose(row.id, row.message);
  if (offset > content.length || splitsPair(content, offset)) throw Error('Invalid history offset');
  let end = Math.min(offset + budget, content.length);
  if (splitsPair(content, end)) end--;
  return {
    ...fields, ordinal: index + 1, imageCount: images?.length ?? 0,
    ...(row.ownerId ? { ownerId: row.ownerId } : {}),
    content: content.slice(offset, end), offset, nextOffset: end < content.length ? end : null,
  };
}

export function readSources(branch: SessionEntry[]) {
  const { rows, positions } = indexSources(branch);
  function position(key: string) {
    const index = positions.get(key);
    if (index === undefined) throw Error('Source unavailable');
    return index;
  }
  return ({ before, limit, id, offset }: Static<typeof historyQuery> = {}): Static<typeof historyPage> => {
    if (id !== undefined) {
      if (before !== undefined || limit !== undefined) throw Error('Use id with offset only');
      const i = position(id);
      return { items: [slice(rows[i], i, offset)], nextBefore: null };
    }
    if (offset !== undefined) throw Error('An offset requires id');
    let start = before === undefined ? rows.length : position(before);
    const items: Source[] = [];
    let remaining = budget;
    while (start > 0 && items.length < (limit ?? 100)) {
      const next = slice(rows[start - 1], start - 1);
      if (items.length && (next.nextOffset !== null || next.content.length > remaining)) break;
      items.push(next);
      remaining -= next.content.length;
      start--;
      if (!remaining || next.nextOffset !== null) break;
    }
    return { items: items.reverse(), nextBefore: start > 0 ? rows[start].id : null };
  };
}
