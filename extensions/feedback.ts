import type { ExtensionAPI, ExtensionUIContext } from '@earendil-works/pi-coding-agent';
import { Key, matchesKey, sliceByColumn, truncateToWidth, visibleWidth } from '@earendil-works/pi-tui';
import { feedback, location, printable, readDiff, type Line, type Scope } from '../lib/feedback.ts';

type Action = 'edit' | 'draft' | 'cancel';

async function review(ui: ExtensionUIContext, rows: Line[], scope: Scope) {
  let index = 0, offset = 0;
  const digits = rows.reduce((n, r) => Math.max(n, String(r.old ?? 0).length, String(r.current ?? 0).length), 1);
  const number = (n?: number) => String(n ?? '').padStart(digits);
  while (true) {
    const count = rows.filter(r => r.comment).length;
    const action = await ui.custom<Action>((tui, theme, _kb, done) => {
      const height = () => Math.max(1, Math.min(24, tui.terminal.rows - 8));
      function jump(direction: number, comments: boolean) {
        for (let step = 1; step < rows.length; step++) {
          const next = (index + direction * step + rows.length) % rows.length;
          if (comments ? rows[next].comment : rows[next].hunk !== rows[index].hunk) {
            index = next;
            if (!comments) while (index && rows[index - 1].hunk === rows[index].hunk) index--;
            break;
          }
        }
      }
      return {
        invalidate() {},
        handleInput(data: string) {
          if (matchesKey(data, Key.escape) || data === 'q') return done('cancel');
          if (matchesKey(data, Key.enter) || data === 'c') return done('edit');
          if (data === 'd' && count) return done('draft');
          const previous = index;
          if (matchesKey(data, Key.down) || data === 'j') index++;
          else if (matchesKey(data, Key.up) || data === 'k') index--;
          else if (matchesKey(data, Key.pageDown)) index += height();
          else if (matchesKey(data, Key.pageUp)) index -= height();
          else if (data === 'g') index = 0;
          else if (data === 'G') index = rows.length - 1;
          else if (data === ']' || data === '[') jump(data === ']' ? 1 : -1, false);
          else if (data === 'n') jump(1, true);
          else if (matchesKey(data, Key.left)) offset = Math.max(0, offset - 12);
          else if (matchesKey(data, Key.right)) offset = Math.min(offset + 12, Math.max(0, visibleWidth(rows[index].text) - 1));
          else return;
          index = Math.max(0, Math.min(rows.length - 1, index));
          if (rows[previous].hunk !== rows[index].hunk) offset = 0;
          tui.requestRender();
        },
        render(width: number) {
          const fit = (s: string) => truncateToWidth(s, width);
          const row = rows[index];
          // Never visually join unrelated hunks or files.
          let start = index, end = index + 1;
          while (start > 0 && index - start < Math.floor(height() / 2) && rows[start - 1].hunk === row.hunk) start--;
          while (end < rows.length && end - start < height() && rows[end].hunk === row.hunk) end++;
          const lines = [theme.fg('accent', fit(location(row))),
            fit(scope + '  ' + (index + 1) + '/' + rows.length + '  ' + count + ' comments  old/new' + (offset ? '  →' + offset : ''))];
          while (start > 0 && end - start < height() && rows[start - 1].hunk === row.hunk) start--;
          for (let i = start; i < end; i++) {
            const r = rows[i];
            const prefix = (i === index ? '›' : ' ') + (r.comment ? '* ' : '  ') + number(r.old) + ' ' + number(r.current) + ' ';
            const color = r.old === undefined ? 'toolDiffAdded' : r.current === undefined ? 'toolDiffRemoved' : 'toolDiffContext';
            const body = offset ? sliceByColumn(r.text, offset, width, true) : r.text;
            const line = theme.fg(color, fit(prefix + body));
            lines.push(i === index ? theme.bold(line) : line);
            if (i === index && r.comment) lines.push(theme.fg('accent', fit('  ↳ ' + printable(r.comment))));
          }
          lines.push(
            fit('↑↓ move  Enter comment/edit  d draft  Esc cancel'),
            fit('[] hunk  n next comment  ←→ pan  PgUp/PgDn page'));
          return lines;
        },
      };
    });
    if (action === 'edit') {
      const row = rows[index];
      const value = await ui.editor('Comment · ' + location(row) + ' (empty removes)', row.comment);
      if (value !== undefined) row.comment = value.trim() || undefined;
    } else if (action === 'draft') {
      const draft = feedback(rows, scope);
      const before = ui.getEditorText();
      ui.setEditorText(before ? before + '\n\n' + draft : draft);
      return;
    } else if (!count || await ui.confirm('Discard feedback?', count + ' unsaved comments')) return;
  }
}

export default function register(pi: ExtensionAPI) {
  pi.registerCommand('feedback', {
    description: 'Review tracked Git changes and draft comments in the editor [all|staged|unstaged]',
    async handler(args, ctx) {
      if (!ctx.hasUI || ctx.mode !== 'tui') return ctx.ui.notify('Feedback needs an interactive terminal', 'warning');
      const scope = args.trim() || 'all';
      if (scope !== 'all' && scope !== 'staged' && scope !== 'unstaged') {
        return ctx.ui.notify('Usage: /feedback [all|staged|unstaged]', 'warning');
      }
      let rows: Line[];
      try {
        rows = await readDiff(ctx.cwd, scope);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return ctx.ui.notify('Cannot review changes: ' + printable(message).slice(-240), 'error');
      }
      if (!rows.length) return ctx.ui.notify('No tracked text changes (' + scope + ')', 'info');
      await review(ctx.ui, rows, scope);
    },
  });
}
