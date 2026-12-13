import type { SessionEntry } from '@earendil-works/pi-coding-agent';

export interface Source {
  label: string;
  text: string;
  rows?: string[][];
}

// Split unescaped pipes only. Drop optional boundary pipes, not empty cells.
function cells(line: string): string[] {
  const parts: string[] = [];
  let cell = '';
  let escaped = false;
  for (const ch of line.trim()) {
    if (ch !== '|') cell += ch;
    else if (escaped) cell = cell.slice(0, -1) + '|';
    else {
      parts.push(cell.trim());
      cell = '';
    }
    escaped = ch === '\\' && !escaped;
  }
  if (!parts.length) return [];
  if (cell) parts.push(cell.trim());
  if (parts[0] === '') parts.shift();
  return parts;
}

// Keep source slices for raw copies; never reverse-engineer terminal formatting.
export function blocks(text: string): Source[] {
  const result: Source[] = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(lines[i].replace(/\r$/, ''));
    if (fence) {
      const close = new RegExp('^ {0,3}' + fence[1][0] + '{' + fence[1].length + ',}\\s*$');
      const start = ++i;
      while (i < lines.length && !close.test(lines[i])) i++;
      const body = lines.slice(start, i).join('\n').replace(/\r$/, '');
      if (body) result.push({ label: ('code ' + fence[2].trim()).trim(), text: body });
      continue;
    }
    if (!lines[i].includes('|') || !lines[i + 1]?.includes('-')) continue;
    const header = cells(lines[i]);
    const rule = cells(lines[i + 1]);
    if (!header.length || header.length !== rule.length || !rule.every(c => /^:?-+:?$/.test(c))) continue;
    const start = i++;
    const rows = [header];
    while (i + 1 < lines.length) {
      const row = cells(lines[i + 1]);
      if (!row.length) break;
      rows.push(row.slice(0, header.length));
      i++;
    }
    result.push({ label: 'table ' + rows.length + '×' + header.length,
      text: lines.slice(start, i + 1).join('\n').replace(/\r$/, ''), rows });
  }
  return result;
}

export function sources(branch: SessionEntry[]): Source[] {
  const result: Source[] = [];
  function add(label: string, text: string) {
    if (!text) return;
    result.push({ label, text });
    for (const part of blocks(text)) result.push({ ...part, label: label + ' · ' + part.label });
  }
  for (let i = branch.length - 1; i >= 0; i--) {
    const entry = branch[i];
    if (entry.type !== 'message' && entry.type !== 'custom_message') continue;
    const msg = entry.type === 'message' ? entry.message : { ...entry, role: 'custom' as const };
    if (msg.role === 'bashExecution') {
      add('bash output', msg.output);
      add('bash input', msg.command);
      continue;
    }
    if (msg.role === 'custom' && !msg.display) continue;
    if (!('content' in msg)) continue;
    const label = msg.role === 'toolResult' ? msg.toolName + ' output' : msg.role;
    if (typeof msg.content === 'string') add(label, msg.content);
    else {
      const chunks: string[] = [];
      for (const part of msg.content) if (part.type === 'text') chunks.push(part.text);
      add(label, chunks.join('\n'));
    }
    if (msg.role === 'assistant') {
      for (const part of msg.content) {
        if (part.type !== 'toolCall') continue;
        add(part.name + ' input', JSON.stringify(part.arguments, null, 2));
        for (const key of ['code', 'command', 'content']) {
          const value = part.arguments[key];
          if (typeof value === 'string') add(part.name + ' · ' + key, value);
        }
      }
    }
  }
  return result;
}

export type Point = { r: number; c: number };
export type Format = 'TSV' | 'CSV' | 'Markdown';

export function rectangle(rows: string[][], a: Point, b: Point): string[][] {
  return rows.slice(Math.min(a.r, b.r), Math.max(a.r, b.r) + 1)
    .map(row => Array.from({ length: Math.abs(a.c - b.c) + 1 }, (_, i) => row[Math.min(a.c, b.c) + i] ?? ''));
}

export function serialize(rows: string[][], format: Format): string {
  if (!rows.length) return '';
  if (format === 'Markdown') {
    const line = (row: string[]) => '| ' + row.map(c => c.replaceAll('|', '\\|').replace(/\r?\n/g, '<br>')).join(' | ') + ' |';
    const lines = rows.map(line);
    lines.splice(1, 0, line(rows[0].map(() => '---')));
    return lines.join('\n');
  }
  const csv = format === 'CSV';
  const quote = (s: string) => (csv ? /[",\r\n]/ : /["\t\r\n]/).test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
  return rows.map(row => row.map(quote).join(csv ? ',' : '\t')).join(csv ? '\r\n' : '\n');
}
