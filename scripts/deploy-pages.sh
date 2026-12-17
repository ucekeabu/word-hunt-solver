#!/usr/bin/env bash
# Build for GitHub Pages and publish dist/ to the gh-pages branch.
# Usage: npm run deploy
set -euo pipefail

repo_name="word-hunt-solver"
remote_url="$(git remote get-url origin)"

npm test
BASE_PATH="/${repo_name}/" npm run build
touch dist/.nojekyll

tmp="$(mktemp -d)"
cp -R dist/. "$tmp"
cd "$tmp"
git init -q -b gh-pages
git add -A
git -c user.name="$(git -C "$OLDPWD" config user.name)" \
    -c user.email="$(git -C "$OLDPWD" config user.email)" \
    commit -q -m "Deploy $(git -C "$OLDPWD" rev-parse --short HEAD)"
git push -q --force "$remote_url" gh-pages
cd - >/dev/null
rm -rf "$tmp"
echo "Deployed: https://ucekeabu.github.io/${repo_name}/"
