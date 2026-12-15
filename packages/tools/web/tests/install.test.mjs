import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  readlinkSync,
  lstatSync,
  realpathSync,
  symlinkSync,
  existsSync,
} from 'node:fs';
import assert from 'node:assert/strict';

const root = resolve(import.meta.dirname, '..');
function fixture(t) {
  const parent = join(homedir(), 'Temp');
  mkdirSync(parent, { recursive: true });
  const agent = mkdtempSync(join(parent, 'pi-web-install-'));
  t.after(() => rmSync(agent, { recursive: true, force: true }));
  const install = (...args) =>
    execFileSync(process.execPath, [join(root, 'install.mjs'), ...args], {
      env: { ...process.env, PI_CODING_AGENT_DIR: agent },
      stdio: 'pipe',
    });
  const dir = join(agent, 'extensions');
  return { agent, dir, install };
}
test('fresh install is repeatable, no credentials or provider required', (t) => {
  const { install, dir } = fixture(t);
  install();
  install();
  assert.equal(realpathSync(join(dir, 'pi-web.ts')), join(root, 'internal/register.ts'));
});
test('a pull upgrades the old standalone entry only after preview', (t) => {
  const { agent, install, dir } = fixture(t);
  const previous = join(agent, 'old/packages/pi-web/standalone.ts');
  const link = join(dir, 'pi-web.ts');
  mkdirSync(dir);
  symlinkSync(previous, link);
  assert.match(install('--dry-run').toString(), /Would link/);
  assert.equal(readlinkSync(link), previous);
  install();
  assert.equal(realpathSync(link), join(root, 'internal/register.ts'));
});

test('relocation repairs a stale shared link and does not overwrite user files', (t) => {
  const { install, dir } = fixture(t);
  const path = join(dir, 'codex-web');
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, 'index.ts'), 'preserve');
  assert.throws(install);
  symlinkSync('missing', join(path, 'shared'));
  install();
  install();
  assert.equal(realpathSync(join(path, 'shared')), join(root, 'internal'));
  assert.equal(readFileSync(join(path, 'index.ts'), 'utf8'), 'preserve');
  assert.equal(existsSync(join(dir, 'pi-web.ts')), false);
});
test('relocating shared removes only its duplicate standalone link, never during preview', (t) => {
  const { agent, install, dir } = fixture(t);
  const old = join(agent, 'gone/packages/pi-web');
  const shared = join(dir, 'codex-web/shared');
  const standalone = join(dir, 'pi-web.ts');
  mkdirSync(join(dir, 'codex-web'), { recursive: true });
  symlinkSync(old, shared);
  symlinkSync(join(old, 'standalone.ts'), standalone);
  assert.match(install('--dry-run').toString(), /Would remove duplicate/);
  assert.equal(readlinkSync(shared), old);
  assert.equal(readlinkSync(standalone), join(old, 'standalone.ts'));
  install();
  assert.equal(realpathSync(shared), join(root, 'internal'));
  assert.equal(lstatSync(standalone, { throwIfNoEntry: false }), undefined);
  symlinkSync('mine.ts', standalone);
  install();
  assert.equal(readlinkSync(standalone), 'mine.ts');
});
test('installer refuses to overwrite unrelated files', (t) => {
  const { install, dir } = fixture(t);
  mkdirSync(dir);
  const path = join(dir, 'pi-web.ts');
  writeFileSync(path, 'mine');
  assert.throws(install);
  assert.equal(readFileSync(path, 'utf8'), 'mine');
  rmSync(path);
  symlinkSync('missing-custom.ts', path);
  assert.throws(install);
  assert.equal(readlinkSync(path), 'missing-custom.ts');
});
