import { homedir } from 'node:os';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { ExtensionAPI, ReadonlyFooterDataProvider } from '@earendil-works/pi-coding-agent';
import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
import { FooterEditor, ice } from './footer-editor.ts';
import { registerWorking } from './working.ts';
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

function tokens(value: number) {
  return value < 1000 ? String(value) : Number((value / 1000).toFixed(1)) + 'k';
}

export function registerFooter(pi: ExtensionAPI) {
  const working = registerWorking(pi);
  let rerender: (() => void) | undefined;
  pi.on('model_select', () => rerender?.());
  pi.on('session_start', (_event, ctx) => {
    if (!ctx.hasUI) return;
    let editor: FooterEditor | undefined;
    let footerData: ReadonlyFooterDataProvider | undefined;
    const cwd = formatCwd(ctx.cwd).replace(/[\x00-\x1f\x7f]/g, ' ');

    ctx.ui.setEditorComponent((tui, theme, keys) => {
      editor = new FooterEditor(tui, theme, keys, { embedWorkingStatus: true, paddingX: 4 });
      editor.palette = ctx.ui.theme;
      editor.working = width => working(ctx.ui.theme, width);
      editor.modelLine = width => {
        const palette = ctx.ui.theme;
        const fast = footerData?.getExtensionStatuses().get('codex-fast');
        const agent = palette.style('Pi', { fg: ice, bold: true });
        const model = palette.fg('text', ctx.model?.id || 'no-model');
        const dot = palette.fg('dim', ' · ');
        const extra = [
          fast && palette.fg('muted', fast),
          ctx.model?.reasoning && palette.fg('warning', pi.getThinkingLevel()),
        ].filter(Boolean).join(dot);
        const full = model + (extra ? '  ' + extra : '');
        return [agent + dot + full, full, agent + dot + model, model].find(s => visibleWidth(s) <= width)
          ?? truncateToWidth(model, width);
      };
      return editor;
    });

    ctx.ui.setFooter((tui, theme, data) => {
      footerData = data;
      rerender = () => tui.requestRender();
      return {
        render(width) {
          const margin = width >= 30 ? 2 : 0;
          const room = width - 2 * margin;
          const usage = ctx.getContextUsage();
          const percent = formatContext(usage?.percent ?? null, theme);
          let right = truncateToWidth(percent, room, '');
          if (room > 43 && usage?.tokens != null) {
            const counts = tokens(usage.tokens) + ' / ' + tokens(usage.contextWindow);
            const full = theme.fg('muted', counts) + theme.fg('dim', ' · ') + percent;
            if (visibleWidth(full) <= room - 16) right = full;
          }
          const free = Math.max(0, room - visibleWidth(right) - 2);
          const status = editor?.status(free);
          const left = status ? truncateToWidth(status, free) : theme.fg('muted', fitPath(cwd, free));
          const gap = room - visibleWidth(left) - visibleWidth(right);
          return [' '.repeat(margin) + left + ' '.repeat(gap) + right];
        },
        invalidate() {},
        dispose() { rerender = undefined; },
      };
    });
  });
}
