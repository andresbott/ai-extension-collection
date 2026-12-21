---
type: regex
pattern: '^\s*(`{3,})[^\n]*\n(?:(?!\1)[^\n]*\n)*\1\s*$'
match: contains
weight: 1
---

The whole reply is one fenced code block, with no text before or after it.
