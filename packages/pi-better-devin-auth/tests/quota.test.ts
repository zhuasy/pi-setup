import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { clearCachedQuota, getCachedQuota, parseUserStatusResponse } from '../src/cloud-direct/quota.js';
import {
  formatContext,
  formatQuotaSegment,
  formatTokens,
  quotaBar,
  quotaTone,
} from '../../../lib/footer-format.js';
import { formatQuotaSummary, formatResetIn } from '../src/quota-format.js';

it('shows three significant digits for compact context windows', () => {
  assert.equal(formatTokens(1_050_000), '1.05M');
  assert.equal(formatTokens(999_999), '1.00M');
  assert.equal(formatTokens(32_768), '32.8k');
  assert.equal(formatTokens(128_000), '128k');
});

const plainTheme = {
  fg: (color: string, text: string) => `<${color}>${text}</${color}>`,
  bold: (text: string) => `<b>${text}</b>`,
};

const samplePayload = {
  userStatus: {
    teamsTier: 'TEAMS_TIER_DEVIN_MAX',
    planStatus: {
      planInfo: {
        planName: 'Max',
        teamsTier: 'TEAMS_TIER_DEVIN_MAX',
        billingStrategy: 'BILLING_STRATEGY_QUOTA',
        hideDailyQuota: true,
      },
      dailyQuotaRemainingPercent: 100,
      weeklyQuotaRemainingPercent: 97,
      overageBalanceMicros: '5010000000',
      dailyQuotaResetAtUnix: '1795680000',
      weeklyQuotaResetAtUnix: '1795939200',
    },
  },
};

describe('parseUserStatusResponse', () => {
  it('extracts plan, weekly/daily quota, reset times, and overage USD', () => {
    const q = parseUserStatusResponse(samplePayload, 1000);
    assert.equal(q.planName, 'Max');
    assert.equal(q.teamsTier, 'TEAMS_TIER_DEVIN_MAX');
    assert.equal(q.dailyRemainingPercent, 100);
    assert.equal(q.weeklyRemainingPercent, 97);
    assert.equal(q.hideDailyQuota, true);
    assert.equal(q.overageBalanceUsd, 5010);
    assert.equal(q.weeklyResetAtUnix, 1795939200);
    assert.equal(q.fetchedAt, 1000);
  });
});

describe('getCachedQuota', () => {
  beforeEach(() => clearCachedQuota());

  it('fetches GetUserStatus and caches per account', async () => {
    let calls = 0;
    const fakeFetch: typeof fetch = async (input, init) => {
      calls++;
      assert.ok(String(input).endsWith('/exa.seat_management_pb.SeatManagementService/GetUserStatus'));
      const body = JSON.parse(String(init?.body)) as { metadata: { api_key: string } };
      assert.equal(body.metadata.api_key, 'test-key');
      return new Response(JSON.stringify(samplePayload), { status: 200 });
    };

    const first = await getCachedQuota('test-key', 'https://example.test', undefined, fakeFetch);
    const second = await getCachedQuota('test-key', 'https://example.test', undefined, fakeFetch);
    assert.equal(calls, 1);
    assert.equal(first.weeklyRemainingPercent, 97);
    assert.equal(second.weeklyRemainingPercent, 97);
  });
});

describe('quota formatting', () => {
  it('picks green/yellow/red tones by remaining percentage', () => {
    assert.equal(quotaTone(97), 'success');
    assert.equal(quotaTone(20), 'warning');
    assert.equal(quotaTone(5), 'error');
  });

  it('depletes the bar as the weekly allowance is consumed', () => {
    assert.equal(quotaBar(0), '────────');
    assert.equal(quotaBar(38), '━━━─────');
    assert.equal(quotaBar(100), '━━━━━━━━');
  });

  it('formats reset durations compactly', () => {
    const now = 1_795_600_000_000;
    assert.equal(formatResetIn(1_795_600_000 + 3 * 86_400 + 4 * 3600, now), '3d 4h');
    assert.equal(formatResetIn(1_795_600_000 + 5 * 3600 + 12 * 60, now), '5h 12m');
    assert.equal(formatResetIn(1_795_600_000 + 9 * 60, now), '9m');
  });

  it('shows remaining quota until exhausted, then the overage balance', () => {
    const q = parseUserStatusResponse(samplePayload, 1000);
    assert.equal(formatQuotaSegment(q, plainTheme), '<muted>wk </muted><success>━━━━━━━━ 97%</success>');
    const low = { ...q, weeklyRemainingPercent: 0.2 };
    assert.equal(formatQuotaSegment(low, plainTheme, true), '<muted>wk </muted><error>1%</error>');
    const empty = { ...q, weeklyRemainingPercent: 0 };
    assert.equal(formatQuotaSegment(empty, plainTheme), '<success>$5,010.00 left</success>');
    assert.equal(formatQuotaSegment({ ...empty, overageBalanceUsd: 0 }, plainTheme), '<error>$0.00 left</error>');
    assert.equal(formatQuotaSegment({ ...empty, hideWeeklyQuota: true }, plainTheme), '');
  });

  it('keeps context muted until 70% and warns at 90%', () => {
    assert.equal(formatContext(5.7, 1050000, plainTheme), '<muted>5.7%/1.05M</muted>');
    assert.equal(formatContext(70, 1050000, plainTheme), '<warning>70.0%/1.05M</warning>');
    assert.equal(formatContext(90, 1050000, plainTheme), '<error>90.0%/1.05M</error>');
  });

  it('formats plain summary for /devin-status', () => {
    const q = parseUserStatusResponse(samplePayload, 1000);
    const now = (1795939200 - 3600) * 1000;
    assert.equal(
      formatQuotaSummary(q, now),
      'plan=Max, weekly=97% left (resets 1h), overage=$5010.00',
    );
  });
});
