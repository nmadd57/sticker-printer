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

# Browsers keep files for hours. Stamp each script reference with a hash of the
# whole site so a new page can never load old scripts from the cache.
hash=$(cat "$out"/*.js "$out"/*.html | sha256sum | cut -c1-10)
for file in "$out"/*.js "$out"/*.html; do
  sed -E -i "s#(\"\./[A-Za-z0-9_-]+\.js)\"#\1?v=$hash\"#g; s#(src=\"[A-Za-z0-9_-]+\.js)\"#\1?v=$hash\"#g" "$file"
done
