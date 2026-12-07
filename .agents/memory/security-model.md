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

Custom analytics is intentionally limited to non-sensitive preferences, public browsing, onboarding, learning navigation and tool preparation, not key verification or signing outcomes.

**Why:** Even without raw keys, crypto workflow metadata can reveal when a visitor is handling funds. The analytics request did not authorize collecting that information.

**How to apply:** Preserve this boundary when expanding events. Offline and held-key custom-event suppression does not promise that the platform's separate automatic pageview tracker is disabled.
