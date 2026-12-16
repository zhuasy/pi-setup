import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

// One temporary slot; no terminal interception, editor replacement or persistence.
export default function draft(pi: ExtensionAPI) {
  let parked = '';
  pi.on('session_shutdown', () => {
    parked = '';
  });
  pi.on('session_tree', (_, ctx) => {
    parked = '';
    if (ctx.hasUI) ctx.ui.setStatus('draft', undefined);
  });
  pi.on('session_start', (_, ctx) => {
    parked = '';
    if (ctx.hasUI) ctx.ui.setStatus('draft', undefined);
  });
  pi.registerShortcut('alt+s', {
    description: 'Park or restore a draft; swap if both slots contain text',
    handler(ctx) {
      if (!ctx.hasUI) return;
      const current = ctx.ui.getEditorText();
      if (!current && !parked) return;
      ctx.ui.setEditorText(parked);
      parked = current;
      ctx.ui.setStatus('draft', parked ? 'draft · Alt+S' : undefined);
    },
  });
}
