import { InMemoryCredentialStore, validateToolCall } from '@earendil-works/pi-ai';
import { skills } from './fixture.mjs';

const read = {
  name: 'read', description: 'Load a skill by absolute file path.',
  parameters: {
    type: 'object', additionalProperties: false,
    properties: { path: { type: 'string' } }, required: ['path'],
  },
};

// Only virtual tools. No filesystem, command execution or user configuration.
export async function trial(models, model, { prompt, required }, { hint, tool, lookup }) {
  const tools = tool ? [read, tool] : [read];
  const systemPrompt = 'Give a one-sentence plan for the request. Do not carry out the task.' + hint;
  const messages = [{ role: 'user', content: prompt, timestamp: Date.now() }];
  const opened = new Set(), calls = [];
  const start = Date.now(), signal = AbortSignal.timeout(90000);
  let turns = 0, tokens = 0, cached = 0, cost = 0, finished = false;
  while (turns < 5) {
    const reply = await models.completeSimple(model, { systemPrompt, tools, messages },
      { signal, maxRetries: 0, maxTokens: 1024 });
    if (['error', 'aborted'].includes(reply.stopReason)) throw Error(reply.errorMessage ?? reply.stopReason);
    turns++;
    tokens += reply.usage.totalTokens;
    cached += reply.usage.cacheRead;
    cost += reply.usage.cost.total;
    messages.push(reply);
    const requests = reply.content.filter(p => p.type === 'toolCall');
    if (!requests.length) {
      finished = reply.stopReason === 'stop' && reply.content.some(p => p.type === 'text' && p.text.trim());
      break;
    }
    for (const request of requests) {
      let text, isError = false;
      try {
        const args = validateToolCall(tools, request);
        if (request.name === 'lookup') {
          const results = lookup(args);
          text = JSON.stringify(results);
          calls.push({ lookup: args, returned: results.map(s => s.name) });
        } else {
          const skill = skills.find(s => s.filePath === args.path);
          if (!skill) throw Error('Unknown path');
          opened.add(skill.name);
          calls.push({ read: skill.name });
          text = 'Guidance loaded: ' + skill.description;
        }
      } catch {
        isError = true;
        text = 'Unknown tool, invalid arguments or unknown skill path.';
        calls.push({ error: request.name });
      }
      messages.push({ role: 'toolResult', toolCallId: request.id, toolName: request.name,
        content: [{ type: 'text', text }], isError, timestamp: Date.now() });
    }
  }
  const missing = required.filter(name => !opened.has(name));
  const extra = [...opened].filter(name => !required.includes(name));
  const pass = finished && !calls.some(c => c.error) && !missing.length && !extra.length;
  return { finished, calls, missing, extra, pass, turns, ms: Date.now() - start, tokens, cached, cost };
}

export async function live(spec, arm, task, config) {
  if (process.env.PI_OFFLINE) throw Error('Live runs disabled by PI_OFFLINE');
  const [provider, ...id] = spec.split('/');
  const key = provider === 'openai' ? process.env.OPENAI_API_KEY :
    provider === 'anthropic' ? process.env.ANTHROPIC_API_KEY : undefined;
  if (!key) throw Error('Use openai or anthropic with its API key in the environment');
  const { builtinModels } = await import('@earendil-works/pi-ai/providers/all');
  const credentials = new InMemoryCredentialStore();
  await credentials.modify(provider, async () => ({ type: 'api_key', key }));
  const models = builtinModels({ credentials });
  const model = models.getModel(provider, id.join('/'));
  if (!model) throw Error('Unknown built-in model: ' + spec);
  return { model: spec, arm, probe: task.id, ...await trial(models, model, task, config) };
}
