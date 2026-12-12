# Threat Model

## Project Overview

Puzzle Sweep Workbench is a monorepo (pnpm workspaces, Node.js 24, TypeScript, Express 5, PostgreSQL + Drizzle, React/Vite) built around the Bitcoin "1000 BTC" puzzle challenge. It verifies private keys, derives addresses, builds/signs sweep transactions **entirely client-side**, decodes raw transactions, and runs a scheduled on-chain **monitor** for 160 puzzle addresses with multi-channel external alerts.

Two deployed workflows: an Express API server (`artifacts/api-server`, `/api`) and a React/Vite web app (`artifacts/sweep-workbench`, `/`). Deployed as a public reserved-VM at `https://btcbuild2sweep.com`.

## Assets

- **User private keys** — Never transmitted to the server by design; all signing happens in the browser (`lib/btc-core`). The dominant asset; server compromise must not expose keys because the server never sees them.
- **Monitor owner account & Clerk session** — The single privileged role. `privateMetadata.role === "owner"` grants write access to monitor config and notification destinations/credentials.
- **Notification destination secrets** — Webhook URLs, Telegram bot tokens, Resend API keys, Twilio SIDs, phone numbers, emails stored in `notification_channels`. These are PII/credentials.
- **Monitor/audit data** — Scan runs, puzzle events, owner action history.
- **Application secrets** — `DATABASE_URL`, `CLERK_SECRET_KEY`, `CLERK_PUBLISHABLE_KEY`.

## Trust Boundaries

- **Browser → API** — All requests untrusted. Public read endpoints are anonymous; monitor writes require Clerk-authenticated owner + CSRF header.
- **API → PostgreSQL** — Drizzle parameterized queries only.
- **API → external chain sources** — mempool.space, Blockstream, Blockchain.com, BlockCypher (fixed hosts). Data cross-validated across ≥2 sources.
- **API → user-configured notification endpoints** — Outbound SSRF boundary; URLs are user-supplied (owner only).
- **Public / Owner boundary** — Owner role read server-side from Clerk `privateMetadata` on every action; never from client claims or `unsafeMetadata`.

## Scan Anchors

- Production entry points: `artifacts/api-server/src/app.ts`, `routes/{chain,puzzles,health}.ts`.
- Access control: `middlewares/monitor-owner.ts` (owner guard + CSRF), `router.use("/monitor", ...)` blanket write guard in `routes/puzzles.ts`.
- SSRF controls: `lib/notify.ts` (`resolvePublicHost`, `isPrivateAddress`, `createPinnedConnector`), `assertPublicHost`.
- Public-vs-owner data shaping: `lib/notification-visibility.ts`, `publicSettings`/`notificationStatus`.
- SSR/XSS: `lib/public-pages.ts`, `seo/metadata.mjs` (authored content only, output escaped, request path never reflected).
- Rate limiting: `middlewares/request-rate-limit.ts` (process-local, keyed on TCP peer).
- Dev-only / out of scope: `artifacts/mockup-sandbox`, `*.test.ts`, `lib/db/src/.../push` (dev-only schema push).

## Threat Categories

### Spoofing / Elevation of Privilege
Owner authorization is enforced server-side: `requireMonitorOwner` reads live Clerk `privateMetadata.role` on each write (immediate revocation), requires an `X-Monitor-Action: 1` non-simple header and rejects `Sec-Fetch-Site: cross-site` (CSRF). All `/monitor` non-GET methods are covered by a blanket `router.use`. Public reads expose status only; contact details/credentials require owner. No first-signup bootstrap. This surface is well-guarded.

### Information Disclosure
Private keys never reach the server. Public notification/alert responses are allowlist-shaped (`notificationStatus`) and exclude destinations, credentials and raw provider errors. Owner-only responses are `no-store`. SEO metadata is authored build-time content; the request path/query is never reflected into HTML.

### Tampering / SSRF
Outbound notification delivery resolves the host, rejects private/special-use IPv4+IPv6 ranges, pins the TCP socket to the checked IP while keeping the TLS SNI/identity, forbids credentials-in-URL and non-HTTPS, and does not follow redirects. Chain source hosts are a fixed allowlist; addresses/txids are validated before interpolation.

### Denial of Service
Expensive public endpoints have fixed-window rate limits. Note: the limiter keys on `req.socket.remoteAddress` and deliberately ignores forwarded headers, so behind the Replit edge proxy all external clients may collapse into one bucket, making limits effectively global rather than per-client (see findings). Server never holds private keys, so compromise impact is bounded.

### Cryptography
All cryptography is client-side in `lib/btc-core` using audited `@noble/*` and `@scure/*` libraries for the Bitcoin protocol (secp256k1, BIP38 scrypt+AES). Protocol-mandated algorithms are appropriate and out of scope for CNSA substitution. The server performs no application cryptography beyond TLS to fixed hosts.
