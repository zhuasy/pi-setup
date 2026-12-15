import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requireTrustedOrigin } from '../internal/security.ts';

test('credential destinations require exact HTTPS origin and no userinfo', () => {
  const trusted = 'https://service.example';
  requireTrustedOrigin(new URL(trusted + '/api'), trusted);
  for (const url of [
    'http://service.example',
    'https://user@service.example',
    'https://service.example.bad.test',
    'https://service.example:1234',
    'https://example.com',
    'http://127.0.0.1',
  ]) {
    assert.throws(() => requireTrustedOrigin(new URL(url), trusted), /refused/);
  }
});
