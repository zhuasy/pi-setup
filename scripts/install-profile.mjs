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
    'extensions/model-pick.ts',
    'extensions/feedback.ts',
    'extensions/cell-actions.ts',
    'extensions/checkpoints.ts',
    'extensions/interrupt-send.ts',
    'extensions/prompt-stash.ts',
    'themes/clean-dark.json',
  ];
  const files = links.map((name) => [name, name]);
  for (const name of ['keybindings.json', 'ask-user.json']) files.push([name, 'config/' + name]);
  for (const [dest, src] of files) {
    const path = join(dir, dest),
      target = join(root, src);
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
