import { WebError, type SearchProvider } from './types.ts';

const SEARCH_URL =
  'https://server.codeium.com/exa.api_server_pb.ApiServerService/GetWebSearchResults';

// The internal endpoint requires the IDE/extension metadata. These are the
// values used by the Windsurf client; the endpoint also accepts JSON.
const METADATA = {
  ideName: 'windsurf',
  ideVersion: '1.9600.41',
  extensionName: 'windsurf',
  extensionVersion: '1.9600.41',
  locale: 'en',
};

function nonEmpty(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

/** Search through Devin's hosted, Exa-backed endpoint using Pi's /login devin credential. */
export const devinSearch: SearchProvider = async ({ query, limit, domain }, signal, context) => {
  let apiKey: string | undefined;
  try {
    apiKey = await context.getApiKey?.('devin');
  } catch {
    throw new WebError(
      'Devin credentials are unavailable. Run /login devin.',
      'authentication_required',
    );
  }
  if (!apiKey)
    throw new WebError('Devin is not signed in. Run /login devin.', 'authentication_required');

  const response = await fetch(SEARCH_URL, {
    method: 'POST',
    redirect: 'error', // Never forward the credential-bearing POST to a redirect target.
    headers: {
      'content-type': 'application/json',
      'connect-protocol-version': '1',
      accept: 'application/json',
    },
    body: JSON.stringify({
      metadata: { apiKey, ...METADATA },
      query,
      limit,
      ...(domain ? { domain } : {}),
    }),
    signal,
  });
  if (!response.ok) throw new Error(`Devin search returned HTTP ${response.status}.`);

  const payload = (await response.json()) as { results?: unknown };
  if (!payload || !Array.isArray(payload.results))
    throw new Error('Devin search returned an invalid response.');

  const results: { title: string; url: string; snippet: string }[] = [];
  for (const row of payload.results) {
    if (!row || typeof row !== 'object') continue;
    const { title, url, summary } = row as Record<string, unknown>;
    if (typeof url !== 'string' || !url) continue;
    results.push({
      title: nonEmpty(title) ?? url,
      url,
      snippet: typeof summary === 'string' ? summary : '',
    });
  }
  return { results };
};
