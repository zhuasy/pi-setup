import { homedir } from 'node:os';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { ExtensionAPI, ExtensionContext } from '@earendil-works/pi-coding-agent';
import { truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
import { formatContext, formatQuotaSegment, type WeeklyQuota } from './footer-format.ts';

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

// Recalculate only when the active branch changes, not on every streaming frame.
function providerCosts(ctx: ExtensionContext) {
  let leaf: string | null | undefined;
  const totals = new Map<string, number>();
  return (provider: string) => {
    const next = ctx.sessionManager.getLeafId();
    if (leaf !== next) {
      leaf = next;
      totals.clear();
      for (const entry of ctx.sessionManager.getBranch()) {
        if (entry.type !== 'message' || entry.message.role !== 'assistant') continue;
        const { provider: id, usage } = entry.message;
        const amount = usage?.cost?.total;
        if (typeof amount !== 'number' || !Number.isFinite(amount)) continue;
        totals.set(id, (totals.get(id) ?? 0) + amount);
      }
    }
    const cost = totals.get(provider);
    return cost === undefined ? '' : '$' + cost.toFixed(2);
  };
}

export function registerFooter(pi: ExtensionAPI) {
  let quota: WeeklyQuota | undefined;
  let draw: (width: number, border: (s: string) => string) => string = (width) => '─'.repeat(width);
  let rerender: (() => void) | undefined;
  pi.events.on('devin:quota', (value) => {
    quota = value as WeeklyQuota | undefined;
    rerender?.();
  });
  pi.on('model_select', () => rerender?.());
  pi.on('session_start', (_event, ctx) => {
    if (!ctx.hasUI) return;
    const costFor = providerCosts(ctx);
    ctx.ui.setFooter((tui, theme) => {
      rerender = () => tui.requestRender();
      draw = (width, border) => {
        if (width < 5) return border('─'.repeat(width));
        const usage = ctx.getContextUsage();
        const context = formatContext(
          usage?.percent ?? null,
          usage?.contextWindow ?? ctx.model?.contextWindow ?? 0,
          theme,
        );
        const provider = ctx.model?.provider;
        const devin = provider === 'devin';
        const cost = provider && !devin ? costFor(provider) : '';
        const model = theme.fg('accent', ctx.model?.id || 'no-model');
        const thinking = ctx.model?.reasoning ? theme.fg('dim', pi.getThinkingLevel()) : '';
        const meter = devin && quota ? formatQuotaSegment(quota, theme) : theme.fg('muted', cost);
        const shortMeter = devin && quota ? formatQuotaSegment(quota, theme, true) : meter;
        const cwd = formatCwd(ctx.cwd).replace(/[\x00-\x1f\x7f]/g, ' ');
        const reserve = Math.min(8, visibleWidth(cwd)) + 7;
        const variants = [
          [model, thinking, context, meter],
          [model, thinking, context, shortMeter],
          [model, context, shortMeter],
          [model, context],
          [context],
        ].map((parts) => parts.filter(Boolean).join('  '));
        const right =
          variants.find((line) => visibleWidth(line) + reserve <= width) ??
          variants.find((line) => visibleWidth(line) + 4 <= width);
        if (!right) return border('─ ') + truncateToWidth(context, width - 4, '', true) + border(' ─');
        const space = width - visibleWidth(right);
        // Spend spare space on symmetric margins before shortening any label.
        const extra = Math.max(0, Math.min(2, Math.floor((space - visibleWidth(cwd) - 9) / 2)));
        const edge = '─'.repeat(1 + extra);
        const path = fitPath(cwd, space - 7 - extra * 2);
        const left = path ? border(edge + ' ') + theme.fg('muted', path) + ' ' : '';
        return left + border('─'.repeat(space - visibleWidth(left) - 3 - extra)) + ' ' + right + border(' ' + edge);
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
