import assert from 'node:assert/strict';
import { test } from 'node:test';
import sessionBasics, { bashTimeout, recap } from '../packages/session-basics.ts';

test('Bash defaults apply only to omitted timeouts, including nested calls', () => {
  let handle!: Function;
  sessionBasics({
    on: (_: string, fn: Function) => {
      handle = fn;
    },
    registerCommand() {},
  } as any);
  const event = { toolName: 'bash', input: { command: 'true' }, parentToolCallId: 'codemode-1' };
  handle(event);
  assert.deepEqual(event.input, { command: 'true', timeout: bashTimeout() });
  const custom = { toolName: 'bash', input: { timeout: 600 } };
  handle(custom);
  assert.equal(custom.input.timeout, 600);
  const other = { toolName: 'read', input: {} };
  handle(other);
  assert.deepEqual(other.input, {});
  assert.equal(bashTimeout('invalid'), 120);
  assert.equal(bashTimeout('15'), 15);
  assert.equal(handle({ toolName: 'bash', input: { command: 'x\0y' } }).block, true);
  assert.equal(handle({ toolName: 'bash', input: { command: String.raw`printf 'x\0y'` } }), undefined);
});

test('recap ignores previous turns and private content', () => {
  const entries = [
    { role: 'assistant', content: 'old' },
    { role: 'user', content: 'Review this' },
    { role: 'toolResult', content: 'raw', isError: true },
    {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: 'private' },
        { type: 'text', text: 'Review complete' },
      ],
    },
  ].map((message) => ({ type: 'message', message }));
  assert.equal(
    recap(entries as any),
    'Request: Review this\nLast reply: Review complete\nTool calls: 1 (1 failed)',
  );
  assert.equal(recap([]), 'No recent messages on this branch.');
});
