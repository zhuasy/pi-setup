# Rex agents and working context

Successful delegated sessions close after result acknowledgement and resume on the next send. Add --keep-open or keepOpen: true to keep the pane. Failed, unsaved and manually engaged sessions stay open. Click a visible row to focus its pane; click the group heading to expand larger groups.

Run `/agent Investigate the failing test` for an unfocused tab. Use `/agent --split=below task`, `/agent --split task` (right), `/agent --tab task` or `/agent --background task` for a separate Rex session. Set `PI_AGENT_PLACEMENT` in the parent environment to `tab`, `split`, or `background` to change the default. A split can be `right`, `left`, `above`, or `below`.

`/agents` lists IDs, placement and session. `/agents send a1 message` steers a running agent or continues a finished agent. `/agents focus a1` focuses its block within its session; switch Rex sessions separately for background subagents. `/agents stop a1` requests abort and exit. Rex may retain an empty session after the child exits.

```js
const job = await tools.subagents.spawn({task: 'Read the docs and report limitations', name: 'docs', placement: 'split', direction: 'right'});
return tools.subagents.list({});
// Later: await tools.subagents.send({id:'docs', message:'Focus on CLI support'}); await tools.subagents.stop({id:'docs'});
```

Children are regular Pi processes with independent history but the **same working directory and OS permissions**. This is not a sandbox or a separate worktree. Use only in trusted environments with normal unrestricted Pi sessions; parent CLI flags and permission restrictions are not forwarded. Children inherit model and effort by default; `model` (provider/id) and `thinking` can override them. The delegation tools are disabled in children. No prompts are typed into terminals. A private local socket delivers up to 6,000 characters of final text back as a follow-up, triggering a parent turn even when idle. Longer replies are saved to private `~/Temp/subagent-*/reply.txt` files and only a preview and path are delivered. These files remain until removed. While children work, the strip above the editor shows elapsed time and activity, not command arguments. Direct interactions after completion stay in the child. Reloading or switching the parent session disconnects its children; stop them first or manage them in Rex.

## Working context

The installer enables Pi's `codemode.mode: only`. To switch back, set `codemode.mode` to `on` in `~/.pi/agent/settings.json` and restart Pi.

```js
return (await tools.context.inspect()).filter(x => x.chars > 5000);
// Given a result ID from inspect:
// await tools.context.edit({id, summary:'Build passed. 84 tests.'});
// await tools.context.edit({id, summary:''});    // replace output with an archive marker
// await tools.context.read({id});                // original text; images shown as placeholders
// await tools.context.edit({id, summary:null});  // restore original content including images
```

Pi appends an edit at the end of a successful turn. It changes future model input, not the original transcript. Only active tool results can be edited. Earlier edits can invalidate the cached prefix. Native compaction still applies; entries outside the active context are not accessible through these helpers.
