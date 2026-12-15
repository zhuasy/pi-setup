import { limiter } from './internal/cache.ts';
import { excerpt, previewChars } from './internal/preview.ts';
import { mergeHits, validHits } from './internal/results.ts';
import {
  WebError,
  type Input,
  type WebCache,
  type ProviderHit,
  type SearchContext,
  type SearchProvider,
} from './internal/types.ts';

function validate(input: Input) {
  if ((input.query === undefined) === (input.queries === undefined))
    throw new WebError('Use query or queries, not both.');
  const terms = input.query === undefined ? input.queries : [input.query];
  if (
    !Array.isArray(terms) ||
    terms.length < 1 ||
    terms.length > 3 ||
    terms.some((q) => typeof q !== 'string' || !q.trim() || q.length > 500)
  )
    throw new WebError('Supply 1–3 nonempty queries.');
  const queries = [...new Set(terms.map((q) => q.trim()))];
  const limit = input.limit === undefined ? 5 : input.limit;
  if (!Number.isInteger(limit) || limit < 1 || limit > 10) throw new WebError('limit must be 1–10.');
  const validDomain = (d: unknown): d is string =>
    typeof d === 'string' &&
    d.length <= 253 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(d.trim());
  const { domain, excludeDomains = [] } = input;
  if (
    (domain !== undefined && !validDomain(domain)) ||
    !Array.isArray(excludeDomains) ||
    excludeDomains.length > 20 ||
    !excludeDomains.every(validDomain)
  )
    throw new WebError('Expected bare domains, at most 20 exclusions.');
  return {
    type: 'search' as const,
    queries,
    limit,
    domain: domain?.trim().toLowerCase(),
    excluded: excludeDomains.map((d) => d.toLowerCase().trim()),
  };
}

/** tools.web.search — one queue per session, one cached request per distinct query. */
export function createSearch(cache: WebCache, provider: SearchProvider | undefined) {
  const searchSlot = limiter(3);
  return async function search(
    input: Input,
    signal: AbortSignal,
    context: SearchContext,
    cancellation = signal,
  ) {
    const args = validate(input);
    const { refresh = false } = input;
    if (!provider)
      throw new WebError('No search provider configured. open_page is available.', 'not_configured');
    const { queries, domain, limit } = args;
    const settled = await Promise.allSettled(
      queries.map((query) => {
        const request = { query, limit, ...(domain ? { domain } : {}) };
        return cache.read('search:' + JSON.stringify(request), 10 * 60_000, refresh, signal, (shared) =>
          searchSlot(shared, async () => {
            const response = await provider(request, shared, context);
            return validHits(response.results, domain, limit);
          }),
        );
      }),
    );
    // Only the internal deadline may leave us with usable partial results.
    cancellation.throwIfAborted();
    const groups: { query: string; hits: ProviderHit[] }[] = [];
    const errors: string[] = [];
    let authenticationRequired = false;
    for (const [i, group] of settled.entries()) {
      if (group.status === 'rejected') {
        if (signal.aborted && group.reason === signal.reason) {
          errors.push(`Query ${i + 1}: search timed out.`);
          continue;
        }
        if (group.reason instanceof WebError) {
          errors.push(group.reason.message);
          if (group.reason.code === 'authentication_required') authenticationRequired = true;
          continue;
        }
        // Provider exceptions may contain URLs, headers or secrets. Expose status codes only.
        const status =
          group.reason instanceof Error && /\bHTTP ([45]\d\d)\b/.exec(group.reason.message)?.[1];
        errors.push(`Query ${i + 1}: search failed${status ? ` (HTTP ${status})` : ''}.`);
        continue;
      }
      groups.push({ query: queries[i], hits: group.value.value });
    }
    if (errors.length === queries.length) {
      signal.throwIfAborted();
      if (authenticationRequired) throw new WebError(errors.join('\n'), 'authentication_required');
      throw new WebError(
        errors.join('\n'),
        errors.some((e) => e.includes('HTTP 429')) ? 'rate_limited' : 'network_error',
      );
    }
    const results = mergeHits(groups, args.excluded);
    const perHit = Math.floor(previewChars / Math.max(1, results.length));
    const preview = results
      .map((r, i) => `[${i + 1}] ${r.title}\n${r.url}\n${excerpt(r.snippet, perHit)}`)
      .join('\n\n');
    const cached = settled.every((s) => s.status === 'fulfilled' && s.value.state === 'hit');
    const data = { type: args.type, queries, results, errors, cached };
    return { data, text: [...errors, preview].filter(Boolean).join('\n\n') || 'No results.' };
  };
}
