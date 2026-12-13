# Pi setup

Run `./install.sh` with Node and Pi installed, then `/reload` in Pi. The installer registers `packages/` as one local Pi package, replacing the three original package registrations. It backs up changed settings and preserves unrelated packages. Keep this checkout in place. No account credentials or session history are bundled.

The installer links the prompt, standalone extensions, theme and keyboard/picker settings. It preserves conflicting files and existing MCP config. A fresh install seeds model defaults and MCP definitions, not credentials. Sign into providers separately. Requires Node 22.18+, npm, and Pi 1.10.0 or compatible. Rex and systemd credentials are optional.

## Interactive commands

- /pick or Ctrl+Shift+M: search models, favorites and recent first. /fav toggles the active favorite. Picking restores remembered effort.
- /recap: local excerpts of the latest request and reply plus tool counts, without another inference.
- /feedback [all|staged|unstaged]: review tracked Git changes by hunk. Enter comments on a line, d adds comments to the draft without submitting.
- /copy-source: choose message, code, tool output or table. Enter opens a table, Shift+arrows or drag selects cells, Tab changes format, Enter copies. Rex uses OSC 52.
- /checkpoints on: opt into in-memory Linux workspace checkpoints for subsequent Pi edit/write calls. /tree and supported /fork operations offer confirmed file restoration. Bash, external edits and unsupported files are not tracked. Restore is not a multi-file transaction. Reloading or /checkpoints off forgets the history.
- /tools or Ctrl+O expands grouped tool calls and inline diffs. See [Rex subagents](AGENTS-RUNTIME.md) for placement and continuation.

Agent Bash calls default to 120 seconds. Override with the timeout parameter or set PI_BASH_TIMEOUT_SECONDS before launching Pi. Use String.raw template literals for shell regexes and tools.write for generated source.

## Web reader

The installer provisions [pi-web](packages/pi-web/README.md). Existing local web providers stay separate. Fresh installs can open public pages; no search account or fallback provider is installed. Run `npm --prefix packages/pi-web run check` for the offline suite. Install Poppler for text PDFs.

## Lean prompt

The default profile uses native Pi `codemode.mode: "only"` with `inlineBudget: 0` and `defaultTools: ["+codemode"]`. Built-ins stay callable from scripts; local tools and enabled MCP tools use `codemode` exposure unless hidden. This controls model declarations, not permissions. Run `node --test tests/codemode-only.test.mjs` to check the normal loadout offline after changing tools.

The installer links SYSTEM.md unless an existing file conflicts. Existing global AGENTS.md and APPEND_SYSTEM.md can still add instructions. `packages/lean-prompt.ts` omits user-scoped skill descriptions before inference when the prompt names `tools.context.stats()`. Project instructions, project skills and manual `/skill:` commands remain available. The optional picker is callable as `tools.ask_user(...)` in codemode.

## Local source

Edit these sources directly. Pi updates do not pull changes into them; review upstream updates manually. Pi supplies peer dependencies through its extension loader.

| Directory | Source (MIT) | Local changes |
| --- | --- | --- |
| `packages/pi-ask-user` | [edlsh/pi-ask-user](https://github.com/edlsh/pi-ask-user) 0.17.2 | Inline single-choice UI, editable answers and tradeoffs |
| `packages/pi-better-devin-auth` | [zhuasy/pi-better-devin-auth](https://github.com/zhuasy/pi-better-devin-auth) `30795c0` | Publishes weekly allowance data for Compact UI |
| `packages/pi-morph` | [abhi-reducto/pi-morph](https://github.com/abhi-reducto/pi-morph) by Abhi Reducto, [fork](https://github.com/zhuasy/pi-morph) `a79a3ca` | Automatic catalog refresh with offline defaults |

## Shell and browser

The installer uses the current Node installation’s global npm prefix for Agent Browser 0.45.0 and respects an existing browser configuration. Otherwise it prefers system Google Chrome on Linux and installs Chrome for Testing if needed. In codemode, use `tools.bash({command, timeout:30})`. Check exit_code and truncated before parsing output. Shell commands run independently; reuse a named browser session and close it when done.

## PDF (optional)

Configure the encrypted Reducto key below. Only submit public HTTPS URLs suitable for sending to Reducto. No local files are uploaded. R-1 Latest with citations is used for every parse. Cache holds four recent documents per session. Reopen with refresh:true for fresh data; use the new ID afterward.

```js
const doc = await tools.pdf.open({url:'https://arxiv.org/pdf/2612.02442', page:23});
const table = doc.blocks.find(b => b.rows);
const source = await tools.pdf.cite({id:doc.id, ref:table.ref, detail:'cells'});
return {page:table.page, headers:table.rows[0], cells:source.citations.length};
```

Omit page for a full document. Blocks have ref, page, type and either text or flat JSON rows with zero-based [row,column,height,width] spans. Non-HTML and unsupported tables retain their original text. Use cite for original block content and bounding box, optionally with words or cells. Filter before returning large results.

## Reducto Office (optional)

Requires `pi mcp add reducto_office --url https://office.reducto.ai/mcp/app --exposure codemode` and `pi mcp login reducto_office`. After `/reload`, use codemode:

```js
const {url} = await office.create({name:'Example.xlsx', kind:'xlsx'});
const range = 'A1';
const values = await office.exec(url, ({range}) =>
  workbook.worksheets.getItemAt(0).getRange(range).values, {range}, 'Read first cell');
return {url, values};
```

`office.exec(file, callback, args?, intent?)` sends a self-contained callback. Pass local data explicitly as JSON in argument three. A local check rejects unknown names before dispatch, but cannot detect collisions with remote globals. Use `tools.office.exec({file, code, intent})` for raw JS bodies. `file` accepts an editor URL or ID. Code runs remotely against `doc`, `presentation` or `workbook`. Return JSON-safe values. If the script also emits text or images, the result is `{value, logs, images}`. Live edits can persist even if a script fails. Calls are never cached or retried by the adapter. `office.export(file)` returns short-lived private download links. Use the underlying MCP for other commands and SDK guides.

## Universal footer

`extensions/compact-ui.ts` installs the shared single-line footer in `lib/footer.ts`. Devin publishes weekly quota updates. Other providers show their estimated cost on the current session branch when usage is available. No provider installs or resets the footer.

## Linux credentials (optional)

Run `./scripts/set-reducto-key` in an interactive SSH terminal to provision or replace the Reducto key. Input is hidden. Requires user-scoped `systemd-creds` support. The encrypted file lives at `${XDG_CONFIG_HOME:-$HOME/.config}/pi/credentials.encrypted/pi-reducto-api-key`, outside Git. Reprovision on a new machine. This protects storage at rest, not against processes running as your user. Provisioning does not export the key. To parse a public document, run `node scripts/reducto-parse.mjs PUBLIC_HTTPS_URL [PAGE] > result.json`. This sends the URL to Reducto and returns the full response. The helper always requests `r-1-latest` with citations, without fallback. Keep results outside Git.

## Rex session recovery

The installer checks for native Pi recovery and skips unsupported builds. Where necessary it adds a rule for `pi --session <UUID>`, backing up existing regular configs and restoring them if reload fails.
