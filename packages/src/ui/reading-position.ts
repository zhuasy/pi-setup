import { Container, ScrollView, stripTerminalSequences, type Component, type TUI } from '@earendil-works/pi-tui';

type Rows = readonly string[];
type Layout = { children: readonly Component[]; parts: readonly Rows[]; lines: Rows };
type Frame = { document: Layout; chat: Layout };

// Pi 1.10 caches immutable child/row arrays. Read the two plain containers
// only; never infer the internals of assistant messages or render them twice.
function layout(component: Component | undefined): Layout | undefined {
  if (!(component instanceof Container) || component.render !== Container.prototype.render) return;
  const cache = (component as unknown as { childLines?: Layout }).childLines;
  if (Array.isArray(cache?.lines) && Array.isArray(cache.children) && Array.isArray(cache.parts)
    && cache.children.length === cache.parts.length) return cache;
}

function frame(view: ScrollView, height: number): Frame | undefined {
  const document = layout(view.children[0]);
  if (!document || document.lines.length !== height || document.children.length !== 3) return;
  // Header, loaded resources, chat. Unknown layouts keep native scrolling.
  const chat = layout(document.children[2]);
  if (chat && document.parts[2] === chat.lines) return { document, chat };
}

const compact = (line: string) => stripTerminalSequences(line).replace(/\s+/gu, '');

// Follow the first visible character, not a fixed wrapped-row number. If the
// message itself changed, fall back to the clamped row in that message.
function reflow(before: Rows, after: Rows, row: number) {
  const fallback = Math.min(row, after.length - 1);
  if (!row || before === after) return fallback;
  const target = compact(before[row]);
  if (!target) return fallback;
  const prefix = before.slice(0, row).map(compact).join('');
  let offset = 0;
  for (let i = 0; i < after.length; i++) {
    const line = compact(after[i]);
    if (offset + line.length > prefix.length) {
      const col = prefix.length - offset;
      const suffix = line.slice(col);
      if (line.slice(0, col) !== prefix.slice(offset)) return fallback;
      return target.startsWith(suffix) || suffix.startsWith(target) ? i : fallback;
    }
    if (!prefix.startsWith(line, offset)) return fallback;
    offset += line.length;
  }
  return fallback;
}

function anchor(prev: Frame, next: Frame, top: number) {
  if (prev.chat === next.chat && prev.document === next.document) return;
  let row = top - (prev.document.lines.length - prev.chat.lines.length);
  if (row < 0 || prev.document.children[2] !== next.document.children[2]) return;
  for (let i = 0; i < prev.chat.parts.length; i++) {
    const before = prev.chat.parts[i];
    if (row >= before.length) {
      row -= before.length;
      continue;
    }
    const child = prev.chat.children[i];
    const index = next.chat.children[i] === child ? i : next.chat.children.indexOf(child);
    const after = next.chat.parts[index];
    if (!after?.length) return;
    let start = next.document.lines.length - next.chat.lines.length;
    for (let j = 0; j < index; j++) start += next.chat.parts[j].length;
    return start + reflow(before, after, row);
  }
}

// The fullscreen layout reads scrollTop immediately after updateLayout. Restore
// there, before Pi positions the scrollbar, paints or maps selection coordinates.
// Instance only, reversible on footer disposal. Skip native anchor implementations.
export function keepReadingPosition(tui: TUI) {
  if (tui.mode !== 'fullscreen') return;
  const root = (tui as unknown as { layoutRoot?: { entries?: { component: Component }[] } }).layoutRoot;
  const view = root?.entries?.[0]?.component;
  if (!(view instanceof ScrollView) || !view.primary || !view.followEnd || 'captureScrollAnchor' in view
    || Object.hasOwn(view, 'updateLayout') || !Object.isExtensible(view)) return;

  let previous: Frame | undefined;
  const native = view.updateLayout;
  const update: ScrollView['updateLayout'] = (height, viewport, request) => {
    const current = frame(view, height);
    const top = previous && current && !view.isFollowingEnd && view.scrollTop > 0
      ? anchor(previous, current, view.scrollTop) : undefined;
    previous = current;
    native.call(view, height, viewport, request);
    if (top !== undefined && top !== view.scrollTop) view.scrollTo(top, { disableFollow: true });
  };
  view.updateLayout = update;
  return () => {
    previous = undefined;
    if (view.updateLayout === update) Reflect.deleteProperty(view, 'updateLayout');
  };
}
