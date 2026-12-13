export interface WeeklyQuota {
  weeklyRemainingPercent?: number;
  hideWeeklyQuota?: boolean;
  overageBalanceUsd?: number;
}

export type QuotaTone = 'success' | 'warning' | 'error';

export interface StatusTheme {
  fg(color: QuotaTone | 'muted', text: string): string;
}

const tokenCount = new Intl.NumberFormat('en-US');

/** Pick a semantic color for a remaining-quota percentage. */
export function quotaTone(remainingPercent: number): QuotaTone {
  if (remainingPercent <= 10) return 'error';
  if (remainingPercent <= 25) return 'warning';
  return 'success';
}

export function formatContext(percent: number | null, tokens: number | null, theme: StatusTheme): string {
  const tone = percent === null || percent < 70 ? 'muted' : percent < 90 ? 'warning' : 'error';
  return theme.fg(tone, tokens === null ? '?' : tokenCount.format(tokens));
}

/** Eight cells, filled in proportion to remaining weekly allowance. */
export function quotaBar(remaining: number): string {
  const filled = Math.round(Math.max(0, Math.min(100, remaining)) * 8 / 100);
  return '━'.repeat(filled) + '─'.repeat(8 - filled);
}

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export function formatQuotaSegment(quota: WeeklyQuota, theme: StatusTheme, compact = false): string {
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
