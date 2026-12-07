# SEO Strategy

## In scope
- Public Puzzle Sweep Workbench pages: dashboard, key/address tools, transaction decoder and sweep builder, puzzle list and 160 puzzle details, practice lessons, security guide, legal pages, and anonymous monitor reads.
- Search discoverability, social sharing, AI crawler visibility, and source-detectable WCAG 2.2 A/AA accessibility.

## Out of scope
- Owner authentication/account pages and authenticated monitor management.
- Internal mockup sandbox, APIs as search landing pages, generated builds and dependencies.

## Target audience
- Bitcoin puzzle challenge participants and users learning to verify keys, inspect addresses and transactions, and build sweeps safely offline.

## Primary topics
- Bitcoin 1000 BTC puzzle, Bitcoin puzzle addresses, private key verification, Bitcoin sweep transaction, raw transaction decoder, address conversion, Bitcoin key security.

## Rendering and crawler assumptions
- Public site is a React/Vite/Wouter SPA served by Express; no SSR/SSG is configured.
- Public informational content should be discoverable without JavaScript, while private-key operations must remain entirely local in the client.
- Deployment origin is canonical; do not infer an unconfigured custom domain.
- AI search/citation is in scope; no intentional AI crawler blocking is documented.

## Dismissed categories
- None.
