---
name: Original repository feature preservation
description: Avoid using an outdated imported checkout to certify that all app features are present
---

Compare preservation work with the current original `puzzle-sweep-workbench` repository, not just the first imported workspace commit or the separate `puzzle-sweep-workbench-verified` export.

**Why:** The initial workspace import was older than the original repository. Comparing only against that import incorrectly certified preservation while conversion, encryption, practice, notifications and dark-theme features were absent.

**How to apply:** Inspect the live original repository's branch and tree before saying features are intact. Reconcile product changes with local routing/security fixes instead of replacing either wholesale. Hidden navigation and offline sections are possible visibility problems, not proof that missing-feature complaints are resolved.
