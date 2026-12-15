import { isDeepStrictEqual } from 'node:util';
import * as ai from '@earendil-works/pi-ai';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { driver, user } from './fixture.mjs';
import { checkpoint, incident, tasks } from './incidents.mjs';
import { reader } from './reader.mjs';
import { respond } from './respond.mjs';

const byteLimit = 8192;
const reminder = ' Preserve the original message role and chronological order alongside the evidence.';
const instructions = 'Answer from the conversation evidence, not guesses. Records are JSON arrays in user messages ' +
  'and tool results. Use the JSON format requested, or UNKNOWN if evidence is unavailable. ' +
  'At most ' + byteLimit + ' bytes of total tool output may return to you. Filter inside Codemode.';

export function grade(result, probe) {
  let answer;
  try { answer = JSON.parse(result.answer); } catch { /* unknown or invalid */ }
  const correct = isDeepStrictEqual(answer?.value, probe.value);
  const supported = Array.isArray(answer?.sources) &&
    isDeepStrictEqual([...answer.sources].sort(), [...probe.sources].sort());
  const withinBudget = !result.limited && result.resultBytes <= byteLimit;
  return { correct, supported, withinBudget, abstained: result.answer === 'UNKNOWN',
    pass: correct && supported && withinBudget && Object.keys(answer).length === 2 };
}

function log(manager, block, id) {
  const from = manager.appendMessage(user(JSON.stringify(block.user)));
  manager.appendMessage(ai.fauxAssistantMessage(ai.fauxToolCall('codemode', { code: '// Read desk export' }, { id }),
    { stopReason: 'toolUse' }));
  manager.appendMessage({ role: 'toolResult', toolCallId: id, toolName: 'codemode', timestamp: Date.now(),
    content: [{ type: 'text', text: JSON.stringify(block.tool) }], isError: false });
  const to = manager.appendMessage(ai.fauxAssistantMessage(block.summary));
  return { from, to, summary: block.summary };
}

// The complete chat is the upper bound. The other arms get the same lossy
// checkpoint after each phase, never a lookup hint or a known future query.
export async function prepare(phases, arm, autonomous, model) {
  const manager = SessionManager.inMemory();
  const prep = [];
  for (const [i, blocks] of phases.entries()) {
    const ranges = blocks.map((block, j) => log(manager, block, 'call_' + i + '_' + j));
    if (arm === 'full') continue;
    manager.appendMessage(user('Close this desk shift.'));
    if (autonomous) {
      const result = await respond(manager, arm === 'fold',
        'Prepare for another compaction. Preserve evidence for future questions about any account. ' +
        'The next question is withheld. Reply briefly when ready.', model, {
          history: arm === 'history',
          instructions: 'Manage your own context. You can store small JSON values with store(key,value) ' +
            'and read with load(key). Future shifts know the key "desk".' +
            (arm === 'reminder' || arm === 'history' ? reminder : ''),
        });
      prep.push(result);
      if (result.limited) break;
    } else if (arm === 'fold') {
      const api = driver(manager);
      for (const range of ranges) {
        await api.call('fold', range);
        api.commit();
      }
    } else if (arm === 'store') {
      // Replay one store() write per shift, checked against Pi 1.10 limits.
      // The real Codemode worker reads these via load(), not the session API.
      const { items } = await driver(manager).call('load');
      const desk = items.filter(m => m.role === 'toolResult' || (m.role === 'user' && m.content.startsWith('[')));
      const key = 'shift' + i;
      if (JSON.stringify(desk).length > 262144) throw Error('Shift exceeds Pi store value limit');
      manager.appendCustomEntry('codemode-store', { set: { [key]: desk }, delete: [] });
    }
    const kept = manager.appendMessage(user('End shift ' + (i + 1) + '.'));
    manager.appendMessage(ai.fauxAssistantMessage('Closed.'));
    manager.appendCompaction(checkpoint, kept, 6000);
  }
  const memoryBytes = manager.getBranch().filter(e => e.type === 'context_edit' ||
    (e.type === 'custom' && ['codemode-store', 'working-context-fold-v1', 'working-context-order-v1', 'working-context-sources-v1'].includes(e.customType)))
    .reduce((sum, e) => sum + Buffer.byteLength(JSON.stringify(e)), 0);
  return { manager, prep, memoryBytes };
}

export async function trial({ seed, task, twin, arm, autonomous, model }) {
  const { phases, probe } = incident(task, seed, twin);
  const { manager, prep, memoryBytes } = await prepare(phases, arm, autonomous, model);
  const hint = autonomous ? ' Prior shifts could use store(); check load("desk") if useful.'
    : arm === 'store' ? ' Original items are archived in load("shift0"), load("shift1"), load("shift2").' : '';
  const stopped = prep.some(p => p.limited);
  const result = stopped ? { limited: true, answer: null, resultBytes: 0 }
    : await respond(manager, arm === 'fold', probe.question, model ?? reader(probe.question, arm),
      { instructions: instructions + hint, history: arm === 'history' });
  const costs = stopped ? prep : [...prep, result];
  return {
    ...grade(result, probe), memoryBytes, prep, result,
    tokens: costs.reduce((a,b) => a + b.tokens, 0),
    cost: costs.reduce((a,b) => a + b.cost, 0),
  };
}

export async function hard({ model, seed, probe, arm, autonomous }) {
  const arms = autonomous ? ['plain', 'reminder', 'history', 'fold'] : ['full', 'summary', 'store', 'fold', 'history'];
  if (autonomous && !model) throw Error('--autonomous requires --model');
  if (model && (!probe || !arm)) throw Error('Choose one --arm and --probe for a live pair');
  if (arm && !arms.includes(arm)) throw Error('Choose --arm from ' + arms.join(', '));
  if (probe && !tasks.includes(probe)) throw Error('Choose --probe from ' + tasks.join(', '));
  const rows = [];
  for (const task of probe ? [probe] : tasks) {
    for (const mode of arm ? [arm] : arms) {
      const pair = [];
      for (const twin of [false, true]) {
        const run = await trial({ model, seed, task, arm: mode, autonomous, twin });
        pair.push(run);
        if (model) console.log(JSON.stringify({ model, seed, task, arm: mode, autonomous: !!autonomous, twin, ...run }));
      }
      const row = {
        task, arm: mode, passBoth: pair.every(r => r.pass),
        correct: pair.filter(r => r.correct).length, supported: pair.filter(r => r.supported).length,
        abstained: pair.filter(r => r.abstained).length,
        maxResultBytes: Math.max(...pair.map(r => r.result.resultBytes)),
        maxMemoryBytes: Math.max(...pair.map(r => r.memoryBytes)),
      };
      if (model) console.log(JSON.stringify({ pair: row }));
      rows.push(row);
    }
  }
  if (!model) {
    console.log('Offline reference reader (not model accuracy). Two histories per row; both must pass.');
    console.table(rows);
    if (rows.some(r => r.arm === 'summary' ? r.abstained !== 2 : !r.passBoth))
      throw Error('Unexpected reference result');
  }
}
