import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const [base, fixed] = process.argv.slice(2);
if (!base || !fixed) throw Error('Specify stock and patched Pi source directories');
const source = (dir, file) => import(pathToFileURL(resolve(dir, 'packages/tui', file)));
const { defaultMarkdownTheme: theme } = await source(base, 'test/test-themes.ts');
const { Markdown: Before } = await source(base, 'src/components/markdown.ts');
const { Markdown: After } = await source(fixed, 'src/components/markdown.ts');
const widths = [120, 110, 100, 90, 80, 70, 60, 50, 110, 120];
function make(Type) {
  return Array.from(
    { length: 1000 },
    (_, i) =>
      new Type(
        '### ' +
          i +
          '. Discovery\n\n**Investigate** the cache for `project-' +
          i +
          '` and [compare](https://example.org) the *previous* result. 你好 ' +
          (i % 3 ? '' : '\n\n> A quoted note.\n\n- alpha\n- beta'),
        1,
        0,
        theme,
      ),
  );
}
const groups = [make(Before), make(After)];
for (const width of widths)
  for (let i = 0; i < groups[0].length; i++)
    assert.deepEqual(groups[0][i].render(width), groups[1][i].render(width));
const results = [[], []];
for (let i = 0; i < 9; i++)
  for (const k of i % 2 ? [1, 0] : [0, 1]) {
    const start = performance.now();
    for (const w of widths) for (const item of groups[k]) item.render(w);
    results[k].push((performance.now() - start) / widths.length);
  }
console.log({ results, medians: results.map((xs) => [...xs].sort((a, b) => a - b)[4]) });
