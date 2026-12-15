<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/voxel-modern-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/voxel-modern-light.png">
  <img alt="pi-unopinionated — a voxel island with a terminal tucked into the hillside beside a waterfall" src="./docs/assets/voxel-modern-light.png" width="100%">
</picture>

<p align="center">
  <strong>An opinionated take on an unopinionated harness.</strong><br>
  Built on <a href="https://pi.dev/">Pi</a> · Inspired by Microsoft’s <a href="https://microsoft.github.io/FreeHand/">FreeHand</a>
</p>

## Install

**Full setup** · macOS or Linux with Git and curl

```sh
curl -fsSL https://raw.githubusercontent.com/zhuasy/pi-unopinionated/main/bootstrap.sh | sh
```

The [installer](bootstrap.sh) uses [Pi’s installer](https://pi.dev/install.sh) if Pi is missing. It can install Node.js for you. You get the extensions, codemode profile, theme, Agent Browser and session recovery if you use Rex. Start `pi` and type `/login`.

**Already use Pi?** Install just the extensions and theme without changing your prompt, model or tool settings.

```sh
pi install git:github.com/zhuasy/pi-unopinionated
```

Run `/reload` in Pi. Choose one install method per profile. [Minimal setup, existing checkouts and troubleshooting →](docs/setup.md#install-options)

## Why unopinionated?

**Autonomous.** Give frontier models the freedom to decide how to accomplish a task.

**Informed.** Equip them with the tools and information they need to understand the world and make good decisions.

**Transparent.** Give humans a clean interface to observe and intervene.

## What the agent can do

Ask the agent why a test started failing. It might read the diff, write a small program to reproduce the failure, or [ask another agent](docs/runtime.md) to check whether a dependency changed. The [system prompt](profile/SYSTEM.md) describes the tools available and leaves the approach to the agent.

With Pi’s codemode, the agent can combine tool calls in JavaScript. For example, it can run the test suite and return only the failures. It can also [edit its working copy of the conversation](docs/runtime.md#working-context) without changing the original transcript. That idea comes from Microsoft’s [FreeHand](https://arxiv.org/abs/2612.02442).

The agent can [read public web pages](packages/tools/web/open.ts) without an account. Sign in with `/login devin` to add [web search](packages/tools/web/search.ts). With the optional Reducto tools, it can [cite passages from public PDFs](docs/setup.md#pdf-optional) and [create and edit Office files](docs/setup.md#reducto-office-optional).

[Browse the source by tool name](packages/tools/) · [What implements what](ARCHITECTURE.md)

## What you can see and control

![Illustrative Pi session showing three grouped reads, an inline code change, a test run, and the compact footer](docs/assets/terminal.png)

Three reads take one line. The diff stays visible. Press **Ctrl+O** to see the individual calls and their output. The footer shows your directory, model, reasoning effort and context use.

When the agent needs your input, you can answer directly in the terminal. If it delegates work, you can see which agents are active, open their panes, send instructions or stop them.

| In Pi | What happens |
| :--- | :--- |
| **Ctrl+L** or `/model` | Pick a model. Use `/scoped-models` to choose which ones **Ctrl+P** cycles through. |
| `/fast` | Toggle priority on OpenAI Codex GPT-6.3 Astra. It uses more quota, keeps reasoning effort unchanged and remembers your choice. |
| `/agent --split Review the staged diff` | Open a [Rex](docs/runtime.md) pane for an independent review. Use `/agents` to check in. |
| `/new` · `/resume` | Start fresh or return to an earlier conversation. |
| `/devin-status` | Check Devin quota on demand. |

## Update

```bash
pi update git:github.com/zhuasy/pi-unopinionated
```

Run `/reload` in Pi. If you installed from a local checkout, [update it with Git](docs/setup.md#local-checkout) instead.

[Setup reference](docs/setup.md) · [Agents and context](docs/runtime.md) · [Theme](profile/themes/clean-dark.json) · [Credits](docs/setup.md#local-source)
