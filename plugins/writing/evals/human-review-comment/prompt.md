---
tags: [human]
max_turns: 10
timeout_seconds: 300
allowed_tools: [Read, Skill]
---

/writing:human turn my notes into a PR review comment:

on the retry loop in fetchInvoices - it retries on every error, including 4xx. so a 404 or a bad request gets retried 5 times for nothing and the user waits ~30s before seeing the error. I think it should only retry on 5xx and timeouts. maybe also worth a test that a 404 fails right away. overall the PR looks great though, really nice cleanup!
