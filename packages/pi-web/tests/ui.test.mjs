import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const modules = process.env.PI_MODULES;
test(
  'compact renderer keeps the query and URL parameters out of the collapsed summary',
  { skip: !modules },
  async () => {
    const { loadExtensions } = await import(
      pathToFileURL(resolve(modules, '@earendil-works/pi-coding-agent/dist/core/extensions/loader.js'))
    );
    const { extensions, errors } = await loadExtensions(
      [resolve(import.meta.dirname, '../../../extensions/compact-ui.ts')],
      process.cwd(),
    );
    assert.deepEqual(errors, []);
    const theme = { fg: (_, s) => s };
    for (const [name, args] of [
      ['web__search', { query: 'private-search' }],
      ['web__open', { url: 'https://example.org/?key=private-value' }],
    ]) {
      const renderer = extensions[0].toolRenderers[0](name, () => undefined);
      const component = renderer.renderResult(
        { content: [], details: { summary: '7 links · cached · 14ms' } },
        { expanded: false },
        theme,
        { args },
      );
      const text = component.render(100).join('');
      assert.match(text, /cached/);
      assert.doesNotMatch(text, /private/);
    }
  },
);
