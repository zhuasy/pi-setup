import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, globSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { Script } from 'node:vm';
import { Marked } from '@earendil-works/pi-tui';

const root = resolve(import.meta.dirname, '..');
const markdown = new Marked();

test('documentation links, demo assets and code examples work offline', t => {
  const pages = new Map();
  const links = [];
  let examples = 0;
  for (const file of globSync(['*.md', '{docs,evals,packages,profile}/**/*.md'], { cwd: root, exclude: ['**/node_modules/**'] })) {
    const headings = new Set();
    pages.set(resolve(root, file), headings);
    const tokens = markdown.lexer(readFileSync(resolve(root, file), 'utf8'));
    markdown.walkTokens(tokens, token => {
      if (token.type === 'heading') {
        const slug = token.text.toLowerCase().replace(/[^\p{L}\p{N}_ -]/gu, '').replaceAll(' ', '-');
        let anchor = slug;
        for (let i = 1; headings.has(anchor); i++) anchor = slug + '-' + i;
        headings.add(anchor);
      }
      if (token.type === 'link' || token.type === 'image') links.push([file, token.href]);
      if (token.type === 'html') {
        for (const [, url] of token.raw.matchAll(/\b(?:src|srcset|href)="([^"]+)"/g)) links.push([file, url]);
      }
      // Parse only. Examples can install packages, edit context or use paid providers.
      if (token.type === 'code' && token.lang === 'js') {
        if (/\btools\./.test(token.text)) {
          const label = token.text.replace(/^\/\/ @options:.*\n/, '').split('\n')[0];
          assert.match(label, /^\/\/ [^@#\s]/, file + ': start the Codemode example with an action label');
        }
        new Script('(async () => {\n' + token.text + '\n})', { filename: file });
        examples++;
      }
      if (token.type === 'code' && ['sh', 'bash'].includes(token.lang)) {
        execFileSync('bash', ['-n'], { input: token.text });
        examples++;
      }
    });
  }
  const local = links.filter(([, url]) => !/^(?:[a-z]+:|\/\/)/i.test(url));
  const outgoing = new Map();
  for (const [file, url] of local) {
    const [path, anchor] = url.split('#');
    const target = path ? resolve(root, dirname(file), decodeURIComponent(path.split('?')[0])) : resolve(root, file);
    assert.ok(existsSync(target), file + ': missing ' + url);
    const source = resolve(root, file);
    if (!outgoing.has(source)) outgoing.set(source, new Set());
    outgoing.get(source).add(target);
    if (anchor && target.endsWith('.md')) {
      assert.ok(pages.get(target)?.has(decodeURIComponent(anchor)), file + ': missing section ' + url);
    }
  }
  // An existing guide can still be impossible to find from the landing page.
  const reachable = new Set([resolve(root, 'README.md')]);
  for (const source of reachable) {
    for (const target of outgoing.get(source) ?? []) reachable.add(target);
  }
  for (const file of globSync(['docs/**/*.md', 'docs/assets/*', 'evals/**/README.md'], { cwd: root })) {
    assert.ok(reachable.has(resolve(root, file)), file + ': not linked from the README or a linked guide');
  }
  assert.ok(pages.size && local.length && examples);
  t.diagnostic(`${pages.size} documents, ${local.length} local references, ${examples} JavaScript and shell examples`);
});
