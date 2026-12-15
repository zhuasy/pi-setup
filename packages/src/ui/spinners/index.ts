import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { truncateToWidth } from '@earendil-works/pi-tui';
import { frames } from './frames.ts';

export const spinners = [
  { label: 'Star', frames: Array.from('✳✶✻✽✻✶✳✢·✢') },
  ...Object.entries(frames).map(([label, frames]) => ({ label, frames })),
];
type Spinner = typeof spinners[number];

export function frameAt(spinner: Spinner, ms: number) {
  return spinner.frames[Math.floor(ms / 160) % spinner.frames.length];
}

export function registerSpinner(pi: ExtensionAPI) {
  let pinned: Spinner | undefined;
  pi.on('session_start', () => { pinned = undefined; });

  pi.registerCommand('spinner', {
    description: 'Preview one-cell spinners or choose shuffle, star, or a listed ID for this session',
    async handler(args, ctx) {
      const name = args.trim().toLowerCase();
      if (name) {
        const match = spinners.find(item => item.label.toLowerCase() === name);
        if (!match && name !== 'shuffle') {
          ctx.ui.notify('Usage: /spinner [shuffle | star | ID]. Run /spinner to see available IDs.', 'warning');
          return;
        }
        pinned = match;
        ctx.ui.notify(match ? 'Spinner: ' + match.label : 'Spinner: shuffle each run');
        return;
      }
      if (!ctx.hasUI) return;
      const choices = [undefined, ...spinners];
      pinned = await ctx.ui.custom<Spinner | undefined>((tui, theme, keys, done) => {
        let index = choices.indexOf(pinned);
        const page = () => Math.max(1, Math.min(10, tui.terminal.rows - 5));
        const timer = setInterval(() => tui.requestRender(), 160);
        return {
          capturesViewportInput: true,
          dispose() { clearInterval(timer); },
          invalidate() {},
          handleInput(data) {
            if (keys.matches(data, 'tui.select.cancel')) return done(pinned);
            if (keys.matches(data, 'tui.select.confirm')) return done(choices[index]);
            if (keys.matches(data, 'tui.select.up')) index = (index + choices.length - 1) % choices.length;
            if (keys.matches(data, 'tui.select.down')) index = (index + 1) % choices.length;
            if (keys.matches(data, 'tui.select.pageUp')) index = Math.max(0, index - page());
            if (keys.matches(data, 'tui.select.pageDown')) index = Math.min(choices.length - 1, index + page());
            tui.requestRender();
          },
          render(width) {
            const start = Math.min(Math.floor(index / page()) * page(), choices.length - page());
            const ms = performance.now();
            const rows = choices.slice(start, start + page()).map((item, i) => {
              const active = start + i === index;
              const label = item ? item.label.padEnd(6) + frameAt(item, ms) : 'Shuffle each run';
              return theme.fg(active ? 'text' : 'muted', (active ? '› ' : '  ') + label);
            });
            return [
              theme.fg('muted', '  Working spinner · this session'),
              ...rows,
              theme.fg('dim', '  ↑↓ Move   PgUp/PgDn Page   Enter Apply   Esc Cancel'),
            ].map(line => truncateToWidth(line, width, '…'));
          },
        };
      });
    },
  });

  return () => pinned ?? spinners[Math.floor(Math.random() * spinners.length)];
}
