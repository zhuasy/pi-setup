/** Plain-text quota details for /devin-status. */
import type { DevinQuota } from './cloud-direct/index.js';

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
    parts.push(
      `weekly=${Math.round(quota.weeklyRemainingPercent)}% left${reset ? ` (resets ${reset})` : ''}`,
    );
  }
  if (quota.overageBalanceUsd !== undefined && quota.overageBalanceUsd > 0) {
    parts.push(`overage=$${quota.overageBalanceUsd.toFixed(2)}`);
  }
  return parts.length > 0 ? parts.join(', ') : undefined;
}
