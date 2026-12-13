import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';

const nullable = Type.Union([Type.Number(), Type.Null()]);

export function contextStats(ctx: ExtensionContext) {
  const usage = ctx.getContextUsage();
  const start = Date.parse(ctx.sessionManager.getHeader()?.timestamp ?? '');
  let cached: number | null = null;
  let cost = 0;
  let priced = false;
  for (const entry of ctx.sessionManager.getBranch()) {
    if (entry.type !== 'message' || entry.message.role !== 'assistant') continue;
    const msg = entry.message;
    const total = msg.usage?.cost?.total;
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
    used: usage?.tokens ?? null,
    capacity: usage?.contextWindow ?? ctx.model?.contextWindow ?? null,
    lastCacheReadTokens: cached,
    estimatedBranchCostUsd: priced ? Number(cost.toFixed(6)) : null,
    sessionAgeSeconds: Number.isFinite(start) ? Math.max(0, Math.floor((Date.now() - start) / 1000)) : null,
  };
}

export const contextNamespace = {
  name: 'context',
  description: 'Inspect, shorten and restore previous tool results; check usage with stats.',
};

export default function register(pi: ExtensionAPI) {
  pi.registerTool({
    name: 'context__stats',
    namespace: contextNamespace,
    exposure: 'codemode',
    label: 'Context stats',
    description:
      'Estimated context tokens, last request cache reads for the current model, recorded branch cost estimate (not billing), and session age including idle time.',
    parameters: Type.Object({}),
    outputSchema: Type.Object({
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
