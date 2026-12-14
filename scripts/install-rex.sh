#!/usr/bin/env bash
# A separate process keeps strict error handling and cleanup local to Rex.
set -euo pipefail
config=${REX_CONFIG:-${XDG_CONFIG_HOME:-$HOME/.config}/rex/init.lua}
if rex config check | grep -F 'pi (built in)' >/dev/null; then
  echo 'Rex already includes native Pi resume; no custom rule needed.'
  exit 0
fi
marker='resume.trust.pi_plain'
if [[ -L $config || ( -e $config && ! -f $config ) ]]; then
  echo "Skipping Rex: refusing to modify symlink or special file $config" >&2
  exit 0
fi
if [[ -f $config ]] && grep -Fq "$marker" "$config"; then
  rex config check "$config"
  echo "Rex: existing $marker entry left unchanged."
  exit 0
fi

mkdir -p "$HOME/Temp"
tmp=$(mktemp -d "$HOME/Temp/pi-rex.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
cat > "$tmp/rule.lua" <<'LUA'

-- pi-unopinionated: only allow ordinary Pi sessions, not arbitrary paths or flags.
rex.set("resume.trust.pi_plain", {
  command = { "pi", "--session", rex.match.uuid },
})
LUA
if ! rex config check "$tmp/rule.lua" >/dev/null 2>&1; then
  echo 'Skipping Pi resume: this Rex build rejected the UUID trust rule. Update Rex and rerun ./install.sh.' >&2
  exit 0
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
  exit 1
fi
echo "Enabled Pi session resume in $config"
