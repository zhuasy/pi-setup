# Rex agents and working context

[← pi-unopinionated](../README.md) · [Working context](#working-context) · [Setup](setup.md)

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
- **Intervene:** `/agents` lists IDs. Use `/agents focus a1`, `/agents send a1 Check cancellation too`, or `/agents stop a1`. From codemode use `tools.subagents.send({id: 'a1', message: '…'})`.
- **Resume:** a successful tab closes once the saved result is acknowledged. Sending another task reopens the same Pi history under the same title. Failed, unsaved, or manually engaged tabs stay open. Use `keepOpen: true` or `--keep-open` to keep a tab.
- **Launch manually:** `/agent --name=PDF_citations Check parallel opens` creates a tab titled **PDF citations**. Without a title the command uses a neutral ID rather than exposing the prompt. Use `--split=below` for a split (right, left, above or below).
- **Separate Rex sessions** require a human opt-in: `/agent --background task` or `PI_AGENT_PLACEMENT=background`. Rex can retain empty sessions in this mode. The model’s placement choices are tab and split.

Children are regular Pi processes with independent history but the **same working directory and OS permissions**. This is not a sandbox or a separate worktree. Use only in trusted environments with normal unrestricted Pi sessions; parent CLI flags and permission restrictions are not forwarded. Children inherit model and effort by default; `model` (provider/id) and `thinking` can override them. The delegation tools are disabled in children. No prompts are typed into terminals. A private local socket delivers up to 6,000 characters of final text back as a follow-up, triggering a parent turn even when idle. Longer replies are saved to private `~/Temp/subagent-*/reply.txt` files and only a preview and path are delivered. These files remain until removed. While children work, the strip above the editor shows elapsed time and activity, not command arguments. Direct interactions after completion stay in the child. Reloading or switching the parent session disconnects its children; stop them first or manage them in Rex.

## Codemode storage

`store(key, value)` is for small state like IDs and paths, not copies of prompts or files. It persists on the session branch across compaction and resume. Pi 1.10.0 allows 262,144 JSON characters per value and 1,048,576 total including keys. Above 80% the meter shows remaining space and up to three large short key names, never values. Keep sensitive data out of key names.

To recover space, run `store('obsolete-key', undefined)` in a **separate successful call**. A script error rolls back all its store writes, but not tools it already ran. For parallel agents pass the task directly to `spawn`; keep larger shared material in a file under `~/Temp`.

## Working context

Pi adds one new meter line per request, never to the saved transcript. With Codex, earlier readings stay in the outgoing history so Pi can send just the new messages over a reused WebSocket. The latest reading is current. Readings are held in memory and cleared on reload, compaction, branch navigation or a model change. It reports the turn, estimated context tokens / capacity, cumulative branch tokens (including cached tokens), estimated branch cost when available, and session age including idle time. A `?` means the estimate is unavailable, for example just after compaction. At 80% of the automatic compaction threshold, the meter flags the estimated threshold, including per-model reserves. It never triggers edits.

In codemode, `tools.context.load()` returns a working copy of the active conversation. The copy stays inside the script unless you print or return it. For example:

```js
const h = await tools.context.load()
return h.items.map(({ id, role, content }) => ({ id, role, chars: content.length }))
```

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
