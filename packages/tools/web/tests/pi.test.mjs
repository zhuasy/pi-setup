import assert from 'node:assert/strict';
import test from 'node:test';
import { resolve } from 'node:path';
import { readdirSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createWeb } from '../internal/web.ts';
const modules = process.env.PI_MODULES;
test(
  'Pi exposes web.search and web.open through codemode with separate schemas',
  { skip: !modules },
  async () => {
    const load = (path) => import(pathToFileURL(resolve(modules, '@earendil-works', path)));
    const { loadExtensions } = await load('pi-coding-agent/dist/core/extensions/loader.js');
    const { compile } = await load('pi-schema/dist/index.js');
    const { extensions, errors } = await loadExtensions(
      [resolve(import.meta.dirname, 'fixture-extension.ts')],
      process.cwd(),
    );
    assert.deepEqual(errors, []);
    const [ext] = extensions;
    assert.deepEqual([...ext.tools.keys()], ['web__search', 'web__open']);
    // Only agent-callable operations belong at the top of web/. Helpers go in internal/.
    const files = readdirSync(resolve(import.meta.dirname, '..')).filter((file) => file.endsWith('.ts'));
    assert.deepEqual(files.sort(), [...ext.tools.keys()].map((name) => name.slice('web__'.length) + '.ts').sort());
    const tool = ext.tools.get('web__search').definition;
    const open = ext.tools.get('web__open').definition;
    for (const t of [tool, open]) {
      assert.equal(t.namespace.name, 'web');
      assert.equal(t.exposure, 'codemode');
    }
    const pageInput = compile(open.parameters),
      pageOutput = compile(open.outputSchema);
    const input = compile(tool.parameters),
      output = compile(tool.outputSchema);
    const url = 'https://example.org/';
    const engine = createWeb(
      async ({ query }) => ({ query, results: [{ url, title: 'Title', snippet: 'body' }] }),
      async () => ({ url, text: 'full document', title: 'Title', contentType: 'text/plain', links: [] }),
    );
    for (const action of [
      { type: 'search', query: 'docs' },
      { type: 'open_page', url },
    ]) {
      const { type, ...args } = action;
      assert.deepEqual((type === 'search' ? input : pageInput).errors(args), []);
      assert.deepEqual((type === 'search' ? output : pageOutput).errors((await engine.run(action)).data), []);
    }
    const handoff = await open.execute('test', { url });
    assert.deepEqual(pageOutput.errors(handoff.structuredContent), []);
    assert.equal(handoff.structuredContent.error, 'javascript_required');
    assert.equal(handoff.structuredContent.text.replace(/x/g, ''), '');
    assert.deepEqual(handoff.structuredContent.headings, []);
    assert.deepEqual(handoff.structuredContent.links, []);
    for (const [def, args] of [
      [open, { url }],
      [tool, { query: 'docs' }],
    ]) {
      assert.ok(!('maxChars' in def.parameters.properties));
      const prepared = def.prepareArguments({ ...args, maxChars: 100000 });
      assert.deepEqual(prepared, args);
      assert.deepEqual(compile(def.parameters).errors(prepared), []);
      assert.ok(
        !compile(def.parameters).check(def.prepareArguments({ ...args, maxChars: 1, unexpected: true })),
      );
    }
    assert.match(handoff.structuredContent.suggestion, /browser/);
    assert.ok(!input.check({ type: 'invalid' }));
    assert.ok(!input.check({ query: 'docs', url }));
    assert.ok(!pageInput.check({ url, query: 'docs' }));
    assert.ok(!pageInput.check({ url, offset: 0 }));
    const result = await tool.execute('test', { query: 'fixture', refresh: true });
    assert.deepEqual(output.errors(result.structuredContent), []);
    assert.match(result.details.summary, /1 result/);
    assert.equal('cache' in result.structuredContent, false);
    assert.equal('durationMs' in result.structuredContent, false);
    assert.equal(result.details.cache.misses, 2);
    assert.ok(result.details.durationMs >= 0);
    const failed = await tool.execute('test', { query: 'blocked' });
    assert.equal(failed.isError, true);
    assert.equal(failed.structuredContent.error, 'rate_limited');
    assert.deepEqual(output.errors(failed.structuredContent), []);
    assert.deepEqual(failed.structuredContent.results, []);
    assert.equal(failed.structuredContent.errors.length, 1);
    assert.doesNotMatch(JSON.stringify(failed), /private diagnostic/);
    const partial = await tool.execute('test', { queries: ['fixture', 'blocked'] });
    assert.equal(partial.structuredContent.results.length, 1);
    assert.equal(partial.structuredContent.errors.length, 1);
    await assert.rejects(tool.execute('test', { query: 'fixture' }, AbortSignal.abort()), {
      name: 'AbortError',
    });
    await assert.rejects(tool.execute('test', { query: '' }), /nonempty/);
    const view = tool.renderResult(result, { expanded: false }, { fg: (_, s) => s }, { isError: false });
    assert.match(view.render(80).join(''), /1 result/);
    await assert.rejects(open.execute('test', { url: 'file:///invalid' }), /HTTP/);
    for (const shutdown of ext.handlers.get('session_shutdown')) await shutdown();
    await assert.rejects(open.execute('test', { url }), { name: 'AbortError' });
  },
);

test(
  'fresh entry point uses Devin search and reports missing /login devin credentials',
  { skip: !modules },
  async () => {
    const { loadExtensions } = await import(
      pathToFileURL(resolve(modules, '@earendil-works/pi-coding-agent/dist/core/extensions/loader.js'))
    );
    const { extensions, errors } = await loadExtensions(
      [resolve(import.meta.dirname, '../internal/register.ts')],
      process.cwd(),
    );
    assert.deepEqual(errors, []);
    const tool = extensions[0].tools.get('web__search').definition;
    const open = extensions[0].tools.get('web__open').definition;
    const result = await tool.execute('test', { query: 'example' });
    assert.equal(result.structuredContent.error, 'authentication_required');
    await assert.rejects(open.execute('test', { url: 'file:///example' }), /HTTP/);
  },
);
