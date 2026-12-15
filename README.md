<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/voxel-modern-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/voxel-modern-light.png">
  <img alt="pi-unopinionated — a voxel island with a terminal tucked into the hillside beside a waterfall" src="./docs/assets/voxel-modern-light.png" width="100%">
</picture>

<h2 align="center">A quieter terminal for busier agents.</h2>

<p align="center">
  A ready-to-use profile for the <a href="https://pi.dev/">Pi coding agent</a>.<br>
  Run agents in parallel with <a href="docs/runtime.md#rex-agents">Rex</a>. See what each is doing and steer one without stopping the others.
</p>

<p align="center">
  <a href="#install"><strong>Install</strong></a> ·
  <a href="#whats-included">What’s included</a> ·
  <a href="docs/setup.md">Setup guide</a> ·
  <a href="ARCHITECTURE.md">Architecture</a>
</p>

<a href="./docs/assets/pi-in-action.mp4?raw=1">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="./docs/assets/pi-in-action-still.png">
    <img src="./docs/assets/pi-in-action.webp" width="100%" alt="Illustrated Express 5 upgrade review: one agent reads the migration guide while another checks the routes. A follow-up about the homepage leads to a wildcard fix that also matches the root path.">
  </picture>
</a>

<p align="center">
  <em>An illustrated upgrade review in 16 seconds.</em> · <a href="./docs/assets/pi-in-action.mp4?raw=1">Download MP4 with sound</a>
</p>

## Install

**Full setup · macOS or Linux.** Install Pi if needed and apply the profile, including the system prompt, tools, and terminal UI.

```sh
curl -fsSL https://raw.githubusercontent.com/zhuasy/pi-unopinionated/main/bootstrap.sh | sh
```

Run `pi`, then `/login` if prompted. [Review the installer](bootstrap.sh) or [preview changes locally](docs/setup.md#local-checkout).

**Already have a Pi setup you like?** Install the extensions and theme instead, keeping your own prompt and defaults.

```sh
pi install git:github.com/zhuasy/pi-unopinionated
pi --tools +codemode
```

To keep the tools available across sessions, add `"+codemode"` to Pi’s [`defaultTools` settings](docs/setup.md#extensions-only).

## What's included

**Follow the work without scrolling through logs.** Pi can read files, run commands, and check the results in one codemode script. You see one activity line. Press **Ctrl+O** to inspect the script and its output.

**Give one agent a nudge.** With [Rex](docs/runtime.md#rex-agents), each agent gets a named tab and reports back to the main conversation. Type `/agents` to see who’s working, then send a follow-up like `/agents send a2 Check the homepage too.`

**Keep long sessions focused.** Pi can replace a screenful of test output with a short summary in its [working context](docs/runtime.md#working-context). The original transcript stays intact.

| What you want to do | What you need |
| --- | --- |
| [Inspect tool calls](docs/setup.md#codemode-activity-labels) and [track context usage](docs/runtime.md#working-context) | Included |
| [Read a public web page](docs/setup.md#web-reader) | Included · no search account needed |
| [Run parallel agents](docs/runtime.md#rex-agents) | Rex · agents share your working directory and permissions |
| [Search the web](docs/setup.md#what-stays-on-each-machine) | Devin login |
| [Cite a table in a public PDF](docs/setup.md#pdf-optional) | Reducto Parse key |
| [Edit a live document, spreadsheet, or slide deck](docs/setup.md#reducto-office-optional) | Reducto Office login |

---

<p align="center">
  An opinionated take on an unopinionated harness.<br>
  Built on <a href="https://pi.dev/">Pi</a> · Inspired by Microsoft’s <a href="https://microsoft.github.io/FreeHand/">FreeHand</a>
</p>
