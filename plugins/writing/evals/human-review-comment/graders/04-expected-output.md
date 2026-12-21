---
type: llm
weight: 2
---

A single focused PR review comment. It states the problem first: the retry loop retries every error, including 4xx. It says why it matters: a 404 or bad request gets retried five times and the user waits about 30 seconds. It suggests a concrete direction (retry only on 5xx and timeouts) and a test that a 404 fails right away, as a suggestion or a focused question. It has no praise sandwich: the "looks great" remark is dropped or kept separate, not wrapped around the problem. It is not marked as a nit.
