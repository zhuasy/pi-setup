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

export function installProfile(dir) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const defaults = (name) => JSON.parse(readFileSync(join(root, 'config', name), 'utf8'));
  const links = [
    'SYSTEM.md',
    'extensions/compact-ui.ts',
    'extensions/feedback.ts',
    'extensions/cell-actions.ts',
    'extensions/checkpoints.ts',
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
        console.warn('Preserving existing ' + path);
        continue;
      }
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
    writeFileSync(mcp, JSON.stringify(defaults('mcp.json'), null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  }
  return defaults('defaults.json');
}
