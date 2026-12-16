import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import * as ai from '@earendil-works/pi-ai';
import * as sdk from '@earendil-works/pi-coding-agent';

const root = resolve(import.meta.dirname, '..');
const read = (path) => readFileSync(path, 'utf8');

// Use the installer, Pi's real codemode extension and a scripted, in-memory model.
// No live providers, MCP connections, credentials or session history are needed.
test('Pi sends one meter per request and manages context through codemode only', async (t) => {
  const temp = join(homedir(), 'Temp');
  mkdirSync(temp, { recursive: true });
  const cwd = mkdtempSync(join(temp, 'pi-loadout-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const agentDir = join(cwd, 'agent');
  execFileSync(process.execPath, [join(root, 'scripts/install-packages.mjs')], {
    env: { ...process.env, PI_CODING_AGENT_DIR: agentDir },
  });
  const { codemode, defaultTools } = JSON.parse(read(join(agentDir, 'settings.json')));
  assert.deepEqual(codemode, { mode: 'only', inlineBudget: 0 });
  assert.deepEqual(defaultTools, ['+codemode']);
  const { mcpServers } = JSON.parse(read(join(agentDir, 'mcp.json')));
  assert.equal(mcpServers.chrome, undefined);
  assert.equal(mcpServers.reducto_office.exposure, 'codemode');
  for (const server of Object.values(mcpServers)) {
    if (server.enabled === false) continue;
    assert.equal(server.exposure, 'codemode');
    for (const exposure of Object.values(server.toolExposure ?? {}))
      assert.ok(['hidden', 'codemode'].includes(exposure));
  }
  const skill = join(agentDir, 'skills', 'offline-fixture');
  mkdirSync(skill, { recursive: true });
  writeFileSync(join(skill, 'SKILL.md'), '---\nname: offline-fixture\ndescription: User skill for this test.\n---\n');
  const settingsManager = sdk.SettingsManager.inMemory({
    defaultTools,
    codemode,
    retry: { enabled: false },
    compaction: { enabled: false, keepRecentTokens: 1 },
  });
  const modelRuntime = await sdk.ModelRuntime.create({
    credentials: new ai.InMemoryCredentialStore(),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });
  const mock = ai.fauxProvider({ tokensPerSecond: 100000 });
  modelRuntime.registerNativeProvider(mock.provider);
  const paths = JSON.parse(read(join(root, 'package.json'))).pi.extensions
    .filter((path) => !path.startsWith('./packages/pi-') && !path.endsWith('/web/internal/register.ts'))
    .filter(
      (path) =>
        !path.endsWith('rex-agents.ts') ||
        (!process.env.PI_REX_AGENT_SOCKET && process.env.PI_REX_CHILD !== '1'),
    );
  paths.push('./packages/tools/web/tests/fixture-extension.ts');
  const resourceLoader = new sdk.DefaultResourceLoader({
    cwd,
    agentDir,
    settingsManager,
    noExtensions: true,
    noContextFiles: true,
    noSkills: true,
    additionalSkillPaths: [skill],
    noThemes: true,
    noPromptTemplates: true,
    systemPrompt: read(join(agentDir, 'SYSTEM.md')),
    additionalExtensionPaths: paths.map((path) => resolve(root, path)),
    extensionFactories: [
      sdk.createCodemodeExtension(),
      sdk.createToolSearchExtension(),
      // Exercise Pi's overflow retry, with a deterministic retained tail and no summary model.
      (pi) => {
        pi.on('session_before_compact', ({ reason, branchEntries, preparation }) => {
          if (reason !== 'overflow') return;
          const retained = branchEntries.filter((e) => e.type === 'message' && e.message.role === 'user').at(-3);
          return { compaction: {
            summary: 'offline summary', firstKeptEntryId: retained.id, tokensBefore: preparation.tokensBefore,
          } };
        });
      },
      (pi) =>
        pi.registerTool({
          name: 'mcp__fixture__echo',
          label: 'Echo',
          description: 'Test only',
          exposure: 'codemode',
          parameters: { type: 'object', properties: {} },
          async execute() {
            return { content: [{ type: 'text', text: 'OK' }], details: {} };
          },
        }),
    ],
  });
  await resourceLoader.reload();
  assert.deepEqual(resourceLoader.getExtensions().errors, []);
  assert.equal(resourceLoader.getSkills().skills[0]?.sourceInfo.scope, 'user');
  const { session } = await sdk.createAgentSession({
    cwd,
    agentDir,
    modelRuntime,
    model: mock.getModel(),
    resourceLoader,
    settingsManager,
    sessionManager: sdk.SessionManager.inMemory(cwd),
  });
  try {
    await session.bindExtensions({});
    assert.ok(!session.getActiveToolNames().includes('context__load'));
    // Direct tools can also be hidden by `only`; check our registration defaults separately.
    for (const ext of resourceLoader.getExtensions().extensions) {
      for (const [name, { definition }] of ext.tools) {
        if (name === 'codemode' || name === 'tool_search') continue;
        assert.equal(definition.exposure, 'codemode', name);
      }
    }
    const callable = session.getCallableToolNames();
    assert.ok(!callable.includes('ask_user'));
    assert.deepEqual(callable.filter(name => name.startsWith('context__')).sort(), ['context__load', 'context__save']);
    for (const name of [
      'read',
      'bash',
      'jobs__start',
      'jobs__read',
      'jobs__list',
      'jobs__stop',
      'edit',
      'write',
      'web__search',
      'web__open',
      'pdf__open',
      'pdf__cite',
      'office__create',
      'office__exec',
      'office__export',
      ...(paths.some((path) => path.endsWith('rex-agents.ts'))
        ? ['subagents__spawn', 'subagents__list', 'subagents__send', 'subagents__stop']
        : []),
      'mcp__fixture__echo',
    ])
      assert.ok(callable.includes(name), name);
    const sent = [],
      calls = [];
    const step = (reply) => (ctx) => {
      sent.push({
        users: ctx.messages.filter((m) => m.role === 'user')
          .map((m) => typeof m.content === 'string' ? m.content : m.content[0].text),
        names: ai.getCurrentTools(ctx.messages).map((t) => t.name),
        meters: ctx.messages.flatMap((m) => Array.isArray(m.content)
          ? m.content.filter((p) => p.type === 'text' && p.text.trim().startsWith('[Pi meter] turn ')).map((p) => p.text.trim())
          : []),
        preamble: ai.getCurrentSystemMessage(ctx.messages).sections.preamble,
        section: ai.getCurrentSystemMessage(ctx.messages).sections.codemode,
        skills: ai.getCurrentSystemMessage(ctx.messages).sections.skills,
      });
      return reply;
    };
    const script = (code) => step(
      ai.fauxAssistantMessage(ai.fauxToolCall('codemode', { code }), { stopReason: 'toolUse' }),
    );
    const code = `
      await tools.bash({ command: 'printf fixture' });
      await tools.web.search({query:'fixture'});
      await tools.mcp__fixture__echo({});
      return 'original fixture';
    `;
    mock.setResponses([
      script(code),
      script(`
        const history = await tools.context.load();
        history.items.find(m => m.role === 'toolResult').content = 'short fixture';
        await tools.context.save(history);
      `),
      step(ai.fauxAssistantMessage('done')),
    ]);
    session.subscribe((e) => {
      if (e.type === 'tool_execution_end') calls.push(e);
    });
    await session.prompt('offline fixture');
    const firstResult = () => session.sessionManager.buildSessionProjection().messages
      .find((m) => m.role === 'toolResult' && m.toolName === 'codemode');
    assert.deepEqual(calls.filter((e) => e.isError).map((e) => [e.toolName, e.result.content]), []);
    assert.equal(firstResult().content[0].text, 'short fixture');
    mock.setResponses([
      script(`
        const original = await tools.context.load({original: true});
        const first = original.items.find(m => m.role === 'toolResult');
        if (!first.content.includes('original fixture') || first.content.includes('[Pi meter]')) throw Error('bad original');
        await tools.context.save(original);
      `),
      step(ai.fauxAssistantMessage('done')),
    ]);
    await session.prompt('restore original');
    assert.match(firstResult().content.map((part) => part.text).join('\n'), /original fixture/);
    assert.doesNotMatch(JSON.stringify(session.sessionManager.getBranch()), /\[Pi meter\] turn \d+/);
    assert.equal(sent.length, 5);
    for (const [index, { names, meters, preamble }] of sent.entries()) {
      assert.match(preamble, /Start every Codemode script[^\n]*\/\/ [^\n]*action/);
      assert.match(preamble, /@options:[^\n]*label immediately after/);
      assert.deepEqual(names, ['codemode']);
      assert.equal(meters.length, 1);
      assert.ok(meters[0].startsWith(`[Pi meter] turn ${index + 1} | context ~`), meters[0]);
      assert.match(meters[0], /tokens total.*elapsed$/);
    }
    assert.match(sent[0].skills, /offline-fixture/);
    assert.match(sent[0].section, /\bbash\(args:/);
    assert.doesNotMatch(sent[0].section, /web__search\(args|web__open\(args/);
    assert.deepEqual(
      calls.filter((e) => e.parentToolCallId).map((e) => e.toolName),
      [
        'bash', 'web__search', 'mcp__fixture__echo',
        'context__load', 'context__save', 'context__load', 'context__save',
      ],
    );
    assert.deepEqual(
      calls.filter((e) => e.isError).map((e) => e.toolName),
      [],
    );
    // Reorder completed exchanges, shorten old text and omit one tool pair.
    // The in-flight call and its result must survive the save.
    mock.setResponses([
      script(`
        const h = await tools.context.load();
        const users = h.items.filter(m => m.role === 'user');
        const second = h.items.indexOf(users[1]), last = h.items.indexOf(users[2]);
        users[0].content = 'revised request';
        const firstAnswer = h.items.find(m => m.role === 'assistant' && !m.calls);
        firstAnswer.content = 'short answer';
        h.items = [...h.items.slice(second, last), users[0], ...h.items.slice(3, second), ...h.items.slice(last)];
        await tools.context.save(h);
      `),
      script(`
        const h = await tools.context.load();
        if (h.items[0].content !== 'restore original' || !h.items.some(m => m.content === 'short answer'))
          throw Error('history order or edit lost');
        if (h.items.some(m => m.content.includes('original fixture'))) throw Error('old pair still present');
        if (h.items.at(-1).role !== 'toolResult') throw Error('new result dropped');
        const before = await tools.context.load({ original: true });
        if (before.items[0].content !== 'offline fixture') throw Error('lost original');
        await tools.context.save(before);
      `),
      step(ai.fauxAssistantMessage('done')),
    ]);
    await session.prompt('reshape');
    assert.deepEqual(calls.filter((e) => e.isError).map((e) => e.result.content), []);
    assert.deepEqual(sent.at(-2).users, ['restore original', 'revised request', 'reshape']);
    assert.deepEqual(sent.at(-1).users, ['offline fixture', 'restore original', 'reshape']);

    // None of these rejected plans should commit even a partial edit.
    const editCount = () => session.sessionManager.getBranch().filter((e) => e.type === 'context_edit').length;
    const count = editCount();
    const invalid = [
      ["h.revision = 'stale'", /Stale context/],
      ['h.items.push(h.items[0])', /Duplicate/],
      ["h.items[0].role = 'assistant'", /read-only/],
      ["h.items[0].images = [{mimeType:'image/png', data:'not a PNG'}]", /base64 PNG/],
      ["h.items.findLast(m => m.role === 'user').content = 'changed'", /latest user/],
      ["h.items.splice(h.items.findIndex(m => m.role === 'toolResult'), 1)", /Missing tool result/],
      ["h.items.splice(h.items.findIndex(m => m.calls), 1)", /Orphaned tool result/],
    ];
    for (const [change, error] of invalid) {
      const start = calls.length;
      mock.setResponses([
        script(`const h = await tools.context.load(); ${change}; await tools.context.save(h);`),
        step(ai.fauxAssistantMessage('done')),
      ]);
      await session.prompt('reject bad history');
      const result = calls.slice(start).find((e) => e.toolName === 'context__save');
      assert.equal(result?.isError, true);
      assert.match(result.result.content[0].text, error);
      assert.equal(editCount(), count);
    }
    mock.setResponses([
      script(`
        const h = await tools.context.load();
        h.items[0].content = 'must not commit';
        await tools.context.save(h);
        throw Error('script failed after save');
      `),
      step(ai.fauxAssistantMessage('done')),
    ]);
    await session.prompt('failed script');
    assert.equal(calls.at(-2).toolName, 'context__save');
    assert.equal(calls.at(-2).isError, false);
    assert.equal(calls.at(-1).isError, true);
    assert.equal(editCount(), count);

    // A failed attempt is durably omitted by Pi, not an omission that original:true may undo.
    // The previous aborted attempt has a call but no result; it must not block an unrelated edit.
    const start = calls.length;
    mock.setResponses([
      ai.fauxAssistantMessage([ai.fauxThinking('private'), ai.fauxText('retained answer')]),
      ai.fauxAssistantMessage(ai.fauxToolCall('codemode', { code: 'return 1' }), { stopReason: 'aborted' }),
    ]);
    await session.prompt('retained request');
    const answer = session.sessionManager.getBranch().at(-1);
    await session.prompt('interrupted request');
    settingsManager.setCompactionEnabled(true);
    mock.setResponses([
      ai.fauxAssistantMessage('failed attempt', { stopReason: 'error', errorMessage: 'input exceeds the context window' }),
      script(`
        const h = await tools.context.load();
        if (h.items.length !== 5 || h.items[0].content !== 'retained request' ||
            !h.items[3].calls || h.items[4].content !== 'overflow request') throw Error('bad retry boundary');
        h.items[0].content = 'short retained';
        h.items.splice(1, 1);
        await tools.context.save(h);
      `),
      step(ai.fauxAssistantMessage('recovered')),
    ]);
    await session.prompt('overflow request');
    assert.deepEqual(calls.slice(start).filter(e => e.isError).map(e => e.result.content), []);
    const projected = () => session.sessionManager.buildSessionProjection().entries;
    assert.equal(projected()[0].sourceEntry.type, 'compaction');
    assert.deepEqual(projected().find(e => e.sourceEntry.id === answer.id).messages, []);
    assert.deepEqual(sent.at(-1).users.slice(-3), ['short retained', 'interrupted request', 'overflow request']);
    // Opt in on reload: recover old public evidence, but not Pi's failed retry.
    const previousHistory = process.env.PI_CONTEXT_HISTORY;
    process.env.PI_CONTEXT_HISTORY = '1';
    try {
      await session.reload();
    } finally {
      if (previousHistory === undefined) delete process.env.PI_CONTEXT_HISTORY;
      else process.env.PI_CONTEXT_HISTORY = previousHistory;
    }
    assert.ok(session.getCallableToolNames().includes('context__history'));
    assert.ok(!session.getActiveToolNames().includes('context__history'));
    const stats = session.getSessionStats();
    mock.setResponses([
      script(`
        const h = await tools.context.load({ original: true });
        if (h.items[0].content !== 'retained request' || h.items[1].content !== 'retained answer' ||
            h.items.some(m => m.content === 'failed attempt'))
          throw Error('lost original or revived retry');
        const { items } = await tools.context.history();
        if (!items.some(m => m.role === 'user' && m.content === 'reject bad history') ||
            items.some(m => m.role === 'assistant' && m.content === 'failed attempt'))
          throw Error('lost compacted sources or revealed suppressed retry');
        await tools.context.save(h);
      `),
      step(ai.fauxAssistantMessage('restored')),
    ]);
    await session.prompt('restore after reload');
    assert.ok(sent.at(-2).meters[0].includes(`| ${stats.tokens.total} tokens total |`));
    assert.deepEqual(calls.slice(start).filter(e => e.isError).map(e => e.result.content), []);
    assert.deepEqual(sent.at(-1).users.slice(-4),
      ['retained request', 'interrupted request', 'overflow request', 'restore after reload']);
    assert.deepEqual(projected().find(e => e.sourceEntry.id === answer.id).messages, [answer.message]);
    const failed = projected().find(({ sourceEntry: e }) =>
      e.type === 'message' && e.message.stopReason === 'error');
    assert.deepEqual(failed.messages, []);

    // Handled failures leave structured data available without failing the script.
    const beforeHandled = calls.length;
    mock.setResponses([
      script(`
        const grep = await tools.bash({command: 'printf fixture | grep missing'});
        const web = await tools.web.search({query: 'blocked'});
        if (grep.exit_code !== 1 || web.error !== 'rate_limited') throw Error('lost error data');
        return 'recovered';
      `),
      step(ai.fauxAssistantMessage('done')),
    ]);
    await session.prompt('handled tool failures');
    assert.deepEqual(calls.slice(beforeHandled).map(e => [e.toolName, e.isError]),
      [['bash', true], ['web__search', true], ['codemode', false]]);
    assert.deepEqual(calls.at(-1).result.details.calls.map(c => c.status), ['error', 'error']);

    // A failed write rolls back every store() in that script. Delete stale
    // keys in a separate successful script; compacting history isn't enough.
    mock.setResponses([
      script("for(let i=0;i<4;i++) store('blob'+i, 'x'.repeat(250000))"),
      script("store('marker',1);store('overflow','y'.repeat(60000))"),
      script(`
        if(load('marker') !== undefined || load('blob0')?.length !== 250000) throw Error('unexpected store state');
        store('blob0', undefined);
      `),
      step(ai.fauxAssistantMessage('done')),
    ]);
    await session.prompt('recover from store overflow');
    assert.match(sent.at(-3).meters[0], /store\(\): 48548 chars free.*blob0/);
    assert.match(sent.at(-2).meters[0], /48548 chars free/);
    assert.doesNotMatch(sent.at(-1).meters[0], /chars free/);
    assert.match(calls.at(-2).result.content.at(-1).text, /store is full/);
    assert.equal(calls.at(-1).isError, false);

    // Only the installer migrates legacy defaults. Reload must honor Pi's active selection.
    session.setActiveToolsByName([...session.getActiveToolNames(), 'context__load']);
    await session.reload();
    assert.ok(session.getActiveToolNames().includes('context__load'));
  } finally {
    session.dispose();
  }
});
