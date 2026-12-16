import { isAbsolute } from 'node:path';
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

function inlinePrefix(lines: string[], row: number, col: number) {
  const before = lines[row].slice(0, col);
  const prefix = before.match(/[ \t](\/skill:[\w-]*)$/)?.[1];
  if (!prefix || !/^(?:$|[\s,;!?)}\]]|\.(?:\s|$))/.test(lines[row].slice(col))) return;

  // Leave commands, shell input, indented code and quoted paths to Pi.
  if (/^\s*[!/]/.test(lines[0]) || /^(?: {4}|\t)/.test(before)) return;
  if (/^(?:[!/]|```|~~~)/.test(before.trimStart())) return;
  if (before.split(/`+/).length % 2 === 0 || before.split('"').length % 2 === 0) return;

  let fence = '';
  for (let i = 0; i < row; i++) {
    const marker = lines[i].match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (!marker) continue;
    if (!fence) fence = marker[1];
    else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = '';
  }
  if (!fence) return prefix;
}

function skillItems(pi: ExtensionAPI, prefix: string, space: string) {
  const items = [];
  for (const { source, name, description, sourceInfo } of pi.getCommands()) {
    const label = '/' + name;
    if (source !== 'skill' || !label.startsWith(prefix)) continue;
    const skill = name.match(/^skill:([\w-]+)$/)?.[1];
    const path = sourceInfo?.path;
    if (!skill || !path || !isAbsolute(path) || !path.endsWith('.md')) continue;
    items.push({
      label, description,
      value: `the ${skill} skill (read ${JSON.stringify(path)})${space}`,
    });
  }
  return items;
}

export default function skillCompletion(pi: ExtensionAPI) {
  pi.on('session_start', (_, ctx) => {
    if (!ctx.hasUI) return;
    ctx.ui.addAutocompleteProvider(current => ({
      triggerCharacters: current.triggerCharacters,
      shouldTriggerFileCompletion: current.shouldTriggerFileCompletion?.bind(current),
      applyCompletion: current.applyCompletion.bind(current),
      async getSuggestions(lines, row, col, options) {
        // Only Tab (and updates to its picker), never a natural slash trigger.
        const prefix = options.force && inlinePrefix(lines, row, col);
        if (prefix) {
          const items = skillItems(pi, prefix, col === lines[row].length ? ' ' : '');
          if (items.length) return { prefix, items };
        }
        return current.getSuggestions(lines, row, col, options);
      },
    }));
  });
}
