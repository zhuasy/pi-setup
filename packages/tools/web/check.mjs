import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve, join } from 'node:path';
import { execFileSync } from 'node:child_process';

const root = import.meta.dirname;
const install = join(process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi/agent'), 'install');
const current = join(install, 'current-version');
const modules = process.env.PI_MODULES
  ? resolve(process.env.PI_MODULES)
  : existsSync(current)
    ? join(install, 'releases', readFileSync(current, 'utf8').trim(), 'node_modules')
    : '';
if (
  !modules ||
  !existsSync(join(modules, '@earendil-works/pi-coding-agent/dist/core/extensions/loader.js'))
)
  throw Error('Install Pi or set PI_MODULES to the Pi release node_modules directory.');
const directory = mkdtempSync(join(root, 'node_modules/.check-'));
try {
  const config = join(directory, 'tsconfig.json');
  writeFileSync(
    config,
    JSON.stringify({
      extends: join(root, 'tsconfig.json'),
      compilerOptions: {
        typeRoots: [join(root, 'node_modules/@types')],
        paths: {
          typebox: [join(modules, 'typebox/build/index.d.mts')],
          '@earendil-works/*': [join(modules, '@earendil-works/*/dist/index.d.ts')],
        },
      },
    }),
  );
  const run = (...args) =>
    execFileSync(process.execPath, args, {
      cwd: root,
      stdio: 'inherit',
      env: { ...process.env, PI_MODULES: modules },
    });
  run('node_modules/typescript/bin/tsc', '-p', config);
  run(
    '--test',
    ...readdirSync(join(root, 'tests'))
      .filter((f) => f.endsWith('.test.mjs'))
      .map((f) => 'tests/' + f),
  );
} finally {
  rmSync(directory, { recursive: true, force: true });
}
