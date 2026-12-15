import { createOpen } from '../open.ts';
import { createSearch } from '../search.ts';
import { Cache } from './cache.ts';
import {
  WebError,
  type Input,
  type WebCache,
  type Reader,
  type SearchContext,
  type SearchProvider,
} from './types.ts';

const common = ['type', 'refresh'];
const fields = {
  search: new Set([...common, 'query', 'queries', 'domain', 'limit', 'excludeDomains']),
  open_page: new Set([...common, 'url']),
};
export function createWeb(provider: SearchProvider | undefined, reader?: Reader, now = Date.now) {
  const stop = new AbortController();
  const cache: WebCache = new Cache(now);
  const open = createOpen(cache, reader);
  const search = createSearch(cache, provider);

  async function run(input: Input, caller?: AbortSignal, context: SearchContext = {}) {
    const cancellation = caller ? AbortSignal.any([stop.signal, caller]) : stop.signal;
    const signal = AbortSignal.any([cancellation, AbortSignal.timeout(20000)]);
    signal.throwIfAborted();
    if (!input || (input.type !== 'search' && input.type !== 'open_page'))
      throw new WebError('Use search or open_page.');
    if (Object.keys(input).some((k) => !fields[input.type].has(k)))
      throw new WebError('Unexpected parameter for this action.');
    if (input.refresh !== undefined && typeof input.refresh !== 'boolean')
      throw new WebError('refresh must be boolean.');
    return input.type === 'search'
      ? search(input, signal, context, cancellation)
      : open(input, signal);
  }
  return {
    run,
    stats: () => cache.stats(),
    close() {
      stop.abort();
      cache.clear();
    },
  };
}
