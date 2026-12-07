---
name: Workspace imports in Vite configuration
description: Why build-time configuration uses data-only workspace entry points instead of the crypto barrel.
---
Vite configuration imports of workspace packages can remain external and be loaded directly by Node. Native TypeScript support does not make extensionless runtime ESM imports resolve.

**Why:** Importing the crypto package barrel from the public-content build plugin failed during configuration loading, before Vite could bundle the application, because that barrel uses extensionless runtime imports.

**How to apply:** Build-time configuration should use data-only leaf exports with no extensionless runtime dependencies. Keep the public rendering generator independent of key-processing and signing modules; a successful application typecheck alone does not verify configuration loading.
