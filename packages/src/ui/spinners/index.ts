import { existsSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getAgentDir, type ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { truncateToWidth } from '@earendil-works/pi-tui';
import { frames } from './frames.ts';

export const spinners = [
  { label: 'Star', frames: Array.from('✳✶✻✽✻✶✳✢·✢') },
  ...Object.entries(frames).map(([label, frames]) => ({ label, frames })),
];
type Spinner = typeof spinners[number];
const off: Spinner = { label: 'Off', frames: [] };

export function frameAt(spinner: Spinner, ms: number) {
  if (spinner === off) return '';
  return spinner.frames[Math.floor(ms / 160) % spinner.frames.length];
}

export function registerSpinner(pi: ExtensionAPI) {
  const flag = join(getAgentDir(), 'spinner.disabled');
  const choices = [undefined, off, ...spinners];
  let pinned: Spinner | undefined;
  pi.on('session_start', () => { pinned = existsSync(flag) ? off : undefined; });

  pi.registerCommand('spinner', {
    description: 'Preview spinners, turn them off, or choose shuffle, star, or a listed ID',
    async handler(args, ctx) {
      function select(next: Spinner | undefined) {
        const wasOff = pinned === off;
        pinned = next;
        try {
          if (next === off) writeFileSync(flag, '', { flag: 'a', mode: 0o600 });
          else if (wasOff) rmSync(flag, { force: true });
        } catch (error) {
          ctx.ui.notify('Spinner changed for this session only. Could not save preference: ' + error, 'warning');
        }
      }

      const name = args.trim().toLowerCase();
      if (name) {
        const match = choices.find(item => item?.label.toLowerCase() === name);
        if (!match && name !== 'shuffle') {
          ctx.ui.notify('Usage: /spinner [off | shuffle | star | ID]. Run /spinner to see available IDs.', 'warning');
          return;
        }
        select(match);
        ctx.ui.notify(match ? 'Spinner: ' + match.label : 'Spinner: shuffle each run');
        return;
      }
      if (!ctx.hasUI) return;
      const selected = await ctx.ui.custom<Spinner | undefined>((tui, theme, keys, done) => {
        let index = choices.indexOf(pinned);
        const page = () => Math.max(1, Math.min(choices.length, tui.terminal.rows - 5));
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
              const label = !item ? 'Shuffle each run' : item === off ? 'Off · text only'
                : item.label.padEnd(6) + frameAt(item, ms);
              return theme.fg(active ? 'text' : 'muted', (active ? '› ' : '  ') + label);
            });
            return [
              theme.fg('muted', '  Working spinner · Off is remembered'),
              ...rows,
              theme.fg('dim', '  ↑↓ Move   PgUp/PgDn Page   Enter Apply   Esc Cancel'),
            ].map(line => truncateToWidth(line, width, '…'));
          },
        };
      });
      if (selected !== pinned) select(selected);
    },
  });

  return () => pinned ?? spinners[Math.floor(Math.random() * spinners.length)];
}
