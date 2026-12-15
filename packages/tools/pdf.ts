import { randomUUID } from 'node:crypto';
import { Type, type Static } from 'typebox';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';
import { parseFragment, type DefaultTreeAdapterMap } from 'parse5';
import { parseDocument, parseRequest } from '../../scripts/reducto-parse.mjs';

type Node = DefaultTreeAdapterMap['node'];
type Block = {
  type: string;
  content: string;
  bbox?: { original_page?: number; page?: number };
  extra?: { word_citations?: unknown[]; cell_citations?: unknown[] };
};
type Parsed = { chunks: { blocks: Block[] }[] };
const children = (n: Node) => ('childNodes' in n ? n.childNodes : []);
function cellText(n: Node): string {
  if ('value' in n) return n.value;
  if (n.nodeName === 'br') return '\n';
  const value = children(n).map(cellText).join('');
  return ['sup', 'sub'].includes(n.nodeName)
    ? '<' + n.nodeName + '>' + value + '</' + n.nodeName + '>'
    : value;
}

// HTML encodes blank cells that cell_citations may omit. Keep span anchors zero-based.
export function flattenTable(html: string) {
  const rows: string[][] = [],
    spans: number[][] = [];
  let r = -1,
    tables = 0;
  function visit(n: Node) {
    if (n.nodeName === 'table' && ++tables > 1) throw Error('Nested table');
    if (n.nodeName === 'tr') {
      r++;
      let c = 0;
      for (const cell of children(n)) {
        if (!('attrs' in cell) || !['td', 'th'].includes(cell.nodeName)) continue;
        while (rows[r]?.[c] !== undefined) c++;
        const size = (key: string) => Number(cell.attrs.find((a) => a.name === key)?.value ?? 1);
        const h = size('rowspan'),
          w = size('colspan');
        if (!Number.isInteger(h) || !Number.isInteger(w) || h < 1 || w < 1 || (r + h) * (c + w) > 100000)
          throw Error('Invalid span');
        for (let i = r; i < r + h; i++)
          for (let j = c; j < c + w; j++) {
            const row = (rows[i] ??= []);
            if (row[j] !== undefined) throw Error('Overlapping spans');
            row[j] = '';
          }
        rows[r][c] = cellText(cell).trim();
        if (h * w > 1) spans.push([r, c, h, w]);
        c += w;
      }
    }
    for (const child of children(n)) visit(child);
  }
  try {
    visit(parseFragment(html));
  } catch {
    return null;
  }
  return rows.length && tables === 1 ? { rows, spans } : null;
}

export function normalize(doc: Parsed, page?: number) {
  if (!Array.isArray(doc?.chunks)) throw Error('Expected Reducto chunks');
  const originals = new Map<string, Block>();
  const blocks = doc.chunks
    .flatMap((chunk) => chunk.blocks)
    .map((block, index) => {
      const p = block.bbox?.original_page ?? page ?? block.bbox?.page ?? null;
      const ref = (p ?? '?') + ':' + (index + 1);
      originals.set(ref, block);
      const base = { ref, page: p, type: block.type };
      const table = block.type === 'Table' ? flattenTable(block.content) : null;
      return table ? { ...base, ...table } : { ...base, text: block.content };
    });
  return { blocks, originals };
}

async function load(url: string, page: number | undefined, signal: AbortSignal) {
  const response = await parseDocument(url, page, signal);
  let data = response.result;
  if (data?.type === 'url') {
    const link = new URL(data.url);
    if (link.protocol !== 'https:' || link.username || link.password) throw Error('Invalid Parse result URL');
    const res = await fetch(link, {
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
    });
    if (!res.ok) throw Error('Could not download Parse result: HTTP ' + res.status);
    data = await res.json();
  }
  return normalize(Array.isArray(data) ? { chunks: data } : data, page);
}

const openParams = Type.Object({
  url: Type.String(),
  page: Type.Optional(Type.Integer({ minimum: 1 })),
  refresh: Type.Optional(Type.Boolean()),
});
type Doc = Awaited<ReturnType<typeof load>> & { id: string };
type Job = { promise: Promise<Doc>; controller: AbortController; waiters: number };

export function createPdfSession(loadDocument = load) {
  const stop = new AbortController();
  const cache = new Map<string, Doc>();
  const pending = new Map<string, Job>();

  function remember(key: string, doc: Doc) {
    cache.delete(key);
    cache.set(key, doc);
    if (cache.size > 4) cache.delete(cache.keys().next().value!);
    return doc;
  }

  function start(key: string, url: string, page?: number) {
    const controller = new AbortController();
    const promise = loadDocument(url, page, controller.signal)
      .then((parsed) => {
        controller.signal.throwIfAborted();
        return remember(key, { ...parsed, id: randomUUID() });
      })
      .finally(() => {
        if (pending.get(key)?.controller === controller) pending.delete(key);
      });
    const job = { promise, controller, waiters: 0 };
    pending.set(key, job);
    return job;
  }

  async function open({ url, page, refresh }: Static<typeof openParams>, caller?: AbortSignal) {
    const signal = caller ? AbortSignal.any([stop.signal, caller]) : stop.signal;
    signal.throwIfAborted();
    const request = parseRequest(url, page);
    const key = JSON.stringify(request);
    const active = pending.get(key);
    const hit = cache.get(key);
    if (!active && hit && !refresh) return remember(key, hit);

    // Join even an in-flight refresh so all waiters get the same citable ID.
    const job = active ?? start(key, request.input, page);
    job.waiters++;
    return new Promise<Doc>((resolve, reject) => {
      const abort = () => {
        if (--job.waiters === 0 && pending.get(key) === job) {
          pending.delete(key);
          job.controller.abort();
        }
        reject(signal.reason);
      };
      signal.addEventListener('abort', abort, { once: true });
      job.promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    });
  }

  return {
    open,
    lookup: (id: string, ref: string) =>
      Array.from(cache.values()).find((doc) => doc.id === id)?.originals.get(ref),
    close() {
      stop.abort();
      cache.clear();
    },
  };
}

const namespace = {
  name: 'pdf',
  description:
    'Reducto R-1 Latest for public HTTPS PDFs. Open blocks and flat tables; resolve citation details on demand.',
};
const common = { namespace, exposure: 'codemode' as const, outputSchema: Type.Unknown() };
export default function register(pi: ExtensionAPI) {
  const session = createPdfSession();
  pi.on('session_shutdown', session.close);
  pi.registerTool({
    ...common,
    name: 'pdf__open',
    label: 'Parse public PDF',
    description:
      'Send a public PDF URL to Reducto. Returns {id,blocks}; filter before returning. Table rows preserve strings; spans are [row,column,height,width]. Page is 1-based. Four recent parses cached per session.',
    parameters: openParams,
    async execute(_call, input, signal) {
      const doc = await session.open(input, signal);
      const data = { id: doc.id, blocks: doc.blocks };
      return {
        content: [{ type: 'text', text: data.id + ': ' + data.blocks.length + ' blocks' }],
        structuredContent: data,
        details: undefined,
      };
    },
  });
  pi.registerTool({
    ...common,
    name: 'pdf__cite',
    label: 'PDF citation',
    description:
      'Look up original text and bounding boxes using the open result id and block ref. Optional detail: words or cells.',
    parameters: Type.Object({
      id: Type.String(),
      ref: Type.String(),
      detail: Type.Optional(Type.String({ enum: ['words', 'cells'] })),
    }),
    async execute(_call, { id, ref, detail }) {
      const block = session.lookup(id, ref);
      if (!block) throw Error('Unknown or evicted PDF reference. Reopen the document.');
      const data = {
        text: block.content,
        bbox: block.bbox ?? null,
        ...(detail
          ? { citations: block.extra?.[detail === 'words' ? 'word_citations' : 'cell_citations'] ?? [] }
          : {}),
      };
      return {
        content: [{ type: 'text', text: ref }],
        structuredContent: JSON.parse(JSON.stringify(data)),
        details: undefined,
      };
    },
  });
}
