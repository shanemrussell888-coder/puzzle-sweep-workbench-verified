---
name: Local Playwright browser
description: Running browser tests when the bundled Playwright Chromium is not installed in this workspace
---

Use `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH=/repl/tools/bin/chromium` when running the sweep-workbench Playwright suite if Playwright cannot find its bundled browser.

**Why:** This workspace has a usable Chromium at the Replit tools path, while the normal Playwright browser cache may be empty.

**How to apply:** Set the environment variable for the test command; do not install another browser unless this executable is missing or unusable.
