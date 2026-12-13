import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const limit = 6000;

/** Return socket-ready text. Full replies stay local until explicitly opened. */
export function formatSubagentReply(final: string): string {
  if (final.length <= limit) return final;

  let directory: string | undefined;
  let notice: string;
  try {
    const temp = join(homedir(), 'Temp');
    mkdirSync(temp, { recursive: true, mode: 0o700 });
    directory = mkdtempSync(join(temp, 'subagent-'));
    const path = join(directory, 'reply.txt');
    writeFileSync(path, final, { flag: 'wx', mode: 0o600 });
    notice = '\n[Full response: ' + path + ']';
  } catch {
    // A storage failure must not prevent the child from reporting completion.
    if (directory) {
      try {
        rmSync(directory, { recursive: true, force: true });
      } catch { /* best effort */ }
    }
    notice = '\n[Truncated; could not save full response. Open the Rex terminal.]';
  }

  const preview = final.slice(0, limit - notice.length);
  return preview.replace(/[\uD800-\uDBFF]$/, '') + notice;
}
