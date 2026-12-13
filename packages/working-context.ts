import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { contextNamespace } from './context-stats.ts';

function observations(ctx: ExtensionContext) {
  const projection = ctx.sessionManager.buildSessionProjection();
  return projection.entries.flatMap(({ sourceEntry, messages }) => {
    if (sourceEntry.type !== 'message' || sourceEntry.message.role !== 'toolResult') return [];
    const msg = messages[0];
    if (msg?.role !== 'toolResult') return [];
    return [
      { id: sourceEntry.id, tool: msg.toolName, current: msg.content, original: sourceEntry.message.content },
    ];
  });
}

const id = Type.String({ minLength: 1 });
const common = { namespace: contextNamespace, exposure: 'codemode' as const };

export default function workingContext(pi: ExtensionAPI) {
  const pending = new Map<string, { call: string; summary: string | null }>();
  pi.on('turn_start', () => pending.clear());
  pi.on('session_shutdown', () => pending.clear());
  pi.registerTool({
    ...common,
    name: 'context__inspect',
    label: 'Inspect tool results',
    description:
      'List editable tool results on the active branch, oldest first. Sizes are characters, not tokens.',
    parameters: Type.Object({}),
    outputSchema: Type.Array(
      Type.Object({
        id,
        tool: Type.String(),
        chars: Type.Number(),
        images: Type.Number(),
        preview: Type.String(),
      }),
    ),
    async execute(_call, _input, _signal, _update, ctx) {
      const rows = observations(ctx).map(({ id, tool, current }) => {
        let chars = 0,
          images = 0,
          preview = '';
        for (const part of current) {
          if (part.type === 'image') images++;
          else {
            chars += part.text.length;
            if (preview.length < 100) preview += part.text.slice(0, 100 - preview.length);
          }
        }
        return { id, tool, chars, images, preview };
      });
      return {
        content: [{ type: 'text', text: JSON.stringify(rows) }],
        structuredContent: rows,
        details: undefined,
      };
    },
  });
  pi.registerTool({
    ...common,
    name: 'context__read',
    label: 'Read original tool result',
    description:
      'Read the original text of an active tool result, even after shortening it. Filter before returning.',
    parameters: Type.Object({ id }),
    outputSchema: Type.String(),
    async execute(_call, { id }, _signal, _update, ctx) {
      const item = observations(ctx).find((x) => x.id === id);
      if (!item) throw Error('Expected an active tool result ID');
      const text = item.original.map((p) => (p.type === 'text' ? p.text : '[image]')).join('\n');
      return { content: [{ type: 'text', text }], structuredContent: text, details: undefined };
    },
  });
  pi.registerTool({
    ...common,
    name: 'context__edit',
    label: 'Edit working context',
    description:
      'Replace an older tool result with a summary next turn. Empty string hides the output; null restores it. Earlier edits can invalidate prompt cache.',
    parameters: Type.Object({ id, summary: Type.Union([Type.String(), Type.Null()]) }),
    async execute(call, { id, summary }, _signal, _update, ctx) {
      if (!observations(ctx).some((x) => x.id === id)) throw Error('Expected an active tool result ID');
      pending.set(id, { call, summary });
      return { content: [{ type: 'text', text: `Queued ${id} for next turn` }], details: undefined };
    },
  });
  pi.on('turn_end', (event, ctx) => {
    if (!pending.size || event.outcome !== 'completed') return;
    const entries = [...event.entries];
    for (const { id, original } of observations(ctx)) {
      const edit = pending.get(id);
      if (
        !edit ||
        !event.toolResults.some(
          (r) => !r.isError && (edit.call === r.toolCallId || edit.call.startsWith(r.toolCallId + '/')),
        )
      )
        continue;
      const content =
        edit.summary === null
          ? original
          : edit.summary
            ? `[Tool summary] ${edit.summary}`
            : '[Output archived]';
      entries.push({ type: 'context_edit', targetId: id, replacement: { content } });
    }
    pending.clear();
    return { entries };
  });
}
