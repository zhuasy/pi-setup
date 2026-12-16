import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { Container, Text, TuiAltScreen, stripTerminalSequences } from '@earendil-works/pi-tui';
import { keepReadingPosition } from '../packages/src/ui/reading-position.ts';

const agent = path => import(new URL('modes/interactive/' + path + '.js', import.meta.resolve('@earendil-works/pi-coding-agent')));
const { createChatViewport } = await agent('chat-viewport');
const { AssistantMessageComponent } = await agent('components/assistant-message');
const { initTheme } = await agent('theme/theme');
initTheme('dark', false);

test('interactive Pi: receipts, resize, typing, switch, return and expand on a Linux PTY', t => {
  if (process.platform !== 'linux') return t.skip('Linux PTY fixture');
  const replay = fileURLToPath(new URL('../evals/rendering/terminal.py', import.meta.url));
  try {
    const log = execFileSync('python3', ['-u', replay], { encoding: 'utf8', stdio: 'pipe', timeout: 60000 });
    assert.match(log, /PASS expand report/);
  } catch (error) {
    if (error.code === 'ENOENT') return t.skip('python3 unavailable');
    throw error;
  }
});

function setup(t) {
  const terminal = new Proxy({ columns: 100, rows: 13, kittyProtocolActive: false }, {
    get: (obj, key) => obj[key] ?? (() => {}),
  });
  const tui = new TuiAltScreen(terminal);
  const doc = new Container(), chat = new Container();
  doc.addChild(new Text('Installation guide · '.repeat(8), 0, 0));
  doc.addChild(new Container());
  doc.addChild(chat);
  const editor = new Text('draft', 0, 0);
  const { root, transcript: view } = createChatViewport({
    document: doc, pendingMessages: new Container(), status: new Container(),
    editor, footer: new Container(), scrollbar: 'always',
  });
  tui.setLayoutRoot(root);
  tui.start();
  const theme = new Proxy({}, { get: () => s => s });
  const guide = new AssistantMessageComponent(undefined, false, theme);
  const stream = new AssistantMessageComponent(undefined, false, theme);
  const update = (component, text) => component.updateContent({
    role: 'assistant', content: [{ type: 'text', text }], stopReason: 'stop',
  }, true);
  const first = new Text('earlier message '.repeat(18), 0, 0);
  chat.addChild(first);
  chat.addChild(guide);
  chat.addChild(stream);
  update(guide, '## Step 1: Prepare\n\n' + 'Configure the project. '.repeat(26) +
    '\n\n## Step 2: Install\n\n' + 'Install the SDK. '.repeat(31) +
    '\n\n## Step 3: Choose a folder\n\n' + 'Create a directory. '.repeat(35));
  update(stream, 'latest');
  const original = view.updateLayout;
  const detach = keepReadingPosition(tui);
  t.after(() => { detach?.(); tui.stop(); });
  assert.equal(typeof detach, 'function');
  const paint = () => {
    tui.renderNow();
    return tui.getScreenLines().map(line => stripTerminalSequences(line).trim());
  };
  paint();
  return { terminal, tui, view, chat, first, editor, paint, detach, original,
    step: doc.childLines.lines.findIndex(s => s.includes('Step 3')),
    append: text => update(stream, text) };
}

test('fullscreen: stay on Step 3 across reflow, incoming replies, changing dock and prior rows', t => {
  const { terminal, view, first, chat, editor, step, paint, append } = setup(t);
  assert.ok(step > 0);
  view.scrollTo(step);
  assert.match(paint()[0], /Step 3: Choose a folder/);
  for (const width of [40, 72, 36, 88, 88, 100]) {
    terminal.columns = width;
    terminal.rows = width % 3 + 11;
    editor.setText('release notes '.repeat(4));
    append('new content '.repeat(width));
    if (width === 72) chat.removeChild(first);
    assert.match(paint()[0], /Step 3: Choose a folder/, 'width ' + width);
    assert.equal(view.isFollowingEnd, false);
  }
  view.scrollToEnd();
  terminal.columns = 50;
  append('setup complete');
  assert.ok(paint().some(line => line.includes('setup complete')));
  assert.equal(view.isFollowingEnd, true);
});

test('fullscreen: native layout restored on disposal, no hook on other screens or duplicate mount', t => {
  const { view, tui, original, detach } = setup(t);
  assert.equal(keepReadingPosition(tui), undefined);
  assert.equal(keepReadingPosition({ mode: 'inline' }), undefined);
  assert.equal(keepReadingPosition({ mode: 'fullscreen' }), undefined);
  detach();
  assert.equal(view.updateLayout, original);
  assert.equal(Object.hasOwn(view, 'updateLayout'), false);
});
