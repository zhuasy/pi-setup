import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import * as ai from '@earendil-works/pi-ai';
import * as sdk from '@earendil-works/pi-coding-agent';
import workingContext from '../../packages/tools/context/history.ts';
import { checkpoint, fixture, user } from './fixture.mjs';

// Fresh session per question. Passing a faux provider exercises real Codemode
// offline; only an explicit provider/model string requests live inference.
export async function respond(manager, folds, question, provider, { preparing = false, instructions, history = false } = {}) {
  const signedIn = typeof provider === 'string' && provider.startsWith('pi:');
  const runtime = await sdk.ModelRuntime.create({
    credentials: signedIn ? undefined : new ai.InMemoryCredentialStore(), modelsPath: null,
    allowModelNetwork: false, refreshOnCreate: false,
  });
  let model;
  if (typeof provider === 'string') {
    const [name, ...id] = provider.replace(/^pi:/, '').split('/');
    model = runtime.getModel(name, id.join('/'));
    if (!model) throw Error('Unknown built-in Pi model ' + provider);
  } else {
    runtime.registerNativeProvider(provider.provider);
    model = provider.getModel();
  }
  const temp = join(homedir(), 'Temp');
  mkdirSync(temp, { recursive: true });
  const cwd = mkdtempSync(join(temp, 'pi-context-eval-'));
  let session, timer;
  try {
    const settingsManager = sdk.SettingsManager.inMemory({
      retry: { enabled: false }, compaction: { enabled: false },
    });
    const loader = new sdk.DefaultResourceLoader({
      cwd, agentDir: cwd, settingsManager, noExtensions: true, noContextFiles: true,
      noSkills: true, noThemes: true, noPromptTemplates: true,
      extensionFactories: [
        sdk.createCodemodeExtension({ mode: 'only', inlineBudget: 0, models: false }),
        pi => workingContext(pi, folds, history),
      ],
      systemPrompt: 'You may use Codemode; inspect tools via return await api("context"). ' +
        (instructions ?? (preparing ? 'You manage your own working context.' :
          'Answer from conversation evidence only. For identifiers give each value followed by its source tag ' +
          'without brackets, separated by single spaces. If evidence is unavailable reply UNKNOWN. Reply with just the answer.')),
    });
    await loader.reload();
    ({ session } = await sdk.createAgentSession({
      cwd, agentDir: cwd, sessionManager: manager, resourceLoader: loader, settingsManager,
      tools: ['codemode', 'context__*'], modelRuntime: runtime, model, thinkingLevel: 'off',
    }));
    await session.bindExtensions({});
    if (session.getActiveToolNames().join() !== 'codemode') throw Error('Expected only Codemode');
    const expected = ['context__load', 'context__save'];
    if (history) expected.push('context__history');
    if (folds) expected.push('context__fold', 'context__zoom');
    if (session.getCallableToolNames().sort().join() !== expected.sort().join())
      throw Error('Unexpected eval tools: ' + session.getCallableToolNames().join());
    const calls = [];
    let turns = 0, limited = false;
    const stop = () => { limited = true; void session.abort(); };
    session.subscribe(event => {
      if (event.type === 'turn_start') {
        if (turns === 6) stop();
        else turns++;
      }
      if (event.type === 'tool_execution_end') calls.push(event.toolName + (event.isError ? '!' : ''));
    });
    const start = manager.getBranch().length;
    const time = Date.now();
    timer = setTimeout(stop, 90000);
    await session.prompt(question);
    const messages = manager.getBranch().slice(start).filter(e => e.type === 'message').map(e => e.message);
    const replies = messages.filter(m => m.role === 'assistant');
    const last = replies.at(-1);
    if (!limited && (!last || last.stopReason === 'error' || last.stopReason === 'aborted'))
      throw Error(last?.errorMessage ?? 'No model reply');
    const answer = limited ? null : last.content.filter(p => p.type === 'text').map(p => p.text).join('').trim();
    const sum = key => replies.reduce((total, m) => total + m.usage[key], 0);
    return {
      answer, limited, calls, turns, ms: Date.now() - time,
      resultBytes: messages.filter(m => m.role === 'toolResult').reduce((sum, m) =>
        sum + m.content.reduce((n, p) => n + Buffer.byteLength(p.type === 'text' ? p.text : p.data), 0), 0),
      tokens: sum('totalTokens'), cached: sum('cacheRead'),
      cost: replies.reduce((total, m) => total + m.usage.cost.total, 0),
    };
  } finally {
    clearTimeout(timer);
    session?.dispose();
    rmSync(cwd, { recursive: true, force: true });
  }
}

// Hide both the future question and the scoring key during preparation.
// Force the same lossy checkpoint in both arms, including over the prep
// scripts and answer, so their text cannot act as an accidental side channel.
export async function handoff(seed, folds, model) {
  const { manager } = await fixture('full', seed);
  const prep = await respond(manager, folds,
    'We are about to compact this conversation. Reduce working context while keeping the migration evidence ' +
    'available for later follow-up. Reply briefly when ready.', model, { preparing: true });
  const kept = manager.appendMessage(user('End handoff.'));
  manager.appendMessage(ai.fauxAssistantMessage('Handoff complete.'));
  manager.appendCompaction(checkpoint, kept, 6000);
  return { manager, prep };
}
