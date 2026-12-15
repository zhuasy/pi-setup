import { limiter } from './internal/cache.ts';
import { excerpt, previewChars } from './internal/preview.ts';
import { readPage } from './internal/extract.ts';
import { webUrl } from './internal/network.ts';
import { WebError, type Input, type WebCache, type Page, type Reader } from './internal/types.ts';

/** tools.web.open — read a public URL without calling search. */
export function createOpen(cache: WebCache, reader: Reader = readPage) {
  const fetchSlot = limiter(5);
  return async function open(input: Input, signal: AbortSignal) {
    if (typeof input.url !== 'string' || !input.url.trim() || input.url.length > 4096)
      throw new WebError('Provide a public HTTP(S) URL.');
    const target = webUrl(input.url);
    const { refresh = false } = input;
    const { value, state } = await cache
      .read<Page>(
        'page:' + target.href,
        30 * 60_000,
        refresh,
        signal,
        (shared, previous) =>
          fetchSlot(shared, async () => {
            try {
              return await reader(target, shared, previous);
            } catch (e) {
              if (
                e instanceof WebError &&
                ['extraction_failed', 'javascript_required', 'authentication_required'].includes(e.code)
              )
                cache.extractionFailed();
              throw e;
            }
          }),
        (page) => ({
          ...page.http,
          key: 'page:' + page.url,
          retain: !!(page.http?.etag || page.http?.lastModified),
        }),
      )
      .catch((e) => {
        signal.throwIfAborted();
        throw e instanceof WebError ? e : new WebError('Unable to read this page.', 'network_error');
      });
    signal.throwIfAborted();
    // Strings are immutable. Only the records in these arrays need isolating from callers.
    const { http: _, links, headings = [], items, ...page } = value;
    const data = {
      type: 'open_page' as const,
      ...page,
      links: links.map((link) => ({ ...link })),
      headings: headings.map((heading) => ({ ...heading })),
      ...(items ? { items: items.map((item) => ({ ...item })) } : {}),
      length: page.text.length,
      revalidated: state === 'revalidated',
      cached: state === 'hit',
    };
    return { data, text: `${page.title}\n${page.url}\n${excerpt(page.text, previewChars)}` };
  };
}
