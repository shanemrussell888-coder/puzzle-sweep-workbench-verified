import { pgTable, integer, text, boolean, timestamp, serial, index, primaryKey, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

/** Only fixed action names, verified actor IDs and numeric resource IDs; never request payloads. */
export const monitorAuditTable = pgTable("monitor_owner_actions", {
  id: serial("id").primaryKey(),
  actorId: text("actor_id").notNull(),
  action: text("action", { enum: ["scan_requested", "schedule_changed", "alert_acknowledged"] }).notNull(),
  outcome: text("outcome", { enum: ["pending", "accepted", "succeeded", "rejected", "failed"] }).notNull(),
  resourceId: integer("resource_id"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
}, (t) => [
  check("monitor_owner_actions_action_check", sql`${t.action} in ('scan_requested', 'schedule_changed', 'alert_acknowledged')`),
  check("monitor_owner_actions_outcome_check", sql`${t.outcome} in ('pending', 'accepted', 'succeeded', 'rejected', 'failed')`),
]);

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
    /**
     * External notification delivery state: skipped (not eligible), pending, sending, sent,
     * failed (retried a limited number of times) or duplicate (same event already delivered).
     */
    notifyStatus: text("notify_status").notNull().default("skipped"),
    notifyAttempts: integer("notify_attempts").notNull().default(0),
    notifyError: text("notify_error"),
    notifiedAt: timestamp("notified_at", { withTimezone: true }),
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
}, (t) => [index("scan_runs_started_idx").on(t.startedAt)]);

export const monitorSettingsTable = pgTable("monitor_settings", {
  id: integer("id").primaryKey(),
  enabled: boolean("enabled").notNull().default(true),
  intervalMinutes: integer("interval_minutes").notNull().default(30),
});

/**
 * Single-row global settings for sending alerts outside the app. Destinations live in
 * notification_channels (one row per channel type, several may be enabled at once).
 * The channel/target/telegram/email columns are legacy single-channel storage: a saved
 * destination there is moved into notification_channels on first read and then cleared.
 */
export const notificationSettingsTable = pgTable("notification_settings", {
  id: integer("id").primaryKey(),
  /** Durable completion marker for the startup-only, single-channel delivery backfill (v1). */
  legacyDeliveriesV1At: timestamp("legacy_deliveries_v1_at", { withTimezone: true }),
  /** Master switch for all channels. */
  enabled: boolean("enabled").notNull().default(false),
  /** Legacy (pre multi-channel). */
  channel: text("channel").notNull().default("ntfy"),
  /** Legacy (pre multi-channel). */
  target: text("target"),
  telegramChatId: text("telegram_chat_id"),
  emailTo: text("email_to"),
  emailFrom: text("email_from"),
  includeWarnings: boolean("include_warnings").notNull().default(false),
  lastTestAt: timestamp("last_test_at", { withTimezone: true }),
  lastTestOk: boolean("last_test_ok"),
  lastTestError: text("last_test_error"),
  lastDeliveryAt: timestamp("last_delivery_at", { withTimezone: true }),
  lastDeliveryError: text("last_delivery_error"),
});

/** One saved destination per channel type (ntfy | telegram | discord | slack | webhook | email | phone). */
export const notificationChannelsTable = pgTable("notification_channels", {
  channel: text("channel").primaryKey(),
  enabled: boolean("enabled").notNull().default(false),
  /** Webhook / topic URL, Telegram bot token, Resend API key (email) or Twilio auth token (phone). Never returned to the browser in full. */
  target: text("target"),
  telegramChatId: text("telegram_chat_id"),
  /** Email channel: recipient address and optional sender (defaults to Resend's test sender). */
  emailTo: text("email_to"),
  emailFrom: text("email_from"),
  /** Phone channel (Twilio): account SID, numbers in E.164 form, and "sms" or "call". The auth token is in target. */
  twilioAccountSid: text("twilio_account_sid"),
  phoneTo: text("phone_to"),
  phoneFrom: text("phone_from"),
  phoneMode: text("phone_mode"),
  lastTestAt: timestamp("last_test_at", { withTimezone: true }),
  lastTestOk: boolean("last_test_ok"),
  lastTestError: text("last_test_error"),
  lastDeliveryAt: timestamp("last_delivery_at", { withTimezone: true }),
  lastDeliveryError: text("last_delivery_error"),
});

/**
 * Per-event, per-channel delivery state (at most once per channel). Rows are created when the
 * event is raised, for the channels enabled at that moment. Status: pending, sending, sent,
 * failed (retried only after a definite refusal), duplicate or skipped.
 */
export const eventDeliveriesTable = pgTable(
  "event_deliveries",
  {
    eventId: integer("event_id")
      .notNull()
      .references(() => puzzleEventsTable.id, { onDelete: "cascade" }),
    channel: text("channel").notNull(),
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    error: text("error"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    /**
     * For a failed delivery: whether the alert may still have arrived (timeout, network error,
     * non-429 HTTP error, restart mid-send). False only when it definitely did not (refused
     * with 429/redirect, or never sent because settings or destination were invalid).
     */
    mayHaveArrived: boolean("may_have_arrived").notNull().default(true),
    /** After a rate-limit refusal (HTTP 429), the earliest time the next attempt is allowed. */
    retryAt: timestamp("retry_at", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.eventId, t.channel] }), index("event_deliveries_status_idx").on(t.status)],
);

export type PuzzleState = typeof puzzleStateTable.$inferSelect;
export type PuzzleEvent = typeof puzzleEventsTable.$inferSelect;
export type ScanRun = typeof scanRunsTable.$inferSelect;
export type NotificationSettingsRow = typeof notificationSettingsTable.$inferSelect;
export type NotificationChannelRow = typeof notificationChannelsTable.$inferSelect;
export type EventDelivery = typeof eventDeliveriesTable.$inferSelect;
