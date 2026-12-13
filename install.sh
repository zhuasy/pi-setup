#!/usr/bin/env bash
set -euo pipefail

if ! command -v node >/dev/null || ! command -v npm >/dev/null || ! node -e 'const [major, minor] = process.versions.node.split(".").map(Number); process.exit(major > 22 || (major === 22 && minor >= 19) ? 0 : 1)'; then
  echo 'Install Node.js 22.19+ and npm first (macOS: brew install node).' >&2
  exit 1
fi
export PATH="$(npm prefix -g)/bin:$PATH"
if ! command -v pi >/dev/null; then
  npm install -g --ignore-scripts --no-audit --no-fund @earendil-works/pi-coding-agent@1.10.0
fi
printf 'Using Pi %s\n' "$(pi --version)"
mkdir -p "$HOME/Temp"

install_rex_resume() (
  if ! command -v rex >/dev/null; then
    echo 'Skipping Pi resume: Rex is not installed.'
    return
  fi
  config=${REX_CONFIG:-${XDG_CONFIG_HOME:-$HOME/.config}/rex/init.lua}
  if rex config check | grep -F 'pi (built in)' >/dev/null; then
    echo 'Rex already includes native Pi resume; no custom rule needed.'
    return
  fi
  marker='resume.trust.pi_plain'
  if [[ -L $config || ( -e $config && ! -f $config ) ]]; then
    echo "Skipping Rex: refusing to modify symlink or special file $config" >&2
    return
  fi
  if [[ -f $config ]] && grep -Fq "$marker" "$config"; then
    rex config check "$config"
    echo "Rex: existing $marker entry left unchanged."
    return
  fi

  mkdir -p "$HOME/Temp"
  tmp=$(mktemp -d "$HOME/Temp/pi-rex.XXXXXXXX")
  trap 'rm -rf -- "$tmp"' EXIT
  cat > "$tmp/rule.lua" <<'LUA'

-- pi-setup: only allow ordinary Pi sessions, not arbitrary paths or flags.
rex.set("resume.trust.pi_plain", {
  command = { "pi", "--session", rex.match.uuid },
})
LUA
  if ! rex config check "$tmp/rule.lua" >/dev/null 2>&1; then
    echo 'Skipping Pi resume: this Rex build rejected the UUID trust rule. Update Rex and rerun ./install.sh.' >&2
    return
  fi

  existed=false
  if [[ -f $config ]]; then
    existed=true
    cp "$config" "$tmp/init.lua"
  fi
  cat "$tmp/rule.lua" >> "$tmp/init.lua"
  rex config check "$tmp/init.lua"
  mkdir -p "$(dirname "$config")"
  if $existed; then
    backup=$(mktemp "$config.backup.XXXXXXXX")
    cp -p "$config" "$backup"
    echo "Rex backup: $backup"
  fi
  cat "$tmp/rule.lua" >> "$config"
  if ! rex config reload; then
    if $existed; then cp -p "$backup" "$config"; else rm -- "$config"; fi
    echo 'Rex reload failed; restored the original configuration.' >&2
    return 1
  fi
  echo "Enabled Pi session resume in $config"
)

root=$(cd "$(dirname "$0")" && pwd)
npm ci --prefix "$root/packages" --ignore-scripts --no-audit --no-fund
npm ci --prefix "$root/packages/pi-web" --ignore-scripts --legacy-peer-deps --no-audit --no-fund
node "$root/packages/pi-web/install.mjs"
npm install -g --ignore-scripts --no-audit --no-fund agent-browser@0.45.0
browser_config="$HOME/.agent-browser/config.json"
if [[ ! -e "$browser_config" && ! -L "$browser_config" && -z "${AGENT_BROWSER_EXECUTABLE_PATH:-}" ]]; then
  if [[ -x '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' ]]; then
    mkdir -p "$HOME/.agent-browser"
    printf '%s\n' '{"executablePath":"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}' > "$browser_config"
  elif [[ -x /usr/bin/google-chrome ]]; then
    mkdir -p "$HOME/.agent-browser"
    printf '%s\n' '{"executablePath":"/usr/bin/google-chrome"}' > "$browser_config"
  else
    agent-browser install
  fi
fi
node "$root/install-packages.mjs"
install_rex_resume
printf '%s\n' 'Pi setup complete. Run pi, then /login devin if needed. For Reducto Office: pi mcp login reducto_office.'
