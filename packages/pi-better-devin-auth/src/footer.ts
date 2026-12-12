/** One-row Devin footer. Detailed quota information stays in /devin-status. */
import { homedir } from 'node:os';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
import type { DevinQuota } from './cloud-direct/index.js';
import { formatContext, formatQuotaSegment } from './quota-format.js';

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

export function installDevinFooter(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  getQuota: () => DevinQuota | undefined,
  providerId: string,
): { requestRender: () => void } {
  let rerender: (() => void) | undefined;

  ctx.ui.setFooter((tui, theme) => {
    rerender = () => tui.requestRender();
    return {
      dispose() {
        rerender = undefined;
      },
      invalidate() {},
      render(width: number): string[] {
        if (width < 1) return [''];
        const usage = ctx.getContextUsage();
        const context = formatContext(usage?.percent ?? null, usage?.contextWindow ?? ctx.model?.contextWindow ?? 0, theme);
        const quota = ctx.model?.provider === providerId ? getQuota() : undefined;
        const model = theme.fg('accent', ctx.model?.id || 'no-model');
        const thinking = ctx.model?.reasoning ? theme.fg('dim', pi.getThinkingLevel()) : '';
        const meter = quota ? formatQuotaSegment(quota, theme) : '';
        const shortMeter = quota ? formatQuotaSegment(quota, theme, true) : '';
        const cwd = formatCwd(ctx.cwd).replace(/[\x00-\x1f\x7f]/g, ' ');
        const reserve = Math.min(8, visibleWidth(cwd)) + 2;
        const variants = [
          [model, thinking, context, meter],
          [model, thinking, context, shortMeter],
          [model, context, shortMeter],
          [model, context],
          [context],
        ].map(parts => parts.filter(Boolean).join('  '));
        const right = variants.find(line => visibleWidth(line) + reserve <= width)
          ?? variants.find(line => visibleWidth(line) <= width);
        if (!right) return [truncateToWidth(context, width, '')];
        const space = width - visibleWidth(right);
        const path = fitPath(cwd, space - 2);
        return [theme.fg('muted', path) + ' '.repeat(space - visibleWidth(path)) + right];
      },
    };
  });
  return { requestRender: () => rerender?.() };
}
