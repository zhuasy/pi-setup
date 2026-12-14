import type { Theme } from '@earendil-works/pi-coding-agent';

type Item = { info: { name: string; status: string }; started: number; activity: string };
const labels: Record<string, string> = {
  running: 'Working',
  starting: 'Starting',
  reading: 'Reading files',
  editing: 'Editing files',
  shell: 'Running shell',
  'using tools': 'Using tools',
  'waiting for input': 'Needs input',
  research: 'Researching',
  office: 'Using Office',
  pdf: 'Reading PDF',
};

// Names are restricted to ASCII at spawn time. Measure before applying ANSI colors.
export function agentStrip<T extends Item>(
  items: T[],
  width: number,
  now: number,
  theme?: Theme,
  expanded = false,
) {
  const lines: string[] = [];
  const hits: { y: number; from: number; to: number; info: T['info'] }[] = [];
  if (!items.length || width < 1) return { lines, hits };
  const waiting = (j: T) => j.activity === 'waiting for input';
  const sorted = items.slice().sort((a, b) => Number(waiting(b)) - Number(waiting(a)));
  const columns = width >= 100 && items.length >= 4 ? 2 : 1;
  const size = Math.min(60, Math.floor((width - (columns - 1) * 4) / columns));
  const grouped = items.length > 3;
  const limit = grouped && !expanded ? columns * 2 : items.length;
  const shown = sorted.slice(0, limit);
  const nameWidth = Math.min(
    Math.max(6, ...shown.map((j) => j.info.name.length)),
    Math.max(3, Math.floor(size * 0.4)),
  );
  const fit = (s: string, n: number) => (n <= 0 ? '' : s.length <= n ? s.padEnd(n) : s.slice(0, n - 1) + '…');
  const paint = (color: 'accent' | 'warning' | 'muted' | 'dim', s: string) =>
    theme ? theme.fg(color, s) : s;
  shown.forEach((job, i) => {
    const y = Math.floor(i / columns),
      from = (i % columns) * (size + 4);
    const seconds = Math.max(0, Math.floor((now - job.started) / 1000));
    const time = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
    const status = job.info.status === 'starting' ? 'starting' : job.activity;
    const name = job.info.name;
    const wait = waiting(job);
    const color = wait ? 'warning' : 'accent';
    const mark = wait ? '!' : '↳';
    let cell: string;
    if (size < 24 || size < nameWidth + time.length + 11) cell = paint(color, fit(mark + ' ' + name, size));
    else {
      const label = labels[status] ?? 'Working';
      const space = Math.max(0, size - nameWidth - time.length - 8);
      const short = wait ? 'Input' : label.split(' ')[0];
      cell =
        ' ' +
        paint(color, mark + ' ' + fit(name, nameWidth)) +
        '  ' +
        paint(wait ? 'warning' : 'muted', fit(label.length > space ? short : label, space)) +
        '  ' +
        paint('dim', time) +
        ' ';
    }
    lines[y] = (lines[y] ? lines[y] + '    ' : '') + cell;
    hits.push({ y, from, to: from + size, info: job.info });
  });
  if (grouped) {
    const count = items.filter(waiting).length;
    const title = ((expanded ? '▾ ' : '▸ ') + items.length + ' subagents').slice(0, width);
    const tail = count
      ? 'Needs input: ' + count
      : shown.length < items.length
        ? '+' + (items.length - shown.length) + ' more'
        : '';
    const gap = Math.max(0, Math.min(width, columns * size + (columns - 1) * 4) - title.length);
    const hasTail = tail && gap >= tail.length + 5;
    const rule = gap > 2 ? ' ' + '─'.repeat(gap - (hasTail ? tail.length + 2 : 1)) : '';
    lines.unshift(
      paint('accent', title) +
        paint('dim', rule) +
        (hasTail ? paint(count ? 'warning' : 'dim', ' ' + tail) : ''),
    );
    for (const hit of hits) hit.y++;
  }
  return { lines, hits };
}
