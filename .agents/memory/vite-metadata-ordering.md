---
name: Vite metadata ordering
description: Why HTML metadata with base-prefixed public asset URLs must run after Vite's URL transforms.
---

Inject generated, already-base-prefixed public asset links in a post HTML transform.

**Why:** Vite's development HTML processing prefixes root-relative icon links with the configured base even when a pre-transform already included it. Root builds hide the error; nested paths produce a doubled prefix.

**How to apply:** When changing HTML metadata transforms, exercise actual Vite HTML processing at both root and nested bases, not just the metadata renderer in isolation.
