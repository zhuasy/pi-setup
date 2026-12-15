<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/voxel-modern-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/voxel-modern-light.png">
  <img alt="pi-unopinionated — a voxel island with a terminal tucked into the hillside beside a waterfall" src="./docs/assets/voxel-modern-light.png" width="100%">
</picture>

<h2 align="center">Give the agent freedom. Keep yourself in control.</h2>

<p align="center">
  A ready-to-use profile for the <a href="https://pi.dev/">Pi coding agent</a>.<br>
  Let Pi manage its working context, run agents in parallel, and turn research into documents.<br>
  Follow the work one line at a time. Open the details whenever you want.
</p>

<p align="center">
  <a href="#install"><strong>Install</strong></a> ·
  <a href="#whats-included">Feature demos</a> ·
  <a href="docs/setup.md">Setup guide</a> ·
  <a href="docs/runtime.md">Agents and context</a> ·
  <a href="ARCHITECTURE.md">Architecture</a>
</p>

<a href="./docs/assets/pi-in-action.mp4?raw=1">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="./docs/assets/pi-in-action-still.png">
    <img src="./docs/assets/pi-in-action.webp" width="100%" alt="Pi summarizes test logs, reveals a script on demand, coordinates three agents, and turns a PDF table into a slide.">
  </picture>
</a>

<p align="center">
  <a href="./docs/assets/pi-in-action.mp4?raw=1"><strong>Download the 28-second trailer with sound</strong></a> · MP4
</p>

**Autonomous.** Let the model decide how to do the work.<br>
**Informed.** Give it the tools and information to make good decisions.<br>
**Transparent.** Make it easy to see what’s happening and step in.

## Install

**macOS or Linux** · One command installs Pi if needed and applies the full profile.

```sh
curl -fsSL https://raw.githubusercontent.com/zhuasy/pi-unopinionated/main/bootstrap.sh | sh
```

Run `pi`, then `/login` if needed. [Review the installer](bootstrap.sh) or [preview changes locally](docs/setup.md#local-checkout).

<details>
<summary><strong>Already using Pi?</strong> Keep your prompt and defaults.</summary>

Install just the extensions and theme **instead of** the full profile:

```sh
pi install git:github.com/zhuasy/pi-unopinionated
pi --tools +codemode
```

To keep the tools available across sessions, add `"+codemode"` to Pi’s [`defaultTools` settings](docs/setup.md#extensions-only).

</details>

## What's included

### Keep the failure, skip the wall of logs

Pi can replace a long test result in its [working context](docs/runtime.md#working-context) with the one failure that matters. The next turn gets the summary. The transcript keeps what Pi actually recorded, not everything a script processed.

For long investigations, [read-only history](docs/runtime.md#read-only-history-opt-in) can recover original messages after compaction. It’s **off by default**. [Why we kept it optional](evals/context/coding/README.md).

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./docs/assets/context-still.png">
  <img src="./docs/assets/context.webp" width="100%" alt="Illustration: the working copy keeps the failing cache test and its expected and actual values. The original test log stays intact.">
</picture>

### See one line per script

With [codemode](docs/setup.md#system-prompt-and-tools), Pi can read files, run commands, and filter the results in one script. You see a short activity label. Press **Ctrl+O** to inspect the script, individual calls, and output. Press it again to collapse them.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./docs/assets/codemode-still.png">
  <img src="./docs/assets/codemode.webp" width="100%" alt="Ctrl+O expands “Verify the cache fix” to show the script, npm test command, and all 42 tests passing.">
</picture>

### Steer one agent while the others work

Ask Pi to split a review across code, tests, and docs. Each agent gets a [named Rex tab](docs/runtime.md#rex-agents) and reports back to your main session. Type `/agents` to see who’s working, then try `/agents send Tests Check expiry at 60s too`.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./docs/assets/agents-still.png">
  <img src="./docs/assets/agents.webp" width="100%" alt="Three agents work in parallel. A follow-up goes to Tests while Review and Docs continue. The results return to the main session.">
</picture>

### Take a number from a PDF to a slide

Ask Pi to [cite a table](docs/setup.md#pdf-optional) in a public PDF, calculate the change in a spreadsheet, and put the result and its source on a [presentation slide](docs/setup.md#reducto-office-optional). You can open the live files and keep editing.

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="./docs/assets/documents-still.png">
  <img src="./docs/assets/documents.webp" width="100%" alt="Illustration: a report shows median latency falling from 180 ms to 90 ms. A spreadsheet calculates a 50% drop and a slide cites page 3.">
</picture>

<sub>These animations use sample data. Terminal scenes use Pi’s rendered activity rows, agent strip, and footer. Context and document workflows are illustrated.</sub>

## What you need

| Feature | Setup |
| --- | --- |
| Compact UI, working context, and [reading public web pages](docs/setup.md#web-reader) | Included with the package |
| [Parallel agents](docs/runtime.md#rex-agents) | Rex. Agents share your working directory and permissions. |
| [Web search](packages/tools/web/README.md) | [Devin login](packages/pi-better-devin-auth/README.md) |
| [Read PDF text locally](docs/setup.md#web-reader) | Poppler (`pdftotext`) |
| [PDF tables and citations](docs/setup.md#pdf-optional) | Reducto Parse key and Linux `systemd-creds` |
| [Live documents, spreadsheets, and slides](docs/setup.md#reducto-office-optional) | Reducto Office login |

---

<p align="center">
  An opinionated take on an unopinionated harness.<br>
  Built on <a href="https://pi.dev/">Pi</a> · Inspired by Microsoft’s <a href="https://microsoft.github.io/FreeHand/">FreeHand</a>
</p>
