import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flattenTable, normalize } from '../packages/src/integrations/pdf.ts';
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
