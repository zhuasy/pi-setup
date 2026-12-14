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
  let draw: (width: number, border: (s: string) => string) => string = (width) => '─'.repeat(width);
  let rerender: (() => void) | undefined;
  pi.on('model_select', () => rerender?.());
  pi.on('session_start', (_event, ctx) => {
    if (!ctx.hasUI) return;
    ctx.ui.setFooter((tui, theme, data) => {
      rerender = () => tui.requestRender();
      draw = (width, border) => {
        if (width < 5) return border('─'.repeat(width));
        const percent = ctx.getContextUsage()?.percent ?? null;
        const fast = data.getExtensionStatuses().get('codex-fast');
        const model = theme.fg('accent', [ctx.model?.id || 'no-model', fast].filter(Boolean).join(' '));
        const thinking = ctx.model?.reasoning ? theme.fg('dim', pi.getThinkingLevel()) : '';
        const full = [model, thinking].filter(Boolean).join('  ');
        const short = formatContext(percent, theme);
        const cwd = pathLabel(ctx.cwd, width);
        const reserve = Math.min(8, visibleWidth(cwd)) + 7;
        const variants = [full + '  ' + short, model + '  ' + short];
        const right = variants.find(v => visibleWidth(v) + reserve <= width)
          ?? variants.find(v => visibleWidth(v) + 4 <= width) ?? short;
        const room = width - visibleWidth(right);
        if (room < 4) return truncateToWidth(short, width, '', true);
        const edge = Math.min(3, Math.max(1, Math.floor((room - visibleWidth(cwd) - 7) / 2)));
        const end = border('─'.repeat(edge));
        const path = fitPath(cwd, room - 2 * edge - 5);
        const start = path ? end + ' ' + theme.fg('muted', path) + ' ' : '';
        return start + border('─'.repeat(room - visibleWidth(start) - edge - 2)) + ' ' + right + ' ' + end;
      };
      return {
        render: () => [],
        invalidate() {},
        dispose() {
          rerender = undefined;
        },
      };
    });
  });
  return (width: number, border: (s: string) => string) => draw(width, border);
}
