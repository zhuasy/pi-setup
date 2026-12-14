import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';

const modelId = 'gpt-6.3-astra';

function supportsFast(model: ExtensionContext['model']) {
  return model?.provider === 'openai-codex' && model.id === modelId;
}

export default function fastMode(pi: ExtensionAPI) {
  let enabled = false;

  function setFast(ctx: ExtensionContext, value: boolean) {
    enabled = value;
    ctx.ui.setStatus('codex-fast', enabled ? 'fast' : undefined);
  }

  // Priority consumes extra quota. Don't carry consent across sessions or model switches.
  pi.on('session_start', (_, ctx) => setFast(ctx, false));
  pi.on('model_select', ({ model }, ctx) => {
    if (enabled && !supportsFast(model)) setFast(ctx, false);
  });

  pi.registerCommand('fast', {
    description: 'Toggle GPT-6.3 Astra priority on OpenAI Codex (increased usage)',
    async handler(args, ctx) {
      if (args.trim()) {
        ctx.ui.notify('Usage: /fast', 'warning');
        return;
      }
      if (!supportsFast(ctx.model)) {
        ctx.ui.notify('Fast requires /model openai-codex/' + modelId, 'warning');
        return;
      }
      setFast(ctx, !enabled);
      ctx.ui.notify(enabled ? 'Fast on: requesting priority (increased usage).' : 'Fast off.', 'info');
    },
  });

  pi.on('before_provider_request', ({ payload }, ctx) => {
    if (!enabled || !supportsFast(ctx.model)) return;
    if (payload && typeof payload === 'object' && 'model' in payload && payload.model === modelId) {
      return { ...payload, service_tier: 'priority' };
    }
  });
}
