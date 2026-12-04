#!/usr/bin/env bash
# Stop / UserPromptSubmit hook: runs style-check.py in the given mode, fed the
# hook payload on stdin. The check is advisory, so without python3, or when the
# checker fails, the hook does nothing and never gets in the way.
#
#   Usage: style-check.sh <stop|prompt>
set -uo pipefail

command -v python3 >/dev/null 2>&1 || exit 0
python3 -I "$(dirname "${BASH_SOURCE[0]}")/style-check.py" "$1" 2>/dev/null
exit 0
