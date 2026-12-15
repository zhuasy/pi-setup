#!/usr/bin/env bash
set -euo pipefail

usage() {
  cat <<'HELP'
Usage: ./install.sh [options]

Install or refresh Pi, local packages, the web reader and your profile.
By default, also set up Agent Browser and Pi session recovery in Rex.

  --dry-run       Preview changes without installing or writing configuration
  --minimal       Skip both optional integrations
  --skip-browser  Skip Agent Browser and Chrome
  --skip-rex      Leave the Rex configuration alone
  -h, --help      Show this help

Set PI_CODING_AGENT_DIR to choose a profile (default: ~/.pi/agent).
HELP
}

preview=false browser=true rex_resume=true managed=false
for arg in "$@"; do
  case "$arg" in
    -h|--help) usage; exit 0 ;;
    --managed) managed=true ;;
    --dry-run) preview=true ;;
    --minimal) browser=false; rex_resume=false ;;
    --skip-browser) browser=false ;;
    --skip-rex) rex_resume=false ;;
    *) printf 'Unknown option: %s\n' "$arg" >&2; usage >&2; exit 2 ;;
  esac
done

root=$(cd "$(dirname "$0")" && pwd)
phase=preflight
step() { phase=$1; printf '\n%s\n' "$phase"; }
fail() { printf '\n%s: %s\n' "$phase" "$1" >&2; exit 1; }
trap 'printf "\npi-unopinionated stopped at: %s. Fix the error above and rerun ./install.sh.\n" "$phase" >&2' ERR
if ! command -v node >/dev/null || ! command -v npm >/dev/null ||
   ! node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 22 || (major === 22 && minor >= 19) ? 0 : 1)'; then
  fail 'Install Node.js 22.19+ and npm first (macOS: brew install node).'
fi
export PI_CODING_AGENT_DIR="${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}"
export npm_config_update_notifier=false
prefix=$(npm prefix -g --logs-max=0)
original_path=$PATH
if ! $managed; then export PATH="$prefix/bin:$PATH"; fi
pi_version=1.10.0
browser_version=0.45.0
npm_flags=(--ignore-scripts --no-audit --no-fund --loglevel=error)

if $preview; then echo 'pi-unopinionated • preview only'; else echo 'pi-unopinionated'; fi
printf '  Profile   %s\n  Checkout  %s\n  Node      %s\n' "$PI_CODING_AGENT_DIR" "$root" "$(node --version)"
# Run the same conflict and settings checks before any npm installs.
profile_cmd=(node "$root/scripts/install-packages.mjs")
if $managed; then
  profile_cmd+=(--managed)
else
  web_plan=$(node "$root/packages/tools/web/install.mjs" --dry-run)
fi
profile_plan=$("${profile_cmd[@]}" --dry-run)

step '1/4  Pi CLI'
if command -v pi >/dev/null; then
  if $preview; then
    printf '  Would use Pi at %s\n' "$(command -v pi)"
  else
    version=$(pi --version)
    printf '  Keeping Pi %s (%s)\n' "$version" "$(command -v pi)"
  fi
elif $preview; then
  echo "  Would install Pi $pi_version under $prefix"
else
  npm install -g "${npm_flags[@]}" "@earendil-works/pi-coding-agent@$pi_version" ||
    fail "Cannot install Pi under $prefix. Check network access and use a writable npm prefix."
  pi --version
fi

step '2/4  Packages and web reader'
if $managed; then
  echo '  Installed by Pi.'
  if ! $preview; then mkdir -p "$HOME/Temp"; fi
elif $preview; then
  echo '  Would install locked dependencies in packages/ and packages/tools/web/.'
  if [[ -n $web_plan ]]; then echo "$web_plan"; fi
else
  mkdir -p "$HOME/Temp"
  npm ci --prefix "$root/packages" "${npm_flags[@]}"
  npm ci --prefix "$root/packages/tools/web" --legacy-peer-deps "${npm_flags[@]}"
  node "$root/packages/tools/web/install.mjs"
fi

step '3/4  Pi profile'
if $preview; then
  echo "$profile_plan"
else
  "${profile_cmd[@]}"
fi

install_browser() {
  local config="$HOME/.agent-browser/config.json" chrome='' version=''
  if $preview; then
    if command -v agent-browser >/dev/null; then
      printf '  Would check Agent Browser at %s\n' "$(command -v agent-browser)"
    else
      echo "  Would install Agent Browser $browser_version under $prefix"
    fi
  elif version=$(agent-browser --version 2>/dev/null) && [[ -n $version ]]; then
    echo "  Keeping Agent Browser: $version (tested with $browser_version)."
  else
    npm install -g "${npm_flags[@]}" "agent-browser@$browser_version" || return 1
  fi
  if [[ -e $config || -L $config || -n ${AGENT_BROWSER_EXECUTABLE_PATH:-} ]]; then
    echo '  Keeping existing browser configuration.'
    return 0
  fi
  if [[ -x '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' ]]; then
    chrome='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  elif [[ -x /usr/bin/google-chrome ]]; then
    chrome=/usr/bin/google-chrome
  fi
  if [[ -n $chrome ]]; then
    echo "  System Chrome: $chrome"
    if ! $preview; then
      mkdir -p "$HOME/.agent-browser" || return 1
      (set -C; printf '{"executablePath":"%s"}\n' "$chrome" > "$config") || return 1
    fi
  elif $preview; then
    echo '  Would run agent-browser install (may download Chrome for Testing).'
  else
    agent-browser install || return 1
  fi
}

step '4/4  Optional integrations'
warnings=0
if ! $browser; then
  echo '  Browser skipped.'
elif ! install_browser; then
  echo '  Agent Browser setup failed. Pi is usable without it.' >&2
  warnings=$((warnings+1))
fi
if ! $rex_resume; then
  echo '  Rex skipped.'
elif ! command -v rex >/dev/null; then
  echo '  Rex not installed; skipping session recovery.'
elif $preview; then
  echo "  Would check Rex and add a Pi resume rule only if needed: ${REX_CONFIG:-${XDG_CONFIG_HOME:-$HOME/.config}/rex/init.lua}"
elif ! bash "$root/scripts/install-rex.sh"; then
  echo '  Rex session recovery setup failed. Pi is usable without it.' >&2
  warnings=$((warnings+1))
fi

if $preview; then
  printf '\nPreview complete. No changes made. Run again without --dry-run to apply.\n'
  exit 0
fi
printf '\nPi is ready.\n'
if (( warnings )); then
  echo "  $warnings optional setup step(s) failed. Fix the warnings above and rerun to retry."
fi
if [[ $(PATH="$original_path" command -v pi || :) != "$(command -v pi)" ]]; then
  printf '  Add the npm bin directory to your shell: export PATH=%q:$PATH\n' "$prefix/bin"
fi
if [[ $PI_CODING_AGENT_DIR != "$HOME/.pi/agent" ]]; then
  printf '  Start: PI_CODING_AGENT_DIR=%q pi\n' "$PI_CODING_AGENT_DIR"
else
  echo '  Start: pi'
fi
echo '  In Pi: /login if needed, or /reload if Pi is already running.'
