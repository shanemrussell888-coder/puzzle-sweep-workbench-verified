# Puzzle Sweep Workbench

A tool for the Bitcoin "1000 BTC" puzzle challenge: it verifies a private key in any format, derives every address, builds and signs a sweep transaction locally with strict integrity checks, explains the raw transaction field by field, and monitors all 160 puzzle addresses for activity.

## Run & Operate

- Workflows: `artifacts/api-server: API Server` (Express, `/api`), `artifacts/sweep-workbench: web` (React/Vite, `/`)
- `pnpm run typecheck` — full typecheck across all packages
- `PORT=5000 BASE_PATH=/ pnpm run validate` — public metadata, monitor authorization and page recovery regressions followed by build/type checks
- `pnpm --filter @workspace/api-server run test:public-metadata` — authored snippets and public brand assets for root/nested production routes
- `pnpm --filter @workspace/sweep-workbench run test:public-metadata` — Vite initial HTML metadata for direct root/nested routes
- Browser end-to-end tests remain standalone; standard validation runs the controlled page recovery regression.
- `PORT=5000 BASE_PATH=/ pnpm --filter @workspace/sweep-workbench run test:offline-tools` — production-browser preparation, physical-disconnect signing with throwaway vectors, and fail-closed download recovery.
- `pnpm --filter @workspace/btc-core test` — crypto self-test (puzzle dataset, test vectors, build + independent verify for every address type)
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL`
- Preview routes `/api` through Vite to the API on port 8080; start both configured workflows.
- Production runs the API server in `NODE_ENV=production`, which serves the built web app and `/api` on port 5000. Publishing is configured for an always-running VM so scheduled monitoring continues without visitors.
- Public pages are statically generated from the embedded dataset and guide copy during the web build into `dist/public-pages.json`. Production injects that public reading content before the browser enhances it with local tools; no key tool is rendered on the server.
- The verified HTTPS deployment origin is configured in `artifacts/sweep-workbench/seo/metadata.mjs`; update it and `public/robots.txt` together if the canonical domain changes. Production sitemap and robots use the generated origin, never request headers. Account/authentication pages are excluded and marked noindex.
- `pnpm --filter @workspace/api-server run test:public-pages` checks initial HTML for all public routes, discovery, canonical redirects and HTTP 404 behavior; standard validation includes it.

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9, Express 5, PostgreSQL + Drizzle, Zod, Orval
- Crypto: `@noble/curves`, `@noble/hashes`, `@noble/ciphers` (BIP38), `@scure/btc-signer`, `@scure/base`

## Where things live

- `lib/btc-core` — all Bitcoin logic (keys, addresses, puzzles dataset, UTXO checks, tx build/sign/verify, decoder, front-run model, legal constants, self-test). Shared by frontend and server.
- `lib/btc-core/src/legal.ts` — single source for owner name / copyright notice / terms version.
- `lib/api-spec/openapi.yaml` — API contract. `lib/db/src/schema/monitor.ts` — monitor tables.
- `artifacts/api-server/src/lib/sources.ts` — mempool.space, Blockstream, Blockchain.com, BlockCypher clients; `lib/monitor.ts` — scan scheduler.
- `artifacts/sweep-workbench/src/content/legal.ts` — Terms, security guide, first-run summary. `LICENSE.md` at repo root.

## Architecture decisions

- Public search/social metadata is authored centrally and emitted in initial HTML by Vite and the production server, then kept in sync on client navigation. Use only public route content, never tool input or query strings.
- That same metadata pipeline emits public JSON-LD with shared WebSite/WebApplication IDs and a route-specific WebPage; private and unknown routes omit it. `public/llms.txt` links only to canonical public resources and separates embedded facts from live chain state. Keep its URLs aligned with the verified origin if it changes.
- Social URLs intentionally use the verified primary production origin, not request headers: previews and untrusted Host values must not become sharing URLs. Update the origin when the primary published domain changes.
- The sharing PNG is a deterministic public brand graphic, not a screenshot of key tools. Regenerate with `node artifacts/sweep-workbench/scripts/generate-social-card.mjs` (optional `CHROMIUM_PATH`).

- Private keys never reach the server; all signing is client-side in btc-core. The server sees only public data and signed hex.
- Signing uses @scure/btc-signer; verification re-parses the tx and recomputes sighashes with separate code (decode.ts, sighash.ts). Uncompressed P2PKH is signed manually because btc-signer only signs with compressed keys.
- A coin (UTXO) is only offered online if ≥2 sources report it with the same value; raw tx hex must hash to its TXID.
- Offline mode disables all API calls and uses the embedded PUZZLES dataset.
- Before disconnecting, use **Download tools for this tab** in Online mode without a held key. Preparation loads route modules into that document only; reloads/new tabs require preparation again. Neither offline preference nor tool availability proves physical isolation.
- Broadcast defaults to private pool submission (copy hex → MARA Slipstream); public broadcast needs explicit risk acknowledgement.

## Product

- Key verifier (WIF, hex, decimal, binary, mini, BIP38, Base64) with puzzle matching and 5 address types.
- 7-step sweep builder with fee presets, anti-front-running fees, high-fee guard, color-coded byte breakdown.
- Puzzle list/detail, activity monitor with alerts (default every 30 min), raw-tx decoder, legal & security pages.
- Address converter, private/public Key Converter Tool (including BIP38 export), local data encryption/decryption in a worker, and a safe practice builder with lessons and sample keys.
- Dark theme by default, with light, device-matched and scheduled theme preferences.
- Multi-channel external alert settings (push, email, SMS/call, Telegram, Discord, Slack and webhooks); delivery remains off until configured and explicitly enabled.

## Gotchas

- Monitor writes require a Clerk-authenticated user with **private metadata** `role: "owner"`. Public reads remain anonymous; signup never grants ownership. Public visitors do not load the auth SDK; account visitors keep their session refreshed online without making offline key tools depend on it.
- After the intended owner signs up and verifies their email, a trusted operator runs `pnpm --filter @workspace/api-server monitor-owner grant <verified-email>` in the target environment. Use `revoke` to remove access. The command preserves unrelated metadata and refuses missing/unverified/ambiguous accounts. Development and production Clerk accounts are separate: repeat the explicit grant against the production instance from its trusted runtime; never copy development IDs or credentials. No default owner or first-signup bootstrap exists.
- Monitor authorization reads current private metadata on each write (revocation is immediate). Cookie-authenticated writes also require `X-Monitor-Action: 1` for CSRF protection; do not enable credentialed cross-origin API access.
- The same owner guard covers notification setting changes and test sends; scheduled delivery continues unattended and public read endpoints remain available.
- Public notification reads expose status only. Contact details, destination hints and provider errors require verified ownership; responses are not cached.
- Public alert history includes delivery status but never raw provider errors, which can echo contact details. Owners can inspect current channel diagnostics in notification settings.
- `pnpm --filter @workspace/api-server test:monitor-auth` checks monitor authorization and public reads.
- Authorized scan requests, schedule changes and alert acknowledgements are recorded in persistent owner action history. `GET /api/monitor/history?limit=50&before=<id>` is owner-only, newest first and `no-store` (limit 1–100). Each record contains the verified actor ID, fixed action/outcome, timestamps and optional numeric resource ID; no bodies, headers, cookies or raw errors. Denied authorization/CSRF requests never reach the audit writer. Invalid authorized requests are `rejected`, handler exceptions are `failed`, and scan requests are `accepted`, not completed. An audit intent must be saved before execution; `pending` indicates an unknown outcome after interruption or finalization failure. Check monitor state before retrying such an action.

- First monitor scan is a silent baseline; alerts only fire on later changes.
- Legal text and LICENSE.md are templates; owner should replace the copyright owner placeholder and get attorney review.
