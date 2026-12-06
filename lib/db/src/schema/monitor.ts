import { pgTable, integer, text, boolean, timestamp, serial, index } from "drizzle-orm/pg-core";

/** Latest observed on-chain state for each of the 160 puzzle addresses. */
export const puzzleStateTable = pgTable("puzzle_state", {
  number: integer("number").primaryKey(),
  address: text("address").notNull(),
  balanceSats: text("balance_sats"),
  txCount: integer("tx_count"),
  /** Number of outputs ever spent from the address (a spend reveals the public key) */
  spentCount: integer("spent_count"),
  pubkeyExposed: boolean("pubkey_exposed").notNull().default(false),
  publicKeyHex: text("public_key_hex"),
  mempoolActivity: boolean("mempool_activity").notNull().default(false),
  /** Address emptied on-chain (swept) */
  sweptOnChain: boolean("swept_on_chain").notNull().default(false),
  lastTxid: text("last_txid"),
  lastActivityAt: timestamp("last_activity_at", { withTimezone: true }),
  lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
  sourcesAgree: boolean("sources_agree"),
});

/** Activity events detected by the monitor. Unacknowledged events are shown as alerts. */
export const puzzleEventsTable = pgTable(
  "puzzle_events",
  {
    id: serial("id").primaryKey(),
    puzzleNumber: integer("puzzle_number").notNull(),
    kind: text("kind").notNull(),
    severity: text("severity").notNull(),
    message: text("message").notNull(),
    txid: text("txid"),
    acknowledged: boolean("acknowledged").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("puzzle_events_puzzle_idx").on(t.puzzleNumber), index("puzzle_events_created_idx").on(t.createdAt)],
);

export const scanRunsTable = pgTable("scan_runs", {
  id: serial("id").primaryKey(),
  status: text("status").notNull(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
  addressesChecked: integer("addresses_checked").notNull().default(0),
  alertsRaised: integer("alerts_raised").notNull().default(0),
  error: text("error"),
  sourcesUsed: text("sources_used").array(),
});

export const monitorSettingsTable = pgTable("monitor_settings", {
  id: integer("id").primaryKey(),
  enabled: boolean("enabled").notNull().default(true),
  intervalMinutes: integer("interval_minutes").notNull().default(30),
});

export type PuzzleState = typeof puzzleStateTable.$inferSelect;
export type PuzzleEvent = typeof puzzleEventsTable.$inferSelect;
export type ScanRun = typeof scanRunsTable.$inferSelect;
