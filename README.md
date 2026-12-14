# Pi setup

## Install on a laptop (macOS or Linux)

Requires Git, Node.js 22.19+ with npm, and GitHub CLI signed into an account with access to this private repository. On a Mac with Homebrew, run `brew install git gh node` and `gh auth login` if needed. Use a user-writable npm prefix.

```bash
gh repo clone zhuasy/pi-setup "$HOME/pi-setup" && "$HOME/pi-setup/install.sh"
```

Start `pi` and use `/login devin`. For updates use `git -C "$HOME/pi-setup" pull --ff-only && "$HOME/pi-setup/install.sh"`, then `/reload`. Pi 1.10.0 is installed if missing; existing Pi installs are retained. The installer registers `packages/` as one local Pi package, replacing the three original package registrations. It backs up changed settings and preserves unrelated packages. Keep this checkout in place. No account credentials or session history are bundled.

The installer links the prompt, standalone extensions and theme. It leaves keybindings at their defaults. It preserves conflicting files and existing MCP config. A fresh install seeds model defaults and MCP definitions, not credentials. Sign into providers separately. Tested with Pi 1.10.0. Rex and systemd credentials are optional.

## What stays on each machine

Fresh profiles default to Devin GPT-6.3 Astra with high reasoning. Existing model preferences and resumed sessions can override these defaults.

- Sign in to your chosen model provider with Pi’s /login. Provider credentials, MCP OAuth, project trust and session history are not distributed.
- Web reading works without a search account. The machine-local search adapter in ~/.pi/agent/extensions/codex-web/ is not bundled. Agent Browser uses its own browser configuration. Chrome DevTools MCP expects Chrome on 127.0.0.1:9222.
- Reducto Office needs its own OAuth login. Reducto Parse uses a separate local credential (see below).
- Rex is optional for Pi but required for subagents. Linux Rex TUI sessions enable native OSC 52 clipboard forwarding, including direct launches. Set PI_CLIPBOARD_OSC52=0 to opt out.
- Personal skills in ~/.agents/skills and ~/.pi/agent/skills are not installed by this repo. Trusted projects own their .pi/mcp.json overrides; Cloudflare is disabled globally.

## Interactive commands

- Native Pi: /model or Ctrl+L selects a model. /scoped-models configures the Ctrl+P cycle.
- With `/model openai-codex/gpt-6.3-astra`, `/fast` toggles priority processing without changing reasoning effort. It uses more quota. Use `/fast on`, `/fast off` or `/fast status` for explicit control. The footer shows **fast** while priority is requested. It's off by default and resets on a model switch, session start or reload.
- Ctrl+O expands grouped tool calls and inline diffs. See [Rex subagents](AGENTS-RUNTIME.md) for placement and continuation.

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
| `packages/pi-ask-user` | [edlsh/pi-ask-user](https://github.com/edlsh/pi-ask-user) 0.17.2 | Unified inline choices, batches, editable answers and tradeoffs |
| `packages/pi-better-devin-auth` | [zhuasy/pi-better-devin-auth](https://github.com/zhuasy/pi-better-devin-auth) `30795c0` | On-demand quota via `/devin-status` |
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
const {url} = await tools.office.create({name:'Example.xlsx', kind:'xlsx'});
const values = await tools.office.exec({file:url, code:'return workbook.worksheets.getItemAt(0).getRange("A1").values;'});
return {url, values};
```

`file` accepts an editor URL or ID. Code runs remotely against `doc`, `presentation` or `workbook`. Return JSON-safe values. If the script also emits text or images, the result is `{value, logs, images}`. Live edits can persist even if a script fails. Calls are never cached or retried by the adapter. `tools.office.export({file})` returns short-lived private download links. Use the underlying MCP for other commands and SDK guides.

## Universal footer

`extensions/compact-ui.ts` embeds the shared footer in the editor’s bottom border. A multiline scroll indicator temporarily takes precedence. The working directory sits on the left; model, effort and context usage sit on the right. Use `/devin-status` for quota. No provider installs or resets the footer.

## Linux credentials (optional)

Run `./scripts/set-reducto-key` in an interactive SSH terminal to provision or replace the Reducto key. Input is hidden. Requires user-scoped `systemd-creds` support. The encrypted file lives at `${XDG_CONFIG_HOME:-$HOME/.config}/pi/credentials.encrypted/pi-reducto-api-key`, outside Git. Reprovision on a new machine. This protects storage at rest, not against processes running as your user. Provisioning does not export the key. To parse a public document, run `node scripts/reducto-parse.mjs PUBLIC_HTTPS_URL [PAGE] > result.json`. This sends the URL to Reducto and returns the full response. The helper always requests `r-1-latest` with citations, without fallback. Keep results outside Git.

## Rex session recovery

The installer checks for native Pi recovery and skips unsupported builds. Where necessary it adds a rule for `pi --session <UUID>`, backing up existing regular configs and restoring them if reload fails.
