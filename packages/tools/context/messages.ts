import type { SessionProjection } from '@earendil-works/pi-coding-agent';
import { Type, type Static } from 'typebox';

export const id = Type.String({ minLength: 1 });
export const item = Type.Object({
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

export type Item = Static<typeof item>;
export type Message = Extract<SessionProjection['messages'][number], { role: Item['role'] }>;

// Project only public text, images and tool links. Provider signatures, reasoning,
// execution details and tool arguments do not travel through the script.
export function expose(id: string, message: Message): Item {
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
