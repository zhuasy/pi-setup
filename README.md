<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/voxel-modern-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="./docs/assets/voxel-modern-light.png">
  <img alt="pi-unopinionated — a voxel island with a terminal tucked into the hillside beside a waterfall" src="./docs/assets/voxel-modern-light.png" width="100%">
</picture>

<p align="center">
  <strong>An opinionated take on an unopinionated harness.</strong><br>
  Built on <a href="https://pi.dev/">Pi</a> · Inspired by Microsoft’s <a href="https://microsoft.github.io/FreeHand/">FreeHand</a>
</p>

**Autonomous.** Let the model decide how to do the work.<br>
**Informed.** Give it the tools and information to make good decisions.<br>
**Transparent.** Make it easy to see what’s happening and step in.

## Install

**Full setup** · macOS or Linux

```sh
curl -fsSL https://raw.githubusercontent.com/zhuasy/pi-unopinionated/main/bootstrap.sh | sh
```

**Already using Pi?** Install just the extensions and theme.

```sh
pi install git:github.com/zhuasy/pi-unopinionated
pi --tools +codemode
```

To keep the tools available, add `"+codemode"` to Pi’s `defaultTools` [settings](docs/setup.md#extensions-only).

[Setup](docs/setup.md) · [Agents and context](docs/runtime.md) · [Architecture](ARCHITECTURE.md)
