import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { planProfile } from './install-profile.mjs';
import { isDeepStrictEqual } from 'node:util';
import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = resolve(process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi/agent'));
const path = join(dir, 'settings.json');
const source = fileURLToPath(new URL('../packages', import.meta.url));
const preview = process.argv.includes('--dry-run');
const managed = process.argv.includes('--managed');
const gitSource = 'git:github.com/zhuasy/pi-unopinionated';
function stop(message) {
  console.error(`${path}: ${message}. No settings changed.`);
  process.exit(1);
}
const stat = lstatSync(path, { throwIfNoEntry: false });
if (stat && !stat.isFile()) stop('Not replacing a symlink or special file');
let settings = {};
if (stat) {
  try {
    settings = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    stop(error instanceof SyntaxError ? 'Invalid JSON; check the file and retry' : error.message);
  }
}
if (!settings || typeof settings !== 'object' || Array.isArray(settings)) stop('Expected a settings object');
const packages = settings.packages ?? [];
if (!Array.isArray(packages) || packages.some((p) => typeof p !== 'string' && typeof p?.source !== 'string'))
  stop('Expected packages to contain package names or source objects');
const old = /^(?:npm:pi-ask-user|git:github\.com\/(?:zhuasy\/pi-better-devin-auth|(?:abhi-reducto|zhuasy)\/pi-morph)(?:\.git)?)(?:@[^/]+)?$/;
const local = relative(dir, source);
const name = local.startsWith('.') ? local : './' + local;
const packageName = (entry) => typeof entry === 'string' ? entry : entry.source;
const sources = packages.map(entry => resolve(dir, packageName(entry)));
const registered = packages.some(entry => packageName(entry) === gitSource);
if (managed && !registered) stop('Pi did not register ' + gitSource);
if (!managed && registered) stop('Already installed via Pi; use pi update ' + gitSource);
const profile = planProfile(dir, sources, managed);
const next = [];
let index;
for (const [i, entry] of packages.entries()) {
  if (profile.migrateLegacy && old.test(packageName(entry))) continue;
  if (managed || !profile.packages.has(sources[i])) {
    next.push(entry);
    continue;
  }
  // Keep the package's position and filters when collapsing duplicate paths.
  if (index === undefined) index = next.push(name) - 1;
  if (typeof entry === 'string') continue;
  const updated = { ...entry, source: name };
  if (typeof next[index] !== 'string' && !isDeepStrictEqual(next[index], updated))
    stop('Conflicting local package selections; keep one source object and retry');
  next[index] = updated;
}
if (!managed && index === undefined) next.push(name);
// Migrate the old native context bundle. Keep custom selections and use
// the same syntax as the existing list (plain names or +/- modifiers).
const tools = settings.defaultTools ?? [];
if (!Array.isArray(tools) || tools.some((t) => typeof t !== 'string')) stop('Expected defaultTools to be a list of tool names');
const prefix = !settings.defaultTools || tools.some((name) => /^[+-]/.test(name)) ? '+' : '';
const bundle = ['stats', 'inspect', 'read', 'edit'].map((name) => prefix + 'context__' + name);
const selected = profile.migrateLegacy && bundle.every((name) => tools.includes(name))
  ? tools.filter((name) => !bundle.includes(name))
  : [...tools];
if (!selected.includes(prefix + 'codemode') && !selected.includes('-codemode')) selected.push(prefix + 'codemode');
const defaults = profile.install(preview);
if (preview) profile.save(true);
if (
  (managed && Object.keys(defaults).some(key => !(key in settings))) ||
  JSON.stringify(next) !== JSON.stringify(packages) ||
  settings.codemode?.mode !== 'only' ||
  settings.codemode?.inlineBudget !== 0 ||
  JSON.stringify(selected) !== JSON.stringify(tools)
) {
  if (preview) {
    console.log(stat ? '  Would back up and update settings.json' : '  Would create settings.json');
    process.exit(0);
  }
  mkdirSync(dir, { recursive: true });
  if (existsSync(path)) {
    const backup = join(dir, 'backups', `settings-${Date.now()}.json`);
    mkdirSync(join(dir, 'backups'), { recursive: true });
    copyFileSync(path, backup);
    console.log('  Settings backup:', backup);
  }
  settings.packages = next;
  settings.codemode = { ...settings.codemode, mode: 'only', inlineBudget: 0 };
  settings.defaultTools = selected;
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify({ ...defaults, ...settings }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  renameSync(tmp, path);
  console.log(stat ? '  Updated settings.json' : '  Created settings.json');
} else console.log('  Settings already up to date.');
if (!preview) {
  profile.save(false);
  const provider = settings.defaultProvider ?? defaults.defaultProvider;
  const model = settings.defaultModel ?? defaults.defaultModel;
  console.log(`  Default model: ${provider}/${model}`);
}
