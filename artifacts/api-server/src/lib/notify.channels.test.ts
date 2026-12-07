/*
 * Channel isolation for multi-channel alert delivery. Each alert has one delivery row per
 * channel; a broken channel (HTTP error, network error, unsafe destination, missing settings)
 * must never stop, delay or duplicate delivery on the others, duplicate checks and restart
 * recovery work per channel, and the alert's overall status (sent / partial / failed / pending /
 * duplicate) reflects all of its channels. Also covers moving old single-channel settings and
 * alert state into the per-channel tables. Runs against the throwaway test schema (see
 * vitest.config.ts) with only the outbound HTTP call faked.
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
import { dispatchPending, getNotificationRow, migrateLegacyEvents, pinnedTlsOptions, recoverInterrupted, resolvePublicHost, summarizeDeliveries, type Channel } from "./notify";

// Literal public IPs keep the SSRF guard happy without any DNS lookup.
const TARGETS: Partial<Record<Channel, string>> = {
  webhook: "https://93.184.216.34/hook",
  ntfy: "https://93.184.216.35/topic",
  slack: "https://93.184.216.36/services/T0/B0/x",
  discord: "https://93.184.216.37/api/webhooks/1/y",
};
const urlChannel = (url: string) => (Object.entries(TARGETS).find(([, u]) => u === url)?.[0] ?? "other") as Channel | "other";

type FetchImpl = (url: string, init: RequestInit) => Promise<Response>;
const fetchMock = vi.fn<FetchImpl>();
const ok = () => Promise.resolve(new Response("ok", { status: 200 }));
const status = (code: number, body = "") => Promise.resolve(new Response(body, { status: code }));

/** Number of requests that reached each channel's receiver. */
function callsTo(ch: Channel): number {
  return fetchMock.mock.calls.filter(([url]) => urlChannel(url) === ch).length;
}

/** Make the given channels' receivers respond with `fail`; everything else succeeds. */
function failOn(channels: Channel[], fail: () => Promise<Response>) {
  fetchMock.mockImplementation((url) => (channels.includes(urlChannel(url) as Channel) ? fail() : ok()));
}

async function configure(over: Partial<NotificationSettingsRow> = {}) {
  const row = { id: 1, enabled: true, channel: "webhook", target: null, telegramChatId: null, emailTo: null, emailFrom: null, includeWarnings: false, ...over };
  await db.insert(notificationSettingsTable).values(row).onConflictDoUpdate({ target: notificationSettingsTable.id, set: row });
}

async function setChannel(channel: Channel, over: Partial<NotificationChannelRow> = {}) {
  const row = { channel, enabled: true, target: TARGETS[channel] ?? null, ...over };
  await db.insert(notificationChannelsTable).values(row).onConflictDoUpdate({ target: notificationChannelsTable.channel, set: row });
}

let txSeq = 0;
async function addEvent(over: Partial<typeof puzzleEventsTable.$inferInsert> = {}, deliveries: Partial<Record<Channel, Partial<EventDelivery>>> = { webhook: {} }): Promise<number> {
  const [row] = await db
    .insert(puzzleEventsTable)
    .values({ puzzleNumber: 71, kind: "pubkey_exposed", severity: "critical", message: "Public key exposed", txid: `ctx${++txSeq}`, notifyStatus: "pending", ...over })
    .returning({ id: puzzleEventsTable.id });
  const rows = Object.entries(deliveries).map(([channel, d]) => ({ eventId: row!.id, channel, status: "pending", ...d }));
  if (rows.length) await db.insert(eventDeliveriesTable).values(rows);
  return row!.id;
}

/** Let rate-limited deliveries be retried now instead of after their Retry-After / backoff wait. */
const makeRetriesDue = () => db.update(eventDeliveriesTable).set({ retryAt: null }).where(eq(eventDeliveriesTable.status, "failed"));

const pendingOn = (...channels: Channel[]) => Object.fromEntries(channels.map((c) => [c, {}])) as Partial<Record<Channel, Partial<EventDelivery>>>;

describe("notification destination DNS pinning", () => {
  it("keeps the checked public IP even if a later DNS lookup would return a private address", async () => {
    let lookups = 0;
    const resolver = vi.fn(async () => {
      lookups++;
      return [{ address: lookups === 1 ? "93.184.216.34" : "127.0.0.1", family: 4 }];
    }) as unknown as typeof import("node:dns/promises").lookup;
    const destination = await resolvePublicHost("https://changing.example/hook", resolver);
    expect(lookups).toBe(1);
    expect(pinnedTlsOptions(destination)).toMatchObject({
      host: "93.184.216.34",
      port: 443,
      servername: "changing.example",
      rejectUnauthorized: true,
    });
  });

  it.each(["127.0.0.1", "10.0.0.8", "169.254.1.2", "192.168.1.1", "::1", "fd00::1"])(
    "rejects private or local destination %s",
    async (address) => {
      const resolver = vi.fn(async () => [{ address, family: address.includes(":") ? 6 : 4 }]) as unknown as typeof import("node:dns/promises").lookup;
      await expect(resolvePublicHost("https://notify.example/hook", resolver)).rejects.toThrow("public internet address");
    },
  );

  it("rejects a hostname when any DNS answer points to a private network", async () => {
    const resolver = vi.fn(async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "169.254.1.10", family: 4 },
    ]) as unknown as typeof import("node:dns/promises").lookup;
    await expect(resolvePublicHost("https://mixed.example/hook", resolver)).rejects.toThrow("public internet address");
  });
});

async function getEvent(id: number): Promise<PuzzleEvent> {
  const [row] = await db.select().from(puzzleEventsTable).where(eq(puzzleEventsTable.id, id));
  return row!;
}

async function getDelivery(id: number, channel: Channel): Promise<EventDelivery | undefined> {
  const [row] = await db.select().from(eventDeliveriesTable).where(and(eq(eventDeliveriesTable.eventId, id), eq(eventDeliveriesTable.channel, channel)));
  return row;
}

async function deliveriesOf(id: number): Promise<Record<string, string>> {
  const rows = await db.select().from(eventDeliveriesTable).where(eq(eventDeliveriesTable.eventId, id));
  return Object.fromEntries(rows.map((r) => [r.channel, r.status]));
}

async function getChannel(ch: Channel): Promise<NotificationChannelRow | undefined> {
  const [row] = await db.select().from(notificationChannelsTable).where(eq(notificationChannelsTable.channel, ch));
  return row;
}

beforeEach(async () => {
  await db.delete(eventDeliveriesTable);
  await db.delete(puzzleEventsTable);
  await db.delete(notificationChannelsTable);
  await db.delete(notificationSettingsTable);
  await configure();
  for (const ch of ["webhook", "ntfy", "slack"] as const) await setChannel(ch);
  fetchMock.mockReset();
  fetchMock.mockImplementation(ok);
  vi.stubGlobal("fetch", fetchMock);
});

/** Move the clock past a rate-limit wait (Date only; real timers keep running). */
function advanceClock(ms: number) {
  const now = Date.now();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now + ms);
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

afterAll(async () => {
  await pool.end();
});

describe("one failing channel among several", () => {
  it("a Slack 404 leaves the other channels delivered exactly once, even across repeated dispatches", async () => {
    failOn(["slack"], () => status(404, "no_service"));
    const id = await addEvent({}, pendingOn("webhook", "ntfy", "slack"));
    for (let i = 0; i < 4; i++) await dispatchPending();

    expect(callsTo("webhook")).toBe(1);
    expect(callsTo("ntfy")).toBe(1);
    expect(callsTo("slack")).toBe(1);
    expect(await getDelivery(id, "webhook")).toMatchObject({ status: "sent", attempts: 1, error: null });
    expect(await getDelivery(id, "ntfy")).toMatchObject({ status: "sent", attempts: 1, error: null });
    const slack = (await getDelivery(id, "slack"))!;
    expect(slack).toMatchObject({ status: "failed", attempts: 3, sentAt: null });
    expect(slack.error).toMatch(/HTTP 404/);
    const ev = await getEvent(id);
    expect(ev.notifyStatus).toBe("partial");
    expect(ev.notifiedAt).not.toBeNull();
    expect(ev.notifyError).toMatch(/^slack: HTTP 404/);
  });

  it("records the error on the failing channel only", async () => {
    failOn(["slack"], () => status(404));
    await addEvent({}, pendingOn("webhook", "ntfy", "slack"));
    await dispatchPending();

    const slack = (await getChannel("slack"))!;
    expect(slack.lastDeliveryError).toMatch(/HTTP 404/);
    expect(slack.lastDeliveryAt).toBeNull();
    for (const ch of ["webhook", "ntfy"] as const) {
      const row = (await getChannel(ch))!;
      expect(row.lastDeliveryError).toBeNull();
      expect(row.lastDeliveryAt).not.toBeNull();
    }
  });

  it("a channel failing for every alert never stops the others from getting each alert once", async () => {
    failOn(["ntfy"], () => status(500));
    const ids = [await addEvent({}, pendingOn("webhook", "ntfy", "slack")), await addEvent({}, pendingOn("webhook", "ntfy", "slack")), await addEvent({}, pendingOn("webhook", "ntfy", "slack"))];
    await dispatchPending();
    await dispatchPending();

    expect(callsTo("webhook")).toBe(3);
    expect(callsTo("slack")).toBe(3);
    expect(callsTo("ntfy")).toBe(3);
    for (const id of ids) {
      expect(await deliveriesOf(id)).toEqual({ webhook: "sent", ntfy: "failed", slack: "sent" });
      expect((await getEvent(id)).notifyStatus).toBe("partial");
    }
  });

  it.each([
    ["a network error", () => Promise.reject(new Error("ECONNRESET")), /may have been delivered/],
    ["a redirect", () => Promise.resolve(new Response(null, { status: 302, headers: { Location: "https://example.com" } })), /redirects are not followed/],
  ])("%s on one channel does not affect the others", async (_label, fail, err) => {
    failOn(["ntfy"], fail);
    const id = await addEvent({}, pendingOn("webhook", "ntfy", "slack"));
    await dispatchPending();
    expect(await deliveriesOf(id)).toEqual({ webhook: "sent", ntfy: "failed", slack: "sent" });
    expect((await getDelivery(id, "ntfy"))!.error).toMatch(err);
    expect(callsTo("webhook")).toBe(1);
    expect(callsTo("slack")).toBe(1);
  });

  it("a channel that times out does not stop the channels after it", async () => {
    let started!: () => void;
    const fetchStarted = new Promise<void>((r) => (started = r));
    // "ntfy" sorts before "slack" and "webhook", so both are attempted after the hang.
    fetchMock.mockImplementation((url, init) =>
      urlChannel(url) === "ntfy"
        ? new Promise((_res, rej) => {
            init.signal!.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")));
            started();
          })
        : ok(),
    );
    const id = await addEvent({}, pendingOn("webhook", "ntfy", "slack"));

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const run = dispatchPending();
    await fetchStarted;
    await vi.advanceTimersByTimeAsync(15_000);
    await run;
    vi.useRealTimers();
    await dispatchPending();

    expect(await deliveriesOf(id)).toEqual({ webhook: "sent", ntfy: "failed", slack: "sent" });
    expect(await getDelivery(id, "ntfy")).toMatchObject({ attempts: 3 });
    expect(callsTo("ntfy")).toBe(1);
    expect((await getEvent(id)).notifyStatus).toBe("partial");
  });

  it("an internal-address destination on one channel is refused without blocking the others", async () => {
    await setChannel("discord", { target: "https://127.0.0.1/api/webhooks/1/y" });
    const id = await addEvent({}, pendingOn("discord", "webhook"));
    await dispatchPending();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([TARGETS.webhook]);
    expect(await deliveriesOf(id)).toEqual({ discord: "failed", webhook: "sent" });
    expect((await getDelivery(id, "discord"))!.error).toMatch(/public internet address/);
  });

  it("a channel missing its settings fails before contacting anyone and the next channel still sends", async () => {
    // "email" is attempted first; with no recipient it fails without any request.
    await setChannel("email", { target: "re_testkey_1234567890", emailTo: null });
    const id = await addEvent({}, pendingOn("email", "webhook"));
    await dispatchPending();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([TARGETS.webhook]);
    expect(await deliveriesOf(id)).toEqual({ email: "failed", webhook: "sent" });
    expect(await getDelivery(id, "email")).toMatchObject({ attempts: 3 });
    expect((await getEvent(id)).notifyStatus).toBe("partial");
  });

  it("an alert is failed overall only when every channel failed", async () => {
    failOn(["webhook", "ntfy", "slack"], () => status(500));
    const id = await addEvent({}, pendingOn("webhook", "ntfy", "slack"));
    await dispatchPending();
    const ev = await getEvent(id);
    expect(ev.notifyStatus).toBe("failed");
    expect(ev.notifiedAt).toBeNull();
  });

  it("a rate-limited channel keeps the alert pending until its retries run out, then partial", async () => {
    failOn(["slack"], () => status(429));
    const id = await addEvent({}, pendingOn("webhook", "slack"));
    await dispatchPending();
    expect((await getEvent(id)).notifyStatus).toBe("pending");
    advanceClock(120_000);
    await dispatchPending();
    expect((await getEvent(id)).notifyStatus).toBe("pending");
    advanceClock(120_000);
    await dispatchPending();
    expect((await getEvent(id)).notifyStatus).toBe("partial");
    advanceClock(120_000);
    await dispatchPending();
    expect(callsTo("slack")).toBe(3);
    expect(callsTo("webhook")).toBe(1);
  });
});

describe("per-channel duplicate check", () => {
  it("an alert already sent on every channel is a duplicate overall and nothing is sent", async () => {
    await addEvent({ txid: "same", notifyStatus: "sent" }, { webhook: { status: "sent" }, ntfy: { status: "sent" } });
    const again = await addEvent({ txid: "same" }, pendingOn("webhook", "ntfy"));
    await dispatchPending();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await deliveriesOf(again)).toEqual({ webhook: "duplicate", ntfy: "duplicate" });
    expect((await getEvent(again)).notifyStatus).toBe("duplicate");
  });

  it("an earlier copy still being sent on one channel only blocks that channel", async () => {
    await addEvent({ txid: "same", notifyStatus: "sending" }, { ntfy: { status: "sending" } });
    const again = await addEvent({ txid: "same" }, pendingOn("webhook", "ntfy"));
    await dispatchPending();
    expect(callsTo("ntfy")).toBe(0);
    expect(callsTo("webhook")).toBe(1);
    expect(await deliveriesOf(again)).toEqual({ webhook: "sent", ntfy: "duplicate" });
    expect((await getEvent(again)).notifyStatus).toBe("sent");
  });

  it("two identical new alerts go out once per channel, even when one channel fails", async () => {
    failOn(["slack"], () => status(404));
    const first = await addEvent({ txid: "same" }, pendingOn("webhook", "slack"));
    const second = await addEvent({ txid: "same" }, pendingOn("webhook", "slack"));
    await dispatchPending();
    await dispatchPending();
    expect(callsTo("webhook")).toBe(1);
    expect(await deliveriesOf(first)).toEqual({ webhook: "sent", slack: "failed" });
    expect((await deliveriesOf(second)).webhook).toBe("duplicate");
  });

  it.each([
    ["a network error", () => Promise.reject(new Error("ECONNRESET"))],
    ["an HTTP 500", () => status(500)],
    ["an HTTP 404", () => status(404)],
  ])("an earlier copy that failed with %s may have arrived, so the same alert is not resent on that channel", async (_label, fail) => {
    failOn(["ntfy"], fail);
    const first = await addEvent({ txid: "same" }, pendingOn("ntfy"));
    await dispatchPending();
    expect(await getDelivery(first, "ntfy")).toMatchObject({ status: "failed", mayHaveArrived: true });

    fetchMock.mockImplementation(ok);
    const again = await addEvent({ txid: "same" }, pendingOn("ntfy", "webhook"));
    await dispatchPending();
    expect(callsTo("ntfy")).toBe(1);
    expect(callsTo("webhook")).toBe(1);
    expect(await deliveriesOf(again)).toEqual({ ntfy: "duplicate", webhook: "sent" });
  });

  it("an earlier copy that timed out is treated as delivered", async () => {
    let started!: () => void;
    const fetchStarted = new Promise<void>((r) => (started = r));
    fetchMock.mockImplementation(
      (_url, init) =>
        new Promise((_res, rej) => {
          init.signal!.addEventListener("abort", () => rej(new DOMException("aborted", "AbortError")));
          started();
        }),
    );
    const first = await addEvent({ txid: "same" }, pendingOn("ntfy"));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const run = dispatchPending();
    await fetchStarted;
    await vi.advanceTimersByTimeAsync(15_000);
    await run;
    vi.useRealTimers();
    expect((await getDelivery(first, "ntfy"))!.error).toMatch(/Timed out/);

    fetchMock.mockImplementation(ok);
    const again = await addEvent({ txid: "same" }, pendingOn("ntfy"));
    await dispatchPending();
    expect(callsTo("ntfy")).toBe(1);
    expect(await deliveriesOf(again)).toEqual({ ntfy: "duplicate" });
    expect((await getEvent(again)).notifyStatus).toBe("duplicate");
  });

  it("an earlier copy interrupted by a restart mid-send is treated as delivered", async () => {
    await addEvent({ txid: "same", notifyStatus: "sending" }, { ntfy: { status: "sending", attempts: 1 } });
    await recoverInterrupted();
    const again = await addEvent({ txid: "same" }, pendingOn("ntfy"));
    await dispatchPending();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await deliveriesOf(again)).toEqual({ ntfy: "duplicate" });
  });

  it("an earlier failure stored before this check existed is treated as possibly delivered", async () => {
    // Rows written before the column existed get its default; they must stay conservative.
    await addEvent({ txid: "same", notifyStatus: "failed" }, { ntfy: { status: "failed", attempts: 3, error: "HTTP 500" } });
    const again = await addEvent({ txid: "same" }, pendingOn("ntfy"));
    await dispatchPending();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await deliveriesOf(again)).toEqual({ ntfy: "duplicate" });
  });

  it("an earlier copy refused with HTTP 429 until its retries ran out never arrived, so the same alert is still sent", async () => {
    failOn(["ntfy"], () => status(429));
    const first = await addEvent({ txid: "same" }, pendingOn("ntfy"));
    for (let i = 0; i < 3; i++) {
      await makeRetriesDue();
      await dispatchPending();
    }
    expect(await getDelivery(first, "ntfy")).toMatchObject({ status: "failed", attempts: 3, mayHaveArrived: false });
    expect(callsTo("ntfy")).toBe(3);

    fetchMock.mockImplementation(ok);
    const again = await addEvent({ txid: "same" }, pendingOn("ntfy"));
    await dispatchPending();
    await dispatchPending();
    expect(callsTo("ntfy")).toBe(4);
    expect(await deliveriesOf(again)).toEqual({ ntfy: "sent" });
  });

  it("an earlier copy that was never sent (internal address) does not block the same alert later", async () => {
    await setChannel("discord", { target: "https://127.0.0.1/api/webhooks/1/y" });
    const first = await addEvent({ txid: "same" }, pendingOn("discord"));
    await dispatchPending();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await getDelivery(first, "discord")).toMatchObject({ status: "failed", mayHaveArrived: false });

    await setChannel("discord");
    const again = await addEvent({ txid: "same" }, pendingOn("discord"));
    await dispatchPending();
    expect(callsTo("discord")).toBe(1);
    expect(await deliveriesOf(again)).toEqual({ discord: "sent" });
  });

  it("an alert still being retried after a 429 is sent at most once across both copies", async () => {
    let refuse = true;
    fetchMock.mockImplementation((url) => (urlChannel(url) === "ntfy" && refuse ? status(429) : ok()));
    const first = await addEvent({ txid: "same" }, pendingOn("ntfy"));
    await dispatchPending();
    refuse = false;
    await makeRetriesDue();
    const again = await addEvent({ txid: "same" }, pendingOn("ntfy"));
    await dispatchPending();
    await dispatchPending();
    expect(callsTo("ntfy")).toBe(2);
    expect(await deliveriesOf(first)).toEqual({ ntfy: "sent" });
    expect(await deliveriesOf(again)).toEqual({ ntfy: "duplicate" });
  });

  it("a duplicate on one channel does not hide a failure on another", async () => {
    failOn(["ntfy"], () => status(500));
    await addEvent({ txid: "same", notifyStatus: "sent" }, { webhook: { status: "sent" } });
    const again = await addEvent({ txid: "same" }, pendingOn("webhook", "ntfy"));
    await dispatchPending();
    expect(await deliveriesOf(again)).toEqual({ webhook: "duplicate", ntfy: "failed" });
    expect((await getEvent(again)).notifyStatus).toBe("failed");
  });
});

describe("restart in the middle of sending", () => {
  it("marks only the interrupted channel final; the delivered one stays sent", async () => {
    const sentAt = new Date(Date.now() - 60_000);
    const id = await addEvent({ notifyStatus: "sending" }, { webhook: { status: "sent", attempts: 1, sentAt }, ntfy: { status: "sending", attempts: 1 } });
    await recoverInterrupted();
    await dispatchPending();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(await getDelivery(id, "webhook")).toMatchObject({ status: "sent", attempts: 1, sentAt });
    const ntfy = (await getDelivery(id, "ntfy"))!;
    expect(ntfy).toMatchObject({ status: "failed", attempts: 3 });
    expect(ntfy.error).toMatch(/Interrupted/);
    expect((await getEvent(id)).notifyStatus).toBe("partial");
  });

  it("still delivers the channels that had not started yet, exactly once", async () => {
    const id = await addEvent({ notifyStatus: "sending" }, { ntfy: { status: "sending", attempts: 1 }, slack: {}, webhook: {} });
    await recoverInterrupted();
    await dispatchPending();
    await dispatchPending();

    expect(callsTo("ntfy")).toBe(0);
    expect(callsTo("slack")).toBe(1);
    expect(callsTo("webhook")).toBe(1);
    expect(await deliveriesOf(id)).toEqual({ ntfy: "failed", slack: "sent", webhook: "sent" });
    expect((await getEvent(id)).notifyStatus).toBe("partial");
  });

  it("leaves a rate-limited channel's remaining retries intact", async () => {
    const id = await addEvent({ notifyStatus: "sending" }, { webhook: { status: "sending", attempts: 1 }, ntfy: { status: "failed", attempts: 1, error: "HTTP 429" } });
    await recoverInterrupted();
    expect(await getDelivery(id, "ntfy")).toMatchObject({ status: "failed", attempts: 1 });
    expect((await getEvent(id)).notifyStatus).toBe("pending");

    await dispatchPending();
    expect(callsTo("webhook")).toBe(0);
    expect(callsTo("ntfy")).toBe(1);
    expect(await deliveriesOf(id)).toEqual({ webhook: "failed", ntfy: "sent" });
    expect((await getEvent(id)).notifyStatus).toBe("partial");
  });

  it("an alert interrupted on every channel ends as failed and is never resent", async () => {
    const id = await addEvent({ notifyStatus: "sending" }, { webhook: { status: "sending", attempts: 1 }, ntfy: { status: "sending", attempts: 1 } });
    await recoverInterrupted();
    await recoverInterrupted();
    await dispatchPending();
    expect(fetchMock).not.toHaveBeenCalled();
    expect((await getEvent(id)).notifyStatus).toBe("failed");
  });
});

describe("moving old single-channel settings", () => {
  it("carries every saved field of the old destination into the channel list and clears the old copy", async () => {
    await db.delete(notificationChannelsTable);
    const testedAt = new Date(Date.now() - 3600_000);
    const token = "123456789:AAbbccddeeffgghhiijjkkllmmnnooppqq";
    await configure({ channel: "telegram", target: token, telegramChatId: "987654321", lastTestAt: testedAt, lastTestOk: false, lastTestError: "HTTP 401" });

    const s = await getNotificationRow();
    expect(s).toMatchObject({ enabled: true, target: null, telegramChatId: null, lastTestAt: null, lastTestOk: null, lastTestError: null });
    const rows = await db.select().from(notificationChannelsTable);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ channel: "telegram", enabled: true, target: token, telegramChatId: "987654321", lastTestAt: testedAt, lastTestOk: false, lastTestError: "HTTP 401" });
  });

  it("carries an old email destination's recipient and sender", async () => {
    await db.delete(notificationChannelsTable);
    await configure({ channel: "email", target: "re_testkey_1234567890", emailTo: "me@example.com", emailFrom: "Alerts <a@example.com>" });
    const s = await getNotificationRow();
    expect(s).toMatchObject({ target: null, emailTo: null, emailFrom: null });
    expect(await getChannel("email")).toMatchObject({ enabled: true, target: "re_testkey_1234567890", emailTo: "me@example.com", emailFrom: "Alerts <a@example.com>" });
  });

  it("never overwrites a destination already saved in the channel list", async () => {
    await configure({ channel: "webhook", target: "https://93.184.216.99/old" });
    await getNotificationRow();
    expect((await getChannel("webhook"))!.target).toBe(TARGETS.webhook);
    expect((await getNotificationRow()).target).toBeNull();
  });

  it("is a no-op once migrated", async () => {
    await db.delete(notificationChannelsTable);
    await configure({ channel: "slack", target: TARGETS.slack });
    await getNotificationRow();
    await setChannel("slack", { enabled: false });
    await getNotificationRow();
    const rows = await db.select().from(notificationChannelsTable);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ channel: "slack", enabled: false });
  });
});

describe("moving old single-channel alert state", () => {
  /** An event as the old single-channel code stored it: state only on the event row. */
  const addLegacy = (over: Partial<typeof puzzleEventsTable.$inferInsert> = {}) => addEvent(over, {});

  it("copies status, attempts, error and sent time onto the old channel only", async () => {
    const sentAt = new Date(Date.now() - 600_000);
    const sent = await addLegacy({ notifyStatus: "sent", notifyAttempts: 1, notifiedAt: sentAt });
    const refused = await addLegacy({ notifyStatus: "failed", notifyAttempts: 1, notifyError: "HTTP 429" });
    const dup = await addLegacy({ notifyStatus: "duplicate" });
    const skipped = await addLegacy({ notifyStatus: "skipped" });

    await migrateLegacyEvents();

    expect(await deliveriesOf(sent)).toEqual({ webhook: "sent" });
    expect(await getDelivery(sent, "webhook")).toMatchObject({ attempts: 1, sentAt });
    expect(await getDelivery(refused, "webhook")).toMatchObject({ status: "failed", attempts: 1, error: "HTTP 429" });
    expect(await deliveriesOf(dup)).toEqual({ webhook: "duplicate" });
    expect(await deliveriesOf(skipped)).toEqual({});
  });

  it("is idempotent and never adds rows for alerts that already have per-channel rows", async () => {
    const legacy = await addLegacy({ notifyStatus: "sent", notifyAttempts: 1, notifiedAt: new Date() });
    const modern = await addEvent({}, pendingOn("ntfy"));
    await migrateLegacyEvents();
    await migrateLegacyEvents();
    await recoverInterrupted();
    await dispatchPending();

    expect(await deliveriesOf(legacy)).toEqual({ webhook: "sent" });
    expect(Object.keys(await deliveriesOf(modern))).toEqual(["ntfy"]);
    expect(callsTo("webhook")).toBe(0);
    expect(callsTo("ntfy")).toBe(1);
  });

  it("does nothing when the old channel name is not a known channel", async () => {
    await configure({ channel: "pager" });
    const legacy = await addLegacy();
    await migrateLegacyEvents();
    expect(await deliveriesOf(legacy)).toEqual({});
  });

  it("an old pending alert goes to its original channel only, even if that channel now fails", async () => {
    failOn(["webhook"], () => status(500));
    const id = await addLegacy();
    await recoverInterrupted();
    await dispatchPending();
    await dispatchPending();
    expect(callsTo("webhook")).toBe(1);
    expect(callsTo("ntfy")).toBe(0);
    expect(callsTo("slack")).toBe(0);
    expect(await deliveriesOf(id)).toEqual({ webhook: "failed" });
    expect((await getEvent(id)).notifyStatus).toBe("failed");
  });
});

describe("overall alert status", () => {
  it.each([
    [["sent", "sent", "sent"], "sent"],
    [["sent", "failed", "sent"], "partial"],
    [["failed", "failed"], "failed"],
    [["sent", "skipped"], "sent"],
    [["failed", "skipped"], "failed"],
    [["failed", "duplicate"], "failed"],
    [["sent", "duplicate", "failed"], "partial"],
    [["sent", "sending"], "sending"],
    [["failed", "pending"], "pending"],
    [["skipped", "skipped"], "skipped"],
    [["duplicate", "duplicate"], "duplicate"],
  ])("%j -> %s", (statuses, expected) => {
    expect(summarizeDeliveries(statuses, "pending")).toBe(expected);
  });
});
