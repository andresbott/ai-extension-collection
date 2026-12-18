---
tags: [human]
max_turns: 10
timeout_seconds: 300
allowed_tools: [Read, Skill]
---

/writing:human status update for the team channel:

So this week I managed to finish the migration of the user settings to the new database and everything has been verified in staging. The search reindexing is still not done because we are waiting for the infrastructure team to give us a bigger instance, without that it just runs out of memory. Next week I am planning to start working on the export feature, but before I do that I would really need someone from the product side to confirm the list of fields that should be included in the export.
