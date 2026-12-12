import type { Theme } from '@earendil-works/pi-coding-agent';
import { Input, Key, matchesKey, truncateToWidth, visibleWidth, wrapTextWithAnsi, type TUI, type TuiMouseEvent } from '@earendil-works/pi-tui';

export function minimalQuestion(
  tui: TUI, theme: Theme, question: string, context: string | undefined,
  options: { title: string; description?: string; pros?: string[]; cons?: string[] }[], freeform: boolean,
  choose: (title: string) => void, write: (answer: string) => void, cancel: () => void,
) {
  const field = new Input({ prompt: '', placeholder: 'Other…', placeholderStyle: s => theme.fg('dim', s) });
  const count = options.length + Number(freeform);
  let selected = 0;
  const hits = new Map<number, number>();
  const hasDetails = options.some(o => o.description || o.pros?.length || o.cons?.length);
  let leftWidth = 0;
  function submit() {
    if (selected < options.length) choose(options[selected].title);
    else if (field.getValue().trim()) write(field.getValue().trim());
  }
  return {
    focused: false,
    invalidate() { field.invalidate(); },
    render(width: number) {
      hits.clear();
      const lines = wrapTextWithAnsi(question, Math.max(1, width)).map(s => theme.bold(s));
      if (context) lines.push('', ...wrapTextWithAnsi(context, Math.max(1, width)).map(s => theme.fg('muted', s)));
      lines.push('');
      const split = width >= 76 && hasDetails;
      leftWidth = split ? Math.min(42, Math.floor(width * 0.42)) : width;
      const available = Math.max(1, leftWidth - 4);
      const top = lines.length;
      field.focused = this.focused && selected === options.length;
      for (let i = 0; i < count; i++) {
        const active = i === selected;
        const prefix = active ? theme.fg('accent', '  ❯ ') : '    ';
        const option = options[i];
        const start = lines.length;
        if (option) {
          const rows = wrapTextWithAnsi(option.title, available);
          rows.forEach((row, j) => lines.push((j ? '    ' : prefix) + (active ? theme.fg('accent', row) : row)));

        } else {
          const draft = field.getValue() || theme.fg('dim', 'Other…');
          lines.push(prefix + (active ? field.render(available)[0] : draft));
        }
        for (let y = start; y < lines.length; y++) hits.set(y, i);
      }
      const current = options[selected];
      const detailWidth = Math.max(1, split ? width - leftWidth - 3 : width - 4);
      const details: string[] = [];
      if (current?.description) {
        details.push(...wrapTextWithAnsi(current.description, detailWidth).map(s => theme.fg('muted', s)));
      }
      function section(title: string, color: 'success' | 'warning', items?: string[]) {
        if (!items?.length) return;
        if (details.length) details.push('');
        details.push(theme.fg(color, theme.bold(title)));
        for (const item of items) details.push(...wrapTextWithAnsi(item, detailWidth));
      }
      section('Pros', 'success', current?.pros);
      section('Cons', 'warning', current?.cons);
      if (split) {
        details.forEach((detail, i) => {
          const left = truncateToWidth(lines[top + i] ?? '', leftWidth, '');
          lines[top + i] = left + ' '.repeat(leftWidth + 3 - visibleWidth(left)) + detail;
        });
      } else if (details.length) lines.push('', ...details.map(s => '    ' + s));
      return lines.map(line => truncateToWidth(line, width, ''));
    },
    handleMouse(event: TuiMouseEvent) {
      const row = hits.get(event.y);
      if (row === undefined || event.x >= leftWidth) return;
      if (event.type === 'move' && selected !== row) {
        selected = row;
        tui.requestRender();
        return { handled: true };
      }
      if (event.button !== 'left') return;
      if (event.type === 'press') return { handled: true, focus: true };
      if (event.type !== 'click') return;
      selected = row;
      if (row < options.length) submit();
      else tui.requestRender();
      return { handled: true };
    },
    handleInput(data: string) {
      if (matchesKey(data, Key.escape)) {
        if (!field.getValue()) return cancel();
        field.setValue('');
      } else if (matchesKey(data, Key.enter)) {
        return submit();
      } else if (matchesKey(data, Key.up) || matchesKey(data, Key.shift('tab'))) {
        selected = (selected + count - 1) % count;
      } else if (matchesKey(data, Key.down) || matchesKey(data, Key.tab)) {
        selected = (selected + 1) % count;
      } else if (freeform) {
        const before = field.getValue();
        field.handleInput(data);
        if (before !== field.getValue()) selected = options.length;
      }
      tui.requestRender();
    },
  };
}
