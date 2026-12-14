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
  const defaults = (name) => JSON.parse(readFileSync(join(root, 'config', name), 'utf8'));
  const links = [
    'SYSTEM.md',
    'extensions/compact-ui.ts',
    'themes/clean-dark.json',
  ];
  for (const dest of links) {
    const path = join(dir, dest),
      target = join(root, dest);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (stat) {
      if (stat.isSymbolicLink() && resolve(dirname(path), readlinkSync(path)) === target) continue;
      // Only migrate the previous theme link when the bytes match.
      if (
        dest !== 'themes/clean-dark.json' ||
        !stat.isSymbolicLink() ||
        !existsSync(path) ||
        !readFileSync(path).equals(readFileSync(target))
      ) {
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
