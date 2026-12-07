#!/usr/bin/env bash
# Builds rules/*.mdc from context/*.md. Copilot CLI ignores the context that
# SessionStart hooks return, but loads a plugin's rules/*.mdc files marked
# `alwaysApply: true` as standing instructions in every session. Each rule is
# its context file plus that frontmatter, so context/ stays the only source.
#
#   Usage: build-rules.sh           rewrite rules/ from context/
#          build-rules.sh --check   exit 1 if rules/ is out of date
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
context="$root/context"
rules="$root/rules"

case "${1:-}" in
  "") check=0 ;;
  --check) check=1 ;;
  *) echo "usage: build-rules.sh [--check]" >&2; exit 2 ;;
esac

render() {  # <context file>
  local title
  title="$(sed -n '1s/^# //p' "$1")"
  if [[ -z "$title" || "$title" == *'"'* ]]; then
    echo "build-rules: ${1##*/} must start with a '# Title' line without double quotes" >&2
    exit 1
  fi
  printf -- '---\n# Generated from context/%s by scripts/build-rules.sh. Do not edit.\ndescription: "%s"\nalwaysApply: true\n---\n\n' \
    "${1##*/}" "$title"
  cat "$1"
}

stale=0
mkdir -p "$rules"
for source in "$context"/*.md; do
  name="$(basename "$source" .md).mdc"
  expected="$(render "$source")"
  if (( check )); then
    if [[ ! -f "$rules/$name" || "$(<"$rules/$name")" != "$expected" ]]; then
      echo "build-rules: rules/$name is out of date" >&2
      stale=1
    fi
  else
    printf '%s\n' "$expected" >"$rules/$name"
  fi
done

for rule in "$rules"/*.mdc; do
  [[ -e "$rule" ]] || continue
  [[ -f "$context/$(basename "$rule" .mdc).md" ]] && continue
  if (( check )); then
    echo "build-rules: rules/${rule##*/} has no context/ source" >&2
    stale=1
  else
    rm "$rule"
  fi
done

if (( stale )); then
  echo "build-rules: run bash plugins/coding-guides/scripts/build-rules.sh" >&2
  exit 1
fi
