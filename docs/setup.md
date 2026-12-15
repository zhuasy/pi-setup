# Setup reference

[← pi-unopinionated](../README.md) · [Install options](#install-options) · [Web reader](#web-reader) · [PDF](#pdf-optional) · [Office](#reducto-office-optional) · [Credentials](#linux-credentials-optional) · [Source](#local-source)

## Install options

### Full profile

Run the [full setup](../README.md#install) in a macOS or Linux terminal with Git, Bash and curl. No GitHub login is needed. If Pi is missing, [Pi’s installer](https://pi.dev/install.sh) can prompt to install Node.js and npm. Accept its PATH suggestion or follow the printed instructions, then reopen your terminal if needed. In noninteractive environments, provision Node.js 22.19+ and npm first.

To skip Agent Browser, Chrome and Rex, use:

```sh
curl -fsSL https://raw.githubusercontent.com/zhuasy/pi-unopinionated/main/bootstrap.sh | sh -s -- --minimal
```

You can also pass `--skip-browser` or `--skip-rex`. To review before running, download [bootstrap.sh](../bootstrap.sh) and read it first. It installs the Git package from the default branch with `pi install`, not a pinned release. Pi manages the checkout under `~/.pi/agent/git/github.com/zhuasy/pi-unopinionated`. Don't edit files there; updates can replace them.

Setup links the system prompt, enables codemode-only exposure, fills missing defaults and creates MCP configuration if absent. It preserves existing prompts, model and theme choices. Changed settings are backed up under `backups/` in the profile. Rerun setup with the same flags to reapply the profile. To try a separate profile, export `PI_CODING_AGENT_DIR` before installing and starting Pi.

### Extensions only

Use `pi install git:github.com/zhuasy/pi-unopinionated` instead of full setup to register the tools, providers, UI and available theme without applying the profile. On stock Pi start with `pi --tools +codemode` to expose the bundled tools. For persistence set `"defaultTools": ["+codemode"]` in `~/.pi/agent/settings.json`. If you already have a list, append `+codemode` for a modifier list or `codemode` for an explicit allowlist. Do not mix the two forms. For this installation, `pi remove git:github.com/zhuasy/pi-unopinionated` removes the package. It does **not** undo a full profile install or remove optional integrations.

Both methods use `pi update git:github.com/zhuasy/pi-unopinionated` followed by `/reload`. Use only one installation method per profile. If you already registered the root with `pi install ./checkout`, update that checkout or choose a different `PI_CODING_AGENT_DIR` for full setup.

### Local checkout

If you already cloned the repository, keep using that checkout. For development or a detailed dry run, use Git, Node.js 22.19+ and npm:

```sh
git clone https://github.com/zhuasy/pi-unopinionated.git ~/pi-unopinionated
cd ~/pi-unopinionated
./install.sh --dry-run
```

| Command | What it does |
| --- | --- |
| `./install.sh --dry-run` | Preview the profile, links, settings changes and optional downloads without launching Pi, Agent Browser or Rex. |
| `./install.sh --minimal` | Install Pi, local packages and the web reader without Agent Browser, Chrome or Rex changes. |
| `./install.sh` | Also set up Agent Browser and check Pi session recovery if Rex is installed. |
| `./install.sh --skip-browser` or `--skip-rex` | Skip just one integration. Combine with `--dry-run` to preview. |

To update, run `git pull --ff-only && ./install.sh` from the checkout, then `/reload`. Repeat your skip flags if needed. To target a separate profile, set `PI_CODING_AGENT_DIR` for both setup and Pi. Global npm packages and optional browser/Rex configuration are shared across profiles.

#### What the local installer changes

- Existing Pi installations are kept. If missing, Pi 1.10.0 is installed using your global npm prefix. Use a writable prefix; the installer prints a PATH fix if needed.
- Setup registers `packages/` as one local Pi package. It backs up changed settings under the profile’s `backups/`, keeps unrelated packages, and preserves existing model choices, MCP config and conflicting prompt/theme files. It doesn't install credentials, sessions or keybindings.
- The installer records the checkout path and the profile links it manages in `.pi-unopinionated.json` inside the Pi profile. To move a checkout, move the directory first, then run `./install.sh --dry-run` from the new location. Review the plan and rerun without `--dry-run`. If the old checkout is still installed, setup stops rather than switching between two working copies.
- If a required step fails, fix the reported issue and rerun. Browser and Rex failures are reported separately and don't block Pi. Run `./install.sh --help` for options.

## What stays on each machine

Fresh profiles default to Devin GPT-6.3 Astra with high reasoning. Existing model preferences and resumed sessions can override these defaults.

- Sign in to your chosen model provider with Pi’s /login. Provider credentials, MCP OAuth, project trust and session history are not distributed.
- Web reading works without an account. Search uses the built-in Devin provider and your `/login devin` credential, with no fallback. Use Agent Browser for interaction and inspection. Run `agent-browser --help` for commands.
- Reducto Office needs its own OAuth login. Reducto Parse uses a separate local credential (see below).
- Rex is optional for Pi but required for subagents. Linux Rex TUI sessions enable native OSC 52 clipboard forwarding, including direct launches. Set PI_CLIPBOARD_OSC52=0 to opt out.
- Personal skills in ~/.agents/skills and ~/.pi/agent/skills are not installed by this repo. Trusted projects own their .pi/mcp.json overrides; Cloudflare is disabled globally.

### Troubleshooting

| Symptom | Next step |
| --- | --- |
| GitHub can't find the repo | Check `git --version`, network access and the [repository URL](https://github.com/zhuasy/pi-unopinionated). |
| Destination already exists | Follow the [local checkout instructions](#local-checkout) to update an existing clone. Don't overwrite an unrelated directory. |
| npm reports `EACCES` | Check `npm prefix -g`. Use a user-writable prefix and put its `bin` on your PATH. |
| Settings preflight stops | Correct invalid JSON in the reported file. The installer won't replace a symlink or special file. |
| No web search results | Opening a public URL works out of the box. For search, sign in with `/login devin`. |

## Shell and browser

Setup reuses a working Agent Browser or installs 0.45.0 in the global npm prefix. It respects existing browser configuration, otherwise preferring system Google Chrome on macOS or Linux before installing Chrome for Testing. In codemode, use `tools.bash({command, timeout:30})`. Check exit_code and truncated before parsing output. Shell commands run independently; reuse a named browser session and close it when done.

Agent Bash calls default to 120 seconds. Override with the timeout parameter or set PI_BASH_TIMEOUT_SECONDS before launching Pi. Use String.raw template literals for shell regexes and tools.write for generated source.

## Web reader

The installer provisions [pi-web](../packages/tools/web/README.md). It opens public pages locally and uses Devin for search with the `/login devin` credential. Legacy local web providers stay separate. Run `npm --prefix packages/tools/web run check` for the offline suite. Install Poppler for text PDFs.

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

New profiles include the Reducto Office server. If your existing MCP config lacks it, run `pi mcp add reducto_office --url https://office.reducto.ai/mcp/app --exposure codemode` first. Run `pi mcp login reducto_office`, then `/reload` in Pi. In codemode:

```js
const {url} = await tools.office.create({name:'Example.xlsx', kind:'xlsx'});
const values = await tools.office.exec({file:url, code:'return workbook.worksheets.getItemAt(0).getRange("A1").values;'});
return {url, values};
```

`file` accepts an editor URL or ID. Code runs remotely against `doc`, `presentation` or `workbook`. Return JSON-safe values. If the script also emits text or images, the result is `{value, logs, images}`. Live edits can persist even if a script fails. Calls are never cached or retried by the adapter. `tools.office.export({file})` returns short-lived private download links. Use the underlying MCP for other commands and SDK guides.

## Linux credentials (optional)

Run `./scripts/set-reducto-key` in an interactive SSH terminal to provision or replace the Reducto key. Input is hidden. Requires user-scoped `systemd-creds` support. The encrypted file lives at `${XDG_CONFIG_HOME:-$HOME/.config}/pi/credentials.encrypted/pi-reducto-api-key`, outside Git. Reprovision on a new machine. This protects storage at rest, not against processes running as your user. Provisioning does not export the key. To parse a public document, run `node scripts/reducto-parse.mjs PUBLIC_HTTPS_URL [PAGE] > result.json`. This sends the URL to Reducto and returns the full response. The helper always requests `r-1-latest` with citations, without fallback. Keep results outside Git.

## Rex session recovery

The installer checks for native Pi recovery and skips unsupported builds. Where necessary it adds a rule for `pi --session <UUID>`, backing up existing regular configs and restoring them if reload fails.

## Codemode activity labels

Run `/latency` after a prompt to see cumulative timings for its first model call. For a queued prompt, “Queue wait ended” marks delivery to the agent. The next row shows both time since submit and time spent preparing the request after delivery. “Request prepared” is Pi’s payload hook, before serialization and network I/O. For Codex on Pi 1.10.0, the first event is labeled HTTP/SSE if Pi received HTTP response headers, or WebSocket otherwise. This doesn't tell you whether the server reused the prompt. The first nonempty delta may be hidden thinking or tool arguments; the render time is when Pi draws assistant text or a compact activity row, not when the terminal paints pixels. The requested tier comes from the payload hook or the Fast extension when it adds priority. The reported tier comes from the completion event. [ChatGPT-authenticated Codex can report `default` even with Fast enabled](https://github.com/openai/codex/issues/14204#issuecomment-4033184620). Only the latest sample is kept in memory. No prompt or response content is recorded by the diagnostic.

The bundled Pi 1.10.0 CLI normally stays on HTTP after a Codex WebSocket failure. The [recovery extension](../packages/src/core/codex-recovery.ts) clears that session’s fallback flag and transport counters before a later request. A mid-stream disconnect allows a retry on the next request. If Pi fell back before streaming, the first request on fallback starts a one-minute cooldown. Further resets are at least five minutes apart. No background calls, message replays, or changes to your configured transport. Unsupported builds keep Pi’s normal behavior.

A small amber dot pulses beside the shimmering tool label. The result mark replaces it when the tool finishes. Use `/motion` to preview Shimmer (default), Pixel orbit, Bloom, or Static. Use ↑/↓ and Enter to apply a style for this session, or Esc to cancel.

The compact view shows one status and label per script. The agent can supply a label with a leading comment such as `// Check the browser configuration`. If present, `// @options:` stays on the first line. The label appears as soon as the comment line is complete, while the rest of the script can still be streaming. Without a label, Pi falls back to tool names. A ✗ means the script failed. An amber ! means the script finished but a nested operation reported an error, including a handled no-match or a web error. If an explanation arrives, it appears underneath. Raw errors are only visible with **Ctrl+O**.

`/postmortem` turns automatic error explanations on or off. The preference persists across reloads and new sessions in your Pi profile (off by default). It uses your `/login devin` account and **paid SWE-2.1 Ultrafast** even if your main model is elsewhere. Only failed scripts with an intact error can send an excerpt (up to 4,000 characters). Handled nested failures, cancellations and truncated results are skipped. Each session checks for opt-out before dispatch. Turning it off cannot recall an excerpt already sent. Logs can contain sensitive data. The model gets no tools or conversation history. Explanations never change the original result or enter the agent’s context.

Press **Ctrl+O** for the script, call details and output. Press **Ctrl+T** to toggle provider-supplied thinking blocks. Pi remembers the preference. Hidden blocks take up no space.

## Universal footer

While Pi works, the footer below the prompt shows an animated spinner, a rotating verb with a subtle shimmer, elapsed time, and output tokens for the current run across tool calls. The live count is estimated until provider usage arrives. The counter excludes input and tool results. Narrow terminals drop details first.

Pi picks one spinner per run. Open `/spinner` to preview the original star and nine handpicked single-cell animations from [briandowns/spinner](https://github.com/briandowns/spinner). IDs match the upstream collection. Use ↑/↓ or PgUp/PgDn, Enter to select, or Esc to cancel. Pin one for this session with `/spinner star` or `/spinner 53` (the flare). Choose **Off · text only** or run `/spinner off` to hide the icon and keep the verb, time and token count. This persists across restarts until you select a spinner or run `/spinner shuffle`. This doesn’t change the tool animations controlled by `/motion`.

[`compact-ui.ts`](../packages/src/ui/compact-ui.ts) adds an OpenCode-inspired prompt with a thin accent line (silver in Clean Dark) and a highlighted input area with half-row padding above and below. The bottom half-row leaves a gap before the footer. Pi still handles wrapping, the cursor, autocomplete and multiline scroll indicators. Below the prompt, the working directory gives way to progress or retry status during a run. The model, Fast status, reasoning level and context percentage sit together on the right. Narrow terminals drop details to preserve the context percentage. Use `/devin-status` for quota. No provider installs or resets the footer.

## System prompt and tools

The default profile declares only `codemode` (`codemode.mode: "only"`, `inlineBudget: 0`, `defaultTools: ["+codemode"]`). Built-ins, local tools and enabled MCP tools stay callable from scripts unless hidden. A one-line [context meter](runtime.md#working-context) accompanies each request. Scripts can transform active conversation history with `tools.context.load()` and `tools.context.save(history)` without changing the original transcript. See [verification](../ARCHITECTURE.md#verification) to check the loadout offline.

The installer links [SYSTEM.md](../profile/SYSTEM.md) unless an existing file conflicts. Pi supplies the built-in tool descriptions and discovers user and project skills normally. Editing the prompt doesn't change which skills are visible. Global AGENTS.md and APPEND_SYSTEM.md can still add instructions.

Only recognized legacy profiles migrate stock Devin and Morph registrations and the retired four-tool context bundle. Setup stops for conflicting Git registrations or filtered or pinned providers rather than replacing them. Pi keeps your active tools on reload and can restore them from a saved session.

## Repository layout

[What implements what](../ARCHITECTURE.md) maps each tool and control to its source files.

| If you want to change… | Start here |
| --- | --- |
| The system prompt, theme, model defaults or MCP defaults | [profile/](../profile/) |
| Fast mode or session behavior | [packages/src/core/](../packages/src/core/) |
| Codemode grouping, footer or diffs | [packages/src/ui/](../packages/src/ui/) |
| Agent tools, by codemode name | [packages/tools/](../packages/tools/) |
| Bundled Pi packages and extension registration | [packages/](../packages/) · [native manifest](../package.json) · [local manifest](../packages/package.json) |
| Installation and credential helpers | [bootstrap.sh](../bootstrap.sh) · [install.sh](../install.sh) · [scripts/](../scripts/) |
| Profile and integration tests | [tests/](../tests/) |

The local checkout installer links the prompt, theme and compact UI into your Pi profile. Reinstalling fills missing settings and creates MCP configuration only if absent. Run `./install.sh` after pulling a layout change to refresh links, then `/reload` in Pi.

## Local source

Edit these sources directly. Pi updates do not pull changes into them; review upstream updates manually. Pi supplies peer dependencies through its extension loader.

| Directory | Source (MIT) | Local changes |
| --- | --- | --- |
| `packages/pi-better-devin-auth` | [zhuasy/pi-better-devin-auth](https://github.com/zhuasy/pi-better-devin-auth) `30795c0` | On-demand quota via `/devin-status` |
| `packages/pi-morph` | [abhi-reducto/pi-morph](https://github.com/abhi-reducto/pi-morph) by Abhi Reducto, [fork](https://github.com/zhuasy/pi-morph) `a79a3ca` | Automatic catalog refresh with offline defaults |
