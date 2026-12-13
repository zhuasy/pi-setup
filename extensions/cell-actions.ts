import { copyToClipboard, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { picker } from '../lib/cell-picker.ts';
import { sources } from '../lib/cell-source.ts';

export function osc52(text: string): string {
  // Match Pi's 100,000 encoded byte limit. Never silently truncate source.
  if (Buffer.byteLength(text) > 75_000) throw new Error('Selection exceeds OSC 52 limit (75 KB)');
  return '\x1b]52;c;' + Buffer.from(text).toString('base64') + '\x07';
}

export default function cellActions(pi: ExtensionAPI) {
  pi.registerCommand('copy-source', {
    description: 'Copy branch messages, code, tool inputs/outputs or a table rectangle',
    async handler(_args, ctx) {
      if (!ctx.hasUI) return;
      const items = sources(ctx.sessionManager.getBranch());
      if (!items.length) return ctx.ui.notify('No text sources on this branch', 'info');
      const text = await ctx.ui.custom<string | undefined>((tui, theme, _kb, done) =>
        picker(items, tui, theme, done));
      if (text === undefined) return;
      try {
        // A native clipboard on the Rex host may not be the user's clipboard.
        if (process.env.REX_SESSION || process.env.PI_REX_CHILD === '1' || process.env.TERM_PROGRAM?.toLowerCase() === 'rex') {
          process.stdout.write(osc52(text));
          ctx.ui.notify('Sent selection to Rex via OSC 52', 'info');
        } else {
          await copyToClipboard(text);
          ctx.ui.notify('Copied selection', 'info');
        }
      } catch (error) {
        ctx.ui.notify('Copy failed: ' + String(error), 'error');
      }
    },
  });
}
