#!/bin/sh
# Build the web app and push it to the gh-pages branch.
set -eu
root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
"$root/scripts/build-web.sh" "$work"
touch "$work/.nojekyll"
remote=$(git -C "$root" remote get-url origin)
name=$(git -C "$root" config user.name)
email=$(git -C "$root" config user.email)
cd "$work"
git init -q -b gh-pages
git add -A
git -c user.name="$name" -c user.email="$email" commit -q -m "Publish web app"
# The branch holds only build output, so it is replaced each time.
git -c credential.helper='!gh auth git-credential' push -q --force "$remote" gh-pages
