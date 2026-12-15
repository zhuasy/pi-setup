import {
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';

const root = resolve(import.meta.dirname, '..');
// Before the profile/ reorganization the source was identical to the destination.
const links = [
  ['SYSTEM.md', 'profile/SYSTEM.md'],
  ['extensions/compact-ui.ts', 'packages/src/ui/compact-ui.ts'],
  ['themes/clean-dark.json', 'profile/themes/clean-dark.json'],
];
const stat = (path) => lstatSync(path, { throwIfNoEntry: false });
function targetOf(path) {
  if (stat(path)?.isSymbolicLink()) return resolve(dirname(path), readlinkSync(path));
}

export function planProfile(dir, sources, managedByPi = false) {
  const state = join(dir, '.pi-unopinionated.json');
  const file = stat(state);
  let previous;
  if (file) {
    if (!file.isFile()) throw Error(`Not replacing a symlink or special file: ${state}`);
    previous = JSON.parse(readFileSync(state, 'utf8'));
    if (previous?.version !== 1 || typeof previous.checkout !== 'string' || !isAbsolute(previous.checkout) ||
        !Array.isArray(previous.links) || !previous.links.every(dest => links.some(([name]) => name === dest)))
      throw Error(`Invalid installer state: ${state}`);
  }

  const packages = new Set([join(root, 'packages')]);
  // Recognize old-layout paths only during the initial migration.
  const managed = new Map(links.map(([dest]) => [dest, new Set(previous ? [] : [join(root, dest)])]));
  function include(checkout, owned) {
    const source = join(checkout, 'packages');
    if (sources.includes(source) && stat(source))
      throw Error(`Another checkout is still installed at ${source}. Not changing profiles.`);
    packages.add(source);
    for (const [dest, src] of links) {
      if (!owned.includes(dest)) continue;
      managed.get(dest).add(join(checkout, src));
      if (!previous) managed.get(dest).add(join(checkout, dest));
    }
  }
  if (previous) {
    if (previous.checkout !== root) include(previous.checkout, previous.links);
  } else {
    // Pre-marker installs: require a registered package AND a matching profile
    // link. A path named "packages" or a byte-identical theme alone isn't ours.
    for (const source of sources) {
      const checkout = dirname(source);
      if (checkout === root || source !== join(checkout, 'packages')) continue;
      const owned = links.filter(([dest, src]) => {
        const target = targetOf(join(dir, dest));
        return target === join(checkout, src) || target === join(checkout, dest);
      }).map(([dest]) => dest);
      if (owned.length) include(checkout, owned);
    }
  }

  const owned = [];
  function install(preview) {
    for (const [dest, source] of links) {
      // The native package already supplies the theme and compact UI.
      if (managedByPi && dest !== 'SYSTEM.md') continue;
      const path = join(dir, dest);
      const target = join(root, source);
      const current = targetOf(path);
      if (current !== target && stat(path) && (!managed.get(dest).has(current) || stat(current))) {
        console.log('  Preserving existing ' + path);
        continue;
      }
      owned.push(dest);
      if (current === target) continue;
      if (preview) {
        console.log('  Would link ' + dest);
        continue;
      }
      mkdirSync(dirname(path), { recursive: true });
      if (current) {
        const temp = path + '.' + process.pid;
        symlinkSync(target, temp);
        renameSync(temp, path);
      } else symlinkSync(target, path);
    }
    const defaults = (name) => JSON.parse(readFileSync(join(root, 'profile', name), 'utf8'));
    const mcp = join(dir, 'mcp.json');
    if (!stat(mcp)) {
      if (preview) console.log('  Would create mcp.json');
      else writeFileSync(mcp, JSON.stringify(defaults('mcp.json'), null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    }
    return defaults('defaults.json');
  }

  function save(preview) {
    const next = { version: 1, checkout: root, links: owned };
    if (JSON.stringify(previous) === JSON.stringify(next)) return;
    if (preview) return console.log('  Would record managed checkout in .pi-unopinionated.json');
    const tmp = `${state}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(next, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(tmp, state);
  }
  const installed = sources.some(source => packages.has(source));
  return { preMarker: !previous && !managedByPi, installed, packages, install, save };
}
