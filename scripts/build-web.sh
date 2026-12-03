#!/bin/sh
# Assemble the static web app. Usage: scripts/build-web.sh [output-dir]
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
out=${1:-"$root/_site"}
mkdir -p "$out"
sub="$root/background-remove"
if [ ! -f "$sub/segment.js" ]; then
  echo "The background-remove submodule is empty. Run: git submodule update --init" >&2
  exit 1
fi
cp "$root"/web/* "$out"/
cp "$sub"/*.js "$sub"/*.html "$out"/
cp "$root"/custom_components/phomemo_t02/frontend/*.js "$out"/
