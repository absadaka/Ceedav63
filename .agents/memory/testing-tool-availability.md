---
name: Testing tool availability
description: A documented browser-testing subagent kind can be absent from the active runtime
---

The testing skill documented a testing subagent kind, but the active runtime rejected it with "Unknown config kind: testing".

**Why:** Skill documentation and registered runtime capabilities can differ. This failure occurred before browser testing began and was not an application failure.

**How to apply:** If the runtime rejects the documented kind, do not repeatedly retry it or change the app to fix the tool. Use another available browser-verification method when the request requires real frontend execution; direct Slack posting is not a substitute for a website-visit notification test. Reassess availability in future sessions rather than assuming the limitation is permanent.