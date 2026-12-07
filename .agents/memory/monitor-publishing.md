---
name: Monitor publishing
description: Why the full workbench uses an always-running server rather than a static or scale-to-zero release
---

Publish the full workbench with an always-running process when scheduled monitoring is expected to continue without visitors.

**Why:** A frontend-only release cannot provide live monitoring, and a scale-to-zero server cannot reliably run the in-process scan schedule while idle.

**How to apply:** Do not switch to static hosting or autoscaling without first moving the monitor schedule to an independent reliable worker.
