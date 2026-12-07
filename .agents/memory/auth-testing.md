---
name: Authentication test fixtures
description: Why denied-access tests must be paired with real SDK-verified positive session tests
---
Keep positive, cryptographically verified owner requests alongside every denied-access regression, including the browser's cookie transport.

**Why:** Clerk's session-token format evolved to require a token-category header, and development cookie sessions also require browser/client markers. Plain signed JWT fixtures were rejected before authorization ran, making negative-only tests pass for the wrong reason.

**How to apply:** When an auth SDK changes, maintain fixtures against its current session format rather than bypassing verification. Prove a valid session reaches a protected handler before trusting its rejection cases.
