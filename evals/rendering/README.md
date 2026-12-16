# Pi 1.10.0 renderer proposals

## Shipped extension check

The [fullscreen adapter](../../packages/src/ui/reading-position.ts) is independent of the two upstream proposals below. It uses Pi 1.10's cached message rows to restore the first visible text on reflow. No global Pi changes, extra render pass or speedup claim. [Tests](../../tests/reading-position.test.mjs) exercise real Pi components with streaming updates and a changing dock. On Linux with Python 3 they also launch an offline Pi CLI in a disposable pseudo-terminal:

```sh
python3 evals/rendering/terminal.py
```

The PTY fixture uses synthetic transcript and receipt data, a stub Rex launcher and a real control socket. It observes Pi's screen rows after resizing, typing, switching chats, returning and expanding the report. It doesn't check font rasterization or require credentials. The [jobs suite](../../tests/jobs.test.mjs) separately runs actual Node spec and TAP jobs through Codemode.

## Upstream experiments

Two separate patches for a disposable **upstream Pi source checkout**, not the extension package. Neither is applied by setup. Neither uses partial reflow, runtime prototype changes or a second rendering pass.

## Faster Markdown reflow

[The inline cache patch](pi-1.10.0-inline-cache.patch) reuses styled, unwrapped top-level paragraphs and headings in Pi's existing weak block cache during resize. It still wraps and pads every row at the current width. It rechecks following-block spacing and clears the cache on theme invalidation. Tables, lists and quotes keep their existing logic. This trades some transient memory for less repeated inline work. There is no persistent cache; GC can discard the optimization.

Run from a clean Pi v1.10.0 checkout with its workspace dependencies installed. Set `BASE` to a separate unmodified checkout, and `OUT` to this directory (absolute paths). The speed patch works independently of the transcript patch below.

```sh
git apply --check "$OUT/pi-1.10.0-inline-cache.patch"
git apply "$OUT/pi-1.10.0-inline-cache.patch"
node --test packages/tui/test/markdown.test.ts
node "$OUT/bench.mjs" "$BASE" "$PWD"
```

[Benchmark](bench.mjs): Node 24.24.0, 1,000 styled Markdown messages, ten widths both narrowing and widening. Exact ANSI rows matched in **10,000 comparisons**. Median of nine alternating warm runs: **33.52 → 27.83 ms** per step (17% less time). These are synchronous render calls in one process, not end-to-end terminal timings or a claim about typical conversations. The last and first width are the same between runs. The Markdown suite passed **115/115**.

**Both patches together:** applied to a clean tree, compiled with TypeScript 5.9.3 and ran `node --test --test-concurrency=3 packages/tui/test/*.test.ts`: **1,209 passed, 2 platform skips, 0 failures**. Used Pi's pinned Xterm test dependency, Linux prebuild and workspace resolution. With an unrelated installed Pi resolving before the local build the X11 fixture fails even on stock source. No full monorepo verification.

## Keep the top transcript message on width changes

Local proposal for [Pi v1.10.0](https://github.com/earendil-works/pi/tree/23b38e60d3506a7fefc2b31db65e680f4d7a8350) (`23b38e60d3506a7fefc2b31db65e680f4d7a8350`). [Patch](pi-1.10.0-transcript-anchor.patch) changes only `packages/tui` source and tests. No extension, runtime override, install or publication.

## Why

At 12 columns, scroll to the second row of `targetREADER\nextra`. Narrow to 6 columns while the editor grows and another message arrives. The header and an earlier message each gain one row. Stock keeps document row 4 and shows **before / target**. The proposed policy keeps row 1 within the same message (zero-based) and shows **READER / extra**. This is a reading-position choice, not a claim that numeric scrolling violates an existing API.

Earlier experiments showed why a flat-list optimization wasn't sufficient: document rows include header and resource rows, and partially rewrapped history can change selection and scrollbar coordinates. This patch keeps native full-width rendering. Before a width change, a primary follow-end view in scrollback captures the top child's identity and local row through nested plain containers. After layout, it sums the new preceding heights and clamps the row inside the surviving child, then applies normal viewport bounds. Already following the end, at row zero, or unchanged width? No anchor traversal. No extra render, estimated heights or deferred selection work.

## Reproduce the regression

Use a disposable checkout of that tag with dependencies already available. Set `OUT` to the absolute directory containing these files. Run from the **upstream repository root**, not an installed package. Node 26.13.1 tested.

```sh
P="$OUT/pi-1.10.0-transcript-anchor.patch"
git apply --check "$P"
git apply --include='packages/tui/test/*' "$P"
node --test --test-name-pattern='keeps the top message|tracks a moved child' packages/tui/test/layout.test.ts
# Expected: two failures. Now apply just the implementation.
git apply --include='packages/tui/src/*' "$P"
node --test packages/tui/test/{container,layout,text,wrap-ansi,visible-width,wheel-scroll,truncate-to-width}.test.ts
tsc --noEmit -p packages/tui/tsconfig.build.json
```

Verified the split application on clean files extracted from the pinned commit: **2/2 red before, 78/78 green after** across the seven files. The patched checkout also passed the TUI no-emit check (TypeScript 5.9.3) and `git diff --check`. See the combined run above for the full TUI suite.

## Optional transcript replay

[replay.mjs](replay.mjs) is a standalone local adaptation of the review fixture, **not part of the patch**. It resolves the agent's TUI imports to the specified source tree. It uses real `createChatViewport`, `TuiAltScreen` and `AssistantMessageComponent.updateContent` with a fake terminal and 164 synthetic Markdown messages. With `BASE` pointing to untouched v1.10.0 and `FIXED` to the patched checkout, both with agent and TUI dependencies available:

```sh
node "$OUT/replay.mjs" "$BASE" --reference > reference.txt
node "$OUT/replay.mjs" "$BASE" > stock.txt
node "$OUT/replay.mjs" "$FIXED" > fixed.txt
wc -l reference.txt stock.txt fixed.txt   # 616 each
cmp reference.txt fixed.txt             # identical
paste reference.txt stock.txt | awk -F '\t' '$1 != $2 {split($1,a," "); n[a[1]]++} END {for(k in n) print k,n[k]}'
```

Reference: after full stock reflow explicitly restore the same message index and clamped row, then repaint. The 48 non-selection traces compare hashes of ANSI-stripped, right-trimmed rows **including scrollbar glyphs**, plus follow state. Differences from this policy:

| Trace | Stock | Patched |
|---|---:|---:|
| Streaming only | 0/120 | 0/120 |
| Width changes | 32/48 | 0/48 |
| Resize + stream | 144/216 | 0/216 |
| Also change height and editor | 144/216 | 0/216 |

In 16 additional samples, selection **started after** resize and crossed 108 rows. Selected text differed from reference in 16/16 stock and 0/16 patched; both were stable across repaint. Stock started from a different viewport. These are new native-source comparisons, not the review's experimental virtualization arms or a selection fix.

## Limits

- Preserves a wrapped row, not a character or word. Assumes stable, distinct child objects. Custom renderers are opaque leaves. Missing targets or unavailable root geometry fall back to numeric scrolling. Intended for Pi's fixed-basis transcript, not arbitrary premeasured layouts or shared children rendered at several widths.
- Full reflow cost remains. Extra work scans preceding siblings along one path on resize; no latency improvement claimed.
- The optional fixture reads version-specific layout and selection internals. It does not verify ANSI styling, real terminal input, active selections spanning a resize, clipboard, search, or concurrent tools.
