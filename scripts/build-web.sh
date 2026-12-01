#!/bin/sh
# Assemble the static web app. Usage: scripts/build-web.sh [output-dir]
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
out=${1:-"$root/_site"}
mkdir -p "$out"
cp "$root"/web/* "$out"/
cp "$root"/custom_components/phomemo_t02/frontend/panel.js "$out"/
