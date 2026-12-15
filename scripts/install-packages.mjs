import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { planProfile } from './install-profile.mjs';
import { isDeepStrictEqual } from 'node:util';
import { homedir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = resolve(process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi/agent'));
const path = join(dir, 'settings.json');
const source = resolve(import.meta.dirname, '..');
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
// Bootstrap runs before checkout; keep this GitHub identity check in sync with it.
function githubRepo(source) {
  const spec = source.trim().toLowerCase();
  const host = /^(?:(?:git\+)?(?:https?|ssh|git):\/\/)?(?:[^/]+@)?(?:www\.)?github\.com(?::\d+)?[/:]+/;
  const repo = spec.replace(/^git:(?!\/\/)\s*/, '').replace(host, '').replace(/^github:/, '');
  if (repo === spec) return; // Don't treat a local owner/repo path as git:owner/repo.
  return repo.split(/[@#?]|\/tree\//, 1)[0].replace(/\/+$/, '').replace(/\.git$/, '');
}
const providers = new Set(['zhuasy/pi-better-devin-auth', 'zhuasy/pi-morph', 'abhi-reducto/pi-morph']);

const local = relative(dir, source);
const name = local.startsWith('.') ? local : './' + local;
const packageName = (entry) => typeof entry === 'string' ? entry : entry.source;
const sources = packages.map(entry => {
  const name = packageName(entry);
  if (name.startsWith('file:')) return resolve(fileURLToPath(name));
  return name.startsWith('~/') ? resolve(homedir(), name.slice(2)) : resolve(dir, name);
});
// A different installed checkout must not be silently replaced.
if (sources.some(path =>
  (path !== source && existsSync(join(path, 'packages/tools/context/history.ts'))) ||
  (path !== join(source, 'packages') && path.endsWith('/packages') && existsSync(join(path, 'tools/context/history.ts')))))
  stop('Local pi-unopinionated package already registered. Update that checkout or use a separate PI_CODING_AGENT_DIR');
const repos = packages.map(entry => githubRepo(packageName(entry)));
const target = githubRepo(gitSource);
const registered = packages.filter((_, i) => repos[i] === target);
if (!managed && registered.length) stop('Already installed via Pi; update the existing registration instead');
if (managed && !registered.length) stop('Pi did not register ' + gitSource);
const customized = entry => typeof entry !== 'string' && Object.keys(entry).length > 1;
if (registered.length > 1 || registered.some(entry => packageName(entry) !== gitSource || customized(entry)))
  stop('Conflicting, pinned or filtered pi-unopinionated registration; review packages before setup');
const profile = planProfile(dir, sources, managed);
if (managed && profile.installed) stop('Already installed from a local checkout');

const tools = settings.defaultTools ?? [];
if (!Array.isArray(tools) || tools.some((t) => typeof t !== 'string')) stop('Expected defaultTools to be a list of tool names');
const prefix = !settings.defaultTools || tools.some((name) => /^[+-]/.test(name)) ? '+' : '';
const bundle = ['stats', 'inspect', 'read', 'edit'].map((name) => prefix + 'context__' + name);
const hasBundle = bundle.every(name => tools.includes(name));
// Older profiles may predate even the local package registration. Neither
// a provider nor a hand-picked tool list alone identifies such a profile.
const migrateLegacy = profile.preMarker && (sources.some(s => profile.legacy.has(s)) ||
  (hasBundle && repos.some(repo => providers.has(repo))));
const next = [];
let index;
for (const [i, entry] of packages.entries()) {
  const repo = repos[i];
  if (providers.has(repo)) {
    const legacySource = 'git:github.com/' + repo;
    if (customized(entry) || ![legacySource, legacySource + '.git'].includes(packageName(entry)))
      stop('Not replacing a pinned, filtered or custom provider: ' + repo);
    if (migrateLegacy) continue;
    if (profile.preMarker || !profile.installed) stop('Independent provider already installed: ' + repo + '; review packages before setup');
  }
  if (managed || !profile.packages.has(sources[i])) {
    next.push(entry);
    continue;
  }
  // Keep the package's position and filters when collapsing duplicate paths.
  if (index === undefined) index = next.push(name) - 1;
  if (typeof entry === 'string') continue;
  // Filters on the former packages/ manifest use different relative paths.
  if (customized(entry) && profile.legacy.has(sources[i]))
    stop('Review filtered legacy package before migrating to the checkout root: ' + entry.source);
  if (customized(entry) && profile.preMarker && sources[i] === source)
    stop('Local pi-unopinionated package already registered with custom filters');
  const renamed = { ...entry, source: name };
  if (typeof next[index] !== 'string' && !isDeepStrictEqual(next[index], renamed))
    stop('Conflicting local package selections; keep one source object and retry');
  next[index] = renamed;
}
if (!managed && index === undefined) index = next.push(name) - 1;
if (profile.customWeb) {
  const exclude = '!packages/tools/web/internal/register.ts';
  if (typeof next[index] === 'string') next[index] = { source: name, extensions: [exclude] };
  else if (!next[index].extensions?.includes(exclude)) stop('Review custom web provider and package filters');
}
// Migrate the old native context bundle. Keep custom selections and use
// the same syntax as the existing list (plain names or +/- modifiers).
const selected = migrateLegacy && hasBundle
  ? tools.filter((name) => !bundle.includes(name))
  : [...tools];
if (!selected.includes(prefix + 'codemode') && !selected.includes('-codemode')) selected.push(prefix + 'codemode');
if (preview) profile.apply(true);
const updated = {
  ...profile.defaults,
  ...settings,
  packages: next,
  codemode: { ...settings.codemode, mode: 'only', inlineBudget: 0 },
  defaultTools: selected,
};
if (!isDeepStrictEqual(settings, updated)) {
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
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(updated, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  renameSync(tmp, path);
  console.log(stat ? '  Updated settings.json' : '  Created settings.json');
} else console.log('  Settings already up to date.');
if (!preview) {
  profile.apply(false);
  const provider = updated.defaultProvider ?? '(unset)';
  const model = updated.defaultModel ?? '(unset)';
  console.log(`  Default model: ${provider}/${model}`);
}
