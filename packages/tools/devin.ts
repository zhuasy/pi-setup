import { Type } from 'typebox';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { readQuotaOnce } from '../pi-better-devin-auth/src/cloud-direct/quota.ts';

const percent = (n?: number, hidden?: boolean) =>
  !hidden && n !== undefined && Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : null;

function result(status: 'ok' | 'unavailable' | 'declined', daily: number | null = null, weekly: number | null = null) {
  const data = { status, daily, weekly };
  return { content: [{ type: 'text' as const, text: JSON.stringify(data) }], structuredContent: data, details: undefined };
}

export default function devin(pi: ExtensionAPI) {
  if (process.env.PI_DEVIN_QUOTA !== '1') return;
  let pending: AbortController | undefined;
  const cancel = () => pending?.abort();
  pi.on('session_shutdown', cancel);
  pi.on('session_tree', cancel);
  const field = Type.Union([Type.Integer({ minimum: 0, maximum: 100 }), Type.Null()]);
  pi.registerTool({
    exposure: 'codemode',
    namespace: { name: 'devin', description: 'User-confirmed Devin account operations.' },
    name: 'devin__quota',
    label: 'Check remaining Devin quota',
    description: 'Ask once in the terminal to share remaining daily and weekly percentages. Null means hidden or unknown.',
    parameters: Type.Object({}, { additionalProperties: false }),
    outputSchema: Type.Object({
      status: Type.Union([Type.Literal('ok'), Type.Literal('unavailable'), Type.Literal('declined')]),
      daily: field, weekly: field,
    }),
    async execute(_id, _args, caller, _update, ctx) {
      if (!ctx.hasUI || ctx.mode !== 'tui' || pending || caller?.aborted) return result('unavailable');
      pending = new AbortController();
      const signals = [pending.signal, AbortSignal.timeout(60_000)];
      if (caller) signals.push(caller);
      const signal = AbortSignal.any(signals);
      try {
        // No credential access (including token refresh) until explicit, one-use consent.
        const allow = 'Share once';
        const answer = await ctx.ui.select(
          'Check Devin quota at server.codeium.com and share remaining percentages with the model?',
          ['Cancel', allow], { signal, blockedKind: 'permission' },
        );
        if (answer !== allow || signal.aborted) return result('declined');
        const key = await ctx.modelRegistry.getApiKeyForProvider('devin');
        if (!key || signal.aborted) return result('unavailable');
        const quota = await readQuotaOnce(key, signal);
        if (signal.aborted) return result('unavailable');
        return result('ok',
          percent(quota.dailyRemainingPercent, quota.hideDailyQuota),
          percent(quota.weeklyRemainingPercent, quota.hideWeeklyQuota));
      } catch {
        // Provider and authorization errors may include response bodies or credentials.
        return result('unavailable');
      } finally {
        pending = undefined;
      }
    },
  });
}
