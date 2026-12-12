# Pi setup

## Rex session recovery

Run `./install.sh` to configure native Pi recovery for `pi --session <UUID>`.
This installer currently handles Rex only. It skips unsupported Rex builds, backs up existing regular configs before appending the rule, and restores the original if reload fails. Rerun after upgrading Rex. Sessions started with extra flags need separate trust rules.

## Interactive questions

Install the `ask_user` tool globally:

```sh
pi install npm:pi-ask-user@0.17.2
```

For the minimal inline single-choice UI with contextual pros and cons, run from this repo after a fresh install of 0.17.2:

```sh
pkg="$HOME/.pi/agent/npm/node_modules/pi-ask-user"
ln -s "$PWD/patches/ask-user/minimal.ts" "$pkg/minimal.ts"
patch -d "$pkg" -p1 < patches/ask-user/minimal.patch
```

Run `/reload`. Package reinstalls can overwrite these changes. Multi-select, batch and comment prompts retain the upstream UI.

This replaces the local `ask-questions.ts` extension. Use `ask_user` in agent instructions and autonomy checks.
