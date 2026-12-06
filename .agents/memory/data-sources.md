---
name: Blockchain data source quirks
description: Rate limits and reliability of mempool.space, Blockstream, Blockchain.com, BlockCypher from this server
---
- mempool.space intermittently times out / 429s from the Replit egress IP; the monitor must tolerate a source being fully down.
  **Why:** the first scans stalled ~30 min because every address waited on mempool timeouts.
  **How to apply:** keep the per-scan circuit breaker; retry only on 429, never on timeouts.
- HTTP timeouts must cover reading the response body, not just headers — a stalled body hung scans forever.
- BlockCypher's free tier is tiny: single-address lookups and fees only, never the 160-address scan.
- Blockchain.com's /mempool/fees reports limits.min = 0; don't use it as an economy fee.
