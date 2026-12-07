---
name: Static-preview route checks
description: Browser-test constraints when the frontend preview does not include its API service.
---

When checking page mounting in a static production preview without the API service, use the app's embedded-data mode before visiting routes that issue API queries.

**Why:** The static preview serves the app shell for unknown API paths, which can create invalid data and trigger errors unrelated to direct route loading. A newly opened `about:blank` browser page cannot seed the app's origin-scoped local storage before that origin has loaded.

**How to apply:** Route-mount checks in a frontend-only preview need embedded-data mode enabled at the app's own origin. API-dependent pages are not a reliable bootstrap when that preference has not yet been set.

For online puzzle identity checks, require a response-only marker as well as the expected address and range.

**Why:** The embedded fallback can display the correct identity before the API responds, so identity assertions alone do not prove the online response was consumed.

**How to apply:** Intercept API calls in the browser and include a unique event for each direct load or refresh. Wait for that event and all identity fields together; also stub the shell's health request.
