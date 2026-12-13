#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export function parseRequest(input, page) {
  const url = new URL(input);
  if (url.protocol !== 'https:' || url.username || url.password) throw Error('Expected a public HTTPS document URL');
  if (page !== undefined && (!Number.isSafeInteger(page) || page < 1)) throw Error('Expected a positive page number');
  return {
    input: url.href,
    settings: {
      model: 'r-1-latest',
      return_citations: true,
      ...(page === undefined ? {} : { page_range: { start: page, end: page } }),
    },
  };
}

export async function parseDocument(input, page, signal) {
  const body = JSON.stringify(parseRequest(input, page));
  const config = process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  const file = join(config, 'pi/credentials.encrypted/pi-reducto-api-key');
  const key = execFileSync('systemd-creds', ['decrypt', '--user', '--newline=no', file, '-'], { encoding: 'utf8' }).trim();
  const response = await fetch('https://platform.reducto.ai/parse', {
    method: 'POST', redirect: 'error', signal: AbortSignal.any([AbortSignal.timeout(120000), ...(signal ? [signal] : [])]),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body,
  });
  if (!response.ok) throw Error(`Reducto Parse HTTP ${response.status}`);
  return response.json();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [url, page] = process.argv.slice(2);
  if (!url) throw Error('Usage: node scripts/reducto-parse.mjs PUBLIC_HTTPS_URL [PAGE] > result.json');
  const result = await parseDocument(url, page === undefined ? undefined : Number(page));
  process.stdout.write(JSON.stringify(result) + '\n');
}
