# Performance Strategy

## Stack and hot paths
- Express 5 API with PostgreSQL/Drizzle; React/Vite client and browser-local Bitcoin cryptography.
- Dashboard polls monitor summary/alerts every 30 seconds and chain sources/fees every 60 seconds. Monitor page polls summary, alerts, and scan runs every 30 seconds.
- Transaction tracking polls status every 15 seconds; each status request also queries source heights.
- Fees and heights are common public snapshots across users. Address/UTXO freshness and independent validation must not be weakened by caching changes.
- Scheduled monitoring checks the fixed dataset of 160 puzzle addresses, default interval 30 minutes, with bounded upstream concurrency and a circuit breaker. Do not increase provider concurrency blindly.
- Notification delivery is optional, supports seven channels, and must preserve atomic claims, at-most-once/uncertain-delivery rules, and Retry-After handling. Isolate channels without parallel duplicate races within a channel.
- Browser signing supports up to 1,000 inputs and must retain independent signature verification; per-transaction aggregate sighash precomputation can avoid repeated hashing.

## Large / growing tables
- `puzzle_state` is bounded by 160 addresses; monitor/notification settings are singleton records and channel settings have at most seven supported rows. Reading these complete bounded datasets is not itself a pagination issue.
- `puzzle_events`, `event_deliveries`, and `scan_runs` accumulate history; no retention deletion was found. Actual row counts and deployed query plans/indexes are unknown.
- Default monitoring cadence can generate 48 scan runs per day. The declared scan-runs schema has no time-order index.
- Legacy event backfill currently runs during each dispatch, including before the notifications-enabled check. Status reconciliation issues serial per-event reads/updates.

## Observability and scan constraints
- Request logs intentionally omit URLs to prevent accidental secret leakage. Historical workflow GET durations include 12,001 and 12,002 ms, but these cannot be correlated to endpoints. Preserve that privacy boundary; any future timing instrumentation should use safe static route identifiers, never raw targets.
- Task 64: RefreshAllLogs returned no deployment logs. Current API build and web dependency scan fail on unresolved dependencies; no service changes or package installation were attempted.
- Findings are from read-only source/schema/log review. No live database execution, benchmarks, or project-controlled scripts were run; source-derived bounds are not measured timings.

## Dismissed categories
- (None yet; no seeded performance issue files were present for task 64.)
