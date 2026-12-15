# What implements what

Pi runs the agent loop and provides codemode, `read`, `write`, `edit` and `bash`. This repository configures Pi and adds extensions. The [native package](package.json) lists every extension and the theme. [Full setup](bootstrap.sh) installs that package with Pi, then applies the profile. Only the [local checkout](packages/package.json) links the [web extension](packages/tools/web/install.mjs) and [compact UI](scripts/install-profile.mjs) separately.

## Agent tools

Start in [`packages/tools/`](packages/tools/). The name after `tools.` is the file or directory to open. For example, [`web/search.ts`](packages/tools/web/search.ts) implements `tools.web.search()` and [`web/open.ts`](packages/tools/web/open.ts) implements `tools.web.open()`. Files in [`web/internal/`](packages/tools/web/internal/) support those two calls. They aren't additional tools.

| Capability | What the agent calls | Where the work happens |
| --- | --- | --- |
| Web search | `tools.web.search()` | [Web search](packages/tools/web/search.ts) validates queries and combines results. [Devin](packages/tools/web/internal/devin.ts) runs each search by default. |
| Read a URL | `tools.web.open()` | [Open](packages/tools/web/open.ts) fetches the page through the [HTTP client](packages/tools/web/internal/network.ts). The [local reader](packages/tools/web/internal/extract.ts) uses Readability for HTML and Poppler for text PDFs. No search provider is involved. |
| Parse and cite a PDF | `tools.pdf.open()`, `tools.pdf.cite()` | The [PDF extension](packages/tools/pdf.ts) calls [Reducto Parse](scripts/reducto-parse.mjs) for structured blocks and tables. Citations come from cached blocks, without a second parse. |
| Edit live documents | `tools.office.create()`, `exec()`, `export()` | The [Office extension](packages/tools/office.ts) calls the Reducto Office MCP server configured in [mcp.json](profile/mcp.json). |
| Inspect and edit context | `tools.context.load()`, `tools.context.save()` | The [meter](packages/tools/context/meter.ts) reads Pi’s session history. [Working context](packages/tools/context/history.ts) applies edits to a working copy after a successful turn. |
| Delegate work | `tools.subagents.spawn()`, `list()`, `send()`, `stop()` | The [Rex extension](packages/tools/subagents/rex-agents.ts) launches Pi processes and exchanges messages over local sockets. [Reply storage](packages/tools/subagents/subagent-artifacts.ts) handles long answers. |

[Devin sign-in](packages/pi-better-devin-auth/extensions/index.ts) supplies the credential for search. The [web entry point](packages/tools/web/internal/register.ts) connects it to the [two Pi tool definitions](packages/tools/web/internal/index.ts). Page reads don't require a login.

## Human interface and session controls

| To change… | Start here |
| --- | --- |
| Codemode activity and errors | [Renderer](packages/src/ui/compact-ui.ts), [error explanations](packages/src/ui/postmortem.ts), [diff formatting](packages/src/ui/polish.ts), [write previews](packages/src/ui/write-preview.ts) |
| Status line and colors | [Footer](packages/src/ui/footer.ts), [composer](packages/src/ui/footer-editor.ts) and [working spinners](packages/src/ui/spinners/index.ts). [Clean Dark](profile/themes/clean-dark.json) is an optional theme. |
| Subagent status and controls | [Agent strip](packages/tools/subagents/agent-strip.ts) displays activity. [Rex](packages/tools/subagents/rex-agents.ts) handles `/agent` and `/agents`. |
| Priority requests and session defaults | [`/fast`](packages/src/core/fast.ts), [shell timeout and clipboard behavior](packages/src/core/session-basics.ts), [profile defaults](profile/defaults.json) |
| Model providers and login | [Codex WebSocket recovery](packages/src/core/codex-recovery.ts), [Devin](packages/pi-better-devin-auth/extensions/index.ts) and [Morph](packages/pi-morph/extensions/morph.ts) |

## Verification

Use the Node 24 version in [`.nvmrc`](.nvmrc) and run `npm ci`. No global Pi install or provider login is needed. Install Poppler (`pdftotext`) to include local PDF extraction.

```sh
npm run check -- tests/meter.test.ts                         # one file
npm run check -- --test-name-pattern=preview tests/install.test.mjs
npm run check                                                # all suites and types
```

Each run gets a temporary Pi profile. Focused runs accept Node test flags and paths, not type checks. The full check reports failed groups together, then exits nonzero.

See [setup](docs/setup.md#repository-layout) for installation and profile files, or [runtime behavior](docs/runtime.md) for delegation and context editing.
