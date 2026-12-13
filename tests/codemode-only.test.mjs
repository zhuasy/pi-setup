import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');
const read = (path) => readFileSync(path, 'utf8');
const install = join(homedir(), '.pi/agent/install');
const modules =
  process.env.PI_MODULES ??
  join(install, 'releases', read(join(install, 'current-version')).trim(), 'node_modules');
const load = (name) => import(pathToFileURL(resolve(modules, '@earendil-works', name, 'dist/index.js')));

// Use the installer, Pi's real codemode extension and a scripted, in-memory model.
// No live providers, MCP connections, credentials or session history are needed.
test('normal Pi profile advertises only codemode and still runs nested tools', async (t) => {
  const temp = join(homedir(), 'Temp');
  mkdirSync(temp, { recursive: true });
  const cwd = mkdtempSync(join(temp, 'pi-loadout-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const agentDir = join(cwd, 'agent');
  execFileSync(process.execPath, [join(root, 'install-packages.mjs')], {
    env: { ...process.env, PI_CODING_AGENT_DIR: agentDir },
  });
  const { codemode, defaultTools } = JSON.parse(read(join(agentDir, 'settings.json')));
  assert.deepEqual(codemode, { mode: 'only', inlineBudget: 0 });
  assert.deepEqual(defaultTools, ['+codemode']);
  const { mcpServers } = JSON.parse(read(join(agentDir, 'mcp.json')));
  for (const server of Object.values(mcpServers)) {
    if (server.enabled === false) continue;
    assert.equal(server.exposure, 'codemode');
    for (const exposure of Object.values(server.toolExposure ?? {}))
      assert.ok(['hidden', 'codemode'].includes(exposure));
  }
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
      'office__exec',
      'ask_user',
      'mcp__fixture__echo',
    ])
      assert.ok(callable.includes(name), name);
    const sent = [],
      calls = [];
    const step = (reply) => (ctx) => {
      sent.push({
        names: ai.getCurrentTools(ctx.messages).map((t) => t.name),
        section: ai.getCurrentSystemMessage(ctx.messages).sections.codemode,
      });
      return reply;
    };
    const code = `await tools.bash({ command: 'printf fixture' }); await tools.web.search({query:'fixture'}); await tools.mcp__fixture__echo({});`;
    mock.setResponses([
      step(ai.fauxAssistantMessage(ai.fauxToolCall('codemode', { code }), { stopReason: 'toolUse' })),
      step(ai.fauxAssistantMessage('done')),
    ]);
    session.subscribe((e) => {
      if (e.type === 'tool_execution_end') calls.push(e);
    });
    await session.prompt('offline fixture');
    assert.deepEqual(
      sent.map((r) => r.names),
      [['codemode'], ['codemode']],
    );
    assert.match(sent[0].section, /tools\.bash\(/);
    assert.doesNotMatch(sent[0].section, /web__search\(args|web__open\(args/);
    assert.deepEqual(
      calls.filter((e) => e.parentToolCallId).map((e) => e.toolName),
      ['bash', 'web__search', 'mcp__fixture__echo'],
    );
    assert.deepEqual(
      calls.filter((e) => e.isError).map((e) => e.toolName),
      [],
    );
  } finally {
    session.dispose();
  }
});
