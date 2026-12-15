#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

# Exercise a clean Pi profile, even inside a live Rex child.
mkdir -p "$HOME/Temp"
sandbox=$(mktemp -d "$HOME/Temp/pi-check-XXXXXX")
trap 'rm -rf "$sandbox"' EXIT
export HOME="$sandbox" PI_CODING_AGENT_DIR="$sandbox/agent" PI_MODULES="$PWD/node_modules"
unset PI_REX_AGENT_SOCKET PI_REX_CHILD PI_AGENT_PLACEMENT
mkdir -p "$HOME/Temp"

tsc -p tsconfig.json
tsc -p packages/tools/web
node --test tests/*.test.* packages/pi-morph/tests/*.test.ts packages/tools/web/tests/*.test.mjs
npm --prefix packages/pi-better-devin-auth run check
