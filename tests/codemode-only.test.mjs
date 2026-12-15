import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');
const read = (path) => readFileSync(path, 'utf8');
const install = join(homedir(), '.pi/agent/install');
const current = join(install, 'current-version');
const modules = process.env.PI_MODULES ?? (existsSync(current)
  ? join(install, 'releases', read(current).trim(), 'node_modules')
  : execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim());
const pi = resolve(modules, '@earendil-works/pi-coding-agent');
const load = (name) => {
  const entry = join('@earendil-works', name, 'dist/index.js');
  const nested = join(pi, 'node_modules', entry);
  return import(pathToFileURL(existsSync(nested) ? nested : resolve(modules, entry)));
};

const contextTools = ['context__stats', 'context__inspect', 'context__read', 'context__edit'];

// Use the installer, Pi's real codemode extension and a scripted, in-memory model.
// No live providers, MCP connections, credentials or session history are needed.
test('Pi sends one meter per request and manages context through codemode only', async (t) => {
  const temp = join(homedir(), 'Temp');
  mkdirSync(temp, { recursive: true });
  const cwd = mkdtempSync(join(temp, 'pi-loadout-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const agentDir = join(cwd, 'agent');
  const installProfile = () => execFileSync(process.execPath, [join(root, 'scripts/install-packages.mjs')], {
    env: { ...process.env, PI_CODING_AGENT_DIR: agentDir },
  });
  installProfile();
  const settings = join(agentDir, 'settings.json');
  const fresh = JSON.parse(read(settings));
  const { codemode, defaultTools } = fresh;
  assert.deepEqual(codemode, { mode: 'only', inlineBudget: 0 });
  assert.deepEqual(defaultTools, ['+codemode']);
  writeFileSync(settings, JSON.stringify({
    ...fresh,
    defaultTools: [...defaultTools, ...contextTools.map((name) => '+' + name)],
  }));
  installProfile();
  assert.deepEqual(JSON.parse(read(settings)), fresh);
  const { mcpServers } = JSON.parse(read(join(agentDir, 'mcp.json')));
  for (const server of Object.values(mcpServers)) {
    if (server.enabled === false) continue;
    assert.equal(server.exposure, 'codemode');
    for (const exposure of Object.values(server.toolExposure ?? {}))
      assert.ok(['hidden', 'codemode'].includes(exposure));
  }
  const skill = join(agentDir, 'skills', 'offline-fixture');
  mkdirSync(skill, { recursive: true });
  writeFileSync(join(skill, 'SKILL.md'), '---\nname: offline-fixture\ndescription: User skill for this test.\n---\n');
  const ai = await load('pi-ai');
  const sdk = await load('pi-coding-agent');
  const settingsManager = sdk.SettingsManager.inMemory({
    defaultTools,
    codemode,
    retry: { enabled: false },
    compaction: { enabled: false },
  });
  const modelRuntime = await sdk.ModelRuntime.create({
    credentials: new ai.InMemoryCredentialStore(),
    modelsPath: null,
    allowModelNetwork: false,
    refreshOnCreate: false,
  });
  const mock = ai.fauxProvider({ tokensPerSecond: 100000 });
  modelRuntime.registerNativeProvider(mock.provider);
  const paths = JSON.parse(read(join(root, 'packages/package.json')))
    .pi.extensions.filter(
      (path) => !path.startsWith('./pi-better-devin-auth/') && !path.startsWith('./pi-morph/'),
    )
    .filter(
      (path) =>
        !path.endsWith('rex-agents.ts') ||
        (!process.env.PI_REX_AGENT_SOCKET && process.env.PI_REX_CHILD !== '1'),
    );
  paths.push('pi-web/tests/fixture-extension.ts');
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
    additionalExtensionPaths: paths.map((path) => resolve(root, 'packages', path)),
    extensionFactories: [
      sdk.createCodemodeExtension(),
      sdk.createToolSearchExtension(),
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
    assert.ok(!session.getActiveToolNames().includes('context__stats'));
    // Direct tools can also be hidden by `only`; check our registration defaults separately.
    for (const ext of resourceLoader.getExtensions().extensions) {
      for (const [name, { definition }] of ext.tools) {
        if (name === 'codemode' || name === 'tool_search') continue;
        assert.equal(definition.exposure, 'codemode', name);
      }
    }
    const callable = session.getCallableToolNames();
    for (const name of [
      'read',
      'bash',
      'edit',
      'write',
      'web__search',
      'web__open',
      'pdf__open',
      'context__stats',
      'context__load',
      'context__save',
      'office__exec',
      'ask_user',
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
        section: ai.getCurrentSystemMessage(ctx.messages).sections.codemode,
        skills: ai.getCurrentSystemMessage(ctx.messages).sections.skills,
      });
      return reply;
    };
    const script = (code) => step(
      ai.fauxAssistantMessage(ai.fauxToolCall('codemode', { code }), { stopReason: 'toolUse' }),
    );
    const code = `
      await tools.context.stats();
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
    for (const [index, { names, meters }] of sent.entries()) {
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
        'context__stats', 'bash', 'web__search', 'mcp__fixture__echo',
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

    // Only the installer migrates legacy defaults. Reload must honor Pi's active selection.
    session.setActiveToolsByName([...session.getActiveToolNames(), 'context__stats']);
    await session.reload();
    assert.ok(session.getActiveToolNames().includes('context__stats'));
  } finally {
    session.dispose();
  }
});
