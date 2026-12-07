---
name: Offline readiness
description: Security rationale for explicit, document-scoped tool preparation rather than claiming offline readiness from preferences or disk cache
---

Keep application offline preference, downloaded tool availability, and physical network isolation as separate claims. Do not infer readiness from browser disk caching.

**Why:** Lazy loading removed the original guarantee that unvisited tools were available after disconnecting. Explicit same-document imports restore that workflow without increasing the initial bundle or introducing broad persistent caching of potentially sensitive data. Browser network status alone cannot prove an air gap.

**How to apply:** Keep preparation explicit and before key entry. If future work adds a service worker or offline restart support, narrowly cache versioned public application resources only, never keys, signed outputs, or API responses, and verify readiness against that exact cache rather than persisting a success flag.

Failed static dependencies can remain rejected in the browser's module map even when the importing route gets a fresh retry URL.

**Why:** A page reused by another page can be both a route entry and a shared dependency; retrying only route entries does not refresh every dependency identity.

**How to apply:** Keep readiness false after any failed import. Explain that a clean reload and preparation may be required; never infer success merely because the failed route's retry entry downloaded.

TanStack Query starts with its online manager set to true and does not initialize that value from `navigator.onLine`.

**Why:** A tab that starts disconnected can otherwise begin enabled public queries before an `offline` event has ever fired.

**How to apply:** Synchronize the query online manager from browser connectivity synchronously in the shared provider before its data-consuming children mount, and cover the no-request-until-reconnect behavior.
