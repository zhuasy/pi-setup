import { isDeepStrictEqual as equal } from 'node:util';
import type {
  ContextEvent, ExtensionAPI, SessionBoundaryDraft, SessionProjection,
} from '@earendil-works/pi-coding-agent';
import { Type, type Static } from 'typebox';

const orderKey = 'working-context-order-v1';
const id = Type.String({ minLength: 1 });
const item = Type.Object({
  id,
  role: Type.Union([Type.Literal('user'), Type.Literal('assistant'), Type.Literal('toolResult')]),
  content: Type.String(),
  images: Type.Optional(Type.Array(Type.Object({
    mimeType: Type.String(),
    data: Type.String({ minLength: 1 }),
  }))),
  calls: Type.Optional(Type.Array(Type.Object({ id, name: Type.String() }))),
  callId: Type.Optional(id),
  tool: Type.Optional(Type.String()),
}, { additionalProperties: false });
const history = Type.Object({ revision: id, items: Type.Array(item) }, { additionalProperties: false });
type Item = Static<typeof item>;
type Message = Extract<SessionProjection['messages'][number], { role: Item['role'] }>;

// Project only public text, images and tool links. Provider signatures, reasoning,
// execution details and tool arguments do not travel through the script.
function expose(id: string, message: Message): Item {
  const parts = typeof message.content === 'string' ? [{ type: 'text' as const, text: message.content }] : message.content;
  const content = parts.filter((p) => p.type === 'text').map((p) => p.text).join('\n');
  const result: Item = { id, role: message.role, content };
  const images = parts.filter((p) => p.type === 'image').map(({ mimeType, data }) => ({ mimeType, data }));
  if (images.length) result.images = images;
  if (message.role === 'assistant') {
    const calls = message.content.filter((p) => p.type === 'toolCall').map(({ id, name }) => ({ id, name }));
    if (calls.length) result.calls = calls;
  }
  if (message.role === 'toolResult') {
    result.callId = message.toolCallId;
    result.tool = message.toolName;
  }
  return result;
}

function orderOf(entries: SessionProjection['entries']) {
  const last = entries.findLast(({ sourceEntry: e }) => e.type === 'custom' && e.customType === orderKey);
  const entry = last?.sourceEntry;
  const order = entry?.type === 'custom' ? entry.data : undefined;
  return new Map<string, number>(Array.isArray(order) ? order.map((id, i) => [id, i]) : []);
}

function ordered<T extends { id: string }>(rows: T[], rank: Map<string, number>) {
  // A stable sort leaves newly appended messages after the saved prefix.
  return [...rows].sort((a, b) => (rank.get(a.id) ?? rank.size) - (rank.get(b.id) ?? rank.size));
}

// Native context edits handle content and omissions. Only permutations need a
// request-time overlay. Keep system, compaction and extension messages pinned.
function reorder(messages: ContextEvent['messages'], projection: SessionProjection) {
  const rank = orderOf(projection.entries);
  if (!rank.size) return;
  const slots: { id: string; index: number }[] = [];
  let index = 0;
  for (const { sourceEntry, messages: projected } of projection.entries) {
    for (const msg of projected) {
      if (msg.role === 'system') continue;
      const actual = messages[index];
      if (actual?.role !== msg.role || actual.timestamp !== msg.timestamp) return;
      if (sourceEntry.type === 'message' && rank.has(sourceEntry.id)) slots.push({ id: sourceEntry.id, index });
      index++;
    }
  }
  const output = [...messages];
  ordered(slots, rank).forEach((slot, i) => { output[slots[i].index] = messages[slot.index]; });
  return { messages: output };
}

// Every save that omits messages ends its contiguous edit batch with orderKey,
// even for natural order. Pi's retry/overflow omissions have no such marker.
// Only our own omissions are reversible through load({ original: true }).
function restorableOmissions(entries: SessionProjection['entries']) {
  const owned = new Set<string>();
  const batch: string[] = [];
  for (const { sourceEntry: entry } of entries) {
    if (entry.type === 'context_edit') {
      owned.delete(entry.targetId);
      if (entry.replacement === null) batch.push(entry.targetId);
    } else {
      if (entry.type === 'custom' && entry.customType === orderKey) {
        for (const target of batch) owned.add(target);
      }
      batch.length = 0;
    }
  }
  return owned;
}

type Boundary = { revision: string; entries: SessionProjection['entries'] };

function snapshot({ revision, entries }: Boundary) {
  const restorable = restorableOmissions(entries);
  let segment = 0;
  const rows = entries.flatMap(({ sourceEntry, messages }) => {
    if (sourceEntry.type !== 'message') {
      if (messages.some((m) => m.role !== 'system')) segment++;
      return [];
    }
    const { id, message } = sourceEntry;
    if (!messages.length && !restorable.has(id)) return [];
    if (message.role !== 'assistant' && message.role !== 'user' && message.role !== 'toolResult') return [];
    const original = expose(id, message);
    const visible = messages[0];
    const current = visible?.role === message.role ? expose(id, visible) : undefined;
    return [{ id, message, original, current, segment, results: new Set<string>() }];
  });
  // An interrupted attempt can have partial calls but no (or only some)
  // results. Preserve every actual pair by entry ID, even if a retry reused
  // the provider's call ID. Never require a result Pi didn't record.
  let owner: typeof rows[number] | undefined;
  for (const row of rows) {
    if (row.original.role !== 'toolResult') owner = row;
    else if (owner?.original.calls?.some((call) => call.id === row.original.callId)) owner.results.add(row.id);
  }
  const current = ordered(rows.flatMap((r) => r.current ?? []), orderOf(entries));
  return { rows, current, revision };
}

function validateImages(images: NonNullable<Item['images']>) {
  for (const { mimeType, data } of images) {
    const bytes = Buffer.from(data, 'base64');
    const valid = (mimeType === 'image/png' && bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a')
      || (mimeType === 'image/jpeg' && bytes[0] === 0xff && bytes[1] === 0xd8)
      || (mimeType === 'image/gif' && bytes.toString('ascii', 0, 3) === 'GIF')
      || (mimeType === 'image/webp' && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP');
    if (!valid || bytes.toString('base64') !== data) throw Error('Expected base64 PNG, JPEG, GIF or WebP image');
  }
}

function plan(base: ReturnType<typeof snapshot>, items: Item[]) {
  const byId = new Map(base.rows.map((r) => [r.id, r]));
  const next = new Map(items.map((m) => [m.id, m]));
  if (next.size !== items.length) throw Error('Duplicate message ID');
  const request = base.current.findLast((m) => m.role === 'user');
  if (request && !equal(next.get(request.id), request)) throw Error('Keep the latest user request unchanged');
  const boundary = request ? base.rows.findIndex((m) => m.id === request.id) : -1;
  const tail = new Set(base.rows.slice(boundary + 1).map((m) => m.id));
  let after = !request;
  let segment = 0;
  const waiting = new Set<string>();
  for (const m of items) {
    const row = byId.get(m.id);
    if (!row) throw Error('Unknown message ID: ' + m.id);
    if (row.segment < segment) throw Error('Do not reorder across runtime messages');
    segment = row.segment;
    if (m.id === request?.id) after = true;
    else if (tail.has(m.id) !== after) throw Error('Do not move messages across the latest user request');
    const { role, calls, callId, tool } = row.original;
    if (m.role !== role || !equal(m.calls, calls) || m.callId !== callId || m.tool !== tool)
      throw Error('Roles and tool links are read-only');
    if (m.images?.length && role === 'assistant') throw Error('Assistant messages cannot contain images');
    if (m.images && !equal(m.images, row.original.images) && !equal(m.images, row.current?.images))
      validateImages(m.images);
    if (m.role === 'toolResult') {
      if (!waiting.delete(m.id)) throw Error('Orphaned tool result: ' + m.id);
    } else {
      if (waiting.size) throw Error('Missing tool result');
      for (const id of row.results) waiting.add(id);
    }
  }
  if (waiting.size) throw Error('Missing tool result');

  const drafts: SessionBoundaryDraft[] = [];
  for (const { id, message, original, current } of base.rows) {
    const m = next.get(id);
    if (equal(current, m)) continue;
    if (!m) {
      drafts.push({ type: 'context_edit', targetId: id, replacement: null });
      continue;
    }
    // Exact restoration includes original images, block order and provider metadata.
    const text = m.content ? [{ type: 'text' as const, text: m.content }] : [];
    const content = equal(m, original) ? message.content : message.role === 'assistant'
      ? [...text, ...message.content.filter((p) => p.type === 'toolCall')]
      : [...text, ...(m.images ?? []).map(({ mimeType, data }) => ({ type: 'image' as const, mimeType, data }))];
    if (!content.length && !equal(m, original)) throw Error('Remove empty messages instead of saving blank content');
    drafts.push({ type: 'context_edit', targetId: id, replacement: { content } });
  }
  const ids = items.map((m) => m.id);
  const natural = base.rows.map((m) => m.id).filter((id) => next.has(id));
  if (!equal(ids, base.current.map((m) => m.id))) {
    drafts.push({ type: 'custom', customType: orderKey, data: equal(ids, natural) ? [] : ids });
  }
  return drafts;
}

const common = {
  namespace: { name: 'context', description: 'Load and save working conversation history.' },
  exposure: 'codemode' as const,
};
export default function workingContext(pi: ExtensionAPI) {
  let boundary: Boundary | undefined;
  let base: ReturnType<typeof snapshot> | undefined;
  let pending: { call: string; drafts: SessionBoundaryDraft[] } | undefined;
  function reset() { boundary = undefined; base = undefined; pending = undefined; }
  pi.on('turn_start', reset);
  pi.on('session_shutdown', reset);
  pi.on('context', ({ messages }, ctx) => {
    // Freeze before this turn's assistant and results arrive. The raw leaf
    // can be a compaction projected BEFORE its entire retained tail.
    const projection = ctx.sessionManager.buildSessionProjection();
    const leaf = ctx.sessionManager.getLeafId();
    boundary = leaf ? { revision: ctx.sessionManager.getSessionId() + ':' + leaf, entries: projection.entries } : undefined;
    return reorder(messages, projection);
  });

  pi.registerTool({
    ...common,
    name: 'context__load',
    label: 'Load working context',
    description: 'Load active conversation as {revision, items}. original:true recovers unedited messages, except Pi omissions and compacted history. Filter in the script before returning.',
    parameters: Type.Object({ original: Type.Optional(Type.Boolean()) }),
    outputSchema: history,
    async execute(_call, { original }) {
      if (!boundary) throw Error('No active conversation');
      base ??= snapshot(boundary);
      const items = original ? base.rows.map((r) => r.original) : base.current;
      return {
        content: [{ type: 'text', text: `Loaded ${items.length} messages` }],
        structuredContent: { revision: base.revision, items },
        details: undefined,
      };
    },
  });
  pi.registerTool({
    ...common,
    name: 'context__save',
    label: 'Save working context',
    description: 'Save the load() object this turn. Edit content or images, reorder or omit items. Keep the latest user request, IDs, roles and tool pairs intact. Takes effect next turn; earlier edits may invalidate cache. Reordering affects requests, not native compaction.',
    parameters: history,
    async execute(call, input) {
      if (!base || base.revision !== input.revision) throw Error('Stale context; load again');
      if (pending) throw Error('Only one save per turn');
      const drafts = plan(base, input.items);
      pending = { call, drafts };
      return { content: [{ type: 'text', text: 'Context queued for next turn' }], details: undefined };
    },
  });
  pi.on('turn_end', (event) => {
    const edit = pending;
    reset();
    if (!edit?.drafts.length || event.outcome !== 'completed') return;
    if (!event.toolResults.some((r) => !r.isError &&
      (edit.call === r.toolCallId || edit.call.startsWith(r.toolCallId + '/')))) return;
    return { entries: [...event.entries, ...edit.drafts] };
  });
}
