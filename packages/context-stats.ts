import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';

const nullable = Type.Union([Type.Number(), Type.Null()]);

export function contextStats(ctx: ExtensionContext) {
  const context = ctx.getContextUsage();
  const start = Date.parse(ctx.sessionManager.getHeader()?.timestamp ?? '');
  let turns = 0;
  let totalTokens = 0;
  let cached: number | null = null;
  let cost = 0;
  let priced = false;
  for (const entry of ctx.sessionManager.getBranch()) {
    if (entry.type !== 'message' || entry.message.role !== 'assistant') continue;
    const msg = entry.message;
    turns++;
    const usage = msg.usage;
    if (usage) {
      totalTokens += usage.totalTokens ||
        (usage.input ?? 0) + (usage.output ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
    }
    const total = usage?.cost?.total;
    if (Number.isFinite(total)) {
      cost += total;
      priced = true;
    }
    // A cache read describes a past request, not a prediction for the next one.
    cached =
      msg.provider === ctx.model?.provider && msg.model === ctx.model?.id
        ? (msg.usage?.cacheRead ?? null)
        : null;
  }
  return {
    turns,
    totalTokens,
    used: context?.tokens ?? null,
    capacity: context?.contextWindow ?? ctx.model?.contextWindow ?? null,
    lastCacheReadTokens: cached,
    estimatedBranchCostUsd: priced ? Number(cost.toFixed(6)) : null,
    sessionAgeSeconds: Number.isFinite(start) ? Math.max(0, Math.floor((Date.now() - start) / 1000)) : null,
  };
}

function meter(stats: ReturnType<typeof contextStats>) {
  const { turns, used, capacity, totalTokens, estimatedBranchCostUsd: cost, sessionAgeSeconds: age } = stats;
  return [
    `[Pi meter] turn ${turns + 1}`,
    `context ~${used ?? '?'}/${capacity ?? '?'}`,
    `${totalTokens} tokens total`,
    ...(cost === null ? [] : [`~$${cost.toFixed(3)}`]),
    ...(age === null ? [] : [`${age}s elapsed`]),
  ].join(' | ');
}

export const contextNamespace = {
  name: 'context',
  description: 'Load and save working conversation history; check usage with stats.',
};

export default function register(pi: ExtensionAPI) {
  // Pi can restore context__stats from the retired native bundle; its other
  // three tools no longer exist. Keep explicit profile selections.
  pi.on('session_start', () => {
    const active = pi.getActiveTools();
    const defaults = pi.getSettings().defaultTools ?? [];
    if (!active.includes('codemode') || !active.includes('context__stats')) return;
    if (defaults.includes('context__stats') || defaults.includes('+context__stats')) return;
    pi.setActiveTools(active.filter((name) => name !== 'context__stats'));
  });

  // Only decorate the outgoing tail. Never save readings in the transcript,
  // change the system prefix, or include them in tools.context.load().
  pi.on('context', ({ messages }, ctx) => {
    const last = messages.at(-1);
    if (!last || (last.role !== 'user' && last.role !== 'toolResult' && last.role !== 'custom')) return;
    const content = typeof last.content === 'string' ? [{ type: 'text' as const, text: last.content }] : last.content;
    const note = { type: 'text' as const, text: '\n' + meter(contextStats(ctx)) };
    return { messages: [...messages.slice(0, -1), { ...last, content: [...content, note] }] };
  });

  pi.registerTool({
    name: 'context__stats',
    namespace: contextNamespace,
    exposure: 'codemode',
    label: 'Context stats',
    description:
      'Context tokens, branch turns and cumulative tokens (including cached), last request cache reads, estimated cost (not billing), and session age including idle time.',
    parameters: Type.Object({}),
    outputSchema: Type.Object({
      turns: Type.Number(),
      totalTokens: Type.Number(),
      used: nullable,
      capacity: nullable,
      lastCacheReadTokens: nullable,
      estimatedBranchCostUsd: nullable,
      sessionAgeSeconds: nullable,
    }),
    async execute(_id, _params, _signal, _update, ctx) {
      const stats = contextStats(ctx);
      return {
        content: [{ type: 'text', text: JSON.stringify(stats) }],
        structuredContent: stats,
        details: undefined,
      };
    },
  });
}
