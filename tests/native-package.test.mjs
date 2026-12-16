import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import { DefaultResourceLoader } from '@earendil-works/pi-coding-agent';

const root = resolve(import.meta.dirname, '..');
const json = path => JSON.parse(readFileSync(path, 'utf8'));
const native = json(join(root, 'package.json'));
const web = 'packages/tools/web/internal/register.ts';
const system = 'profile/SYSTEM.md';

function fixture(t) {
  const temp = join(homedir(), 'Temp');
  mkdirSync(temp, { recursive: true });
  const cwd = mkdtempSync(join(temp, 'pi-native-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const dir = join(cwd, 'agent');
  mkdirSync(dir);
  const settings = join(dir, 'settings.json');
  const setup = (...args) => execFileSync(process.execPath, [join(root, 'scripts/install-packages.mjs'), ...args], {
    env: { ...process.env, PI_CODING_AGENT_DIR: dir }, encoding: 'utf8',
  });
  const load = async (pilots = false) => {
    const loader = new DefaultResourceLoader({ cwd, agentDir: dir, noContextFiles: true, noSkills: true });
    await loader.reload();
    const { errors, warnings, extensions } = loader.getExtensions();
    assert.deepEqual(errors, []);
    assert.deepEqual(warnings, []);
    assert.deepEqual(loader.getThemes().themes.map(theme => theme.name), ['clean-dark']);
    assert.equal(extensions.length, native.pi.extensions.length);
    const tools = extensions.flatMap(ext => [...ext.tools.keys()]);
    const extras = extensions.flatMap(ext => [...ext.tools.values()].map(t => t.definition))
      .filter(({ name }) => /^(?:jobs__|devin__|choose$)/.test(name));
    const jobs = ['jobs__list', 'jobs__read', 'jobs__start', 'jobs__stop'];
    assert.deepEqual(extras.map(t => t.name).sort(), pilots ? ['choose', 'devin__quota', ...jobs] : jobs);
    assert.equal(extensions.filter(ext => ext.commands.has('jobs')).length, 1);
    assert.ok(extras.every(t => t.exposure === 'codemode'));
    assert.equal(tools.length, 13 + extras.length);
    assert.equal(new Set(tools).size, tools.length);
    return { paths: extensions.map(ext => ext.path).sort(), prompt: loader.getSystemPrompt() };
  };
  return { dir, settings, setup, load };
}

const paths = native.pi.extensions.map(file => resolve(root, file)).sort();
test('native Pi registration loads the entire package without applying profile defaults', async t => {
  const { settings, load } = fixture(t);
  const original = { packages: [root], theme: 'light', defaultTools: ['read'] };
  writeFileSync(settings, JSON.stringify(original));
  assert.deepEqual(await load(), { paths, prompt: undefined });
  assert.deepEqual(json(settings), original);
  assert.deepEqual(Object.keys(native.scripts), ['check']);
});

test('explicit PI_JOBS=1 remains compatible with the two opt-in pilots', async t => {
  const { settings, load } = fixture(t);
  writeFileSync(settings, JSON.stringify({ packages: [root] }));
  for (const flag of ['PI_JOBS', 'PI_CHOOSER', 'PI_DEVIN_QUOTA']) {
    process.env[flag] = '1';
    t.after(() => { delete process.env[flag]; });
  }
  assert.deepEqual((await load(true)).paths, paths);
});

for (const mode of ['fresh', 'pre-marker', 'marked']) {
  test(`${mode} local profile loads the same resources once with only the prompt linked`, async t => {
    const { dir, settings, setup, load } = fixture(t);
    const packagePath = relative(dir, root);
    const links = {
      'SYSTEM.md': system,
      'themes/clean-dark.json': 'profile/themes/clean-dark.json',
      'extensions/compact-ui.ts': 'packages/src/ui/compact-ui.ts',
      'extensions/pi-web.ts': web,
    };
    if (mode !== 'fresh') {
      writeFileSync(settings, JSON.stringify({ packages: [join(packagePath, 'packages')], theme: 'clean-dark' }));
      for (const [dest, source] of Object.entries(links)) {
        const path = join(dir, dest);
        mkdirSync(dirname(path), { recursive: true });
        symlinkSync(relative(dirname(path), join(root, source)), path);
      }
      if (mode === 'marked') writeFileSync(join(dir, '.pi-unopinionated.json'), JSON.stringify({
        version: 1, checkout: root, links: Object.keys(links).slice(0, 3),
      }));
      assert.match(setup('--dry-run'), /Would remove obsolete link extensions\/pi-web.ts/);
      assert.ok(existsSync(join(dir, 'extensions/pi-web.ts')));
      assert.ok(!existsSync(join(dir, 'backups')));
    }
    setup();
    assert.deepEqual(json(settings).packages, [packagePath]);
    assert.match(setup(), /Settings already up to date/);
    if (mode !== 'fresh') {
      assert.equal(json(settings).theme, 'clean-dark');
      assert.equal(readdirSync(join(dir, 'backups')).length, 1);
    }
    for (const dest of Object.keys(links).slice(1))
      assert.throws(() => readlinkSync(join(dir, dest)), { code: 'ENOENT' });
    const loaded = await load();
    assert.deepEqual(loaded.paths, paths);
    assert.equal(loaded.prompt.trim(), readFileSync(join(root, system), 'utf8').trim());
  });
}

test('a custom web entry point replaces, not duplicates, bundled search', async t => {
  const { dir, setup, load } = fixture(t);
  const custom = join(dir, 'extensions/codex-web');
  mkdirSync(custom, { recursive: true });
  symlinkSync(join(root, 'packages/tools/web/internal'), join(custom, 'shared'));
  writeFileSync(join(custom, 'index.ts'), "export { default } from './shared/register.ts';\n");
  setup();
  assert.match(setup(), /Settings already up to date/);
  const expected = paths.filter(p => p !== join(root, web)).concat(join(custom, 'index.ts')).sort();
  assert.deepEqual((await load()).paths, expected);
});
