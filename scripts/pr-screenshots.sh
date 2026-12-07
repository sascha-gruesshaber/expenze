#!/usr/bin/env bash
# Legt Screenshots für eine PR-Beschreibung auf dem Branch `pr-assets` ab und gibt das Markdown dafür aus.
# Der Branch hat keine gemeinsame Geschichte mit `main` und wird nie gemergt; so landen die Bilder nicht im Code.
#
#   scripts/pr-screenshots.sh <pr-nummer> <bild>…
#
# Nur Bilder mit Demodaten (`npm run demo`): Das Repo ist öffentlich.
set -euo pipefail

if [ $# -lt 2 ]; then
  echo "Aufruf: $0 <pr-nummer> <bild>…" >&2
  exit 1
fi
pr="$1"
shift
branch=pr-assets
repo=$(git remote get-url origin | sed -E 's#^(git@github\.com:|https://github\.com/)##; s#\.git$##')

# Eigener Index: Arbeitsverzeichnis und Staging-Bereich bleiben unberührt
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
export GIT_INDEX_FILE="$tmp/index"

parent=()
if git fetch -q origin "$branch" 2>/dev/null; then
  git read-tree FETCH_HEAD
  parent=(-p "$(git rev-parse FETCH_HEAD)")
else
  git read-tree --empty
fi

for file in "$@"; do
  blob=$(git hash-object -w "$file")
  git update-index --add --cacheinfo "100644,$blob,$pr/$(basename "$file")"
done

commit=$(git commit-tree "$(git write-tree)" "${parent[@]}" -m "Screenshots for #$pr")
git push -q origin "$commit:refs/heads/$branch"

for file in "$@"; do
  name=$(basename "$file")
  echo "![${name%.*}](https://github.com/$repo/blob/$branch/$pr/$name?raw=true)"
done
