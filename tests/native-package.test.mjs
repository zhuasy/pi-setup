import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '..');
const json = (path) => JSON.parse(readFileSync(resolve(root, path), 'utf8'));
const native = json('package.json');
const core = json('packages/package.json');
const web = json('packages/tools/web/package.json');

test('native package exposes the installer extensions and optional theme without setup hooks', () => {
  assert.deepEqual(native.pi, {
    extensions: [
      ...core.pi.extensions.map((path) => `./packages/${path.slice(2)}`),
      './packages/tools/web/internal/register.ts',
      './packages/src/ui/compact-ui.ts',
    ],
    themes: ['./profile/themes/clean-dark.json'],
  });
  for (const path of [...native.pi.extensions, ...native.pi.themes]) {
    assert.ok(statSync(resolve(root, path)).isFile(), path);
  }
  assert.deepEqual(Object.keys(native.scripts), ['check']);
});

test('native lock covers exactly the core and web runtime dependencies', () => {
  const deps = { ...core.dependencies, ...web.dependencies };
  const lock = json('package-lock.json').packages;
  assert.deepEqual(native.dependencies, deps);
  assert.deepEqual(lock[''].dependencies, deps);
  for (const [name, version] of Object.entries(deps)) {
    assert.equal(lock[`node_modules/${name}`].version, version, name);
  }

  // Hoisting can change paths (notably for entities), but not the tarballs.
  const tarballs = (packages) => Object.values(packages)
    .filter((pkg) => pkg.resolved && !pkg.dev)
    .map((pkg) => [pkg.resolved, pkg.integrity]);
  assert.deepEqual(tarballs(lock).sort(), [
    ...tarballs(json('packages/package-lock.json').packages),
    ...tarballs(json('packages/tools/web/package-lock.json').packages),
  ].sort());
});

const modules = process.env.PI_MODULES;
test('Pi loads the root package without applying profile defaults', { skip: !modules }, async (t) => {
  const temp = join(homedir(), 'Temp');
  mkdirSync(temp, { recursive: true });
  const cwd = mkdtempSync(join(temp, 'pi-native-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const agentDir = join(cwd, 'agent');
  mkdirSync(agentDir);
  const settings = { packages: [root], theme: 'light', defaultTools: ['read'] };
  const path = join(agentDir, 'settings.json');
  writeFileSync(path, JSON.stringify(settings));

  const sdk = resolve(modules, '@earendil-works/pi-coding-agent/dist/index.js');
  const { DefaultResourceLoader } = await import(pathToFileURL(sdk));
  const loader = new DefaultResourceLoader({ cwd, agentDir, noContextFiles: true, noSkills: true });
  await loader.reload();
  const { errors, warnings, extensions } = loader.getExtensions();
  assert.deepEqual(errors, []);
  assert.deepEqual(warnings, []);
  assert.deepEqual(extensions.map((ext) => ext.path).sort(),
    native.pi.extensions.map((file) => resolve(root, file)).sort());
  assert.deepEqual(loader.getThemes().themes.map((theme) => theme.name), ['clean-dark']);
  assert.equal(loader.getSystemPrompt(), undefined);
  assert.deepEqual(json(path), settings);
});
