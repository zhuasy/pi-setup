#!/bin/sh
# Keep execution below the function definitions so a partial download can't start setup.
set -eu

fail() { echo "pi-unopinionated: $*" >&2; exit 1; }

install_pi() {
  tmp=$(mktemp -d "${TMPDIR:-/tmp}/pi-unopinionated.XXXXXXXX")
  trap 'rm -rf "$tmp"' EXIT
  curl -fsSL https://pi.dev/install.sh -o "$tmp/pi.sh"
  # Keep Pi's interactive install prompts, but don't launch Pi before setup.
  bash -o pipefail -c 'sh "$1" | cat' sh "$tmp/pi.sh"
}

main() {
  for arg do
    case "$arg" in
      --minimal|--skip-browser|--skip-rex) ;;
      -h|--help) echo 'Usage: sh bootstrap.sh [--minimal] [--skip-browser] [--skip-rex]'; return ;;
      *) fail "Unknown option: $arg. Use --help for install options." ;;
    esac
  done
  for cmd in git curl bash; do
    command -v "$cmd" >/dev/null || fail "Install $cmd and retry."
  done
  export PI_CODING_AGENT_DIR="${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}"
  root="$PI_CODING_AGENT_DIR/git/github.com/zhuasy/pi-unopinionated"
  if [ -e "$root" ] || [ -L "$root" ]; then
    [ -d "$root/.git" ] && [ ! -L "$root" ] || fail "Not a Pi checkout: $root"
    origin=$(git -C "$root" config --get remote.origin.url || :)
    case "$origin" in
      https://github.com/zhuasy/pi-unopinionated|https://github.com/zhuasy/pi-unopinionated.git) ;;
      *) fail "Unexpected checkout at $root. Not updating it." ;;
    esac
    changes=$(git -C "$root" status --porcelain)
    [ -z "$changes" ] || fail "Local changes in $root. Save them before updating."
  fi
  source=git:github.com/zhuasy/pi-unopinionated
  for entry in extensions/compact-ui.ts extensions/pi-web.ts extensions/codex-web; do
    if [ -e "$PI_CODING_AGENT_DIR/$entry" ] || [ -L "$PI_CODING_AGENT_DIR/$entry" ]; then
      fail "Found $entry. Use ./install.sh in your existing checkout or choose a separate PI_CODING_AGENT_DIR."
    fi
  done

  # Pi's managed launcher can use its own Node even when the shell cannot.
  node_bin="${XDG_DATA_HOME:-$HOME/.local/share}/pi-node/current/bin"
  if ! command -v pi >/dev/null && [ ! -x "$PI_CODING_AGENT_DIR/bin/pi" ]; then
    install_pi
  fi
  if [ -x "$node_bin/node" ]; then PATH="$node_bin:$PATH"; fi
  if ! command -v pi >/dev/null; then
    PATH="$PI_CODING_AGENT_DIR/bin:$PATH"
    command -v pi >/dev/null || fail 'Pi not found. Check the installer output, restart your shell and retry.'
    echo "For future sessions, put $PI_CODING_AGENT_DIR/bin on PATH."
  fi
  command -v npm >/dev/null && node -e '
    const [major, minor] = process.versions.node.split(".").map(Number);
    process.exit(major > 22 || (major === 22 && minor >= 19) ? 0 : 1)
  ' ||
    fail 'Existing Pi needs Node.js 22.19+ and npm. Run the installer at https://pi.dev first.'

  # Pi writes settings during registration, before the profile installer can back them up.
  node --input-type=module - "$source" <<'JS'
import { constants, copyFileSync, lstatSync, mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
const dir = process.env.PI_CODING_AGENT_DIR;
const file = join(dir, 'settings.json');
const stat = lstatSync(file, { throwIfNoEntry: false });
if (stat) {
  if (!stat.isFile()) throw Error('Not replacing a symlink or special file: ' + file);
  const settings = JSON.parse(readFileSync(file, 'utf8'));
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) throw Error('Expected a settings object');
  const sources = (settings.packages ?? []).map(p => typeof p === 'string' ? p : p.source);
  const source = process.argv[2];
  for (const name of sources) {
    if (typeof name !== 'string') throw Error('Invalid package in ' + file);
    if (name.includes('github.com/zhuasy/pi-unopinionated@') || name.includes('github.com/zhuasy/pi-unopinionated.git@'))
      throw Error('Not replacing a pinned package: ' + name);
    if (name.endsWith('/packages') && lstatSync(join(resolve(dir, name), 'tools/context/history.ts'), { throwIfNoEntry: false }))
      throw Error('Update the local installation from its checkout instead: ' + name);
  }
  if (!sources.includes(source)) {
    mkdirSync(join(dir, 'backups'), { recursive: true });
    const backup = join(dir, 'backups', 'before-pi-install-' + Date.now() + '.json');
    copyFileSync(file, backup, constants.COPYFILE_EXCL);
    console.log('Settings backup:', backup);
  }
}
JS
  npm_config_ignore_scripts=true pi install "$source" --no-approve
  [ -f "$root/install.sh" ] || fail "Pi did not install the package at $root."
  bash "$root/install.sh" --managed "$@"
}

main "$@"
