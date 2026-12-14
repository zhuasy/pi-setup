import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function installProfile(dir, preview = false) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const defaults = (name) => JSON.parse(readFileSync(join(root, 'profile', name), 'utf8'));
  // Installed names stay fixed even when sources move within the checkout.
  const links = [
    ['SYSTEM.md', 'profile/SYSTEM.md'],
    ['extensions/compact-ui.ts', 'packages/src/ui/compact-ui.ts'],
    ['themes/clean-dark.json', 'profile/themes/clean-dark.json'],
  ];
  for (const [dest, source] of links) {
    const path = join(dir, dest);
    const target = join(root, source);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat) {
      const previous = stat.isSymbolicLink() ? resolve(dirname(path), readlinkSync(path)) : undefined;
      if (previous === target) continue;
      // Old installs linked each destination to the same path at the repo root.
      // Match the link itself: the former target can be gone after git pull.
      const oldLayout = previous === join(root, dest);
      const oldTheme = previous && dest === 'themes/clean-dark.json' &&
        existsSync(path) && readFileSync(path).equals(readFileSync(target));
      if (!oldLayout && !oldTheme) {
        console.log('  Preserving existing ' + path);
        continue;
      }
    }
    if (preview) {
      console.log('  Would link ' + dest);
      continue;
    }
    mkdirSync(dirname(path), { recursive: true });
    if (stat) {
      const temp = path + '.' + process.pid;
      symlinkSync(target, temp);
      renameSync(temp, path);
    } else symlinkSync(target, path);
  }
  const mcp = join(dir, 'mcp.json');
  if (!lstatSync(mcp, { throwIfNoEntry: false })) {
    if (preview) console.log('  Would create mcp.json');
    else writeFileSync(mcp, JSON.stringify(defaults('mcp.json'), null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  }
  return defaults('defaults.json');
}
