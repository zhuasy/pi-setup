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

```bash
gh repo clone zhuasy/pi-setup ~/pi-unopinionated && ~/pi-unopinionated/install.sh
```

**macOS or Linux** · Node.js 22.19+ with npm · Git · [GitHub CLI](https://cli.github.com/) signed in with access to this private repo.

Start `pi`, then type `/login` and choose your provider. New profiles default to Devin. Already in Pi? Use `/reload`.

<details>
<summary>Prefer a minimal install or a preview?</summary>

Append `--minimal` to the install command to skip Agent Browser, Chrome and Rex setup. For a preview, append `--dry-run` instead. The clone still happens; the installer only reports its plan. Run `~/pi-unopinionated/install.sh` to apply it afterward.

On a Mac with Homebrew, install missing prerequisites with `brew install git gh node`, then sign in with `gh auth login`.

The installer keeps an existing Pi CLI or installs 1.10.0, links this checkout into your profile, and backs up changed settings. **Keep the checkout.** Credentials and session history stay local. [Install options and troubleshooting →](docs/setup.md#install-options)

</details>

## Why unopinionated?

**Autonomous.** Give frontier models the freedom to decide how to accomplish a task.

**Informed.** Equip them with the tools and information they need to understand the world and make good decisions.

**Transparent.** Give humans a clean interface to observe and intervene.

Take a failing test. The model might read the diff, write a small reproduction, or ask another agent to investigate in parallel. The [system prompt](profile/SYSTEM.md) explains what’s available. You can expand the tool calls, inspect the changes, and steer the investigation.

This approach draws on Microsoft’s [FreeHand](https://github.com/microsoft/FreeHand) and the paper [*Freehand: The Bitter Lesson Comes to Agent Harnesses*](https://arxiv.org/abs/2612.02442). Our version uses Pi’s JavaScript runtime for tool calls and gives the model a [reversible working copy](docs/runtime.md#working-context) of the conversation.

## A session at a glance

![Illustrative Pi session showing three grouped reads, an inline code change, a test run, and the compact footer](docs/assets/terminal.png)

Three reads take one line. The diff stays visible. Press **Ctrl+O** to see the individual calls and their output. The footer shows your directory, model, reasoning effort and context use.

| In Pi | What happens |
| :--- | :--- |
| **Ctrl+L** or `/model` | Pick a model. Use `/scoped-models` to choose which ones **Ctrl+P** cycles through. |
| `/fast` | Toggle priority on OpenAI Codex GPT-6.3 Astra. It uses more quota, keeps reasoning effort unchanged and remembers your choice. |
| `/agent --split Review the staged diff` | Open a [Rex](docs/runtime.md) pane for an independent review. Use `/agents` to check in. |
| `/new` · `/resume` | Start fresh or return to an earlier conversation. |
| `/devin-status` | Check Devin quota on demand. |

## Optional integrations

[Read public web pages](packages/pi-web/README.md) without an account. Use `/login devin` for search, [parse public PDFs with citations](docs/setup.md#pdf-optional), or [edit live Office files](docs/setup.md#reducto-office-optional) when you need them.

## Update

```bash
git -C ~/pi-unopinionated pull --ff-only && ~/pi-unopinionated/install.sh
```

Run `/reload` in Pi. Repeat any install flags you used the first time. If your checkout lives elsewhere, substitute its path.

[Setup reference](docs/setup.md) · [Agents and context](docs/runtime.md) · [Theme](profile/themes/clean-dark.json) · [Repo layout](docs/setup.md#repository-layout) · [Credits](docs/setup.md#local-source)
