import { test } from 'node:test';
import { setImmediate as tick } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { createPdfSession, flattenTable, normalize } from '../packages/tools/pdf.ts';
import { parseRequest } from '../scripts/reducto-parse.mjs';

test('preserve empty cells, spanning headers and footnotes', () => {
  assert.deepEqual(
    flattenTable(
      '<table><tr><th rowspan="2">Plan</th><th colspan="2">Rate</th></tr><tr><td></td><td>0<sup>2</sup></td></tr></table>',
    ),
    {
      rows: [
        ['Plan', 'Rate', ''],
        ['', '', '0<sup>2</sup>'],
      ],
      spans: [
        [0, 0, 2, 1],
        [0, 1, 1, 2],
      ],
    },
  );
  assert.equal(flattenTable('plain markdown'), null);
});
test('keep precise citations separate from block previews', () => {
  const block = {
    type: 'Text',
    content: 'Evidence',
    bbox: { original_page: 23, page: 1 },
    extra: { word_citations: [{ text: 'Evidence' }] },
  };
  const { blocks, originals } = normalize({ chunks: [{ blocks: [block] }] });
  assert.equal(blocks[0].page, 23);
  assert.equal(originals.get(blocks[0].ref), block);
  assert.ok(!JSON.stringify(blocks).includes('word_citations'));
  assert.deepEqual(parseRequest('https://example.com/doc.pdf', 23).settings, {
    model: 'r-1-latest',
    return_citations: true,
    page_range: { start: 23, end: 23 },
  });
});

const input = { url: 'https://example.org/report.pdf', page: 3 };
const parsed = normalize({ chunks: [{ blocks: [{ type: 'Text', content: 'Evidence' }] }] }, 3);

test('parallel opens and refreshes share one parse and one citable ID per request', async () => {
  let calls = 0;
  const session = createPdfSession(async () => {
    calls++;
    return parsed;
  });
  for (const refresh of [false, true]) {
    const [a, b, c] = await Promise.all([
      session.open({ ...input, refresh }),
      session.open({ ...input, url: 'https://EXAMPLE.org/report.pdf', refresh }),
      session.open(input),
    ]);
    assert.equal(calls, refresh ? 2 : 1);
    assert.equal(a.id, b.id);
    assert.equal(a.id, c.id);
    assert.equal(session.lookup(a.id, a.blocks[0].ref)?.content, 'Evidence');
    assert.equal((await session.open(input)).id, a.id);
  }
  await session.open({ ...input, page: 4 });
  assert.equal(calls, 3);
});

function delayedSession() {
  const signals: AbortSignal[] = [];
  const session = createPdfSession(async (_, _page, signal) => {
    signals.push(signal);
    // Even if cancelled, the first parse completes after an immediate retry.
    if (signals.length === 1) await tick();
    return parsed;
  });
  return { session, signals };
}

test('cancelling the first PDF waiter does not interrupt a sibling', async () => {
  const { session, signals } = delayedSession();
  const caller = new AbortController();
  const first = session.open(input, caller.signal);
  const sibling = session.open(input);
  caller.abort();
  await assert.rejects(first, { name: 'AbortError' });
  assert.equal(signals.length, 1);
  assert.equal(signals[0].aborted, false);
  assert.equal((await sibling).id, (await session.open(input)).id);
});

test('last PDF cancellation detaches the parse; late completion cannot replace a retry', async () => {
  const { session, signals } = delayedSession();
  await assert.rejects(session.open(input, AbortSignal.abort()), { name: 'AbortError' });
  const a = new AbortController();
  const b = new AbortController();
  const first = session.open(input, a.signal);
  const second = session.open(input, b.signal);
  b.abort();
  assert.equal(signals[0].aborted, false);
  a.abort();
  assert.equal(signals[0].aborted, true);
  const retry = session.open(input);
  await Promise.all([assert.rejects(first), assert.rejects(second)]);
  const { id } = await retry;
  await tick();
  assert.equal((await session.open(input)).id, id);
  assert.equal(signals.length, 2);
});

test('failed PDF loads can retry and shutdown cancels outstanding waiters', async () => {
  let attempts = 0;
  const session = createPdfSession(async () => {
    if (++attempts === 1) throw Error('parse failed');
    return parsed;
  });
  await assert.rejects(session.open(input), /parse failed/);
  const { id } = await session.open(input);
  const refresh = session.open({ ...input, refresh: true });
  session.close();
  await assert.rejects(refresh, { name: 'AbortError' });
  assert.equal(session.lookup(id, '3:1'), undefined);
});
