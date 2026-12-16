import { parseArgs } from 'node:util';
import { cases } from './cases.mjs';
import { grade } from './grade.mjs';
import { digestBytes, judgmentBytes, prompt } from './prompts.mjs';

const limits = { input: 8192, tokens: 768, ms: 60000 };
const fields = ['input', 'output', 'cacheRead', 'cacheWrite', 'totalTokens'];

export function totals(calls) {
  const sum = f => calls.reduce((n, c) => n + (f(c) ?? 0), 0);
  return {
    attempts: calls.length, ms: sum(c => c.ms), promptBytes: sum(c => c.promptBytes),
    ...Object.fromEntries(fields.map(k => [k, sum(c => c.usage?.[k])])),
    cost: sum(c => c.usage?.cost?.total),
    incomplete: calls.some(c => !c.usage?.totalTokens || c.usage.cost?.total == null ||
      fields.some(k => c.usage[k] == null) || ['error', 'aborted'].includes(c.stop)),
  };
}

// The provider receives only a fresh context and generation options. Account
// for the message before validating it, even on truncation or a tool request.
async function once(complete, context, phase, calls, timeoutMs) {
  const promptBytes = Buffer.byteLength(context.systemPrompt + context.messages[0].content);
  if (promptBytes > limits.input) throw Error('input bound');
  const call = { phase, promptBytes };
  calls.push(call);
  const controller = new AbortController();
  const start = performance.now();
  let timer, msg;
  try {
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(Error('timeout')); }, timeoutMs);
    });
    msg = await Promise.race([deadline, complete(context, {
      signal: controller.signal, timeoutMs, maxRetries: 0, maxTokens: limits.tokens,
      cacheRetention: 'none', transport: 'sse', toolChoice: 'none',
    })]);
  } catch {
    throw Error(controller.signal.aborted ? 'timeout' : 'provider failure');
  } finally {
    clearTimeout(timer);
    call.ms = Math.round(performance.now() - start);
  }
  call.usage = msg?.usage;
  call.stop = msg?.stopReason;
  if (performance.now() - start > timeoutMs) throw Error('timeout');
  if (msg?.role !== 'assistant' || msg.errorMessage || call.stop !== 'stop' ||
      !Array.isArray(msg.content)) throw Error('incomplete reply');
  if (msg.content.some(p => !['thinking', 'text'].includes(p.type) ||
      (p.type === 'text' && typeof p.text !== 'string'))) throw Error('tool or unexpected content');
  if (!call.usage?.totalTokens || fields.some(k => !Number.isSafeInteger(call.usage[k]) || call.usage[k] < 0))
    throw Error('missing usage');
  const output = msg.content.filter(p => p.type === 'text').map(p => p.text).join('');
  call.bytes = Buffer.byteLength(output);
  if (!output.trim() || call.bytes > (phase === 'digest' ? digestBytes : judgmentBytes) ||
      call.usage.output > limits.tokens) throw Error('empty or over budget');
  return output;
}

export async function trial(packet, arm, complete, timeoutMs = limits.ms) {
  const calls = [];
  const ask = (phase, digest) => once(complete, prompt(packet, phase, digest), phase, calls, timeoutMs);
  let result;
  try {
    const digest = arm === 'isolated' ? await ask('digest') : undefined;
    const answer = await ask(digest ? 'parent' : 'direct', digest);
    result = grade(packet, answer, digest);
  } catch (e) {
    result = { pass: false, error: e.message };
  }
  return { id: packet.id, arm, ...result, calls, totals: totals(calls) };
}

export async function compare(packets, complete, emit = () => {}) {
  const rows = [];
  for (const [i, packet] of packets.entries()) {
    for (const arm of i % 2 ? ['isolated', 'direct'] : ['direct', 'isolated']) {
      const row = await trial(packet, arm, complete);
      rows.push(row);
      emit(row);
    }
  }
  const summary = {};
  for (const arm of ['direct', 'isolated']) {
    const runs = rows.filter(r => r.arm === arm);
    summary[arm] = {
      cases: runs.length, errors: runs.filter(r => r.error).length,
      decisions: runs.filter(r => r.correct).length, supported: runs.filter(r => r.pass).length,
      pairs: runs.filter((r, i) => i % 2 === 0 && r.pass && runs[i + 1]?.pass).length,
      totals: totals(runs.flatMap(r => r.calls)),
    };
  }
  return summary;
}

async function live(name) {
  if (process.env.PI_OFFLINE !== undefined) throw Error('Live inference disabled by PI_OFFLINE');
  const { ModelRuntime } = await import('@earendil-works/pi-coding-agent');
  const { InMemoryCredentialStore } = await import('@earendil-works/pi-ai');
  const runtime = await ModelRuntime.create({
    credentials: name.startsWith('pi:') ? undefined : new InMemoryCredentialStore(),
    modelsPath: null, allowModelNetwork: false, refreshOnCreate: false,
  });
  const [provider, ...id] = name.replace(/^pi:/, '').split('/');
  const model = runtime.getModel(provider, id.join('/'));
  if (!model) throw Error('Unknown built-in Pi model');
  return (context, options) => runtime.completeSimple(model, context, options);
}

if (import.meta.main) {
  const { values: { model, pair } } = parseArgs({ options: {
    model: { type: 'string' }, pair: { type: 'string' },
  } });
  if (!model) throw Error('Paid runs require --model provider/id. Offline: node --test evals/semantic/smoke.test.mjs');
  const index = cases.findIndex(c => c.id === pair);
  if (pair !== undefined && index < 0) throw Error('Unknown pair');
  const first = Math.floor(index / 2) * 2;
  const packets = pair === undefined ? cases : cases.slice(first, first + 2);
  const emit = data => console.log(JSON.stringify({ model, ...data }));
  const summary = await compare(packets, await live(model), emit);
  emit({ summary });
  if (summary.direct.errors || summary.isolated.errors) process.exitCode = 1;
}
