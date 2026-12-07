---
name: Vite route size budgets
description: How Vite's manifest represents the initial JavaScript entry when calculating lazy-route downloads
---
Vite can list `index.html` as an import of a lazy route, and that manifest key points to the initial JavaScript entry. Do not include that entry (or its imports) in route-navigation totals when it is already measured by a separate initial-entry budget.

**Why:** Including it made every route total start with the full initial bundle and incorrectly fail the independently scoped route budget.

**How to apply:** When calculating route chunk totals from the Vite manifest, walk static chunk imports but skip the initial `isEntry` record unless it is itself the route being measured.
