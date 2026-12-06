#!/usr/bin/env bash
set -euo pipefail

branch="${1:-npm-dist}"
root="$(cd "$(dirname "$0")/.." && pwd)"
source_sha="$(git -C "$root" rev-parse HEAD)"
staging="$(mktemp -d)"
worktree="$(mktemp -d)"

cleanup() {
  git -C "$root" worktree remove --force "$worktree" >/dev/null 2>&1 || true
  rm -rf "$staging"
}
trap cleanup EXIT

(cd "$root/js" && npm ci && npm run build)

cp -R "$root/js/dist" "$staging/dist"
cp "$root/js/README.md" "$staging/README.md"
node -e '
const fs = require("fs");
const manifest = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
delete manifest.scripts;
delete manifest.devDependencies;
delete manifest.repository.directory;
fs.writeFileSync(process.argv[2], JSON.stringify(manifest, null, 2) + "\n");
' "$root/js/package.json" "$staging/package.json"

rmdir "$worktree"
if git -C "$root" fetch --quiet origin "refs/heads/$branch" 2>/dev/null; then
  git -C "$root" worktree add --quiet --detach "$worktree" FETCH_HEAD
else
  git -C "$root" worktree add --quiet --detach "$worktree"
  git -C "$worktree" checkout --quiet --orphan "$branch-build-$$"
fi

git -C "$worktree" rm -r --quiet --cached --ignore-unmatch .
find "$worktree" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
cp -R "$staging/." "$worktree/"
git -C "$worktree" add --all --force

if git -C "$worktree" rev-parse --verify --quiet HEAD >/dev/null && git -C "$worktree" diff --cached --quiet; then
  echo "npm dist unchanged on $branch"
else
  git -C "$worktree" commit --quiet -m "build: npm dist from $source_sha"
  git -C "$worktree" push --quiet origin "HEAD:refs/heads/$branch"
fi

git -C "$worktree" branch --quiet -D "$branch-build-$$" >/dev/null 2>&1 || true
echo "$branch -> $(git -C "$worktree" rev-parse HEAD)"
