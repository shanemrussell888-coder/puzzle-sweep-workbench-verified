# Puzzle Sweep Workbench

A tool for the Bitcoin "1000 BTC" puzzle challenge: it verifies a private key in any format, derives every address, builds and signs a sweep transaction locally with strict integrity checks, explains the raw transaction field by field, and monitors all 160 puzzle addresses for activity.

## Run & Operate

- Workflows: `artifacts/api-server: API Server` (Express, `/api`), `artifacts/sweep-workbench: web` (React/Vite, `/`)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm --filter @workspace/btc-core test` — crypto self-test (puzzle dataset, test vectors, build + independent verify for every address type)
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL`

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

- Private keys never reach the server; all signing is client-side in btc-core. The server sees only public data and signed hex.
- Signing uses @scure/btc-signer; verification re-parses the tx and recomputes sighashes with separate code (decode.ts, sighash.ts). Uncompressed P2PKH is signed manually because btc-signer only signs with compressed keys.
- A coin (UTXO) is only offered online if ≥2 sources report it with the same value; raw tx hex must hash to its TXID.
- Offline mode disables all API calls and uses the embedded PUZZLES dataset.
- Broadcast defaults to private pool submission (copy hex → MARA Slipstream); public broadcast needs explicit risk acknowledgement.

## Product

- Key verifier (WIF, hex, decimal, binary, mini, BIP38, Base64) with puzzle matching and 5 address types.
- 7-step sweep builder with fee presets, anti-front-running fees, high-fee guard, color-coded byte breakdown.
- Puzzle list/detail, activity monitor with alerts (default every 30 min), raw-tx decoder, legal & security pages.

## Gotchas

- First monitor scan is a silent baseline; alerts only fire on later changes.
- Legal text and LICENSE.md are templates; owner should replace the copyright owner placeholder and get attorney review.
