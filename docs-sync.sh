#!/bin/sh
# README.md и CLAUDE.md живут только в приватном репо face-metrics-backup (ветка docs):
# в них воронка, выручка, планы и условия сделок, а этот репо публичный. Локально файлы есть
# (в .gitignore). После правки документов: ./docs-sync.sh
set -e
cd "$(dirname "$0")"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
git clone -q --depth 1 --branch docs https://github.com/realfactchecknews-eng/face-metrics-backup.git "$tmp" 2>/dev/null \
  || git init -q -b docs "$tmp"
cp README.md CLAUDE.md "$tmp/"
cd "$tmp"
git add README.md CLAUDE.md
if git diff --cached --quiet; then echo "docs: без изменений"; exit 0; fi
git commit -q -m "docs $(date +%Y-%m-%d\ %H:%M)"
git push -q https://github.com/realfactchecknews-eng/face-metrics-backup.git HEAD:docs
echo "docs: отправлено в face-metrics-backup (ветка docs)"
