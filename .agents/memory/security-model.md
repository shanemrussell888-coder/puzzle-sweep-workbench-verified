---
name: Security model decisions
description: Non-negotiable rules for key handling, broadcast and data verification in the sweep workbench
---
- Private keys must never be sent to the server or persisted (no localStorage/URL/logs). Memory only, auto-wipe.
  **Why:** user asked for a trustworthy sweep tool; server compromise must not leak keys.
- Public broadcast is opt-in; default path is private pool submission (no invented Slipstream API — copy hex + link).
  **Why:** puzzle #66 was stolen in 2024 via mempool pubkey exposure; user was told high fee alone doesn't help.
- Online data must be cross-checked across ≥3 sources (user requirement).
**How to apply:** any new feature touching keys, broadcast or chain data must keep these invariants.
