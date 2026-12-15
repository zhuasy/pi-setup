import {
  lstatSync, mkdirSync, readFileSync, readlinkSync, renameSync, symlinkSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
const stat = path => lstatSync(path, { throwIfNoEntry: false });
const target = path => stat(path)?.isSymbolicLink() ? resolve(dirname(path), readlinkSync(path)) : undefined;
const read = path => JSON.parse(readFileSync(path, 'utf8'));
const prompt = 'SYSTEM.md';
const web = 'extensions/pi-web.ts';
// Only the system prompt still needs a link. All other resources belong to Pi.
const links = {
  [prompt]: 'profile/SYSTEM.md',
  'themes/clean-dark.json': 'profile/themes/clean-dark.json',
  'extensions/compact-ui.ts': 'packages/src/ui/compact-ui.ts',
  [web]: 'packages/tools/web/internal/register.ts',
};

export function planProfile(dir, sources, managed = false) {
  const state = join(dir, '.pi-unopinionated.json');
  const file = stat(state);
  if (file && !file.isFile()) throw Error(`Not replacing a symlink or special file: ${state}`);
  const previous = file && read(state);
  if (file && (previous?.version !== 1 || typeof previous.checkout !== 'string' || !isAbsolute(previous.checkout) ||
      !Array.isArray(previous.links) || !previous.links.every(dest => Object.hasOwn(links, dest))))
    throw Error(`Invalid installer state: ${state}`);

  // Before markers, only a matching package AND link identify a moved checkout.
  const checkouts = new Set([root]);
  if (previous) checkouts.add(previous.checkout);
  else if (!managed) for (const source of sources) {
    const old = dirname(source);
    if (source === join(old, 'packages') && Object.entries(links).some(([dest, src]) =>
      [join(old, src), join(old, dest)].includes(target(join(dir, dest))))) checkouts.add(old);
  }
  const legacy = new Set();
  const packages = new Set([root]);
  for (const checkout of checkouts) {
    const old = join(checkout, 'packages');
    if (checkout !== root && sources.some(s => (s === old || s === checkout) && stat(s)))
      throw Error(`Another checkout is still installed at ${checkout}. Not changing profiles.`);
    legacy.add(old);
    packages.add(old);
  }
  if (previous) packages.add(previous.checkout);

  const actions = [];
  const planLink = (dest, source) => {
    const path = join(dir, dest);
    const current = target(path);
    if (current === source) return;
    actions.push([`link ${dest}`, () => {
      if (current) {
        const tmp = `${path}.${process.pid}.tmp`;
        symlinkSync(source, tmp);
        renameSync(tmp, path);
      } else symlinkSync(source, path);
    }]);
  };
  const owned = [];
  for (const [dest, src] of Object.entries(links)) {
    if (managed && dest !== prompt) continue;
    const path = join(dir, dest);
    const current = target(path);
    const ours = current && [...checkouts].some(checkout => {
      if (checkout !== root && previous && dest !== web && !previous.links.includes(dest)) return false;
      return current === join(checkout, src) || (!previous && current === join(checkout, dest)) ||
        (dest === web && current === join(checkout, 'packages/pi-web/standalone.ts'));
    });
    if (stat(path) && !ours) {
      if (dest.startsWith('extensions/')) throw Error('Not replacing existing file: ' + path);
      console.log('  Preserving existing ' + path);
    } else if (dest === prompt) {
      owned.push(dest);
      planLink(dest, join(root, src));
    } else if (ours) {
      if (stat(dirname(path))?.isSymbolicLink()) throw Error('Review linked profile directory: ' + dirname(path));
      actions.push(['remove obsolete link ' + dest, () => {
        if (target(path) !== current) throw Error('Link changed during setup: ' + path);
        unlinkSync(path);
      }]);
    }
  }

  // Some pre-package profiles have their own search provider. Keep its
  // entry point and exclude the bundled one instead of registering both.
  const customWeb = !managed && stat(join(dir, 'extensions/codex-web'));
  if (customWeb) {
    const shared = 'extensions/codex-web/shared';
    const current = target(join(dir, shared));
    if (!customWeb.isDirectory() || !current || ![...checkouts].some(c => current === join(c, 'packages/pi-web') ||
        current === join(c, 'packages/tools/web/internal')))
      throw Error('Existing codex-web is unmanaged. No links changed.');
    planLink(shared, join(root, 'packages/tools/web/internal'));
  }

  const mcp = join(dir, 'mcp.json');
  if (!stat(mcp)) {
    const data = read(join(root, 'profile/mcp.json'));
    actions.push(['create mcp.json', () =>
      writeFileSync(mcp, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600 })]);
  }
  const next = { version: 1, checkout: root, links: owned };
  if (JSON.stringify(previous) !== JSON.stringify(next)) {
    actions.push(['record managed checkout in .pi-unopinionated.json', () => {
      const tmp = state + '.' + process.pid + '.tmp';
      writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      renameSync(tmp, state);
    }]);
  }
  function apply(preview) {
    if (!preview) mkdirSync(dir, { recursive: true });
    for (const [label, action] of actions) {
      if (preview) console.log('  Would ' + label);
      else action();
    }
  }
  return {
    preMarker: !previous && !managed, installed: sources.some(s => packages.has(s)),
    packages, legacy, customWeb: !!customWeb, defaults: read(join(root, 'profile/defaults.json')), apply,
  };
}
