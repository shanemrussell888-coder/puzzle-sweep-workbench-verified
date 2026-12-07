/*
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 *
 * Sends monitor alerts outside the app (phone push via ntfy, Telegram, Discord, Slack, a
 * generic JSON webhook, email through the user's own Resend account, or an SMS / phone call
 * through the user's own Twilio account). Several channels can
 * be enabled together; each event gets one delivery row per channel. Each delivery is claimed
 * atomically before sending so it can never be attempted twice concurrently, and a delivery
 * identical to one already made on the same channel (same puzzle, kind and txid) is marked as a
 * duplicate instead of being sent again. A failure on one channel never affects the others.
 */
import {
  db,
  eventDeliveriesTable,
  notificationChannelsTable,
  notificationSettingsTable,
  puzzleEventsTable,
  type EventDelivery,
  type NotificationChannelRow,
  type NotificationSettingsRow,
  type PuzzleEvent,
} from "@workspace/db";
import { and, asc, eq, inArray, isNotNull, isNull, lt, lte, ne, or, sql } from "drizzle-orm";
import { logger } from "./logger";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { connect as tlsConnect, type ConnectionOptions, type TLSSocket } from "node:tls";
import { Agent, type buildConnector } from "undici";
import { errMsg } from "./http";

export const CHANNELS = ["ntfy", "telegram", "discord", "slack", "webhook", "email", "phone"] as const;
export const PHONE_MODES = ["sms", "call"] as const;
export type PhoneMode = (typeof PHONE_MODES)[number];
const E164_RE = /^\+[1-9]\d{6,14}$/;
/** Resend's shared test sender; only delivers to the address the Resend account was created with. */
export const DEFAULT_EMAIL_FROM = "Puzzle Monitor <onboarding@resend.dev>";
const EMAIL_RE = /^[^\s@<>",;]+@[^\s@<>",;]+\.[A-Za-z]{2,}$/;
export type Channel = (typeof CHANNELS)[number];
const MAX_ATTEMPTS = 3;
/** Bound reconciliation reads/writes and each expiry/recovery transaction. */
const STATUS_BATCH_SIZE = 500;
type NotificationDb = Pick<typeof db, "select" | "execute">;
/** Pending alerts older than this are not sent (a stale "spend in progress" message is misleading). */
const MAX_AGE_MS = 6 * 3600_000;

export function isChannel(v: string): v is Channel {
  return (CHANNELS as readonly string[]).includes(v);
}
/** Wait before retrying a rate-limited alert when the receiver gives no Retry-After: 30s, then 60s. */
const RETRY_BACKOFF_MS = 30_000;
/** Bounds on a receiver-supplied Retry-After (a huge value just means the alert expires unsent). */
const MIN_RETRY_MS = 1_000;
const MAX_RETRY_MS = 3600_000;

export async function getNotificationRow(): Promise<NotificationSettingsRow> {
  const [row] = await db.select().from(notificationSettingsTable).where(eq(notificationSettingsTable.id, 1));
  if (row) return row.target ? migrateLegacy(row) : row;
  const [created] = await db.insert(notificationSettingsTable).values({ id: 1 }).onConflictDoNothing().returning();
  if (created) return created;
  const [again] = await db.select().from(notificationSettingsTable).where(eq(notificationSettingsTable.id, 1));
  return again!;
}

/** Move a destination saved by the old single-channel settings into notification_channels. */
async function migrateLegacy(row: NotificationSettingsRow): Promise<NotificationSettingsRow> {
  return db.transaction(async (tx) => {
    if (isChannel(row.channel))
      await tx
        .insert(notificationChannelsTable)
        .values({
          channel: row.channel,
          enabled: true,
          target: row.target,
          telegramChatId: row.telegramChatId,
          emailTo: row.emailTo,
          emailFrom: row.emailFrom,
          lastTestAt: row.lastTestAt,
          lastTestOk: row.lastTestOk,
          lastTestError: row.lastTestError,
          lastDeliveryAt: row.lastDeliveryAt,
          lastDeliveryError: row.lastDeliveryError,
        })
        .onConflictDoNothing();
    const [updated] = await tx
      .update(notificationSettingsTable)
      .set({ target: null, telegramChatId: null, emailTo: null, emailFrom: null, lastTestAt: null, lastTestOk: null, lastTestError: null, lastDeliveryError: null })
      .where(eq(notificationSettingsTable.id, 1))
      .returning();
    logger.info({ channel: row.channel }, "notify: migrated single-channel settings");
    return updated!;
  });
}

export async function getChannelRows(): Promise<Map<Channel, NotificationChannelRow>> {
  const rows = await db.select().from(notificationChannelsTable);
  const m = new Map<Channel, NotificationChannelRow>();
  for (const r of rows) if (isChannel(r.channel)) m.set(r.channel, r);
  return m;
}

/** Channels that would receive an alert right now. */
export function activeChannels(s: NotificationSettingsRow, channels: Map<Channel, NotificationChannelRow>): Channel[] {
  if (!s.enabled) return [];
  return CHANNELS.filter((c) => {
    const r = channels.get(c);
    return !!r && r.enabled && !!r.target;
  });
}

function mask(channel: string, target: string | null): string | null {
  if (!target) return null;
  if (channel === "telegram") return target.split(":")[0] + ":\u2026" + target.slice(-4);
  if (channel === "email") return "re_\u2026" + target.slice(-4);
  if (channel === "phone") return "\u2026" + target.slice(-4);
  try {
    const u = new URL(target);
    const last = u.pathname.split("/").filter(Boolean).pop() ?? "";
    return `${u.host}/\u2026${last.slice(-4)}`;
  } catch {
    return "\u2026" + target.slice(-4);
  }
}

export function publicChannel(c: Channel, r: NotificationChannelRow | undefined) {
  return {
    channel: c,
    enabled: !!r?.enabled,
    targetConfigured: !!r?.target,
    targetHint: r ? mask(c, r.target) : null,
    telegramChatId: r?.telegramChatId ?? null,
    emailTo: r?.emailTo ?? null,
    emailFrom: r?.emailFrom ?? null,
    twilioAccountSid: r?.twilioAccountSid ?? null,
    phoneTo: r?.phoneTo ?? null,
    phoneFrom: r?.phoneFrom ?? null,
    phoneMode: (r?.phoneMode as PhoneMode | null) ?? null,
    lastTestAt: r?.lastTestAt ?? null,
    lastTestOk: r?.lastTestOk ?? null,
    lastTestError: r?.lastTestError ?? null,
    lastDeliveryAt: r?.lastDeliveryAt ?? null,
    lastDeliveryError: r?.lastDeliveryError ?? null,
  };
}

export function publicSettings(s: NotificationSettingsRow, channels: Map<Channel, NotificationChannelRow>) {
  return {
    enabled: s.enabled,
    includeWarnings: s.includeWarnings,
    channels: CHANNELS.map((c) => publicChannel(c, channels.get(c))),
  };
}

/** Accepts "you@example.com" or "Name <you@example.com>". */
function isEmailAddress(v: string): boolean {
  const m = /^[^<>]*<([^<>]+)>$/.exec(v);
  return EMAIL_RE.test(m ? m[1]!.trim() : v);
}

export function validateEmail(to: string | null, from: string | null): string | null {
  if (!to || !EMAIL_RE.test(to)) return "Enter the email address that should receive alerts, e.g. you@example.com.";
  if (from && !isEmailAddress(from)) return "Sender must be an address on your verified Resend domain, e.g. alerts@yourdomain.com or Puzzle Monitor <alerts@yourdomain.com>.";
  return null;
}

export function validatePhone(accountSid: string | null, to: string | null, from: string | null, mode: string | null): string | null {
  if (!accountSid || !/^AC[0-9a-fA-F]{32}$/.test(accountSid)) return "Twilio Account SID should start with AC followed by 32 letters/digits (see console.twilio.com).";
  if (!to || !E164_RE.test(to)) return "Enter the phone number to alert in international form, e.g. +14155550123.";
  if (!from || !E164_RE.test(from)) return "Enter your Twilio phone number in international form, e.g. +14155550199.";
  if (to === from) return "The alert number and your Twilio number must be different.";
  if (!mode || !(PHONE_MODES as readonly string[]).includes(mode)) return "Choose text message or phone call.";
  return null;
}

/** Validate a target for a channel. Returns an error message or null. */
export function validateTarget(channel: Channel, target: string, chatId: string | null): string | null {
  if (channel === "email") {
    if (!/^re_[A-Za-z0-9_-]{10,}$/.test(target)) return "Resend API key should start with re_ (create one at resend.com/api-keys).";
    return null;
  }
  if (channel === "phone") {
    if (!/^[0-9a-fA-F]{32}$/.test(target)) return "Twilio Auth Token should be 32 letters/digits (see console.twilio.com).";
    return null;
  }
  if (channel === "telegram") {
    if (!/^\d{5,}:[A-Za-z0-9_-]{30,}$/.test(target)) return "Telegram bot token should look like 123456789:AA... (from @BotFather).";
    if (!chatId || !/^(-?\d{3,}|@[A-Za-z0-9_]{5,})$/.test(chatId)) return "Telegram chat ID must be a number (e.g. 123456789) or @channelname.";
    return null;
  }
  let u: URL;
  try {
    u = new URL(target);
  } catch {
    return "Enter a full https:// URL.";
  }
  if (u.protocol !== "https:") return "The URL must start with https://.";
  if (channel === "discord" && !/(^|\.)discord(app)?\.com$/.test(u.hostname)) return "Discord webhook URLs are on discord.com.";
  if (channel === "slack" && u.hostname !== "hooks.slack.com") return "Slack webhook URLs are on hooks.slack.com.";
  if (channel === "ntfy" && u.pathname.split("/").filter(Boolean).length !== 1) return "Use your topic URL, e.g. https://ntfy.sh/your-secret-topic-name.";
  return null;
}

export function severityEligible(s: NotificationSettingsRow, severity: string): boolean {
  return severity === "critical" || (s.includeWarnings && severity === "warning");
}

/**
 * Store newly raised events with one pending delivery per channel enabled right now. Events
 * raised while delivery is off (or not eligible) are stored as skipped and never replayed.
 */
export async function insertEvents(events: (typeof puzzleEventsTable.$inferInsert)[]): Promise<void> {
  if (!events.length) return;
  const s = await getNotificationRow();
  const active = activeChannels(s, await getChannelRows());
  await db.transaction(async (tx) => {
    const rows = await tx
      .insert(puzzleEventsTable)
      .values(events.map((e) => ({ ...e, notifyStatus: active.length && severityEligible(s, e.severity) ? "pending" : "skipped" })))
      .returning({ id: puzzleEventsTable.id, notifyStatus: puzzleEventsTable.notifyStatus });
    const deliveries = rows.filter((r) => r.notifyStatus === "pending").flatMap((r) => active.map((channel) => ({ eventId: r.id, channel, status: "pending" })));
    if (deliveries.length) await tx.insert(eventDeliveriesTable).values(deliveries);
  });
}

type Msg = { severity: string; title: string; body: string; link: string | null; event: Partial<PuzzleEvent> | null };

function xmlEscape(v: string): string {
  return v.replace(/[<>&"']/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[c]!);
}

/** TwiML for an alert call: the message is read twice so it is not missed when answering. */
export function callTwiml(m: Msg): string {
  const say = xmlEscape(`${m.title.replace(/#/g, "number ")}. ${m.body}`.slice(0, 1500));
  return `<Response><Say>${say}</Say><Pause length="1"/><Say>Repeating. ${say}</Say></Response>`;
}

function formatEvent(e: PuzzleEvent): Msg {
  const link = e.txid ? `https://mempool.space/tx/${e.txid}` : null;
  return {
    severity: e.severity,
    title: `${e.severity === "critical" ? "CRITICAL" : e.severity.toUpperCase()}: puzzle #${e.puzzleNumber} (${e.kind.replace(/_/g, " ")})`,
    body: e.message,
    link,
    event: { id: e.id, puzzleNumber: e.puzzleNumber, kind: e.kind, severity: e.severity, message: e.message, txid: e.txid, createdAt: e.createdAt },
  };
}

/** The alert definitely did not reach the receiver (nothing was sent, or it was explicitly refused). */
class NotSentError extends Error {}

/** A delivery the receiver positively refused (HTTP 429 or a redirect): definitely not delivered, safe to retry, after `retryAfterMs` if given. */
class RefusedError extends NotSentError {
  constructor(
    message: string,
    readonly retryAfterMs: number | null = null,
  ) {
    super(message);
  }
}

/** Parse a Retry-After header (delta-seconds or an HTTP date) into milliseconds from now. */
export function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  if (!value) return null;
  const v = value.trim();
  if (/^\d+(\.\d+)?$/.test(v)) return Math.round(Number(v) * 1000);
  const at = Date.parse(v);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

/** When the next attempt after a rate-limit refusal is allowed: Retry-After if given, else backoff. */
export function nextRetryDelayMs(retryAfterMs: number | null, attemptsSoFar: number): number {
  if (retryAfterMs != null) return Math.min(MAX_RETRY_MS, Math.max(MIN_RETRY_MS, retryAfterMs));
  return RETRY_BACKOFF_MS * 2 ** Math.max(0, attemptsSoFar - 1);
}

function isPrivateAddress(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized.startsWith("::ffff:")) return isPrivateAddress(normalized.slice(7));
  if (isIP(normalized) === 4) {
    const [a, b, c] = normalized.split(".").map(Number) as [number, number, number, number];
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && ((b === 0 && (c === 0 || c === 2)) || b === 168 || (b === 88 && c === 99))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  if (isIP(normalized) !== 6) return true;
  // IPv6 global-unicast addresses are in 2000::/3. Reject special-use,
  // documentation, unique-local, link-local, multicast and IPv4-compatible forms.
  if (!normalized.startsWith("2") && !normalized.startsWith("3")) return true;
  return normalized.startsWith("2001:db8:") || normalized.startsWith("2002:");
}

export type PinnedDestination = { hostname: string; address: string; family: 4 | 6; port: number };

/** Resolve once, reject unsafe answers, then pin the socket to a checked public IP. */
export async function resolvePublicHost(url: string, resolve: typeof lookup = lookup): Promise<PinnedDestination> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new NotSentError("Destination must be a valid HTTPS URL.");
  }
  if (parsed.protocol !== "https:" || parsed.username || parsed.password) throw new NotSentError("Destination must be a public HTTPS address.");
  const hostname = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".internal") || hostname.endsWith(".local")) {
    throw new NotSentError("Destination must be a public internet address.");
  }
  const addrs = isIP(hostname)
    ? [{ address: hostname, family: isIP(hostname) as 4 | 6 }]
    : await resolve(hostname, { all: true, verbatim: true }).catch(() => {
      throw new NotSentError("Could not resolve destination host.");
    });
  if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) throw new NotSentError("Destination must be a public internet address.");
  const selected = addrs[0]!;
  return { hostname, address: selected.address, family: selected.family as 4 | 6, port: Number(parsed.port || 443) };
}

/** Validate a notification URL without sending to it; delivery resolves and pins it again. */
export async function assertPublicHost(url: string): Promise<void> {
  await resolvePublicHost(url);
}

export function pinnedTlsOptions(destination: PinnedDestination): ConnectionOptions {
  return {
    host: destination.address,
    port: destination.port,
    servername: isIP(destination.hostname) ? undefined : destination.hostname,
    rejectUnauthorized: true,
    ALPNProtocols: ["http/1.1"],
  };
}

/** The URL host remains the TLS identity; only the TCP destination is pinned to the checked IP. */
export function createPinnedConnector(destination: PinnedDestination): buildConnector.connector {
  return (options, callback) => {
    const requestedHost = options.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    const port = Number(options.port || 443);
    if (options.protocol !== "https:" || requestedHost !== destination.hostname || port !== destination.port) {
      callback(new Error("Pinned notification destination did not match the request URL."), null);
      return;
    }
    let socket: TLSSocket;
    try {
      socket = tlsConnect(pinnedTlsOptions(destination));
    } catch (error) {
      callback(error instanceof Error ? error : new Error(String(error)), null);
      return;
    }
    socket.once("secureConnect", () => callback(null, socket));
    socket.once("error", (error) => callback(error, null));
  };
}

/**
 * POST with one deadline covering connect, headers and a bounded body read. Redirects are not
 * followed. Only an HTTP error status counts as a definite refusal; everything else (network
 * errors, timeouts, resets) is "maybe delivered" and must not be retried.
 */
async function post(url: string, init: RequestInit): Promise<void> {
  const destination = await resolvePublicHost(url);
  const agent = new Agent({ connections: 1, connectTimeout: 10_000, connect: createPinnedConnector(destination) });
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 15_000);
  try {
    let r: Response;
    try {
      const headers = { ...(init.headers as Record<string, string>), "User-Agent": "PuzzleSweepWorkbench/1.0" };
      r = await fetch(url, { ...init, redirect: "manual", signal: ctrl.signal, headers, dispatcher: agent } as RequestInit & { dispatcher: Agent });
    } catch (e) {
      throw new Error(ctrl.signal.aborted ? "Timed out after 15s (may have been delivered)" : `Network error (may have been delivered): ${errMsg(e)}`);
    }
    if (r.ok) {
      r.body?.cancel().catch(() => {});
      return;
    }
    let detail = "";
    try {
      const reader = r.body?.getReader();
      if (reader) {
        const chunk = await Promise.race([reader.read(), new Promise<null>((res) => setTimeout(() => res(null), 2000))]);
        if (chunk && chunk.value) detail = new TextDecoder().decode(chunk.value.slice(0, 200)).trim();
        reader.cancel().catch(() => {});
      }
    } catch {
      /* status alone is enough */
    }
    if (r.status >= 300 && r.status < 400) throw new RefusedError(`HTTP ${r.status}: redirects are not followed; use the final URL`);
    // Only a rate limit is a documented "not processed" response; any other error status may still have had an effect.
    const msg = `HTTP ${r.status}${detail ? `: ${detail}` : ""}`;
    throw r.status === 429 ? new RefusedError(msg, parseRetryAfter(r.headers.get("retry-after"))) : new Error(msg);
  } finally {
    clearTimeout(t);
    await agent.close().catch(() => {});
  }
}

async function send(s: NotificationChannelRow, m: Msg): Promise<void> {
  const target = s.target;
  if (!target) throw new NotSentError("No destination saved");
  const text = `${m.title}\n${m.body}${m.link ? `\n${m.link}` : ""}`;
  let url = target;
  let init: RequestInit;
  const json = (body: unknown): RequestInit => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  switch (s.channel as Channel) {
    case "ntfy":
      init = {
        method: "POST",
        headers: {
          Title: m.title,
          Priority: m.severity === "critical" ? "5" : m.severity === "warning" ? "4" : "3",
          Tags: m.severity === "critical" ? "rotating_light" : "warning",
          ...(m.link ? { Click: m.link } : {}),
        },
        body: m.body + (m.link ? `\n${m.link}` : ""),
      };
      break;
    case "telegram":
      url = `https://api.telegram.org/bot${target}/sendMessage`;
      init = json({ chat_id: s.telegramChatId, text, disable_web_page_preview: true });
      break;
    case "discord":
      init = json({ username: "Puzzle Monitor", content: text.slice(0, 1990) });
      break;
    case "slack":
      init = json({ text });
      break;
    case "email": {
      if (!s.emailTo) throw new NotSentError("No recipient email address saved");
      url = "https://api.resend.com/emails";
      // Resend drops a repeated request with the same key for 24h, so a retried 429 can never duplicate an alert.
      const idem = m.event?.id != null ? `puzzle-event-${m.event.id}` : `test-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      init = {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${target}`, "Idempotency-Key": idem },
        body: JSON.stringify({ from: s.emailFrom || DEFAULT_EMAIL_FROM, to: [s.emailTo], subject: m.title.slice(0, 200), text }),
      };
      break;
    }
    case "phone": {
      if (!s.twilioAccountSid || !s.phoneTo || !s.phoneFrom) throw new NotSentError("Phone numbers or Account SID not saved");
      const isCall = s.phoneMode === "call";
      // Twilio has no idempotency key; only its 429 "not processed" refusal is retried (see post).
      url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(s.twilioAccountSid)}/${isCall ? "Calls" : "Messages"}.json`;
      const form = new URLSearchParams({ To: s.phoneTo, From: s.phoneFrom });
      if (isCall) form.set("Twiml", callTwiml(m));
      else form.set("Body", text.slice(0, 1500));
      init = {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Authorization: `Basic ${Buffer.from(`${s.twilioAccountSid}:${target}`).toString("base64")}`,
        },
        body: form.toString(),
      };
      break;
    }
    default:
      init = json({ source: "puzzle-sweep-workbench", title: m.title, text, link: m.link, event: m.event });
  }
  await post(url, init);
}

const lastTestAt = new Map<Channel, number>();

export async function sendTest(channel: Channel): Promise<{ ok: boolean; message: string }> {
  if (Date.now() - (lastTestAt.get(channel) ?? 0) < 15_000) return { ok: false, message: "Please wait a few seconds between test alerts." };
  const [s] = await db.select().from(notificationChannelsTable).where(eq(notificationChannelsTable.channel, channel));
  if (!s?.target) return { ok: false, message: "Save a destination for this channel first." };
  lastTestAt.set(channel, Date.now());
  let ok = true;
  let error: string | null = null;
  try {
    await send(s, {
      severity: "critical",
      title: "TEST: puzzle monitor alert",
      body: "This is a test from the Puzzle Sweep Workbench. Real alerts look like this when a puzzle address's public key is exposed or it is being spent.",
      link: null,
      event: null,
    });
  } catch (e) {
    ok = false;
    error = errMsg(e).slice(0, 300);
  }
  await db.update(notificationChannelsTable).set({ lastTestAt: new Date(), lastTestOk: ok, lastTestError: error }).where(eq(notificationChannelsTable.channel, channel));
  return ok ? { ok, message: `Test alert sent via ${channel}. Check that it arrived.` } : { ok, message: `Delivery failed: ${error}` };
}

let dispatching: Promise<void> | null = null;
let retryTimer: { at: number; timer: ReturnType<typeof setTimeout> } | null = null;

/** Wake the dispatcher when a rate-limited alert becomes due (keeps only the earliest wake-up). */
function scheduleRetry(at: number) {
  if (retryTimer && retryTimer.at <= at) return;
  if (retryTimer) clearTimeout(retryTimer.timer);
  const timer = setTimeout(() => {
    retryTimer = null;
    void dispatchPending();
  }, Math.max(0, at - Date.now()) + 50);
  timer.unref?.();
  retryTimer = { at, timer };
}

/**
 * Arm the wake-up for the earliest rate-limited delivery still waiting, read from the database so
 * later deadlines, and deadlines left over from before a restart, are never stranded.
 */
async function armNextRetry() {
  const [next] = await db
    .select({ at: sql<Date | string | null>`min(${eventDeliveriesTable.retryAt})` })
    .from(eventDeliveriesTable)
    .where(and(retryable, isNotNull(eventDeliveriesTable.retryAt)));
  if (next?.at) scheduleRetry(new Date(next.at).getTime());
}

/** Cancel a pending retry wake-up (used by tests so timers never leak between cases). */
export function cancelScheduledRetry() {
  if (retryTimer) clearTimeout(retryTimer.timer);
  retryTimer = null;
}

/** Deliver all pending (or retryable failed) deliveries. Safe to call concurrently. */
export function dispatchPending(): Promise<void> {
  if (dispatching) return dispatching.then(() => dispatchPending());
  dispatching = dispatchInner()
    .catch((e) => logger.error({ err: errMsg(e) }, "notify: dispatch failed"))
    .finally(() => {
      dispatching = null;
    });
  return dispatching;
}

const retryable = or(
  eq(eventDeliveriesTable.status, "pending"),
  and(eq(eventDeliveriesTable.status, "failed"), lt(eventDeliveriesTable.attempts, MAX_ATTEMPTS)),
);

/** Overall event state shown on the alerts list, derived from its per-channel deliveries. */
export function summarizeDeliveries(statuses: string[], current: string): string {
  if (!statuses.length) return current;
  const active = statuses.filter((x) => x !== "skipped" && x !== "duplicate");
  if (!active.length) return statuses.includes("duplicate") ? "duplicate" : "skipped";
  if (active.includes("sending")) return "sending";
  if (active.includes("pending")) return "pending";
  const sent = active.filter((x) => x === "sent").length;
  if (sent === active.length) return "sent";
  return sent ? "partial" : "failed";
}

export async function refreshEventStatus(eventIds: number[], store: NotificationDb = db) {
  const ids = [...new Set(eventIds)];
  for (let offset = 0; offset < ids.length; offset += STATUS_BATCH_SIZE) {
    const batch = ids.slice(offset, offset + STATUS_BATCH_SIZE);
    const ds = await store.select({ eventId: eventDeliveriesTable.eventId, status: eventDeliveriesTable.status, attempts: eventDeliveriesTable.attempts })
      .from(eventDeliveriesTable).where(inArray(eventDeliveriesTable.eventId, batch));
    const events = await store.select({ id: puzzleEventsTable.id, notifyStatus: puzzleEventsTable.notifyStatus })
      .from(puzzleEventsTable).where(inArray(puzzleEventsTable.id, batch));
    const statuses = new Map<number, string[]>();
    for (const d of ds) {
      const values = statuses.get(d.eventId) ?? [];
      // A failed delivery that will still be retried counts as pending.
      values.push(d.status === "failed" && d.attempts < MAX_ATTEMPTS ? "pending" : d.status);
      statuses.set(d.eventId, values);
    }
    const changes = events.flatMap((ev) => {
      const next = summarizeDeliveries(statuses.get(ev.id) ?? [], ev.notifyStatus);
      return next === ev.notifyStatus ? [] : [sql`(${ev.id}::integer, ${next}::text)`];
    });
    if (changes.length) await store.execute(sql`
      update ${puzzleEventsTable} as e set notify_status = v.status
      from (values ${sql.join(changes, sql`, `)}) as v(id, status)
      where e.id = v.id and e.notify_status is distinct from v.status`);
  }
}

async function dispatchInner() {
  const s = await getNotificationRow();
  const channels = await getChannelRows();
  const active = new Set(activeChannels(s, channels));
  if (!active.size) return;
  // A rate-limited delivery is skipped until the time the receiver asked us to wait for.
  const due = and(retryable, or(isNull(eventDeliveriesTable.retryAt), lte(eventDeliveriesTable.retryAt, new Date())));

  // Drain old deliveries in bounded transactions, reconciling each batch before the next.
  // Rolling back both writes together leaves failed reconciliation safely retryable.
  while (true) {
    const count = await db.transaction(async (tx) => {
      const expired = await tx.update(eventDeliveriesTable)
        .set({ status: "skipped", error: "Too old to send" })
        .where(and(retryable, sql`(${eventDeliveriesTable.eventId}, ${eventDeliveriesTable.channel}) in (
          select d.event_id, d.channel from ${eventDeliveriesTable} d
          join ${puzzleEventsTable} e on e.id = d.event_id
          where (d.status = 'pending' or (d.status = 'failed' and d.attempts < ${MAX_ATTEMPTS}))
            and e.created_at < ${new Date(Date.now() - MAX_AGE_MS)}
          order by d.event_id, d.channel limit ${STATUS_BATCH_SIZE}
        )`))
        .returning({ eventId: eventDeliveriesTable.eventId });
      await refreshEventStatus(expired.map((e) => e.eventId), tx);
      return expired.length;
    });
    if (count < STATUS_BATCH_SIZE) break;
  }

  const candidates = await db
    .select({ eventId: eventDeliveriesTable.eventId, channel: eventDeliveriesTable.channel })
    .from(eventDeliveriesTable)
    .where(due)
    .orderBy(asc(eventDeliveriesTable.eventId), asc(eventDeliveriesTable.channel))
    .limit(50);
  const touched: number[] = [];
  const stats = new Map<Channel, { delivered: number; error: string | null }>();
  for (const { eventId, channel: ch } of candidates) {
    touched.push(eventId);
    const key = and(eq(eventDeliveriesTable.eventId, eventId), eq(eventDeliveriesTable.channel, ch));
    // Atomic claim: only one caller can move a delivery into "sending".
    const [d] = await db
      .update(eventDeliveriesTable)
      .set({ status: "sending", attempts: sql`${eventDeliveriesTable.attempts} + 1`, retryAt: null })
      .where(and(key, due))
      .returning();
    if (!d) continue;
    const [ev] = await db.select().from(puzzleEventsTable).where(eq(puzzleEventsTable.id, eventId));
    const row = isChannel(ch) ? channels.get(ch) : undefined;
    if (!ev || !isChannel(ch) || !row || !active.has(ch) || !severityEligible(s, ev.severity)) {
      await db.update(eventDeliveriesTable).set({ status: "skipped", error: "Channel turned off before sending" }).where(key);
      continue;
    }
    if (await isDuplicate(ev, ch)) {
      await db.update(eventDeliveriesTable).set({ status: "duplicate" }).where(key);
      continue;
    }
    const st = stats.get(ch) ?? { delivered: 0, error: null };
    stats.set(ch, st);
    let sendError: unknown = null;
    try {
      await send(row, formatEvent(ev));
    } catch (e) {
      sendError = e;
    }
    if (!sendError) {
      // If this write fails the delivery stays "sending" and is never resent (see recoverInterrupted).
      await db.update(eventDeliveriesTable).set({ status: "sent", sentAt: new Date(), error: null }).where(key);
      await db.update(puzzleEventsTable).set({ notifiedAt: new Date() }).where(and(eq(puzzleEventsTable.id, eventId), sql`${puzzleEventsTable.notifiedAt} is null`));
      st.delivered++;
      continue;
    }
    const err = errMsg(sendError).slice(0, 300);
    st.error = err;
    // Only a positive refusal is retried; any uncertain outcome is final to guarantee at-most-once.
    const retryableErr = sendError instanceof RefusedError;
    // Wait as long as the receiver asked (Retry-After) or back off, so a burst of 429s cannot use up every attempt.
    const retryAt = retryableErr && d.attempts < MAX_ATTEMPTS ? new Date(Date.now() + nextRetryDelayMs(sendError instanceof RefusedError ? sendError.retryAfterMs : null, d.attempts)) : null;
    // Anything not known to be undelivered may have arrived, so it blocks later identical alerts (see isDuplicate).
    const mayHaveArrived = !(sendError instanceof NotSentError);
    await db
      .update(eventDeliveriesTable)
      .set({ status: "failed", error: err, retryAt, mayHaveArrived, ...(retryableErr ? {} : { attempts: MAX_ATTEMPTS }) })
      .where(key);
    await db.update(puzzleEventsTable).set({ notifyError: `${ch}: ${err}` }).where(eq(puzzleEventsTable.id, eventId));
    if (retryAt) scheduleRetry(retryAt.getTime());
    logger.warn({ eventId, channel: ch, err, retry: retryableErr, retryAt }, "notify: delivery failed");
  }
  await refreshEventStatus(touched);
  await armNextRetry();
  for (const [ch, st] of stats) {
    if (!st.delivered && !st.error) continue;
    await db
      .update(notificationChannelsTable)
      .set(st.error ? { lastDeliveryError: st.error, ...(st.delivered ? { lastDeliveryAt: new Date() } : {}) } : { lastDeliveryAt: new Date(), lastDeliveryError: null })
      .where(eq(notificationChannelsTable.channel, ch));
    if (st.delivered) logger.info({ channel: ch, delivered: st.delivered }, "notify: alerts delivered");
  }
}

/**
 * Same puzzle, kind and txid already sent, being sent, or failed in a way that may still have
 * arrived (timeout, network error, non-429 HTTP error, restart mid-send) on this channel. Under
 * the at-most-once rule a missed alert is preferable to a duplicate, so an uncertain earlier
 * attempt counts as delivered. A failure known not to have arrived (429 or redirect refusal,
 * including after its retries ran out, or invalid settings/destination so nothing was sent)
 * does not block a later identical alert: resending it cannot produce a duplicate.
 */
async function isDuplicate(ev: PuzzleEvent, ch: Channel): Promise<boolean> {
  if (!ev.txid) return false;
  const [dup] = await db
    .select({ id: puzzleEventsTable.id })
    .from(eventDeliveriesTable)
    .innerJoin(puzzleEventsTable, eq(puzzleEventsTable.id, eventDeliveriesTable.eventId))
    .where(
      and(
        eq(eventDeliveriesTable.channel, ch),
        or(inArray(eventDeliveriesTable.status, ["sent", "sending"]), and(eq(eventDeliveriesTable.status, "failed"), eq(eventDeliveriesTable.mayHaveArrived, true))),
        ne(puzzleEventsTable.id, ev.id),
        eq(puzzleEventsTable.puzzleNumber, ev.puzzleNumber),
        eq(puzzleEventsTable.kind, ev.kind),
        isNotNull(puzzleEventsTable.txid),
        eq(puzzleEventsTable.txid, ev.txid),
      ),
    )
    .limit(1);
  return !!dup;
}

/** Per-channel delivery rows for a set of events, for the alerts list. */
export async function deliveriesFor(eventIds: number[]): Promise<Map<number, EventDelivery[]>> {
  const m = new Map<number, EventDelivery[]>();
  if (!eventIds.length) return m;
  const rows = await db.select().from(eventDeliveriesTable).where(inArray(eventDeliveriesTable.eventId, eventIds)).orderBy(asc(eventDeliveriesTable.channel));
  for (const r of rows) m.set(r.eventId, [...(m.get(r.eventId) ?? []), r]);
  return m;
}

/**
 * Events recorded by the old single-channel delivery have their state only on the event row.
 * Copy that state (status, attempts, error, sent time) into a delivery row for the channel that
 * was configured then, so duplicate checks still see what was already sent, unfinished retries
 * keep their remaining budget, and nothing is replayed to channels enabled since.
 * Startup only: the row lock serializes competing startups, and the marker commits with the
 * backfill so a failed transaction is safely retryable, including after a process restart.
 */
export async function migrateLegacyEvents(): Promise<void> {
  await getNotificationRow();
  await db.transaction(async (tx) => {
    const [s] = await tx.select().from(notificationSettingsTable)
      .where(eq(notificationSettingsTable.id, 1)).for("update");
    if (!s || s.legacyDeliveriesV1At || !isChannel(s.channel)) return;
    await tx.execute(sql`
      insert into ${eventDeliveriesTable} (event_id, channel, status, attempts, error, sent_at)
      select e.id, ${s.channel}, e.notify_status, e.notify_attempts, e.notify_error, e.notified_at
      from ${puzzleEventsTable} e
      where e.notify_status <> 'skipped'
        and not exists (select 1 from ${eventDeliveriesTable} d where d.event_id = e.id)
      on conflict do nothing`);
    await tx.update(notificationSettingsTable).set({ legacyDeliveriesV1At: new Date() })
      .where(eq(notificationSettingsTable.id, 1));
  });
}

/** On startup, a delivery interrupted mid-send may or may not have arrived; never resend it. */
export async function recoverInterrupted() {
  await migrateLegacyEvents();
  while (true) {
    const count = await db.transaction(async (tx) => {
      const rows = await tx.update(eventDeliveriesTable)
        .set({ status: "failed", attempts: MAX_ATTEMPTS, mayHaveArrived: true, error: "Interrupted by a server restart; not resent to avoid a duplicate" })
        .where(and(eq(eventDeliveriesTable.status, "sending"), sql`(${eventDeliveriesTable.eventId}, ${eventDeliveriesTable.channel}) in (
          select event_id, channel from ${eventDeliveriesTable} where status = 'sending'
          order by event_id, channel limit ${STATUS_BATCH_SIZE}
        )`))
        .returning({ eventId: eventDeliveriesTable.eventId });
      await refreshEventStatus(rows.map((r) => r.eventId), tx);
      return rows.length;
    });
    if (count < STATUS_BATCH_SIZE) break;
  }
}
