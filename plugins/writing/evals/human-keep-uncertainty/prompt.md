---
tags: [human]
max_turns: 10
timeout_seconds: 300
allowed_tools: [Read, Skill]
---

/writing:human short message to the network team:

We have been looking into the intermittent timeouts that our service sees when calling the payments API. Based on what we have seen so far, we think it might be related to the new firewall rule that was rolled out last week, because the timeouts started around the same time. However, we have not been able to confirm this yet, since we do not have access to the firewall logs. Would it be possible for the network team to check whether the rule could be dropping some of these connections? For reference, the timeouts happen on roughly two percent of calls and only from the eu-west cluster.
