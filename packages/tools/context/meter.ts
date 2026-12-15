import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';

function meter(ctx: ExtensionContext) {
  const context = ctx.getContextUsage();
  const start = Date.parse(ctx.sessionManager.getHeader()?.timestamp ?? '');
  let turns = 0;
  let totalTokens = 0;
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
  }
  const used = context?.tokens;
  const capacity = context?.contextWindow ?? ctx.model?.contextWindow;
  const age = Number.isFinite(start) ? Math.max(0, Math.floor((Date.now() - start) / 1000)) : null;
  return [
    `[Pi meter] turn ${turns + 1}`,
    `context ~${used ?? '?'}/${capacity ?? '?'}`,
    `${totalTokens} tokens total`,
    ...(!priced ? [] : [`~$${cost.toFixed(3)}`]),
    ...(age === null ? [] : [`${age}s elapsed`]),
  ].join(' | ');
}

export default function register(pi: ExtensionAPI) {
  // Only decorate the outgoing tail. Never save readings in the transcript,
  // change the system prefix, or include them in tools.context.load().
  pi.on('context', ({ messages }, ctx) => {
    const last = messages.at(-1);
    if (!last || (last.role !== 'user' && last.role !== 'toolResult' && last.role !== 'custom')) return;
    const content = typeof last.content === 'string' ? [{ type: 'text' as const, text: last.content }] : last.content;
    const note = { type: 'text' as const, text: '\n' + meter(ctx) };
    return { messages: [...messages.slice(0, -1), { ...last, content: [...content, note] }] };
  });
}
