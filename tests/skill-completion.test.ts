import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import type { AutocompleteProviderFactory } from '@earendil-works/pi-coding-agent';
import { CombinedAutocompleteProvider, Editor, type AutocompleteProvider } from '@earendil-works/pi-tui';
import skillCompletion from '../packages/src/ui/skill-completion.ts';

function skill(name: string) {
  return {
    name: 'skill:' + name, source: 'skill', description: 'Help with ' + name,
    sourceInfo: { path: `/my skills/${name}/SKILL.md` },
  };
}

function fixture(current: AutocompleteProvider = new CombinedAutocompleteProvider([], process.cwd())) {
  const commands = [skill('review'), skill('release')];
  let provider!: AutocompleteProvider;
  skillCompletion({
    on(event: string, start: Function) {
      assert.equal(event, 'session_start');
      start({}, { hasUI: false });
      start({}, { hasUI: true, ui: {
        addAutocompleteProvider(factory: AutocompleteProviderFactory) { provider = factory(current); },
      } });
    },
    getCommands: () => commands,
  } as any);
  return { provider, commands };
}

test('Pi Tab inserts one match or opens a picker; Enter selects inline but runs leading commands', async () => {
  const { provider } = fixture(new CombinedAutocompleteProvider([skill('review')], process.cwd()));
  const editor = new Editor({ requestRender() {} } as any, { selectList: {} } as any);
  editor.setAutocompleteProvider(provider);
  const sent: string[] = [];
  editor.onSubmit = text => sent.push(text);
  const raw = 'Use /skill:review';
  for (const ch of raw) editor.handleInput(ch);
  await setImmediate();
  assert.equal(editor.isShowingAutocomplete(), false);
  editor.handleInput('\r');
  assert.deepEqual(sent, [raw]);

  editor.setText('Use /skill:rev');
  editor.handleInput('\t');
  await setImmediate();
  assert.equal(editor.getText(), 'Use the review skill (read "/my skills/review/SKILL.md") ');

  editor.setText('Use /skill:re');
  editor.handleInput('\t');
  await setImmediate();
  assert.equal(editor.isShowingAutocomplete(), true);
  editor.handleInput('\x1b');
  assert.equal(editor.getText(), 'Use /skill:re');
  editor.handleInput('\t');
  await setImmediate();
  editor.handleInput('\x1b[B');
  editor.handleInput('\r');
  assert.equal(editor.getText(), 'Use the release skill (read "/my skills/release/SKILL.md") ');
  assert.deepEqual(sent, [raw]);

  editor.setText('/skill:rev');
  editor.handleInput('\t');
  await setImmediate();
  editor.handleInput('\r');
  assert.deepEqual(sent, [raw, '/skill:review']);

  editor.setText('Read ./package.j');
  editor.handleInput('\t');
  await setImmediate();
  assert.equal(editor.getText(), 'Read ./package.json');
});

const options = { signal: new AbortController().signal, force: true };

test('only live skill commands with real file paths; insertion preserves surrounding text and cursor', async () => {
  const { provider, commands } = fixture();
  commands.push(skill('audit'), { ...skill('auto'), source: 'extension' }, { ...skill('aux'), source: 'prompt' },
    { ...skill('auth'), sourceInfo: { path: '<inline:auth>' } });
  const lines = ['```js', '```', 'Then use /skill:au, please.', 'Keep this'];
  const col = lines[2].indexOf(',');
  const result = await provider.getSuggestions(lines, 2, col, options);
  assert.ok(result);
  assert.equal(result.prefix, '/skill:au');
  assert.deepEqual(result.items.map(i => i.label), ['/skill:audit']);
  assert.equal(result.items[0].description, 'Help with audit');
  const replacement = 'Then use the audit skill (read "/my skills/audit/SKILL.md")';
  assert.deepEqual(provider.applyCompletion(lines, 2, col, result.items[0], result.prefix), {
    lines: [lines[0], lines[1], replacement + ', please.', lines[3]], cursorLine: 2, cursorCol: replacement.length,
  });
  assert.equal(lines[2], 'Then use /skill:au, please.');
});

test('delegate native commands, paths, code, unknown skills and non-Tab suggestions unchanged', async () => {
  const native = { items: [{ label: 'native', value: 'native' }], prefix: '/' };
  const { provider } = fixture({
    triggerCharacters: ['$'],
    shouldTriggerFileCompletion: () => false,
    async getSuggestions() { return native; },
    applyCompletion: () => ({ lines: ['native'], cursorLine: 0, cursorCol: 6 }),
  });
  assert.deepEqual(provider.triggerCharacters, ['$']);
  assert.equal(provider.shouldTriggerFileCompletion?.([''], 0, 0), false);
  assert.deepEqual(provider.applyCompletion(['/'], 0, 1, native.items[0], '/').lines, ['native']);
  for (const text of [
    '/skill:re', '  /skill:re', '/open /skill:re', '!echo /skill:re', 'Use /tmp/re', 'Use @/skill:re',
    'Use ./skill:re', 'Use /skill:re/file', 'Use /skill:missing', 'Use `echo /skill:re', '    echo /skill:re',
    'Use @"some path /skill:re', 'Example:\n```ts\necho /skill:re', '~~~~\n~~~\necho /skill:re',
  ]) {
    const lines = text.split('\n');
    assert.equal(await provider.getSuggestions(lines, lines.length - 1, lines.at(-1)!.length, options), native, text);
  }
  const partial = 'Use /skill:re';
  assert.equal(await provider.getSuggestions([partial + '/file'], 0, partial.length, options), native);
  assert.equal(await provider.getSuggestions([partial], 0, partial.length, { ...options, force: false }), native);
});
