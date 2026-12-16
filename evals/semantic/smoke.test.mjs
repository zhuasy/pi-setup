import assert from 'node:assert/strict';
import test from 'node:test';
import { fauxAssistantMessage, fauxProvider, InMemoryCredentialStore } from '@earendil-works/pi-ai';
import { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { cases } from './cases.mjs';
import { grade } from './grade.mjs';
import { compare, trial } from './run.mjs';

const packet = cases[0];
const digest = 'r1 r8 r5 r9';
const answer = JSON.stringify({ decision: 'B', evidence: digest.split(' ') });
const usage = { input: 10, output: 4, cacheRead: 2, cacheWrite: 1, totalTokens: 17, cost: { total: 0.02 } };
const reply = (text, extra) => ({ ...fauxAssistantMessage(text), usage, ...extra });

test('Pi faux: a constant judgment cannot pass a changed pair', async () => {
  const runtime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(), modelsPath: null,
    allowModelNetwork: false, refreshOnCreate: false,
  });
  const fake = fauxProvider();
  runtime.registerNativeProvider(fake.provider);
  fake.setResponses([answer, digest, answer, digest, answer, answer].map(t => fauxAssistantMessage(t)));
  const seen = [];
  const summary = await compare(cases.slice(0, 2), (ctx, opts) => {
    seen.push({ ctx, opts });
    return runtime.completeSimple(fake.getModel(), ctx, opts);
  });
  assert.equal(fake.state.callCount, 6);
  for (const { ctx, opts } of seen) {
    assert.deepEqual(ctx.tools, []);
    assert.equal(ctx.messages.length, 1);
    assert.equal(opts.toolChoice, 'none');
    assert.equal(opts.maxRetries, 0);
    assert.equal(opts.maxTokens, 768);
  }
  for (const arm of Object.values(summary)) {
    assert.equal(arm.errors, 0);
    assert.equal(arm.supported, 1);
    assert.equal(arm.pairs, 0);
    assert.ok(arm.totals.totalTokens > 0);
  }
});

test('sealed prompts, one observation changes, all attempts counted', async () => {
  const contexts = [];
  const summary = await compare(cases, async ctx => {
    const data = JSON.parse(ctx.messages[0].content);
    contexts.push(data);
    return data.options ? reply(answer) : reply(digest, {
      content: [{ type: 'thinking', thinking: 'private scratch' }, { type: 'text', text: digest }],
    });
  });
  assert.equal(summary.direct.totals.attempts, cases.length);
  assert.equal(summary.isolated.totals.totalTokens, cases.length * 2 * 17);
  assert.equal(summary.isolated.totals.cacheWrite, cases.length * 2);
  for (const [i, c] of cases.entries()) {
    const { records, question, options } = c;
    const group = contexts.slice(3*i, 3*i+3);
    assert.deepEqual(group.find(p => !p.options), { records, question });
    assert.deepEqual(group.find(p => p.digest), { digest, question, options });
    assert.deepEqual(group.find(p => p.records && p.options), { records, question, options });
    if (i % 2) {
      const other = cases[i-1];
      assert.equal(question, other.question);
      assert.deepEqual(options, other.options);
      assert.equal(records.filter((r,j) => r.text !== other.records[j].text).length, 1);
    }
  }
});

test('reject failed or excessive digests without forwarding or retrying', async () => {
  for (const msg of [
    ...['aborted', 'error', 'length', 'toolUse', 'deferred'].map(stopReason => reply(digest, { stopReason })),
    reply(digest, { content: [{ type: 'text', text: digest }, { type: 'toolCall' }] }),
    reply('  '), reply('é'.repeat(451)), reply(digest, { usage: { ...usage, output: 769 } }),
  ]) {
    const row = await trial(packet, 'isolated', async () => msg);
    assert.ok(row.error);
    assert.equal(row.totals.attempts, 1);
    assert.equal(row.totals.totalTokens, 17);
  }
  const queue = [reply(digest), reply(answer, { stopReason: 'length' })];
  const failed = await trial(packet, 'isolated', async () => queue.shift());
  assert.equal(failed.pass, false);
  assert.equal(failed.totals.cost, 0.04);
  assert.equal(failed.totals.totalTokens, 34);
});

test('hard deadline, transport errors and input bound', async () => {
  let signal;
  const row = await trial(packet, 'isolated', (_, opts) => {
    signal = opts.signal;
    return new Promise(() => {});
  }, 10);
  assert.ok(signal.aborted);
  assert.equal(row.error, 'timeout');
  assert.ok(row.totals.incomplete);
  for (const msg of [reply(answer, { usage: undefined }), reply(answer.padEnd(385)),
    reply(answer, { errorMessage: 'failed' }), reply(answer, { role: 'user' })]) {
    const invalid = await trial(packet, 'direct', async () => msg);
    assert.equal(invalid.pass, false);
    assert.ok(invalid.error);
  }
  const broken = await trial(packet, 'direct', async () => { throw Error('private'); });
  assert.equal(broken.error, 'provider failure');
  const huge = await trial({ ...packet, question: 'x'.repeat(8192) }, 'direct', assert.fail);
  assert.equal(huge.totals.attempts, 0);
});

test('exact evidence, no guessed missing sources or malformed answers', () => {
  assert.ok(grade(packet, answer, digest).pass);
  for (const text of ['invalid', 'null', answer.replace('r1', 'r2'), answer.replace('r1', 'r5'),
    answer.replace('r1', 'unknown'), answer.replace('"r1",', ''), answer.replace('B', 'A')])
    assert.equal(grade(packet, text).pass, false);
  assert.equal(grade(packet, answer, 'r11 r8 r5 r9').pass, false);
  assert.equal(grade(packet, answer, digest.padEnd(901)).pass, false);
  assert.equal(grade(packet, answer.padEnd(385)).pass, false);
});
