import {
  lstatSync,
  mkdirSync,
  readlinkSync,
  symlinkSync,
  renameSync,
  unlinkSync,
  existsSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { resolve, dirname, relative, join } from 'node:path';

const agent = resolve(process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi/agent'));
const extensions = join(agent, 'extensions');
const existing = join(extensions, 'codex-web');
const standalone = join(extensions, 'pi-web.ts');
const root = import.meta.dirname;
const stat = (path) => lstatSync(path, { throwIfNoEntry: false });
function link(target, path) {
  const old = stat(path);
  if (old) {
    if (!old.isSymbolicLink()) throw Error(`Not replacing existing file: ${path}`);
    const previous = resolve(dirname(path), readlinkSync(path));
    if (previous === target) return;
    if (existsSync(previous)) throw Error(`Refusing to replace another working extension link: ${path}`);
  }
  const tmp = `${path}.${process.pid}.tmp`;
  symlinkSync(relative(dirname(path), target), tmp);
  try {
    renameSync(tmp, path);
  } catch (e) {
    unlinkSync(tmp);
    throw e;
  }
}
mkdirSync(extensions, { recursive: true });
if (stat(existing)) {
  if (!stat(existing).isDirectory() || !stat(join(existing, 'shared'))?.isSymbolicLink())
    throw Error('Existing codex-web is unmanaged. No links changed.');
  link(root, join(existing, 'shared'));
  if (
    stat(standalone)?.isSymbolicLink() &&
    resolve(extensions, readlinkSync(standalone)) === join(root, 'standalone.ts')
  )
    unlinkSync(standalone);
  console.log('Using existing local web entry point.');
} else {
  link(join(root, 'standalone.ts'), standalone);
  console.log('Installed web reader. Search requires a separately supplied provider.');
}
