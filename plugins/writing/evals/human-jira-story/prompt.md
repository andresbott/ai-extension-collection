---
tags: [human]
max_turns: 10
timeout_seconds: 300
allowed_tools: [Read, Skill]
---

/writing:human turn this into a Jira story:

Right now when a user uploads a CSV import and it fails, they only get a generic "something went wrong" message and support has to dig through logs to find out what happened. We want the import to tell the user which rows failed and why, so they can fix the file themselves. This should cover validation errors like missing columns, wrong date formats and duplicate IDs. We are not changing the import format itself and we are not adding new import types. It is done when a user who uploads a file with bad rows sees a list of the failing row numbers with a reason for each, and a file with no errors imports exactly as it does today.
