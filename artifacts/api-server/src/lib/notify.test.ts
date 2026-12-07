/*
 * At-most-once guarantees for external alert delivery. These run against a real Postgres schema
 * (see vitest.config.ts) with only the outbound HTTP call faked, so the atomic claim and
 * duplicate checks are exercised through real SQL.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  db,
  eventDeliveriesTable,
  notificationChannelsTable,
  notificationSettingsTable,
  pool,
  puzzleEventsTable,
  type EventDelivery,
  type NotificationChannelRow,
  type NotificationSettingsRow,
  type PuzzleEvent,
} from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { activeChannels, cancelScheduledRetry, dispatchPending, getNotificationRow, insertEvents, recoverInterrupted, severityEligible, summarizeDeliveries, type Channel } from "./notify";

// Literal public IPs keep the SSRF guard happy without any DNS lookup.
const TARGET = "https://93.184.216.34/hook";
const NTFY_TARGET = "https://93.184.216.35/topic";

type FetchImpl = (url: string, init: RequestInit) => Promise<Response>;
const fetchMock = vi.fn<FetchImpl>();
const ok = () => Promise.resolve(new Response("ok", { status: 200 }));

/** Event ids that reached the webhook receiver, in order (taken from the webhook JSON payload). */
function sentIds(): number[] {
  return fetchMock.mock.calls.filter(([url]) => url === TARGET).map(([, init]) => JSON.parse(String(init.body)).event.id as number);
}
/** Number of requests that reached the ntfy receiver. */
const ntfyCalls = () => fetchMock.mock.calls.filter(([url]) => url === NTFY_TARGET).length;

async function configure(over: Partial<NotificationSettingsRow> = {}) {
  const row = { id: 1, enabled: true, channel: "webhook", target: null, telegramChatId: null, includeWarnings: false, ...over };
  await db.insert(notificationSettingsTable).values(row).onConflictDoUpdate({ target: notificationSettingsTable.id, set: row });
}

async function setChannel(channel: Channel, over: Partial<NotificationChannelRow> = {}) {
  const row = { channel, enabled: true, target: channel === "ntfy" ? NTFY_TARGET : TARGET, ...over };
  await db.insert(notificationChannelsTable).values(row).onConflictDoUpdate({ target: notificationChannelsTable.channel, set: row });
}

let txSeq = 0;
/** A raised event routed to the given channels (pending deliveries), unless it is "skipped". */
async function addEvent(over: Partial<typeof puzzleEventsTable.$inferInsert> = {}, channels: Channel[] = ["webhook"], delivery: Partial<EventDelivery> = {}): Promise<number> {
  const [row] = await db
    .insert(puzzleEventsTable)
    .values({
      puzzleNumber: 71,
      kind: "pubkey_exposed",
      severity: "critical",
      message: "Public key exposed",
      txid: `tx${++txSeq}`,
      notifyStatus: "pending",
      ...over,
    })
    .returning({ id: puzzleEventsTable.id, notifyStatus: puzzleEventsTable.notifyStatus });
  if (row!.notifyStatus !== "skipped" && channels.length)
    await db.insert(eventDeliveriesTable).values(channels.map((channel) => ({ eventId: row!.id, channel, status: "pending", ...delivery })));
  return row!.id;
}

/** An event as the old single-channel code stored it: state only on the event row. */
async function addLegacyEvent(over: Partial<typeof puzzleEventsTable.$inferInsert> = {}): Promise<number> {
  return addEvent(over, []);
}

async function getEvent(id: number): Promise<PuzzleEvent> {
  const [row] = await db.select().from(puzzleEventsTable).where(eq(puzzleEventsTable.id, id));
  return row!;
}

async function getDelivery(id: number, channel: Channel = "webhook"): Promise<EventDelivery | undefined> {
  const [row] = await db.select().from(eventDeliveriesTable).where(and(eq(eventDeliveriesTable.eventId, id), eq(eventDeliveriesTable.channel, channel)));
  return row;
}

beforeEach(async () => {
  await db.delete(eventDeliveriesTable);
  await db.delete(puzzleEventsTable);
  await db.delete(notificationChannelsTable);
  await db.delete(notificationSettingsTable);
  await configure();
  await setChannel("webhook");
  fetchMock.mockReset();
  fetchMock.mockImplementation(ok);
  vi.stubGlobal("fetch", fetchMock);
});

/** Move the clock past any rate-limit wait so the next dispatch may retry. */
function waitOutRetry() {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + 10 * 60_000);
}

afterEach(() => {
  cancelScheduledRetry();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await pool.end();
});

describe("eligibility", () => {
  const settings = (over: Partial<NotificationSettingsRow>) => ({ enabled: true, includeWarnings: false, ...over }) as NotificationSettingsRow;
  const channels = (rows: Partial<NotificationChannelRow>[]) => new Map(rows.map((r) => [r.channel as Channel, r as NotificationChannelRow]));

  it("sends critical alerts, and warnings only when opted in", () => {
    expect(severityEligible(settings({}), "critical")).toBe(true);
    expect(severityEligible(settings({}), "warning")).toBe(false);
    expect(severityEligible(settings({ includeWarnings: true }), "warning")).toBe(true);
    expect(severityEligible(settings({ includeWarnings: true }), "info")).toBe(false);
  });

  it("routes to every enabled channel with a destination, and none when delivery is off", () => {
    const ch = channels([
      { channel: "ntfy", enabled: true, target: NTFY_TARGET },
      { channel: "email", enabled: true, target: "re_x" },
      { channel: "slack", enabled: false, target: TARGET },
      { channel: "webhook", enabled: true, target: null },
    ]);
    expect(activeChannels(settings({}), ch)).toEqual(["ntfy", "email"]);
    expect(activeChannels(settings({ enabled: false }), ch)).toEqual([]);
  });

  it("raises events with one pending delivery per enabled channel; ineligible ones are skipped", async () => {
    await setChannel("ntfy");
    await insertEvents([
      { puzzleNumber: 71, kind: "pubkey_exposed", severity: "critical", message: "c", txid: "a" },
      { puzzleNumber: 71, kind: "new_transaction", severity: "warning", message: "w", txid: "b" },
    ]);
    const rows = await db.select().from(puzzleEventsTable);
    const critical = rows.find((r) => r.severity === "critical")!;
    const warning = rows.find((r) => r.severity === "warning")!;
    expect(critical.notifyStatus).toBe("pending");
    expect(warning.notifyStatus).toBe("skipped");
    const ds = await db.select().from(eventDeliveriesTable);
    expect(ds.map((d) => `${d.eventId}:${d.channel}`).sort()).toEqual([`${critical.id}:ntfy`, `${critical.id}:webhook`].sort());
  });

  it("delivers eligible pending events and marks the rest skipped without sending", async () => {
    const critical = await addEvent({ severity: "critical" });
    const warning = await addEvent({ severity: "warning" });
    const info = await addEvent({ severity: "info" });

    await dispatchPending();

    expect(sentIds()).toEqual([critical]);
    const c = await getEvent(critical);
    expect(c.notifyStatus).toBe("sent");
    expect(c.notifiedAt).not.toBeNull();
    expect((await getEvent(warning)).notifyStatus).toBe("skipped");
    expect((await getEvent(info)).notifyStatus).toBe("skipped");
  });

  it("delivers warnings when the user opted in", async () => {
    await configure({ includeWarnings: true });
    const warning = await addEvent({ severity: "warning" });
    await dispatchPending();
    expect(sentIds()).toEqual([warning]);
  });

  it("never replays events raised while delivery was off", async () => {
    await configure({ enabled: false });
    const skipped = await addEvent({ notifyStatus: "skipped" });
    await dispatchPending();
    await configure({ enabled: true });
    await dispatchPending();
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await getEvent(skipped)).notifyStatus).toBe("skipped");
  });

  it("does not send to a channel turned off after the alert was raised", async () => {
    await setChannel("ntfy");
    const id = await addEvent({}, ["webhook", "ntfy"]);
    await setChannel("ntfy", { enabled: false });
    await dispatchPending();
    expect(sentIds()).toEqual([id]);
    expect(ntfyCalls()).toBe(0);
    expect((await getDelivery(id, "ntfy"))!.status).toBe("skipped");
    expect((await getEvent(id)).notifyStatus).toBe("sent");
  });

  it("does not send an existing alert to a channel enabled after it was raised", async () => {
    const id = await addEvent({}, ["webhook"]);
    await setChannel("ntfy");
    await dispatchPending();
    expect(sentIds()).toEqual([id]);
    expect(ntfyCalls()).toBe(0);
  });
});

describe("several channels", () => {
  beforeEach(() => setChannel("ntfy"));

  it("delivers one alert to every routed channel", async () => {
    const id = await addEvent({}, ["webhook", "ntfy"]);
    await dispatchPending();
    expect(sentIds()).toEqual([id]);
    expect(ntfyCalls()).toBe(1);
    expect((await getDelivery(id, "webhook"))!.status).toBe("sent");
    expect((await getDelivery(id, "ntfy"))!.status).toBe("sent");
    expect((await getEvent(id)).notifyStatus).toBe("sent");
  });

  it("a failure on one channel does not stop or resend the other", async () => {
    fetchMock.mockImplementation((url) => (url === NTFY_TARGET ? Promise.resolve(new Response("boom", { status: 500 })) : ok()));
    const id = await addEvent({}, ["webhook", "ntfy"]);
    await dispatchPending();
    await dispatchPending();
    expect(sentIds()).toEqual([id]);
    expect(ntfyCalls()).toBe(1);
    expect((await getDelivery(id, "webhook"))!.status).toBe("sent");
    expect((await getDelivery(id, "ntfy"))!.status).toBe("failed");
    expect((await getEvent(id)).notifyStatus).toBe("partial");
  });

  it("retrying a rate-limited channel never resends the channel that succeeded", async () => {
    let refusals = 2;
    fetchMock.mockImplementation((url) => (url === NTFY_TARGET && refusals-- > 0 ? Promise.resolve(new Response("slow down", { status: 429 })) : ok()));
    const id = await addEvent({}, ["webhook", "ntfy"]);
    await dispatchPending();
    expect((await getEvent(id)).notifyStatus).toBe("pending");
    for (let i = 0; i < 4; i++) {
      waitOutRetry();
      await dispatchPending();
    }
    expect(sentIds()).toEqual([id]);
    expect(ntfyCalls()).toBe(3);
    expect((await getDelivery(id, "ntfy"))!).toMatchObject({ status: "sent", attempts: 3 });
    expect((await getDelivery(id, "webhook"))!).toMatchObject({ status: "sent", attempts: 1 });
    expect((await getEvent(id)).notifyStatus).toBe("sent");
  });

  it("checks duplicates per channel", async () => {
    // Already delivered by webhook only: a repeat of it still goes to ntfy, but not to the webhook again.
    await addEvent({ txid: "same", notifyStatus: "sent" }, ["webhook"], { status: "sent" });
    const again = await addEvent({ txid: "same" }, ["webhook", "ntfy"]);
    await dispatchPending();
    expect(sentIds()).toEqual([]);
    expect(ntfyCalls()).toBe(1);
    expect((await getDelivery(again, "webhook"))!.status).toBe("duplicate");
    expect((await getDelivery(again, "ntfy"))!.status).toBe("sent");
  });

  it("summarizes channel states into one alert status", () => {
    expect(summarizeDeliveries(["sent", "sent"], "pending")).toBe("sent");
    expect(summarizeDeliveries(["sent", "failed"], "pending")).toBe("partial");
    expect(summarizeDeliveries(["failed", "failed"], "pending")).toBe("failed");
    expect(summarizeDeliveries(["sent", "pending"], "pending")).toBe("pending");
    expect(summarizeDeliveries(["duplicate", "skipped"], "pending")).toBe("duplicate");
    expect(summarizeDeliveries(["sent", "duplicate"], "pending")).toBe("sent");
    expect(summarizeDeliveries([], "skipped")).toBe("skipped");
  });
});

describe("upgrade from single-channel delivery", () => {
  it("moves a saved single-channel destination into the channel list", async () => {
    await db.delete(notificationChannelsTable);
    await configure({ channel: "discord", target: "https://discord.com/api/webhooks/1/abcdef" });
    const s = await getNotificationRow();
    expect(s.target).toBeNull();
    const rows = await db.select().from(notificationChannelsTable);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ channel: "discord", enabled: true, target: "https://discord.com/api/webhooks/1/abcdef" });
  });

  it("does not resend an alert identical to one delivered before the upgrade", async () => {
    await addLegacyEvent({ txid: "same", notifyStatus: "sent", notifyAttempts: 1, notifiedAt: new Date() });
    const again = await addEvent({ txid: "same" });
    await recoverInterrupted();
    await dispatchPending();
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await getDelivery(again))!.status).toBe("duplicate");
  });

  it("finishes a pre-upgrade pending alert on its original channel only", async () => {
    await setChannel("ntfy");
    const id = await addLegacyEvent();
    await recoverInterrupted();
    await dispatchPending();
    expect(sentIds()).toEqual([id]);
    expect(ntfyCalls()).toBe(0);
    expect((await getEvent(id)).notifyStatus).toBe("sent");
  });

  it("keeps the remaining retry budget of a pre-upgrade refused alert", async () => {
    const id = await addLegacyEvent({ notifyStatus: "failed", notifyAttempts: 2, notifyError: "HTTP 429" });
    fetchMock.mockImplementation(() => Promise.resolve(new Response("slow down", { status: 429 })));
    await recoverInterrupted();
    for (let i = 0; i < 3; i++) await dispatchPending();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await getDelivery(id))!).toMatchObject({ status: "failed", attempts: 3 });
  });

  it("never resends a pre-upgrade delivery that was final or interrupted", async () => {
    const final = await addLegacyEvent({ notifyStatus: "failed", notifyAttempts: 3 });
    const inFlight = await addLegacyEvent({ notifyStatus: "sending", notifyAttempts: 1 });
    await recoverInterrupted();
    await dispatchPending();
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await getDelivery(final))!.status).toBe("failed");
    expect((await getDelivery(inFlight))!).toMatchObject({ status: "failed", attempts: 3 });
    expect((await getEvent(inFlight)).notifyStatus).toBe("failed");
  });
});

describe("duplicates", () => {
  it("sends one alert for two identical events (same puzzle, kind and txid)", async () => {
    const first = await addEvent({ txid: "same" });
    const second = await addEvent({ txid: "same" });
    await dispatchPending();
    expect(sentIds()).toEqual([first]);
    expect((await getEvent(second)).notifyStatus).toBe("duplicate");
  });

  it("does not resend an event identical to one already delivered", async () => {
    await addEvent({ txid: "same", notifyStatus: "sent" }, ["webhook"], { status: "sent" });
    const again = await addEvent({ txid: "same" });
    await dispatchPending();
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await getEvent(again)).notifyStatus).toBe("duplicate");
  });

  it("treats an identical event whose delivery is in flight as a duplicate", async () => {
    await addEvent({ txid: "same", notifyStatus: "sending" }, ["webhook"], { status: "sending" });
    const again = await addEvent({ txid: "same" });
    await dispatchPending();
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await getEvent(again)).notifyStatus).toBe("duplicate");
  });

  it("still sends events that differ in puzzle, kind or txid, or have no txid", async () => {
    const ids = [
      await addEvent({ txid: "same" }),
      await addEvent({ txid: "same", puzzleNumber: 72 }),
      await addEvent({ txid: "same", kind: "spend_in_mempool" }),
      await addEvent({ txid: "other" }),
      await addEvent({ txid: null }),
      await addEvent({ txid: null }),
    ];
    await dispatchPending();
    expect(sentIds()).toEqual(ids);
  });
});

describe("concurrent dispatch", () => {
  it("sends each event once when dispatch is triggered repeatedly at the same time", async () => {
    fetchMock.mockImplementation(() => new Promise((r) => setTimeout(() => r(new Response("ok")), 20)));
    const ids = [await addEvent(), await addEvent(), await addEvent()];
    await Promise.all([dispatchPending(), dispatchPending(), dispatchPending()]);
    expect(sentIds()).toEqual(ids);
  });

  it("sends each event once when two independent dispatchers race (atomic claim in the database)", async () => {
    fetchMock.mockImplementation(() => new Promise((r) => setTimeout(() => r(new Response("ok")), 20)));
    const ids = await Promise.all(Array.from({ length: 8 }, () => addEvent()));

    // A second, separately loaded copy of the module has its own in-process lock and its own
    // connection pool, so only the database claim can keep the two apart (like two servers).
    vi.resetModules();
    const other = await import("./notify");
    const otherDb = await import("@workspace/db");
    try {
      await Promise.all([dispatchPending(), other.dispatchPending(), dispatchPending(), other.dispatchPending()]);
    } finally {
      await otherDb.pool.end();
    }

    expect([...sentIds()].sort((a, b) => a - b)).toEqual([...ids].sort((a, b) => a - b));
    for (const id of ids) {
      expect((await getEvent(id)).notifyStatus).toBe("sent");
      expect((await getDelivery(id))!.attempts).toBe(1);
    }
  });
});

describe("failed deliveries", () => {
  it("does not retry after a timeout (the alert may have arrived)", async () => {
    let called!: () => void;
    const fetchStarted = new Promise<void>((r) => (called = r));
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_res, rej) => {
          init.signal!.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")));
          called();
        }),
    );
    const id = await addEvent();

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const run = dispatchPending();
    await fetchStarted;
    await vi.advanceTimersByTimeAsync(15_000);
    await run;
    vi.useRealTimers();

    expect((await getEvent(id)).notifyStatus).toBe("failed");
    const d = (await getDelivery(id))!;
    expect(d.error).toMatch(/Timed out/);
    expect(d.attempts).toBe(3);

    fetchMock.mockImplementation(ok);
    await dispatchPending();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not retry after a network error", async () => {
    fetchMock.mockRejectedValue(new Error("ECONNRESET"));
    const id = await addEvent();
    await dispatchPending();
    fetchMock.mockImplementation(ok);
    await dispatchPending();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await getDelivery(id))!.error).toMatch(/may have been delivered/);
  });

  it("does not retry a server error other than a rate limit", async () => {
    fetchMock.mockResolvedValue(new Response("boom", { status: 500 }));
    const id = await addEvent();
    await dispatchPending();
    await dispatchPending();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await getEvent(id)).notifyStatus).toBe("failed");
    expect((await getDelivery(id))!.attempts).toBe(3);
  });

  it("retries a refused (rate-limited) delivery, at most 3 attempts in total", async () => {
    fetchMock.mockImplementation(() => Promise.resolve(new Response("slow down", { status: 429 })));
    const id = await addEvent();
    for (let i = 0; i < 5; i++) {
      await dispatchPending();
      waitOutRetry();
    }
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect((await getEvent(id)).notifyStatus).toBe("failed");
    const d = (await getDelivery(id))!;
    expect(d.attempts).toBe(3);
    expect(d.error).toMatch(/HTTP 429/);
  });

  it("delivers on retry after an earlier refusal", async () => {
    fetchMock.mockImplementationOnce(() => Promise.resolve(new Response("slow down", { status: 429 })));
    const id = await addEvent();
    await dispatchPending();
    // A refused delivery that will be retried is still pending overall.
    expect((await getEvent(id)).notifyStatus).toBe("pending");
    expect((await getDelivery(id))!.status).toBe("failed");
    waitOutRetry();
    await dispatchPending();
    await dispatchPending();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((await getEvent(id)).notifyStatus).toBe("sent");
    expect((await getDelivery(id))!).toMatchObject({ status: "sent", attempts: 2 });
  });
});

describe("restarts and stale alerts", () => {
  it("never resends a delivery interrupted by a restart", async () => {
    const id = await addEvent({ notifyStatus: "sending" }, ["webhook"], { status: "sending", attempts: 1 });
    await dispatchPending();
    expect(fetchMock).not.toHaveBeenCalled();

    await recoverInterrupted();
    await dispatchPending();
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await getEvent(id)).notifyStatus).toBe("failed");
    const d = (await getDelivery(id))!;
    expect(d.attempts).toBe(3);
    expect(d.error).toMatch(/Interrupted/);
  });

  it("drops pending alerts older than 6 hours instead of sending them", async () => {
    const stale = await addEvent({ createdAt: new Date(Date.now() - 6 * 3600_000 - 60_000) });
    const fresh = await addEvent({ createdAt: new Date(Date.now() - 5 * 3600_000) });
    await dispatchPending();
    expect(sentIds()).toEqual([fresh]);
    expect((await getEvent(stale)).notifyStatus).toBe("skipped");
    expect((await getDelivery(stale))!.error).toBe("Too old to send");
  });

  it("drops a stale refused alert instead of retrying it", async () => {
    const id = await addEvent({ notifyStatus: "pending", createdAt: new Date(Date.now() - 7 * 3600_000) }, ["webhook"], { status: "failed", attempts: 1 });
    await dispatchPending();
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await getEvent(id)).notifyStatus).toBe("skipped");
  });
});
