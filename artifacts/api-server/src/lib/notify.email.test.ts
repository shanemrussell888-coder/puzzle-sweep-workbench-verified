/*
 * Email (Resend) alerts must be at-most-once: only an HTTP 429 may be retried, and every retry
 * must carry the same Idempotency-Key so Resend drops it if an earlier request did land.
 * Runs the real dispatch path against the throwaway test schema (see vitest.config.ts); only
 * the outbound HTTP call and the DNS lookup for api.resend.com are faked.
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
  type PuzzleEvent,
} from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { cancelScheduledRetry, dispatchPending, nextRetryDelayMs, parseRetryAfter } from "./notify";

vi.mock("node:dns/promises", () => ({ lookup: async () => [{ address: "104.18.0.1", family: 4 }] }));

const API_KEY = "re_testkey_1234567890";
const RESEND_URL = "https://api.resend.com/emails";

type FetchImpl = (url: string, init: RequestInit) => Promise<Response>;
const fetchMock = vi.fn<FetchImpl>();
const ok = () => Promise.resolve(new Response(JSON.stringify({ id: "email_1" }), { status: 200 }));
const status = (code: number, body = "", headers: Record<string, string> = {}) => () => Promise.resolve(new Response(body, { status: code, headers }));

/** Freeze the clock (Date only; real timers keep running) and move it forward by `ms`. */
function advanceClock(ms: number) {
  const now = Date.now();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now + ms);
}

const headerOf = (init: RequestInit, name: string) => (init.headers as Record<string, string>)[name];
const idemKeys = () => fetchMock.mock.calls.map(([, init]) => headerOf(init, "Idempotency-Key"));

async function configure(over: Partial<NotificationChannelRow> = {}) {
  const settings = { id: 1, enabled: true, channel: "email", target: null, includeWarnings: false };
  await db.insert(notificationSettingsTable).values(settings).onConflictDoUpdate({ target: notificationSettingsTable.id, set: settings });
  const row = { channel: "email", enabled: true, target: API_KEY, emailTo: "owner@example.com", emailFrom: null, ...over };
  await db.insert(notificationChannelsTable).values(row).onConflictDoUpdate({ target: notificationChannelsTable.channel, set: row });
}

let txSeq = 0;
/** A raised critical event routed to the email channel. */
async function addEvent(): Promise<number> {
  const [row] = await db
    .insert(puzzleEventsTable)
    .values({ puzzleNumber: 71, kind: "pubkey_exposed", severity: "critical", message: "Public key exposed", txid: `etx${++txSeq}`, notifyStatus: "pending" })
    .returning({ id: puzzleEventsTable.id });
  await db.insert(eventDeliveriesTable).values({ eventId: row!.id, channel: "email", status: "pending" });
  return row!.id;
}

/** The email delivery row for an event (status, attempts and any retry wait). */
async function getDelivery(id: number): Promise<EventDelivery> {
  const [row] = await db.select().from(eventDeliveriesTable).where(and(eq(eventDeliveriesTable.eventId, id), eq(eventDeliveriesTable.channel, "email")));
  return row!;
}
const retryAt = async (id: number) => (await getDelivery(id)).retryAt;

async function getEvent(id: number): Promise<PuzzleEvent> {
  const [row] = await db.select().from(puzzleEventsTable).where(eq(puzzleEventsTable.id, id));
  return row!;
}

beforeEach(async () => {
  await db.delete(eventDeliveriesTable);
  await db.delete(puzzleEventsTable);
  await db.delete(notificationChannelsTable);
  await configure();
  fetchMock.mockReset();
  fetchMock.mockImplementation(ok);
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cancelScheduledRetry();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await pool.end();
});

describe("email alerts via Resend", () => {
  it("sends one request with the event's Idempotency-Key", async () => {
    const id = await addEvent();
    await dispatchPending();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(RESEND_URL);
    expect(headerOf(init, "Idempotency-Key")).toBe(`puzzle-event-${id}`);
    expect(headerOf(init, "Authorization")).toBe(`Bearer ${API_KEY}`);
    expect(JSON.parse(String(init.body)).to).toEqual(["owner@example.com"]);
    expect((await getEvent(id)).notifyStatus).toBe("sent");
  });

  it("retries a 429 with the same Idempotency-Key on every attempt", async () => {
    fetchMock.mockImplementationOnce(status(429, "rate_limit_exceeded")).mockImplementationOnce(status(429, "rate_limit_exceeded"));
    const id = await addEvent();
    for (let i = 0; i < 5; i++) {
      await dispatchPending();
      advanceClock(10 * 60_000);
    }
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(idemKeys()).toEqual(Array(3).fill(`puzzle-event-${id}`));
    const ev = await getEvent(id);
    expect(ev.notifyStatus).toBe("sent");
    expect((await getDelivery(id)).attempts).toBe(3);
  });

  it("gives up after 3 rate-limited attempts, all with the same key", async () => {
    fetchMock.mockImplementation(status(429));
    const id = await addEvent();
    for (let i = 0; i < 5; i++) {
      await dispatchPending();
      advanceClock(10 * 60_000);
    }
    expect(idemKeys()).toEqual(Array(3).fill(`puzzle-event-${id}`));
    const ev = await getEvent(id);
    expect(ev.notifyStatus).toBe("failed");
    expect(ev.notifyError).toMatch(/HTTP 429/);
    expect(await retryAt(id)).toBeNull();
  });

  it("gives each event its own Idempotency-Key", async () => {
    const a = await addEvent();
    const b = await addEvent();
    await dispatchPending();
    expect(idemKeys()).toEqual([`puzzle-event-${a}`, `puzzle-event-${b}`]);
  });

  it.each([401, 403, 500])("treats HTTP %i as final and never resends", async (code) => {
    fetchMock.mockImplementationOnce(status(code, "nope"));
    const id = await addEvent();
    await dispatchPending();
    await dispatchPending();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const ev = await getEvent(id);
    expect(ev.notifyStatus).toBe("failed");
    expect((await getDelivery(id)).attempts).toBe(3);
    expect(ev.notifyError).toMatch(new RegExp(`HTTP ${code}`));
  });

  it("treats a timeout as final (the email may have been delivered)", async () => {
    let called!: () => void;
    const fetchStarted = new Promise<void>((r) => (called = r));
    fetchMock.mockImplementationOnce(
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

    await dispatchPending();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const ev = await getEvent(id);
    expect(ev.notifyStatus).toBe("failed");
    expect((await getDelivery(id)).attempts).toBe(3);
    expect(ev.notifyError).toMatch(/Timed out/);
  });

  it.each([null, ""])("fails safely without contacting Resend when the recipient is %j", async (emailTo) => {
    await configure({ emailTo });
    const id = await addEvent();
    await dispatchPending();
    await dispatchPending();
    expect(fetchMock).not.toHaveBeenCalled();
    const ev = await getEvent(id);
    expect(ev.notifyStatus).toBe("failed");
    expect((await getDelivery(id)).attempts).toBe(3);
    expect(ev.notifyError).toMatch(/No recipient email address saved/);
    const [channel] = await db.select().from(notificationChannelsTable).where(eq(notificationChannelsTable.channel, "email"));
    expect(channel!.lastDeliveryError).toMatch(/No recipient/);
  });

  it("waits for the Retry-After seconds before retrying a 429, with the same key", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Date.now();
    fetchMock.mockImplementationOnce(status(429, "rate_limit_exceeded", { "Retry-After": "120" }));
    const id = await addEvent();
    await dispatchPending();
    let ev = await getEvent(id);
    expect(ev.notifyStatus).toBe("pending");
    expect((await getDelivery(id)).status).toBe("failed");
    expect((await retryAt(id))!.getTime()).toBe(start + 120_000);

    advanceClock(119_000);
    await dispatchPending();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    advanceClock(1_000);
    await dispatchPending();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(idemKeys()).toEqual([`puzzle-event-${id}`, `puzzle-event-${id}`]);
    ev = await getEvent(id);
    expect(ev.notifyStatus).toBe("sent");
    expect((await getDelivery(id)).attempts).toBe(2);
    expect(await retryAt(id)).toBeNull();
  });

  it("honours a Retry-After given as an HTTP date", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const at = new Date(Math.ceil((Date.now() + 90_000) / 1000) * 1000);
    fetchMock.mockImplementationOnce(status(429, "", { "Retry-After": at.toUTCString() }));
    const id = await addEvent();
    await dispatchPending();
    expect((await retryAt(id))!.getTime()).toBe(at.getTime());
    await dispatchPending();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("backs off 30s then 60s when a 429 carries no Retry-After", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    fetchMock.mockImplementation(status(429));
    const id = await addEvent();
    const t0 = Date.now();
    await dispatchPending();
    expect((await retryAt(id))!.getTime()).toBe(t0 + 30_000);
    await dispatchPending();
    expect(fetchMock).toHaveBeenCalledTimes(1);

    advanceClock(30_000);
    const t1 = Date.now();
    await dispatchPending();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((await retryAt(id))!.getTime()).toBe(t1 + 60_000);
    advanceClock(59_000);
    await dispatchPending();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    advanceClock(1_000);
    await dispatchPending();
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(idemKeys()).toEqual(Array(3).fill(`puzzle-event-${id}`));
  });

  it("does not hold up other alerts while one waits out a rate limit", async () => {
    fetchMock.mockImplementationOnce(status(429, "", { "Retry-After": "600" }));
    const a = await addEvent();
    await dispatchPending();
    const b = await addEvent();
    await dispatchPending();
    expect(idemKeys()).toEqual([`puzzle-event-${a}`, `puzzle-event-${b}`]);
    expect((await getDelivery(a)).status).toBe("failed");
    expect((await getEvent(b)).notifyStatus).toBe("sent");
  });

  it("retries automatically once the wait is over, without another scan", async () => {
    fetchMock.mockImplementationOnce(status(429, "", { "Retry-After": "1" }));
    const id = await addEvent();
    await dispatchPending();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.waitFor(async () => expect((await getEvent(id)).notifyStatus).toBe("sent"), { timeout: 5_000, interval: 100 });
    expect(idemKeys()).toEqual([`puzzle-event-${id}`, `puzzle-event-${id}`]);
  });

  it("retries staggered rate-limit waits on their own, each with its own unchanged key", async () => {
    fetchMock.mockImplementationOnce(status(429, "", { "Retry-After": "1" })).mockImplementationOnce(status(429, "", { "Retry-After": "2" }));
    const a = await addEvent();
    const b = await addEvent();
    await dispatchPending();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    // No manual dispatch from here: only the scheduled wake-ups may send.
    await vi.waitFor(async () => expect((await getDelivery(a)).status).toBe("sent"), { timeout: 5_000, interval: 100 });
    expect((await getDelivery(b)).status).toBe("failed");
    await vi.waitFor(async () => expect((await getDelivery(b)).status).toBe("sent"), { timeout: 5_000, interval: 100 });
    expect(idemKeys()).toEqual([`puzzle-event-${a}`, `puzzle-event-${b}`, `puzzle-event-${a}`, `puzzle-event-${b}`]);
    expect((await getDelivery(a)).attempts).toBe(2);
    expect((await getDelivery(b)).attempts).toBe(2);
  });

  it("restores the wake-up for a rate-limit wait left over from before a restart", async () => {
    const id = await addEvent();
    await db
      .update(eventDeliveriesTable)
      .set({ status: "failed", attempts: 1, error: "HTTP 429", retryAt: new Date(Date.now() + 1_000) })
      .where(eq(eventDeliveriesTable.eventId, id));
    cancelScheduledRetry(); // a fresh process has no timer armed
    await dispatchPending(); // startup dispatch: nothing is due yet
    expect(fetchMock).not.toHaveBeenCalled();
    await vi.waitFor(async () => expect((await getDelivery(id)).status).toBe("sent"), { timeout: 5_000, interval: 100 });
    expect(idemKeys()).toEqual([`puzzle-event-${id}`]);
    expect((await getDelivery(id)).attempts).toBe(2);
  });

  it("keeps non-429 failures final even after a rate-limit wait", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    fetchMock.mockImplementationOnce(status(429, "", { "Retry-After": "5" })).mockImplementationOnce(status(500, "boom"));
    const id = await addEvent();
    await dispatchPending();
    advanceClock(5_000);
    await dispatchPending();
    advanceClock(10 * 60_000);
    await dispatchPending();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const ev = await getEvent(id);
    expect(ev.notifyStatus).toBe("failed");
    expect((await getDelivery(id)).attempts).toBe(3);
    expect(await retryAt(id)).toBeNull();
  });
});

describe("Retry-After parsing", () => {
  it("reads delta-seconds and HTTP dates, ignoring junk", () => {
    const now = Date.parse("2026-01-01T00:00:00Z");
    expect(parseRetryAfter("30", now)).toBe(30_000);
    expect(parseRetryAfter(" 1.5 ", now)).toBe(1_500);
    expect(parseRetryAfter("Thu, 01 Jan 2026 00:02:00 GMT", now)).toBe(120_000);
    expect(parseRetryAfter("Wed, 31 Dec 2025 00:00:00 GMT", now)).toBe(0);
    expect(parseRetryAfter("soon", now)).toBeNull();
    expect(parseRetryAfter(null, now)).toBeNull();
  });

  it("clamps the wait to between 1s and 1h, and backs off without a header", () => {
    expect(nextRetryDelayMs(0, 1)).toBe(1_000);
    expect(nextRetryDelayMs(10 * 3600_000, 1)).toBe(3600_000);
    expect(nextRetryDelayMs(null, 1)).toBe(30_000);
    expect(nextRetryDelayMs(null, 2)).toBe(60_000);
  });
});
