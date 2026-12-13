import assert from 'node:assert/strict';
import { test } from 'node:test';
import { visibleWidth } from '@earendil-works/pi-tui';
import cellActions, { osc52 } from '../extensions/cell-actions.ts';
import { picker } from '../lib/cell-picker.ts';
import { blocks, rectangle, serialize, sources } from '../lib/cell-source.ts';

const table = '| A | B | C |\n| :- | -: | --- |\n| x\\|y | 你好 | z |\n| 1 | 2 |';

test('newest first, source text not display text, no thinking/images/hidden messages', () => {
  const args = { code: '  return 1;\n' };
  const items = sources([
    { type: 'message', message: { role: 'user', content: 'please' } },
    { type: 'message', message: { role: 'assistant', content: [
      { type: 'thinking', thinking: 'hidden' }, { type: 'text', text: '**ok**' },
      { type: 'toolCall', name: 'run', arguments: args },
    ] } },
    { type: 'message', message: { role: 'toolResult', toolName: 'run', content: [
      { type: 'image', data: 'ignored' }, { type: 'text', text: table },
    ] } },
    { type: 'custom_message', display: false, content: 'hidden' },
  ] as any);
  assert.deepEqual(items.map(x => x.text), [table, table, '**ok**', JSON.stringify(args, null, 2), args.code, 'please']);
  assert.equal(items[0].label, 'run output');
  assert.equal(items[3].label, 'run input');
});

test('fences shield pipe examples, preserve indentation and CRLF, support unfinished blocks', () => {
  const body = '  text\r\na|b\r\n-|-';
  const parts = blocks('~~~~md\r\n' + body + '\r\n~~~\r\n~~~~\r\n' + table + '\n\n~~~js\nx');
  assert.deepEqual(parts.map(x => x.text), [body + '\r\n~~~', table, 'x']);
  assert.equal(parts[1].rows![1][0], 'x|y');
});

test('reverse drag, ragged rows, escaped pipes and export quoting', () => {
  const data = rectangle(blocks(table)[0].rows!, { r: 2, c: 2 }, { r: 1, c: 0 });
  assert.equal(serialize(data, 'TSV'), 'x|y\t你好\tz\n1\t2\t');
  assert.equal(serialize(data, 'Markdown'), '| x\\|y | 你好 | z |\n| --- | --- | --- |\n| 1 | 2 |  |');
  assert.equal(serialize([['a,b', '"'], ['a\nb', 'c']], 'CSV'), '"a,b",""""\r\n"a\nb",c');
});

function setup() {
  const results: (string | undefined)[] = [];
  const component = picker([{ label: 'message', text: '\x1b]52;c;bad\x07' }, ...blocks(table)],
    { terminal: { rows: 20 }, requestRender() {} } as any,
    { fg: (_: string, s: string) => s, inverse: (s: string) => s } as any, s => results.push(s));
  const keys = (...data: string[]) => data.forEach(key => component.handleInput!(key));
  return { component, keys, results };
}

test('safe narrow previews, keyboard rectangle and format cycling', () => {
  const { component, keys, results } = setup();
  assert.ok(!component.render(80).join('').includes('\x1b'));
  keys('\x1b[B', '\r');
  for (const width of [1, 10, 32, 80]) assert.ok(component.render(width).every(line => visibleWidth(line) <= width));
  keys('\x1b[1;2B', '\x1b[1;2C', '\t', '\t', '\r');
  assert.deepEqual(results, ['A,B\r\nx|y,你好']);
});

test('mouse hit testing uses terminal columns', () => {
  const { component, keys, results } = setup();
  keys('\x1b[B', '\r');
  component.render(60);
  const mouse = (type: string, x: number, y: number) => component.handleMouse!({ type, x, y, button: 'left' } as any);
  assert.ok(mouse('press', 24, 2)?.capture);
  mouse('drag', 46, 3);
  keys('\r');
  assert.deepEqual(results, ['你好\tz\n2\t']);
});

test('back, raw table, cancellation and explicit command registration', () => {
  const { keys, results } = setup();
  keys('\x1b[B', '\r', '\x1b', 'y');
  assert.deepEqual(results, [table]);
  const other = setup();
  other.keys('\x1b');
  assert.deepEqual(other.results, [undefined]);
  const names: string[] = [];
  cellActions({ registerCommand: (name: string) => names.push(name) } as any);
  assert.deepEqual(names, ['copy-source']);
});

test('OSC 52 payload is encoded, bounded by byte length and never truncated', () => {
  assert.equal(osc52('界\x07'), '\x1b]52;c;' + Buffer.from('界\x07').toString('base64') + '\x07');
  assert.throws(() => osc52('界'.repeat(25001)), /limit/);
});
