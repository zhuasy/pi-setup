import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { installProfile } from './scripts/install-profile.mjs';
import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = resolve(process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi/agent'));
const path = join(dir, 'settings.json');
const source = fileURLToPath(new URL('./packages', import.meta.url));
const settings = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
const defaults = installProfile(dir);
const packages = settings.packages ?? [];
const old = /^(?:npm:pi-ask-user|git:github\.com\/(?:zhuasy\/pi-better-devin-auth|(?:abhi-reducto|zhuasy)\/pi-morph)(?:\.git)?)(?:@[^/]+)?$/;
const local = relative(dir, source);
const next = packages.filter(entry => {
  const name = typeof entry === 'string' ? entry : entry.source;
  return !old.test(name) && resolve(dir, name) !== source;
});
next.push(local.startsWith('.') ? local : './' + local);
if (JSON.stringify(next) !== JSON.stringify(packages) || settings.codemode?.mode !== 'only' || !settings.defaultTools?.some(t => t === '+codemode' || t === 'codemode')) {
  mkdirSync(dir, { recursive: true });
  if (existsSync(path)) {
    const backup = join(dir, 'backups', `settings-${Date.now()}.json`);
    mkdirSync(join(dir, 'backups'), { recursive: true });
    copyFileSync(path, backup);
    console.log('Settings backup:', backup);
  }
  settings.packages = next;
  settings.codemode = { ...settings.codemode, mode: 'only' };
  settings.defaultTools ??= [];
  if (!settings.defaultTools.some(t => t === '+codemode' || t === 'codemode')) settings.defaultTools.push('+codemode');
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ ...defaults, ...settings }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  renameSync(tmp, path);
}
console.log('Local Pi package:', source);
