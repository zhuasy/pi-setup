import assert from 'node:assert/strict';
import { test } from 'node:test';
import register from '../packages/tools/context/meter.ts';

function fixture(branch: unknown[] = [], tokens = 0, compaction?: unknown) {
  const handlers = new Map<string, Function>();
  register({ getSettings: () => ({ compaction }), on(name: string, fn: Function) { handlers.set(name, fn); } } as any);
  const ctx = {
    model: { api: 'openai-codex-responses', provider: 'codex', id: 'model' },
    getContextUsage: () => ({ tokens: ++tokens, contextWindow: 272000 }),
    sessionManager: { getBranch: () => branch, getHeader: () => undefined },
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

test('pressure warning follows the enabled threshold including model-specific reserves', () => {
  const line = (used: number, settings?: unknown) =>
    fixture([], used - 1, settings).send(user)[0].content.at(-1).text;
  assert.doesNotMatch(line(200000), /Auto-compaction/);
  assert.match(line(210000), /Auto-compaction near 255616/);
  assert.match(line(200000, { reserveTokens: 12000, modelOverrides: {
    'codex/model': { reserveTokens: 32000 },
  } }), /Auto-compaction near 240000/);
  assert.doesNotMatch(line(270000, { enabled: false }), /Auto-compaction/);
});

test('store pressure counts current values, preserves Unicode sizes and omits arbitrary key text', () => {
  const update = (set: object, deleted: string[] = []) =>
    ({ type: 'custom', customType: 'codemode-store', data: { set, delete: deleted } });
  const branch = [
    update({ obsolete: 'discard', tiny: 'a'.repeat(200000) }),
    update({ tiny: '🚀', 'do not print': 'private', a: 'b'.repeat(220000), b: 'b'.repeat(220000),
      c: 'b'.repeat(220000), d: 'b'.repeat(220000) }, ['obsolete']),
  ];
  const { send } = fixture(branch);
  const first = send(user);
  const line = first[0].content.at(-1).text;
  assert.match(line, /168535 chars free/);
  assert.doesNotMatch(line, /obsolete:|do not print|private|bbbb|🚀/);
  branch.push(update({}, ['a']));
  const next = send(user, assistant, result);
  assert.deepEqual(next[0], first[0]);
  assert.doesNotMatch(next[2].content.at(-1).text, /chars free/);
});

test('branch totals include tools, summaries and standalone usage without adding turns', () => {
  const usage = (input: number) => ({ input, output: 1, cacheRead: 2, cacheWrite: 3, cost: { total: 0.125 } });
  const { send } = fixture([
    { type: 'message', message: { ...assistant, usage: usage(194) } },
    { type: 'compaction', tokensBefore: 80000, usage: usage(4994) },
    { type: 'branch_summary', usage: usage(94) },
    { type: 'usage', usage: usage(44) },
    { type: 'message', message: { ...result, usage: usage(14) } },
    { type: 'message', message: result },
    { type: 'compaction', tokensBefore: 90000 },
    { type: 'context_edit', replacement: null },
  ]);
  assert.equal(send(user)[0].content.at(-1).text,
    '\n[Pi meter] turn 2 | context ~1/272000 | 5370 tokens total | ~$0.625');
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
