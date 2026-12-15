import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, realpathSync,
  rmSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { test } from 'node:test';

const root = resolve(import.meta.dirname, '..');
const read = (path) => readFileSync(path, 'utf8');

function fixture(t) {
  const parent = join(homedir(), 'Temp');
  mkdirSync(parent, { recursive: true });
  const home = mkdtempSync(join(parent, 'pi setup-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const bin = join(home, 'bin');
  const profile = join(home, 'test profile');
  const settings = join(profile, 'settings.json');
  const log = join(home, 'calls');
  mkdirSync(bin);
  writeFileSync(log, '');
  symlinkSync(process.execPath, join(bin, 'node'));
  function stub(name, script) {
    writeFileSync(join(bin, name), '#!/bin/bash\n' + script + '\n', { mode: 0o755 });
  }
  stub('npm', `if [[ $1 == prefix ]]; then echo "$HOME"; exit; fi
    echo "npm $*" >> "$HOME/calls"`);
  stub('pi', 'echo 1.10.0');
  stub('agent-browser', `echo "browser $*" >> "$HOME/calls"; echo "agent-browser 0.45.0"`);
  stub('rex', `echo "rex $*" >> "$HOME/calls"; echo 'pi (built in)'`);
  const runFrom = (checkout, ...args) => {
    const result = spawnSync('/bin/bash', [join(checkout, 'install.sh'), ...args], {
      cwd: home,
      env: {
        HOME: home, PATH: bin + ':/usr/bin:/bin', PI_CODING_AGENT_DIR: profile,
        AGENT_BROWSER_EXECUTABLE_PATH: '/test/chrome',
      },
      encoding: 'utf8',
    });
    return { status: result.status, output: result.stdout + result.stderr };
  };
  const run = (...args) => runFrom(root, ...args);
  return { home, profile, settings, stub, run, runFrom, calls: () => read(log) };
}

test('preview and usage do not install anything or create a profile', (t) => {
  const { run, profile, calls } = fixture(t);
  assert.match(run('--help').output, /--minimal/);
  assert.equal(run('--typo').status, 2);
  const preview = run('--dry-run');
  assert.equal(preview.status, 0, preview.output);
  assert.match(preview.output, /Would create settings.json/);
  assert.match(preview.output, /Would link .*pi-web.ts/);
  assert.equal(existsSync(profile), false);
  assert.doesNotMatch(calls(), /npm |browser install|rex /);
});

test('minimal installs preserve local choices, back up once and handle paths with spaces', (t) => {
  const { run, profile, settings, calls } = fixture(t);
  mkdirSync(profile);
  const original = JSON.stringify({ defaultProvider: 'custom', defaultModel: 'mine', packages: ['npm:extra'] });
  writeFileSync(settings, original);
  writeFileSync(join(profile, 'SYSTEM.md'), 'mine');
  const first = run('--minimal');
  assert.equal(first.status, 0, first.output);
  assert.match(first.output, /custom\/mine/);
  assert.match(first.output, /PI_CODING_AGENT_DIR=/);
  assert.equal(read(join(profile, 'SYSTEM.md')), 'mine');
  assert.equal(realpathSync(join(profile, 'extensions/pi-web.ts')), join(root, 'packages/tools/web/internal/register.ts'));
  assert.equal(JSON.parse(read(settings)).packages[0], 'npm:extra');
  const second = run('--minimal');
  assert.equal(second.status, 0, second.output);
  assert.match(second.output, /Settings already up to date/);
  const backups = join(profile, 'backups');
  const names = readdirSync(backups);
  assert.equal(names.length, 1);
  assert.equal(read(join(backups, names[0])), original);
  assert.doesNotMatch(calls(), /browser|rex |npm install/);
});

test('upgrade repairs links from the old layout, but never takes over a custom prompt', (t) => {
  const { run, profile, home } = fixture(t);
  const links = {
    'SYSTEM.md': 'profile/SYSTEM.md',
    'extensions/compact-ui.ts': 'packages/src/ui/compact-ui.ts',
    'themes/clean-dark.json': 'profile/themes/clean-dark.json',
  };
  mkdirSync(join(profile, 'extensions'), { recursive: true });
  mkdirSync(join(profile, 'themes'));
  for (const dest of Object.keys(links)) symlinkSync(join(root, dest), join(profile, dest));
  const preview = run('--minimal', '--dry-run');
  assert.equal(preview.status, 0, preview.output);
  for (const dest of Object.keys(links)) {
    assert.ok(preview.output.includes('Would link ' + dest));
    assert.equal(readlinkSync(join(profile, dest)), join(root, dest));
  }
  const upgrade = run('--minimal');
  assert.equal(upgrade.status, 0, upgrade.output);
  for (const [dest, source] of Object.entries(links))
    assert.equal(realpathSync(join(profile, dest)), realpathSync(join(root, source)));

  const prompt = join(profile, 'SYSTEM.md');
  rmSync(prompt);
  const custom = join(home, 'custom.md');
  symlinkSync(custom, prompt);
  const again = run('--minimal');
  assert.equal(again.status, 0, again.output);
  assert.equal(readlinkSync(prompt), custom);
});

test('legacy web installs still load their local provider when npm left the old folder behind', (t) => {
  const { home, runFrom, profile } = fixture(t);
  const checkout = join(home, 'checkout');
  for (const file of [
    'install.sh', 'scripts/install-profile.mjs', 'scripts/install-packages.mjs',
    'profile/defaults.json', 'profile/mcp.json', 'packages/tools/web/install.mjs',
    'packages/tools/web/internal/index.ts',
  ]) {
    mkdirSync(dirname(join(checkout, file)), { recursive: true });
    copyFileSync(join(root, file), join(checkout, file));
  }
  const old = join(checkout, 'packages/pi-web');
  const local = join(profile, 'extensions/codex-web');
  mkdirSync(join(old, 'node_modules'), { recursive: true });
  mkdirSync(local, { recursive: true });
  writeFileSync(join(local, 'index.ts'), 'my local provider');
  symlinkSync(old, join(local, 'shared'));
  const upgraded = runFrom(checkout, '--minimal');
  assert.equal(upgraded.status, 0, upgraded.output);
  assert.equal(read(join(local, 'index.ts')), 'my local provider');
  assert.equal(realpathSync(join(local, 'shared/index.ts')), join(checkout, 'packages/tools/web/internal/index.ts'));
  assert.ok(existsSync(join(old, 'node_modules')));
});

test('legacy defaults migrate once; reinstalling does not undo later selections', (t) => {
  const { profile, settings, run } = fixture(t);
  mkdirSync(profile);
  const legacy = ['+context__stats', '+context__inspect', '+context__read', '+context__edit'];
  const provider = 'npm:pi-ask-user';
  writeFileSync(settings, JSON.stringify({
    packages: [provider], defaultTools: ['+codemode', ...legacy, '-write'],
  }));
  const first = run('--minimal');
  assert.equal(first.status, 0, first.output);
  const installed = JSON.parse(read(settings));
  assert.deepEqual(installed.defaultTools, ['+codemode', '-write']);
  assert.ok(!installed.packages.includes(provider));

  installed.packages.push(provider);
  installed.defaultTools.push(...legacy);
  writeFileSync(settings, JSON.stringify(installed));
  const again = run('--minimal');
  assert.equal(again.status, 0, again.output);
  assert.deepEqual(JSON.parse(read(settings)), installed);
});

test('relocation requires a stale checkout and preserves source options and user overrides', (t) => {
  const { home, profile, settings, run, runFrom } = fixture(t);
  const old = join(home, 'original checkout');
  const marker = join(profile, '.pi-unopinionated.json');
  const prompt = join(profile, 'SYSTEM.md');
  const theme = 'themes/clean-dark.json';
  for (const file of [
    'install.sh', 'scripts/install-profile.mjs', 'scripts/install-packages.mjs',
    'profile/defaults.json', 'profile/mcp.json', 'profile/SYSTEM.md', 'profile/' + theme,
    'packages/src/ui/compact-ui.ts', 'packages/tools/web/install.mjs', 'packages/tools/web/internal/register.ts',
  ]) {
    mkdirSync(dirname(join(old, file)), { recursive: true });
    copyFileSync(join(root, file), join(old, file));
  }
  const first = runFrom(old, '--minimal');
  assert.equal(first.status, 0, first.output);
  const before = read(marker);
  const original = JSON.parse(read(settings));
  const options = { extensions: ['!./disabled.ts'], skills: [] };
  const unrelated = { source: '../other/packages', extensions: [] };
  const current = relative(profile, join(root, 'packages'));
  original.packages = [unrelated, { source: original.packages[0], ...options }, current, 'npm:extra'];
  original.defaultTools = ['+context__stats', '-codemode'];
  const customized = JSON.stringify(original);
  writeFileSync(settings, customized);
  writeFileSync(join(profile, 'mcp.json'), '{}');
  rmSync(prompt);
  symlinkSync('custom.md', prompt);
  const conflict = run('--minimal');
  assert.notEqual(conflict.status, 0);
  assert.equal(read(settings), customized);
  assert.equal(read(marker), before);
  assert.equal(realpathSync(join(profile, theme)), join(old, 'profile', theme));

  rmSync(old, { recursive: true });
  const preview = run('--minimal', '--dry-run');
  assert.equal(preview.status, 0, preview.output);
  assert.match(preview.output, /Would link themes\/clean-dark.json/);
  assert.equal(read(settings), customized);
  assert.equal(read(marker), before);
  assert.equal(readlinkSync(join(profile, theme)), join(old, 'profile', theme));
  const moved = run('--minimal');
  assert.equal(moved.status, 0, moved.output);
  assert.equal(JSON.parse(read(marker)).checkout, root);
  assert.equal(readlinkSync(prompt), 'custom.md');
  assert.equal(read(join(profile, 'mcp.json')), '{}');
  assert.equal(realpathSync(join(profile, theme)), join(root, 'profile', theme));
  assert.equal(realpathSync(join(profile, 'extensions/compact-ui.ts')), join(root, 'packages/src/ui/compact-ui.ts'));
  assert.equal(realpathSync(join(profile, 'extensions/pi-web.ts')), join(root, 'packages/tools/web/internal/register.ts'));
  const updated = JSON.parse(read(settings));
  assert.deepEqual(updated.packages, [unrelated, { source: current, ...options }, 'npm:extra']);
  assert.deepEqual(updated.defaultTools, original.defaultTools);
  assert.match(run('--minimal').output, /Settings already up to date/);
  assert.equal(readdirSync(join(profile, 'backups')).length, 1);
});

test('pre-marker relocation requires corroborating links, not just file contents or package names', (t) => {
  const { home, profile, settings, run } = fixture(t);
  mkdirSync(join(profile, 'themes'), { recursive: true });
  const custom = join(home, 'custom.json');
  const theme = join(profile, 'themes/clean-dark.json');
  copyFileSync(join(root, 'profile/themes/clean-dark.json'), custom);
  symlinkSync(custom, theme);
  symlinkSync('../gone/SYSTEM.md', join(profile, 'SYSTEM.md'));
  writeFileSync(settings, JSON.stringify({ packages: ['../gone/packages', '../unrelated/packages'] }));
  const result = run('--minimal');
  assert.equal(result.status, 0, result.output);
  assert.equal(readlinkSync(theme), custom);
  assert.equal(realpathSync(join(profile, 'SYSTEM.md')), join(root, 'profile/SYSTEM.md'));
  assert.deepEqual(JSON.parse(read(settings)).packages, [
    relative(profile, join(root, 'packages')), '../unrelated/packages',
  ]);
});

test('preflight stops before installing dependencies or touching conflicting files', (t) => {
  const { run, profile, settings, calls } = fixture(t);
  mkdirSync(profile);
  writeFileSync(settings, '{ invalid');
  const invalid = run();
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.output, /Invalid JSON/);
  assert.equal(read(settings), '{ invalid');
  rmSync(settings);
  symlinkSync('missing', settings);
  assert.notEqual(run().status, 0);
  rmSync(settings);
  mkdirSync(join(profile, 'extensions'));
  const web = join(profile, 'extensions/pi-web.ts');
  writeFileSync(web, 'mine');
  const conflict = run();
  assert.notEqual(conflict.status, 0);
  assert.match(conflict.output, /Not replacing existing file/);
  assert.equal(read(web), 'mine');
  assert.equal(existsSync(settings), false);
  assert.equal(calls(), '');
});

test('reuse working tools and keep optional failures separate from a ready profile', (t) => {
  const { run, settings, calls, stub } = fixture(t);
  const first = run();
  assert.equal(first.status, 0, first.output);
  assert.match(first.output, /Keeping Agent Browser/);
  assert.match(first.output, /native Pi resume/);
  assert.doesNotMatch(calls(), /npm install|browser install/);
  stub('agent-browser', 'exit 1');
  stub('npm', 'case $1 in prefix) echo "$HOME";; install) exit 1;; esac');
  const result = run('--skip-rex');
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /optional setup step/);
  assert.match(result.output, /Agent Browser setup failed/);
  assert.ok(existsSync(settings));
});

test('Rex reload failure restores the original config and reports a warning', (t) => {
  const { run, home, stub } = fixture(t);
  const config = join(home, '.config/rex');
  mkdirSync(config, { recursive: true });
  const path = join(config, 'init.lua');
  writeFileSync(path, '-- existing settings');
  stub('rex', 'if [[ $2 == reload ]]; then exit 1; fi');
  const result = run('--skip-browser');
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /restored the original configuration/);
  assert.match(result.output, /optional setup step/);
  assert.equal(read(path), '-- existing settings');
});

test('a required dependency failure names the phase and never reports success', (t) => {
  const { run, settings, stub } = fixture(t);
  stub('npm', 'if [[ $1 == prefix ]]; then echo "$HOME"; else exit 1; fi');
  const result = run();
  assert.notEqual(result.status, 0);
  assert.match(result.output, /stopped at: 2\/4/);
  assert.doesNotMatch(result.output, /Pi is ready/);
  assert.equal(existsSync(settings), false);
});
