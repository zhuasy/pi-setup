import { DEFAULT_COMPACTION_SETTINGS, type ExtensionAPI, type ExtensionContext } from '@earendil-works/pi-coding-agent';

function meter(ctx: ExtensionContext, pi: ExtensionAPI) {
  const context = ctx.getContextUsage();
  const start = Date.parse(ctx.sessionManager.getHeader()?.timestamp ?? '');
  let turns = 0;
  let totalTokens = 0;
  let cost = 0;
  let priced = false;
  for (const entry of ctx.sessionManager.getBranch()) {
    // Pi's session stats, restricted to this branch. Only assistants count as turns.
    let usage;
    if (entry.type === 'message') {
      const { message } = entry;
      if (message.role === 'assistant') turns++;
      else if (message.role !== 'toolResult') continue;
      usage = message.usage;
    } else if (entry.type === 'usage' || entry.type === 'compaction' || entry.type === 'branch_summary') {
      usage = entry.usage;
    }
    if (!usage) continue;
    const tokens = (usage.input ?? 0) + (usage.output ?? 0) + (usage.cacheRead ?? 0) + (usage.cacheWrite ?? 0);
    totalTokens += tokens || usage.totalTokens || 0;
    const total = usage.cost?.total;
    if (Number.isFinite(total)) {
      cost += total;
      priced = true;
    }
  }
  const used = context?.tokens;
  const capacity = context?.contextWindow ?? ctx.model?.contextWindow;
  const compaction = pi.getSettings?.().compaction;
  const key = ctx.model && `${ctx.model.provider}/${ctx.model.id}`;
  const reserve = (key ? compaction?.modelOverrides?.[key]?.reserveTokens : undefined)
    ?? compaction?.reserveTokens ?? DEFAULT_COMPACTION_SETTINGS.reserveTokens;
  const limit = (capacity ?? 0) - reserve;
  const warn = compaction?.enabled !== false && limit > 0 && used != null && used >= limit * 0.8;
  const age = Number.isFinite(start) ? Math.max(0, Math.floor((Date.now() - start) / 1000)) : null;
  return [
    `[Pi meter] turn ${turns + 1}`,
    `context ~${used ?? '?'}/${capacity ?? '?'}`,
    ...(warn ? [`Auto-compaction near ${limit} tokens. Consider trimming older context now.`] : []),
    `${totalTokens} tokens total`,
    ...(!priced ? [] : [`~$${cost.toFixed(3)}`]),
    ...(age === null ? [] : [`${age}s elapsed`]),
  ].join(' | ');
}

export default function register(pi: ExtensionAPI) {
  // Codex can send only the new suffix if every previous input stays byte-identical.
  // Keep readings, never messages, and apply them after Pi restores system updates.
  const readings = new Map<number, { timestamp: number; text: string }>();
  const reset = () => readings.clear();
  pi.on('session_start', reset);
  pi.on('session_compact', reset);
  pi.on('session_tree', reset);
  pi.on('model_select', reset);
  pi.on('context_with_system', ({ messages }, ctx) => {
    const tail = messages.length - 1;
    const last = messages[tail];
    if (!last || (last.role !== 'user' && last.role !== 'toolResult' && last.role !== 'custom')) return;
    if (ctx.model?.api !== 'openai-codex-responses') reset();
    readings.set(tail, { timestamp: last.timestamp, text: '\n' + meter(ctx, pi) });
    const output = messages.slice();
    for (const [index, note] of readings) {
      const msg = messages[index];
      if (msg?.timestamp !== note.timestamp ||
          (msg.role !== 'user' && msg.role !== 'toolResult' && msg.role !== 'custom')) {
        readings.delete(index);
        continue;
      }
      const content = typeof msg.content === 'string' ? [{ type: 'text' as const, text: msg.content }] : msg.content;
      output[index] = { ...msg, content: [...content, { type: 'text', text: note.text }] };
    }
    return { messages: output };
  });
}
