import { parseKey, replaceControlCharacters, truncateToWidth, type Component, type TUI } from '@earendil-works/pi-tui';
import type { Theme } from '@earendil-works/pi-coding-agent';
import { rectangle, serialize, type Format, type Point, type Source } from './cell-source.ts';

const formats: Format[] = ['TSV', 'Markdown', 'CSV'];
const clamp = (n: number, size: number) => Math.max(0, Math.min(size - 1, n));
const between = (n: number, a: number, b: number) => n >= Math.min(a, b) && n <= Math.max(a, b);
const clean = (s: string) => replaceControlCharacters(s);

export function picker(items: Source[], tui: TUI, theme: Theme, done: (s?: string) => void): Component {
  let index = 0;
  let grid: string[][] | undefined;
  let cursor = { r: 0, c: 0 };
  let anchor: Point | undefined;
  let format = 0;
  let top = 0, left = 0, count = 0, columns = 1, stride = 1;

  function select(point: Point, extend: boolean) {
    if (!grid) return;
    anchor = extend ? anchor ?? cursor : undefined;
    cursor = { r: clamp(point.r, grid.length), c: clamp(point.c, grid[0].length) };
  }

  function open(rows: string[][]) {
    grid = rows;
    top = left = 0;
    anchor = undefined;
    cursor = { r: 0, c: 0 };
  }

  return {
    capturesViewportInput: true,
    invalidate() {},
    render(width) {
      const fit = (s: string) => truncateToWidth(s, width);
      const height = Math.max(1, Math.min(15, tui.terminal.rows - 8));
      const size = grid?.length ?? items.length;
      const current = grid ? cursor.r : index;
      count = Math.min(height, size);
      top = clamp(Math.min(current, Math.max(top, current - count + 1)), size - count + 1);
      const lines: string[] = [];
      if (!grid) {
        lines.push(theme.fg('accent', fit('Copy source  ' + (index + 1) + '/' + size)));
        for (let i = top; i < top + count; i++) {
          const item = items[i];
          const line = fit((i === index ? '> ' : '  ') + clean(item.label) + '  ' + clean(item.text.slice(0, 300)).trim());
          lines.push(i === index ? theme.inverse(line) : line);
        }
        lines.push(fit('↑↓ choose · Enter copy/open table · y raw · Esc cancel'));
        return lines;
      }

      const a = anchor ?? cursor;
      const dims = (Math.abs(a.r - cursor.r) + 1) + '×' + (Math.abs(a.c - cursor.c) + 1);
      lines.push(theme.fg('accent', fit(formats[format] + '  ' + dims + '  R' + (cursor.r + 1) + ' C' + (cursor.c + 1)
        + '  ' + clean(grid[cursor.r][cursor.c] ?? ''))));
      columns = Math.min(grid[0].length, Math.max(1, Math.floor(width / 14)));
      stride = Math.max(1, Math.floor(width / columns));
      left = clamp(Math.min(cursor.c, Math.max(left, cursor.c - columns + 1)), grid[0].length - columns + 1);
      for (let r = top; r < top + count; r++) {
        const line: string[] = [];
        for (let c = left; c < left + columns; c++) {
          const value = truncateToWidth(clean(grid[r][c] ?? ''), Math.max(0, stride - 1), '…', true);
          const selected = between(r, a.r, cursor.r) && between(c, a.c, cursor.c);
          line.push(selected ? theme.inverse(value) : value);
        }
        lines.push(line.join('│'));
      }
      lines.push(fit('↑↓←→ move · Shift/drag extend · a all · Tab format · Enter copy · Esc back'));
      return lines;
    },
    handleInput(data) {
      const key = parseKey(data);
      if (key === 'ctrl+c') return done();
      if (key === 'escape') {
        if (!grid) return done();
        grid = undefined;
      } else if (!grid) {
        const item = items[index];
        if (key === 'y' || (key === 'enter' && !item.rows)) return done(item.text);
        if (key === 'enter' && item.rows) open(item.rows);
        else if (key === 'home') index = 0;
        else if (key === 'end') index = items.length - 1;
        else {
          const delta = key === 'up' ? -1 : key === 'down' ? 1 : key === 'pageUp' ? -count : key === 'pageDown' ? count : 0;
          index = clamp(index + delta, items.length);
        }
      } else if (key === 'enter') {
        return done(serialize(rectangle(grid, anchor ?? cursor, cursor), formats[format]));
      } else if (key === 'tab') format = (format + 1) % formats.length;
      else if (key === 'a') {
        anchor = { r: 0, c: 0 };
        cursor = { r: grid.length - 1, c: grid[0].length - 1 };
      } else if (key) {
        const dir = key.replace(/^shift\+/, '');
        const dr = dir === 'up' ? -1 : dir === 'down' ? 1 : 0;
        const dc = dir === 'left' ? -1 : dir === 'right' ? 1 : 0;
        if (dr || dc) select({ r: cursor.r + dr, c: cursor.c + dc }, key !== dir);
      }
      tui.requestRender();
    },
    handleMouse(e) {
      if (e.type === 'wheel' && e.wheelDelta) {
        if (grid) select({ ...cursor, r: cursor.r + Math.sign(e.wheelDelta) }, e.shift);
        else index = clamp(index + Math.sign(e.wheelDelta), items.length);
        return { handled: true };
      }
      if (e.button !== 'left' || e.y < 1 || e.y > count) return;
      const r = top + e.y - 1;
      if (grid && (e.type === 'press' || e.type === 'drag')) {
        const col = Math.floor(e.x / stride);
        if (col < 0 || col >= columns) return;
        select({ r, c: left + col }, e.shift || e.type === 'drag');
        return { capture: e.type === 'press', handled: true };
      }
      if (!grid && e.type === 'click') {
        index = r;
        return { handled: true };
      }
    },
  };
}
