import type { Theme } from '@earendil-works/pi-coding-agent';
import {
  Input,
  Key,
  matchesKey,
  truncateToWidth,
  visibleWidth,
  wrapTextWithAnsi,
  type TUI,
  type TuiMouseEvent,
} from '@earendil-works/pi-tui';

export type Choice = { title: string; description?: string; pros?: string[]; cons?: string[] };
export type Question = {
  question: string;
  context?: string;
  options?: Choice[];
  allowMultiple?: boolean;
  allowFreeform?: boolean;
};
export type Answer =
  | { kind: 'selection'; selections: string[]; comment?: string }
  | { kind: 'freeform'; text: string };
export function summary(a: Answer) {
  if (a.kind === 'freeform') return a.text;
  return a.selections.join(', ') + (a.comment ? ' — ' + a.comment : '');
}

function page(q: Question, theme: Theme, comments: boolean) {
  const choices = q.options ?? [];
  const multi = !!q.allowMultiple && choices.length > 0;
  const makeField = (placeholder: string) =>
    new Input({ prompt: '', placeholder, placeholderStyle: (s) => theme.fg('dim', s) });
  const field = makeField(choices.length ? 'Other…' : 'Your answer…');
  const comment = makeField('Comment…');
  const checked = new Set<number>();
  const rows: (number | 'all' | 'other' | 'comment' | 'done')[] = choices.map((_, i) => i);
  if (multi && choices.length > 1) rows.push('all');
  if (q.allowFreeform !== false) rows.push('other');
  if (comments && choices.length) rows.push('comment');
  if (multi || (comments && choices.length)) rows.push('done');
  return { q, choices, multi, checked, field, comment, rows, cursor: 0, selected: -1 };
}

export function picker(
  tui: TUI,
  theme: Theme,
  questions: Question[],
  comments: boolean,
  done: (answers: Answer[] | null) => void,
  heading?: string,
) {
  const pages = questions.map((q) => page(q, theme, comments));
  const answers: Answer[] = [];
  let index = 0,
    leftWidth = 0,
    warning = '',
    closed = false;
  const hits = new Map<number, number>();
  function finish(result: Answer[] | null) {
    if (!closed) {
      closed = true;
      done(result);
    }
  }
  function redraw() {
    tui.requestRender();
  }
  function submit() {
    const p = pages[index],
      row = p.rows[p.cursor];
    const other = p.field.getValue().trim(),
      note = p.comment.getValue().trim();
    const selections = p.multi ? p.choices.filter((_, i) => p.checked.has(i)).map((o) => o.title) : [];
    if (!p.multi && p.selected >= 0 && row !== 'other') selections.push(p.choices[p.selected].title);
    if (other && (p.multi || row === 'other' || p.selected < 0)) selections.push(other);
    if (!selections.length) {
      warning = p.choices.length ? 'Choose an option or type an answer.' : 'Type an answer.';
      redraw();
      return;
    }
    answers[index] =
      other &&
      selections.length === 1 &&
      selections[0] === other &&
      !note &&
      !p.checked.size &&
      (row === 'other' || p.selected < 0)
        ? { kind: 'freeform', text: other }
        : { kind: 'selection', selections, ...(note ? { comment: note } : {}) };
    if (index === pages.length - 1) return finish(answers);
    index++;
    warning = '';
    hits.clear();
    redraw();
  }
  function activate() {
    const p = pages[index],
      row = p.rows[p.cursor];
    warning = '';
    if (row === 'all') {
      if (p.checked.size === p.choices.length) p.checked.clear();
      else p.choices.forEach((_, i) => p.checked.add(i));
    } else if (typeof row === 'number') {
      if (p.multi) {
        if (p.checked.has(row)) p.checked.delete(row);
        else p.checked.add(row);
      } else {
        p.selected = row;
        if (!comments) return submit();
        p.cursor = p.rows.indexOf('comment');
      }
    } else if (row === 'done') return submit();
    redraw();
  }
  return {
    focused: false,
    invalidate() {
      for (const p of pages) {
        p.field.invalidate();
        p.comment.invalidate();
      }
    },
    render(width: number) {
      if (width < 1) return [];
      hits.clear();
      const p = pages[index],
        q = p.q,
        current = p.choices[p.cursor];
      const step = pages.length > 1 ? '  ' + (index + 1) + '/' + pages.length : '';
      const lines: string[] = [];
      if (heading) lines.push(...wrapTextWithAnsi(heading, width).map((s) => theme.fg('dim', s)));
      lines.push(...wrapTextWithAnsi(q.question + step, width).map((s) => theme.bold(s)));
      if (q.context) lines.push('', ...wrapTextWithAnsi(q.context, width).map((s) => theme.fg('muted', s)));
      lines.push('');
      const split = width >= 76 && p.choices.some((o) => o.description || o.pros?.length || o.cons?.length);
      leftWidth = split ? Math.min(42, Math.floor(width * 0.42)) : width;
      const top = lines.length;
      p.rows.forEach((row, i) => {
        const active = i === p.cursor,
          start = lines.length;
        const arrow = active ? theme.fg('accent', '  ❯ ') : '    ';
        if (row === 'other' || row === 'comment') {
          const input = row === 'other' ? p.field : p.comment;
          input.focused = active && this.focused;
          const placeholder = row === 'comment' ? 'Comment…' : p.choices.length ? 'Other…' : 'Your answer…';
          const value = active
            ? input.render(Math.max(1, leftWidth - 4))[0]
            : input.getValue() || theme.fg('dim', placeholder);
          lines.push(arrow + truncateToWidth(value, Math.max(1, leftWidth - 4), ''));
        } else {
          const selected =
            row === 'all'
              ? p.checked.size === p.choices.length
              : typeof row === 'number' && (p.checked.has(row) || p.selected === row);
          const check =
            row === 'done'
              ? ''
              : p.multi
                ? selected
                  ? '☑ '
                  : '☐ '
                : comments
                  ? selected
                    ? '✓ '
                    : '  '
                  : '';
          const label =
            row === 'all'
              ? 'Select all'
              : row === 'done'
                ? index === pages.length - 1
                  ? 'Done'
                  : 'Next'
                : p.choices[row].title;
          const prefix = arrow + check;
          const pad = visibleWidth(prefix);
          wrapTextWithAnsi(label, Math.max(1, leftWidth - pad)).forEach((s, j) =>
            lines.push((j ? ' '.repeat(pad) : prefix) + (active ? theme.fg('accent', s) : s)),
          );
        }
        for (let y = start; y < lines.length; y++) hits.set(y, i);
      });
      const details: string[] = [],
        dw = Math.max(1, split ? width - leftWidth - 3 : width - 4);
      if (current?.description)
        details.push(...wrapTextWithAnsi(current.description, dw).map((s) => theme.fg('muted', s)));
      function section(title: string, color: 'success' | 'warning', items?: string[]) {
        if (!items?.length) return;
        if (details.length) details.push('');
        details.push(theme.fg(color, theme.bold(title)));
        for (const s of items) details.push(...wrapTextWithAnsi(s, dw));
      }
      section('Pros', 'success', current?.pros);
      section('Cons', 'warning', current?.cons);
      if (split)
        details.forEach((detail, i) => {
          const left = truncateToWidth(lines[top + i] ?? '', leftWidth, '');
          lines[top + i] = left + ' '.repeat(leftWidth + 3 - visibleWidth(left)) + detail;
        });
      else if (details.length) lines.push('', ...details.map((s) => '    ' + s));
      if (warning) lines.push(theme.fg('warning', warning));
      return lines.map((s) => truncateToWidth(s, width, ''));
    },
    handleMouse(event: TuiMouseEvent) {
      const row = hits.get(event.y),
        p = pages[index];
      if (closed || row === undefined || event.x >= leftWidth) return;
      if (
        event.type === 'move' &&
        p.cursor !== row &&
        !['other', 'comment'].includes(String(p.rows[p.cursor]))
      ) {
        p.cursor = row;
        redraw();
        return { handled: true };
      }
      if (event.button !== 'left') return;
      if (event.type === 'press') return { handled: true, focus: true };
      if (event.type === 'click') {
        p.cursor = row;
        activate();
        return { handled: true };
      }
    },
    handleInput(data: string) {
      if (closed) return;
      const p = pages[index],
        row = p.rows[p.cursor],
        count = p.rows.length;
      const input = row === 'comment' ? p.comment : p.field;
      warning = '';
      if (matchesKey(data, Key.escape)) {
        if (input.getValue()) input.setValue('');
        else return finish(null);
      } else if (matchesKey(data, Key.shift('tab')) && index > 0) {
        index--;
        hits.clear();
      } else if (matchesKey(data, Key.up) || matchesKey(data, Key.shift('tab')))
        p.cursor = (p.cursor + count - 1) % count;
      else if (matchesKey(data, Key.down) || matchesKey(data, Key.tab)) p.cursor = (p.cursor + 1) % count;
      else if (matchesKey(data, Key.enter)) {
        if (row === 'all' && !p.checked.size) return activate();
        if (typeof row === 'number' && !p.multi) return activate();
        if (p.multi && typeof row === 'number' && !p.checked.size && !p.field.getValue().trim())
          p.checked.add(row);
        return submit();
      } else if (matchesKey(data, Key.space) && (typeof row === 'number' || row === 'all' || row === 'done'))
        return activate();
      else if (row === 'comment' || p.q.allowFreeform !== false) {
        const before = input.getValue();
        input.handleInput(data);
        if (row !== 'comment' && before !== input.getValue()) {
          p.cursor = p.rows.indexOf('other');
          p.selected = -1;
        }
      }
      redraw();
    },
  };
}
