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
  const install = () =>
    execFileSync(process.execPath, [join(root, 'install.mjs')], {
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
  assert.equal(realpathSync(join(dir, 'pi-web.ts')), join(root, 'standalone.ts'));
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
  assert.equal(realpathSync(join(path, 'shared')), root);
  assert.equal(readFileSync(join(path, 'index.ts'), 'utf8'), 'preserve');
  assert.equal(existsSync(join(dir, 'pi-web.ts')), false);
});
test('installer refuses to overwrite unrelated files', (t) => {
  const { install, dir } = fixture(t);
  mkdirSync(dir);
  const path = join(dir, 'pi-web.ts');
  writeFileSync(path, 'mine');
  assert.throws(install);
  assert.equal(readFileSync(path, 'utf8'), 'mine');
});
