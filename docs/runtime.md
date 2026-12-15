# Rex agents and working context

[← pi-unopinionated](../README.md) · [Rex agents](#rex-agents) · [Storage](#codemode-storage) · [Working context](#working-context) · [History](#read-only-history-opt-in) · [Folds](#experimental-folds) · [Setup](setup.md)

## Rex agents

Each model-launched agent opens an **unfocused, named tab in the current Rex session** by default. Its task title appears in the sidebar, Pi’s activity strip and the returned result. Use a short public title, not the private prompt. For example:

```js
const job = await tools.subagents.spawn({
  name: 'PDF citations',
  task: 'Check whether parallel opens preserve the same citation IDs.'
})
return job.id
```

- **Watch:** click a name to focus its tab. With several agents, expand the summary first. Agents needing input appear first.
- **Intervene:** `/agents` lists names and IDs. Use an ID for names containing spaces. Use `/agents focus a1`, `/agents send a1 Check cancellation too`, or `/agents stop a1`. From codemode use `tools.subagents.send({id: 'a1', message: '…'})`.
- **Resume:** a successful tab closes once the saved result is acknowledged. Sending another task reopens the same Pi history under the same title. Failed, unsaved, or manually engaged tabs stay open. Use `keepOpen: true` or `--keep-open` to keep a tab.
- **Launch manually:** `/agent --name=PDF_citations Check parallel opens` creates a tab titled **PDF citations**. Without a title the command uses a neutral ID rather than exposing the prompt. Use `--split=below` for a split (right, left, above or below).
- **Separate Rex sessions** require a human opt-in: `/agent --background task` or `PI_AGENT_PLACEMENT=background`. Rex can retain empty sessions in this mode. The model’s placement choices are tab and split.

Children are regular Pi processes with independent history but the **same working directory and OS permissions**. This is not a sandbox or a separate worktree. Use only in trusted environments with normal unrestricted Pi sessions; parent CLI flags and permission restrictions are not forwarded. Children inherit model and effort by default; `model` (provider/id) and `thinking` can override them. The delegation tools are disabled in children. No prompts are typed into terminals. A private local socket delivers up to 6,000 characters of final text back as a follow-up, triggering a parent turn even when idle. Longer replies are saved to private `~/Temp/subagent-*/reply.txt` files and only a preview and path are delivered. These files remain until removed. While children work, the strip above the editor shows elapsed time and activity, not command arguments. Direct interactions after completion stay in the child. Reloading or switching the parent session disconnects its children; stop them first or manage them in Rex.

## Codemode storage

`store(key, value)` is for small state like IDs and paths, not copies of prompts or files. It persists on the session branch across compaction and resume. Pi 1.10.0 allows 262,144 JSON characters per value and 1,048,576 total including keys. Above 80% the meter shows remaining space and up to three large short key names, never values. Keep sensitive data out of key names.

To recover space, run `store('obsolete-key', undefined)` in a **separate successful call**. A script error rolls back all its store writes, but not tools it already ran. For parallel agents pass the task directly to `spawn`; keep larger shared material in a file under `~/Temp`.

## Working context

**Default:** Pi handles compaction. The agent can edit its working copy with `load()` and `save()`. There is no automatic handoff, background summarizer or separate memory service. A fresh full profile reserves 16,384 tokens for the next response and targets 20,000 recent tokens for retention; existing settings and model overrides can change these values.

| Need | Use |
| --- | --- |
| Inspect or shorten active context | `tools.context.load()`, then optionally `tools.context.save(h)` |
| Undo a working edit on an active message | `tools.context.load({ original: true })` and match by ID |
| Keep a small ID or cursor across compaction | [`store()` and `load(key)`](#codemode-storage), not `tools.context.load()` |
| Check a source no longer in active context | [Read-only history](#read-only-history-opt-in), if enabled |
| Group prior exchanges under a navigable summary | [Experimental folds](#experimental-folds), if enabled |

When carrying a decision forward, keep the original role, order and reference alongside the detail. A tool quoting an approval is not the same as a user granting it.

### Usage meter

Pi adds one new meter line per request, never to the saved transcript. With Codex, earlier readings stay in the outgoing history so Pi can send just the new messages over a reused WebSocket. The latest reading is current. Readings are held in memory and cleared on reload, compaction, branch navigation or a model change. It reports the turn, estimated context tokens / capacity, cumulative branch tokens (including cached tokens), estimated branch cost when available, and session age including idle time. A `?` means the estimate is unavailable, for example just after compaction. At 80% of the automatic compaction threshold, the meter flags the estimated threshold, including per-model reserves. It never triggers edits.

### Editing the working copy

In Codemode, `tools.context.load()` returns a working copy of the active conversation. The copy stays inside the script unless you print or return it. For example:

```js
const h = await tools.context.load()
return h.items.map(({ id, role, content }) => ({ id, role, chars: content.length }))
```

After confirming what the result says, substitute its ID and your own summary:

```js
const h = await tools.context.load()
const result = h.items.find(m => m.id === 'RESULT_ID')
if (result?.role === 'toolResult') {
  result.content = 'Build passed. 84 tests.'
  delete result.images
  await tools.context.save(h)
}
```

- Load, transform and save once in the same turn. Keep the revision, IDs, roles and tool links unchanged. Edit `content` (text) and optional `images` (base64 `data` and `mimeType` on user messages or tool results). Omit items to remove them, or rearrange completed exchanges. Keep each tool call with its results and don't move anything across the latest user request.
- Pi commits only after the script succeeds. The current call and result are appended after the edited history. Earlier edits may invalidate the prompt cache. The meter, system instructions and provider internals aren't editable.
- `await tools.context.load({original: true})` returns unedited active messages in their original order. Use matching IDs to restore selected items, or save that whole object to reset the working copy. Edits are branch-local and don't rewrite the source transcript. Pi's native compaction uses chronological order, not the request’s custom order. After compaction, only the retained messages are editable. Restoring originals does not revive failed attempts Pi omitted during recovery.

### Read-only history (opt-in)

Start Pi with `PI_CONTEXT_HISTORY=1 pi` and [Codemode enabled](setup.md#optional-context-tools). Use this when logs may rotate or a long investigation may outlive its summary. Unlike `load({original:true})`, `history()` can inspect original messages from **before compaction** without prior bookmarking. It does not restore them into working context.

[Why opt in?](../evals/context/coding/README.md) History rescued two lost-log cases in 48 live coding trials. It added no successes with an advance handoff. The flag also expands which older messages scripts can inspect.

```js
// Newest page, in original order. Keep authorship and sequence with any excerpts.
const { items, nextBefore } = await tools.context.history({ limit: 50 })
const requests = items.filter(m => m.role === 'user').map(({ id, ordinal, role, content }) =>
  ({ id, ordinal, role, excerpt: content.slice(0, 150) }))
return { requests, nextBefore }
```

Pass a non-null `nextBefore` as `before` for older pages or use `history({id})` to check one citation. Pages default to 100 messages (max 500) and 65,536 UTF-16 code units of text. If an item has a non-null `nextOffset`, continue with `history({id: item.id, offset: item.nextOffset})`. Image counts are included, not image data. The live activity row counts returned items across reads, including repeats; the count is not saved to the transcript.

Only the current branch at the start of the turn is available. A successful `save` or `fold` with history enabled marks its edited source IDs as reversible, without copying their text. The reader excludes suppressed attempts and sources with unverified edits, including legacy edits or edits made while history was disabled. It cannot recover unrecorded output. Recorded public text may contain secrets; filter it inside Codemode. See the [contract and example search](context-history.md).

### Experimental folds

Start with `PI_CONTEXT_FOLDS=1 pi` to expose two extra Codemode tools. This experiment is independent of history and off by default. Nothing folds automatically. The [synthetic replays](../evals/context/README.md) exercise fold and zoom; the [coding trials](../evals/context/coding/README.md) compared history on and off, not folds.

```js
// Use IDs from context.load(). Pick a completed range before the latest request.
return await tools.context.fold({ from: 'FIRST_ID', to: 'LAST_ID', summary: 'Atlas staging accepted; batch revised.' })
```

A fold replaces that inclusive range with a labeled **assistant** summary. Include at least two messages, end at a plain assistant reply, and don't split tool pairs or cross runtime messages. Like save, it commits on a successful turn, may invalidate the prompt cache, and shares the one-edit-per-turn limit. The link records source IDs, not another copy of the logs.

```js
// Later, even after compaction. The result stays in the script unless printed.
const index = (await tools.context.zoom()).items
const match = index.find(m => m.summary.includes('Atlas'))
if (match) {
  const { items } = await tools.context.zoom({ id: match.fold })
  return items.map(m => m.fold ? m : { id: m.id, role: m.role, preview: m.content.slice(0, 100) })
}
```

Zoom lists saved folds on this branch or opens **one level** of original public messages and child links. It doesn't restore them into working context. It can only recover recorded sources included in a fold, not arbitrary compacted history, unprinted Codemode data, or clipped output. As with save, this isn't deletion: editing or removing a label doesn't erase the saved fold. Turning off the flag hides the tools, not previously committed edits.
