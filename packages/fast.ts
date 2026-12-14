import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';

const modelId = 'gpt-6.3-astra';

function supportsFast(model: ExtensionContext['model']) {
  return model?.provider === 'openai-codex' && model.id === modelId;
}

export default function fastMode(pi: ExtensionAPI) {
  let enabled = false;

  function setFast(ctx: ExtensionContext, value: boolean) {
    enabled = value;
    ctx.ui.setStatus('codex-fast', enabled ? 'Fast' : undefined);
  }

  // Priority consumes extra quota. Don't carry consent across sessions or model switches.
  pi.on('session_start', (_, ctx) => setFast(ctx, false));
  pi.on('model_select', ({ model }, ctx) => {
    if (enabled && !supportsFast(model)) setFast(ctx, false);
  });

  pi.registerCommand('fast', {
    description: 'Toggle GPT-6.3 Astra priority on OpenAI Codex (increased usage): /fast [on|off|status]',
    async handler(args, ctx) {
      const action = args.trim().toLowerCase();
      if (!['', 'on', 'off', 'status'].includes(action)) {
        ctx.ui.notify('Usage: /fast [on|off|status]', 'warning');
        return;
      }
      if (!supportsFast(ctx.model)) {
        ctx.ui.notify('Fast requires /model openai-codex/' + modelId, 'warning');
        return;
      }
      if (action !== 'status') setFast(ctx, action === '' ? !enabled : action === 'on');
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
