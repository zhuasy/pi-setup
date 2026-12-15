import { homedir } from 'node:os';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
import { formatContext } from './footer-format.ts';

function formatCwd(cwd: string): string {
  const home = process.env.HOME || process.env.USERPROFILE || homedir();
  if (!home) return cwd;
  const resolvedCwd = resolve(cwd);
  const resolvedHome = resolve(home);
  const rel = relative(resolvedHome, resolvedCwd);
  const inside = rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel));
  if (!inside) return cwd;
  return rel === '' ? '~' : `~${sep}${rel}`;
}

function fitPath(path: string, width: number): string {
  if (width < 1) return '';
  if (visibleWidth(path) <= width) return path;
  const chars = Array.from(path);
  let tail = '';
  for (let i = chars.length - 1; i >= 0; i--) {
    if (visibleWidth(chars[i] + tail) >= width) break;
    tail = chars[i] + tail;
  }
  return '…' + tail;
}

export function pathLabel(cwd: string, width: number) {
  if (width < 24) return '';
  return fitPath(formatCwd(cwd).replace(/[\x00-\x1f\x7f]/g, ' '), Math.floor(width / 2) - 5);
}

export function registerFooter(pi: ExtensionAPI) {
  let rerender: (() => void) | undefined;
  pi.on('model_select', () => rerender?.());
  pi.on('session_start', (_event, ctx) => {
    if (!ctx.hasUI) return;
    ctx.ui.setFooter((tui, theme, data) => {
      rerender = () => tui.requestRender();
      return {
        render(width) {
          const inset = width >= 12 ? 3 : 0;
          const room = width - 2 * inset;
          const percent = ctx.getContextUsage()?.percent ?? null;
          const short = formatContext(percent, theme);
          const fast = data.getExtensionStatuses().get('codex-fast');
          const model = theme.fg('accent', [ctx.model?.id || 'no-model', fast].filter(Boolean).join(' '));
          const effort = ctx.model?.reasoning ? theme.fg('dim', pi.getThinkingLevel()) : '';
          const full = [model, effort, short].filter(Boolean).join('  ');
          const right = [full, model + '  ' + short].find(s => visibleWidth(s) <= room)
            ?? truncateToWidth(short, room, '');
          const free = room - visibleWidth(right) - 3;
          const cwd = pathLabel(ctx.cwd, width);
          const path = visibleWidth(cwd) <= free ? cwd : free >= 6 ? fitPath(cwd, free) : '';
          const prefix = path ? theme.fg('muted', path) + theme.fg('dim', ' · ') : '';
          const line = prefix + right;
          return [' '.repeat(Math.floor((width - visibleWidth(line)) / 2)) + line];
        },
        invalidate() {},
        dispose() { rerender = undefined; },
      };
    });
  });
}
