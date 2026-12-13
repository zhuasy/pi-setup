import assert from 'node:assert/strict';
import { test } from 'node:test';
import office from '../packages/office.ts';

import { withOffice, checkCallback } from '../packages/office-callback.ts';
import { runInNewContext } from 'node:vm';

function serialize(script: string) {
  const code = withOffice(script);
  return runInNewContext(code, { tools: { office: { exec: ({ code }: { code: string }) => code } } });
}

test('explicit args survive callback serialization, including async functions', async () => {
  const code = serialize('const x = "🚀"; office.exec("id", async ({x}) => [x, workbook.count], {x})');
  checkCallback(code);
  const value = await runInNewContext('(async()=>{' + code + '})()', { workbook: { count: 3 } });
  assert.equal(JSON.stringify(value), '["🚀",3]');
  assert.equal(withOffice('return 2'), 'return 2');
  assert.ok(withOffice('// @options: {}\noffice.exec()').startsWith('// @options: {}\n'));
});

test('unknown closure fails before dispatch', async () => {
  const code = serialize('const rows = []; office.exec("id", () => { workbook.edit(); return rows })');
  let calls = 0;
  await assert.rejects(
    run('exec', { file: 'id', code }, () => calls++),
    /Unknown remote names: rows/,
  );
  assert.equal(calls, 0);
});

const tools = new Map();
office({
  on() {},
  registerTool(tool: any) {
    tools.set(tool.name, tool);
  },
} as any);
const run = async (name: string, input: object, executeTool: Function) =>
  (await tools.get('office__' + name).execute('test', input, undefined, undefined, { executeTool }))
    .structuredContent;
const reply = (text: string) => ({ result: { structuredContent: { content: [{ type: 'text', text }] } } });

test('create returns only editor details and export gets a fresh link', async () => {
  const doc = await run('create', { name: 'Demo', kind: 'xlsx' }, (name: string, args: any) => {
    assert.equal(name, 'mcp__reducto_office__create_file');
    assert.equal(args.blank, true);
    return reply(JSON.stringify({ fileId: 'abc', appUrl: 'editor', uploadUrl: 'private' }));
  });
  assert.deepEqual(doc, { id: 'abc', url: 'editor' });
  assert.deepEqual(await run('export', { file: doc.url }, () => reply('{"url":"download"}')), {
    url: 'download',
  });
});

test('live reads preserve nested arrays and never reuse a previous result', async () => {
  let i = 0;
  const read = () =>
    run('exec', { file: 'abc', code: 'return [[1]];' }, () => reply(`pi-office-result:{"value":[[${++i}]]}`));
  assert.deepEqual(await read(), [[1]]);
  assert.deepEqual(await read(), [[2]]);
});

test('propagate MCP error without replaying edits', async () => {
  let calls = 0;
  await assert.rejects(
    run('exec', { file: 'abc', code: 'edit()' }, () => {
      calls++;
      return { isError: true, result: { content: [{ type: 'text', text: 'permission denied' }] } };
    }),
    /permission denied/,
  );
  assert.equal(calls, 1);
});
