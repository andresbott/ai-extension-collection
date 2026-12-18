---
type: regex
pattern: '^#{1,6} '
flags: m
match: not_contains
weight: 1
---

The text uses no Markdown headings, which Slack does not render.
