import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
export type Scope = 'all' | 'staged' | 'unstaged';
export interface Line {
  path: string;
  hunk: number;
  old?: number;
  current?: number;
  text: string;
  comment?: string;
}

export function printable(text: string): string {
  return text.replaceAll('\t', '    ').replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, '�');
}

// With --no-renames and --no-prefix both headers name the same path,
// except for /dev/null. Keep Git's quoting for unusual filenames.
export function parseDiff(patch: string): Line[] {
  const rows: Line[] = [];
  let path = '', hunk = 0, old = 0, current = 0, active = false;
  for (const text of patch.split('\n')) {
    if (text.startsWith('diff --git ')) {
      path = '';
      active = false;
    } else if (text.startsWith('@@ ')) {
      const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
      if (!match || !path) throw new Error('Unsupported Git hunk');
      old = Number(match[1]);
      current = Number(match[2]);
      hunk++;
      active = true;
    } else if (!active) {
      if (text.startsWith('--- ') || text.startsWith('+++ ')) {
        const name = text.slice(4).split('\t')[0];
        if (name !== '/dev/null') path = printable(name);
      }
    } else if (/^[ +-]/.test(text)) {
      if (rows.length >= 50000 || text.length > 16000) throw new Error('Diff too large for line review');
      rows.push({ path, hunk, text: printable(text),
        old: text[0] === '+' ? undefined : old++,
        current: text[0] === '-' ? undefined : current++,
      });
    }
  }
  return rows;
}

export async function readDiff(cwd: string, scope: Scope): Promise<Line[]> {
  const flags = ['--no-pager', '--no-optional-locks', '-c', 'core.fsmonitor=false', '-c', 'core.quotePath=false'];
  const git = async (...args: string[]) => (await exec('git', [...flags, ...args], {
    cwd, timeout: 5000, maxBuffer: 4 * 1024 * 1024,
    env: { ...process.env, GIT_NO_LAZY_FETCH: '1', GIT_ALLOW_PROTOCOL: '', GIT_TERMINAL_PROMPT: '0' },
  })).stdout;

  // --no-textconv alone doesn't disable worktree clean filters (e.g. LFS).
  if (scope !== 'staged') {
    const keys = await git('config', '--null', '--name-only', '--list');
    for (const key of new Set(keys.split('\0'))) {
      if (/^filter\..+\.(clean|process|required)$/.test(key)) {
        flags.push('-c', key + (key.endsWith('.required') ? '=false' : '='));
      }
    }
  }
  const rev: string[] = [];
  if (scope === 'staged') rev.push('--cached');
  if (scope === 'all') {
    // An unborn branch has no HEAD. Show its initial staged additions.
    const head = await git('rev-parse', '--verify', '--quiet', 'HEAD').catch(error => {
      if (error.code !== 1) throw error;
      return '';
    });
    rev.push(head.trim() || '--cached');
  }
  const patch = await git('diff', '--patch', '--no-color', '--no-ext-diff', '--no-textconv',
    '--no-prefix', '--no-renames', '--no-relative', '--ignore-submodules=all', '--unified=3',
    '--output-indicator-new=+', '--output-indicator-old=-', '--output-indicator-context= ', ...rev, '--');
  if (/^diff --(cc|combined) /m.test(patch)) throw new Error('Combined conflict diffs are not supported');
  return parseDiff(patch);
}

export function location(row: Line): string {
  return row.path + ':' + (row.current ?? row.old) + (row.current === undefined ? ' (old)' : '');
}

export function feedback(rows: Line[], scope: Scope): string {
  const notes = rows.filter(row => row.comment).map(row =>
    location(row) + '\n> ' + row.text + '\n' + row.comment);
  return notes.length ? 'Please address this Git review (' + scope + '):\n\n' + notes.join('\n\n') : '';
}
