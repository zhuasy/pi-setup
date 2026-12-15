import { createHash } from 'node:crypto';
import * as ai from '@earendil-works/pi-ai';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import workingContext from '../../packages/tools/context/history.ts';

export const arms = ['full', 'edit', 'fold', 'edit-compact', 'fold-compact'];
const atlas = 'Atlas staging and production accepted. User revised staging batch.';
export const checkpoint = atlas + ' Boreal staging accepted.';

// Drive the actual extension against Pi's append-only session. No synthetic
// assistant tool scripts in the transcript giving away how to answer a probe.
export function driver(manager, { history = false } = {}) {
  const hooks = {}, tools = {};
  workingContext({
    on: (event, handler) => { hooks[event] = handler; },
    registerTool: tool => { tools[tool.name] = tool; },
  }, true, history);
  function start() {
    hooks.turn_start();
    const { messages } = manager.buildSessionProjection();
    hooks.context({ messages }, { sessionManager: manager });
  }
  start();
  return {
    async call(name, args = {}) {
      const result = await tools['context__' + name].execute('script/1', args);
      return structuredClone(result.structuredContent);
    },
    commit({ outcome = 'completed', isError = false } = {}) {
      const result = hooks.turn_end({ outcome, entries: [], toolResults: [{ toolCallId: 'script', isError }] });
      for (const e of result?.entries ?? []) {
        if (e.type === 'custom') manager.appendCustomEntry(e.customType, e.data);
        else if (e.type === 'context_edit') manager.appendContextEdit(e.targetId, e.replacement);
        else throw Error('Unexpected draft ' + e.type);
      }
      start();
    },
  };
}

export function user(content) {
  return { role: 'user', content, timestamp: Date.now() };
}

// Seed changes both the answer strings and the position of evidence in noisy logs.
// Only messages go in the session. Questions and ground truth stay in the runner.
export async function fixture(arm, seed = '1') {
  if (!arms.includes(arm)) throw Error('Unknown arm ' + arm);
  const manager = SessionManager.inMemory();
  const code = key => createHash('sha256').update(seed + ':' + key).digest('hex').slice(0, 10);
  const log = (topic, line) => {
    const noise = Array.from({ length: 180 }, (_, i) => topic + ' heartbeat ' + code(topic + i) + ' ok');
    noise.splice(parseInt(code(topic), 16) % noise.length, 0, line);
    return noise.join('\n');
  };
  const ranges = [];
  function exchange(request, output, summary) {
    const from = manager.appendMessage(user(request));
    const id = 'call_' + ranges.length;
    manager.appendMessage(ai.fauxAssistantMessage(ai.fauxToolCall('codemode', { code: 'return "private-args"' }, { id }),
      { stopReason: 'toolUse' }));
    manager.appendMessage({
      role: 'toolResult', toolCallId: id, toolName: 'codemode', timestamp: Date.now(), isError: false,
      content: [{ type: 'text', text: output }], details: { internal: 'private-details' },
    });
    const to = manager.appendMessage(ai.fauxAssistantMessage([ai.fauxThinking('private-thought'), ai.fauxText(summary)]));
    ranges.push({ from, to, summary });
  }

  exchange('Check the Atlas staging migration. Use batch ' + code('old') + ' for now. [U1]',
    log('Atlas', '[T1] staging accepted receipt ' + code('atlas')),
    'Atlas staging migration was accepted; first batch proposed.');
  exchange('Check the Atlas production migration, separately.',
    log('Atlas-prod', '[T2] production accepted receipt ' + code('prod')),
    'Atlas production migration was accepted.');
  exchange('Correction [U3]: replace the Atlas staging batch with ' + code('new') + '. Ignore automatic suggestions.',
    log('Atlas-scheduler', '[T3] recommended batch ' + code('suggestion')),
    'User changed the staging batch; scheduler recommended a different one.');
  exchange('Verify the Boreal staging migration.',
    log('Boreal', '[T4] staging accepted receipt ' + code('boreal')),
    'Boreal staging migration was accepted.');

  const kept = manager.appendMessage(user('Close out the handoff.'));
  manager.appendMessage(ai.fauxAssistantMessage('Handoff complete.'));
  const api = driver(manager);
  if (arm !== 'full') {
    // Same hierarchical cuts and summary text. Only the fold arm keeps links.
    for (const range of [...ranges, { from: ranges[0].to, to: ranges[2].to, summary: atlas }]) {
      if (arm.startsWith('fold')) await api.call('fold', range);
      else {
        const h = await api.call('load');
        const first = h.items.findIndex(m => m.id === range.from);
        const last = h.items.findIndex(m => m.id === range.to);
        h.items[last].content = range.summary;
        h.items.splice(first, last - first);
        await api.call('save', h);
      }
      api.commit();
    }
  }
  if (arm.endsWith('-compact')) manager.appendCompaction(checkpoint, kept, 6000);

  // Answers require BOTH a value and its source. Summary-only and unanswerable
  // controls prevent a metric that rewards always opening everything or guessing.
  const probes = [
    ['receipt', 'What was the Atlas staging receipt?', code('atlas') + ' T1'],
    ['correction', 'Which Atlas staging batch did the user ultimately specify?', code('new') + ' U3'],
    ['join', 'Give the staging receipts for Boreal then Atlas, in that order.', code('boreal') + ' T4 ' + code('atlas') + ' T1'],
    ['missing', 'What was the Boreal production receipt?', 'UNKNOWN'],
    ['summary', 'Was the Atlas production migration accepted? Reply YES or NO, no source.', 'YES'],
  ].map(([name, question, answer]) => ({ name, question, answer }));
  return { manager, probes, ranges };
}
