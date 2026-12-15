# What implements what

Pi runs the agent loop and provides codemode, `read`, `write`, `edit` and `bash`. This repository configures Pi and adds extensions. The [package manifest](packages/package.json) lists most entry points. The installer links the [web extension](packages/pi-web/install.mjs) and [compact UI](scripts/install-profile.mjs) separately.

## Agent tools

| Capability | What the agent calls | Where the work happens |
| --- | --- | --- |
| Web search | `tools.web.search()` | [Web search](packages/pi-web/web.ts) validates queries and combines results. [Devin](packages/pi-web/devin.ts) runs each search by default. |
| Read a URL | `tools.web.open()` | The [HTTP client](packages/pi-web/network.ts) fetches the page. The [local reader](packages/pi-web/extract.ts) uses Readability for HTML and Poppler for text PDFs. No search provider is involved. |
| Parse and cite a PDF | `tools.pdf.open()`, `tools.pdf.cite()` | The [PDF extension](packages/src/integrations/pdf.ts) calls [Reducto Parse](scripts/reducto-parse.mjs) for structured blocks and tables. Citations come from cached blocks, without a second parse. |
| Edit live documents | `tools.office.create()`, `exec()`, `export()` | The [Office extension](packages/src/integrations/office.ts) calls the Reducto Office MCP server configured in [mcp.json](profile/mcp.json). |
| Inspect and edit context | `tools.context.stats()`, `load()`, `save()` | The [meter](packages/src/core/context-stats.ts) reads Pi’s session history. [Working context](packages/src/core/working-context.ts) applies edits to a working copy after a successful turn. |
| Delegate work | `tools.subagents.spawn()`, `list()`, `send()`, `stop()` | The [Rex extension](packages/src/agents/rex-agents.ts) launches Pi processes and exchanges messages over local sockets. [Reply storage](packages/src/agents/subagent-artifacts.ts) handles long answers. |
| Ask a question | `tools.ask_user()` | The [question tool](packages/pi-ask-user/index.ts) collects answers through an [inline picker](packages/pi-ask-user/minimal.ts) or Pi dialogs. |

### Why search has a provider interface and documents don’t

Reducto Parse and Reducto Office do different jobs. Parse extracts content from PDFs. Office creates and edits live files. Each tool targets its own service, so there’s no shared document provider to select.

Web search can use a different engine without changing the tool. The [standalone entry point](packages/pi-web/standalone.ts) chooses the provider with `registerWeb(pi, devinSearch)`. To try another search engine, implement [`SearchProvider`](packages/pi-web/types.ts) and pass it to [`registerWeb`](packages/pi-web/index.ts).

Devin also provides model access. [Devin sign-in and inference](packages/pi-better-devin-auth/extensions/index.ts) supply the credential used by search, but the search implementation lives with the web tools. Changing search doesn't require changing the model provider.

## Human interface and session controls

| To change… | Start here |
| --- | --- |
| Tool output, grouped calls and diffs | [Renderer](packages/src/ui/compact-ui.ts), [grouping and diff formatting](packages/src/ui/polish.ts), [write previews](packages/src/ui/write-preview.ts) |
| Status line and colors | [Footer](packages/src/ui/footer.ts) and [theme](profile/themes/clean-dark.json) |
| Subagent status and controls | [Agent strip](packages/src/agents/agent-strip.ts) displays activity. [Rex](packages/src/agents/rex-agents.ts) handles `/agent` and `/agents`. |
| Priority requests and session defaults | [`/fast`](packages/src/core/fast.ts), [shell timeout and clipboard behavior](packages/src/core/session-basics.ts), [profile defaults](profile/defaults.json) |
| Model providers and login | [Devin](packages/pi-better-devin-auth/extensions/index.ts) and [Morph](packages/pi-morph/extensions/morph.ts) |

See [setup](docs/setup.md#repository-layout) for installation and profile files, or [runtime behavior](docs/runtime.md) for delegation and context editing.
