---
name: Browser control targeting
description: Avoid testing a previous lazy page or confusing labelled panels with form fields
---
Wait for a destination-specific heading before operating controls shared by several pages. Prefer role-and-name locators for form fields when their names also label tab panels.

**Why:** Lazy navigation can briefly retain the previous page's matching transaction controls. Correctly labelled tab panels can also share a name with a textbox; a label-only locator may match both.

**How to apply:** Browser regressions should establish the destination page first, then target the intended native control role. Do not weaken valid panel labels to make tests unambiguous.
