# Rex agents and working context

[← pi-unopinionated](../README.md) · [Working context](#working-context) · [Setup](setup.md)

Successful delegated sessions close after result acknowledgement and resume on the next send. Add --keep-open or keepOpen: true to keep the pane. Failed, unsaved and manually engaged sessions stay open. One active agent has its own clickable row. Multiple agents share a single summary. Click the heading to expand or collapse it, then click an agent to focus its pane. Agents waiting for input appear first. When only one needs input, click its highlighted name directly in the summary.

Run `/agent Investigate the failing test` for an unfocused tab. Use `/agent --split=below task`, `/agent --split task` (right), `/agent --tab task` or `/agent --background task` for a separate Rex session. Set `PI_AGENT_PLACEMENT` in the parent environment to `tab`, `split`, or `background` to change the default. A split can be `right`, `left`, `above`, or `below`.

`/agents` lists IDs, placement and session. `/agents send a1 message` steers a running agent or continues a finished agent. `/agents focus a1` focuses its block within its session; switch Rex sessions separately for background subagents. `/agents stop a1` requests abort and exit. Rex may retain an empty session after the child exits.

```js
const job = await tools.subagents.spawn({task: 'Read the docs and report limitations', name: 'docs', placement: 'split', direction: 'right'});
return tools.subagents.list({});
// Later: await tools.subagents.send({id:'docs', message:'Focus on CLI support'}); await tools.subagents.stop({id:'docs'});
```

Children are regular Pi processes with independent history but the **same working directory and OS permissions**. This is not a sandbox or a separate worktree. Use only in trusted environments with normal unrestricted Pi sessions; parent CLI flags and permission restrictions are not forwarded. Children inherit model and effort by default; `model` (provider/id) and `thinking` can override them. The delegation tools are disabled in children. No prompts are typed into terminals. A private local socket delivers up to 6,000 characters of final text back as a follow-up, triggering a parent turn even when idle. Longer replies are saved to private `~/Temp/subagent-*/reply.txt` files and only a preview and path are delivered. These files remain until removed. While children work, the strip above the editor shows elapsed time and activity, not command arguments. Direct interactions after completion stay in the child. Reloading or switching the parent session disconnects its children; stop them first or manage them in Rex.

## Working context

Pi adds one new meter line per request, never to the saved transcript. With Codex, earlier readings stay in the outgoing history so Pi can send just the new messages over a reused WebSocket. The latest reading is current. Readings are held in memory and cleared on reload, compaction, branch navigation or a model change. It reports the turn, estimated context tokens / capacity, cumulative branch tokens (including cached tokens), estimated branch cost when available, and session age including idle time. A `?` means the estimate is unavailable, for example just after compaction. The meter doesn't trigger edits.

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
- `await tools.context.load({original: true})` returns unedited active messages in their original order. Use matching IDs to restore selected items, or save that whole object to reset the working copy. Edits are branch-local and don't rewrite the source transcript. Pi's native compaction still limits the active window.
