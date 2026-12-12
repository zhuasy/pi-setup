/**
 * Formatting helpers for the colored single-line Devin footer (token stats +
 * remaining quota + model/thinking on one line) and for `/devin-status`.
 */

import type { DevinQuota } from './cloud-direct/index.js';

export type QuotaTone = 'success' | 'warning' | 'error';

export interface StatusTheme {
  fg(color: QuotaTone | 'muted', text: string): string;
}

/** Show compact context sizes with three significant digits. */
export function formatTokens(count: number): string {
  if (count < 1000) return count.toString();
  const rounded = Number(count.toPrecision(3));
  const scale = rounded >= 1_000_000 ? 1_000_000 : 1000;
  return (rounded / scale).toPrecision(3) + (scale === 1000 ? 'k' : 'M');
}

/** Pick a semantic color for a remaining-quota percentage. */
export function quotaTone(remainingPercent: number): QuotaTone {
  if (remainingPercent <= 10) return 'error';
  if (remainingPercent <= 25) return 'warning';
  return 'success';
}

export function formatContext(percent: number | null, window: number, theme: StatusTheme): string {
  const tone = percent === null || percent < 70 ? 'muted' : percent < 90 ? 'warning' : 'error';
  const usage = percent === null ? '?' : percent.toFixed(1) + '%';
  return theme.fg(tone, usage + '/' + (window ? formatTokens(window) : '?'));
}

/** Compact remaining-time string such as `3d 4h`, `5h 12m`, or `18m`. */
export function formatResetIn(resetAtUnix: number | undefined, nowMs = Date.now()): string | undefined {
  if (resetAtUnix === undefined) return undefined;
  const diffSec = Math.max(0, Math.floor(resetAtUnix - nowMs / 1000));
  if (diffSec === 0) return 'now';
  const days = Math.floor(diffSec / 86_400);
  const hours = Math.floor((diffSec % 86_400) / 3600);
  const mins = Math.floor((diffSec % 3600) / 60);
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  return `${Math.max(1, mins)}m`;
}

/** Eight cells, filled in proportion to remaining weekly allowance. */
export function quotaBar(remaining: number): string {
  const filled = Math.round(Math.max(0, Math.min(100, remaining)) * 8 / 100);
  return '━'.repeat(filled) + '─'.repeat(8 - filled);
}

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export function formatQuotaSegment(quota: DevinQuota, theme: StatusTheme, compact = false): string {
  const remaining = quota.weeklyRemainingPercent;
  if (quota.hideWeeklyQuota || remaining === undefined) return '';
  if (remaining <= 0 && quota.overageBalanceUsd !== undefined) {
    const balance = quota.overageBalanceUsd;
    return theme.fg(balance > 0 ? 'success' : 'error', dollars.format(balance) + ' left');
  }
  const pct = Math.max(remaining > 0 ? 1 : 0, Math.min(100, Math.round(remaining)));
  const bar = compact ? '' : quotaBar(pct) + ' ';
  return theme.fg('muted', 'wk ') + theme.fg(quotaTone(remaining), bar + pct + '%');
}

/** Plain-text summary appended to `/devin-status`. */
export function formatQuotaSummary(quota: DevinQuota, nowMs = Date.now()): string | undefined {
  const parts: string[] = [];
  if (quota.planName) parts.push(`plan=${quota.planName}`);
  if (!quota.hideDailyQuota && quota.dailyRemainingPercent !== undefined) {
    const reset = formatResetIn(quota.dailyResetAtUnix, nowMs);
    parts.push(`daily=${Math.round(quota.dailyRemainingPercent)}% left${reset ? ` (resets ${reset})` : ''}`);
  }
  if (!quota.hideWeeklyQuota && quota.weeklyRemainingPercent !== undefined) {
    const reset = formatResetIn(quota.weeklyResetAtUnix, nowMs);
    parts.push(`weekly=${Math.round(quota.weeklyRemainingPercent)}% left${reset ? ` (resets ${reset})` : ''}`);
  }
  if (quota.overageBalanceUsd !== undefined && quota.overageBalanceUsd > 0) {
    parts.push(`overage=$${quota.overageBalanceUsd.toFixed(2)}`);
  }
  return parts.length > 0 ? parts.join(', ') : undefined;
}
