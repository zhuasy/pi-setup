import assert from 'node:assert/strict';
import { test } from 'node:test';
import register from '../packages/tools/context/meter.ts';

function fixture() {
  const handlers = new Map<string, Function>();
  register({ on(name: string, fn: Function) { handlers.set(name, fn); } } as any);
  let tokens = 0;
  const ctx = {
    model: { api: 'openai-codex-responses' },
    getContextUsage: () => ({ tokens: ++tokens, contextWindow: 272000 }),
    sessionManager: { getBranch: () => [], getHeader: () => undefined },
  };
  return {
    send: (...messages: unknown[]) => handlers.get('context_with_system')!({ messages }, ctx).messages,
    reset: (name: string) => handlers.get(name)!(),
  };
}

const head = { role: 'system', timestamp: 1, content: 'instructions' };
const user = { role: 'user', timestamp: 2, content: 'hi' };
const assistant = { role: 'assistant', timestamp: 3, content: [] };
const result = { role: 'toolResult', timestamp: 4, content: [{ type: 'text', text: 'output' }] };

test('Codex tool results and later prompts extend the exact previous prefix without touching history', () => {
  const { send } = fixture();
  const first = send(head, user);
  const second = send(head, user, assistant, result);
  const third = send(head, user, assistant, result, assistant, head, { ...user, timestamp: 6 });
  assert.deepEqual(second.slice(0, first.length), first);
  assert.deepEqual(third.slice(0, second.length), second);
  assert.equal(third[5], head);
  assert.match(third[6].content.at(-1).text, /context ~3\/272000/);
  assert.equal(user.content, 'hi');
  assert.equal(result.content.length, 1);
});

test('replaced messages and session boundaries do not inherit earlier readings', () => {
  for (const event of ['session_start', 'session_tree', 'session_compact', 'model_select']) {
    const { send, reset } = fixture();
    send(head, user);
    reset(event);
    assert.deepEqual(send(head, user, assistant, result)[1], user);
  }
  const { send } = fixture();
  send(head, user);
  const replacement = { ...user, timestamp: 5 };
  assert.deepEqual(send(head, replacement, assistant, result)[1], replacement);
});
