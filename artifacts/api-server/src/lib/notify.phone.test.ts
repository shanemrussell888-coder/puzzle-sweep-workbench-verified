/*
 * SMS / phone-call alerts via the user's own Twilio account. Twilio has no idempotency key, so
 * only its 429 "not processed" refusal may be retried; any other outcome is final. Runs the real
 * dispatch path against the throwaway test schema; only the HTTP call and DNS lookup are faked.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db, eventDeliveriesTable, notificationChannelsTable, notificationSettingsTable, pool, puzzleEventsTable, type NotificationChannelRow } from "@workspace/db";
import { and, eq } from "drizzle-orm";
import { callTwiml, dispatchPending, validatePhone, validateTarget } from "./notify";

vi.mock("node:dns/promises", () => ({ lookup: async () => [{ address: "54.172.60.1", family: 4 }] }));

const SID = "AC" + "0123456789abcdef".repeat(2);
const TOKEN = "fedcba9876543210".repeat(2);
const TO = "+14155550123";
const FROM = "+14155550199";

type FetchImpl = (url: string, init: RequestInit) => Promise<Response>;
const fetchMock = vi.fn<FetchImpl>();
const ok = () => Promise.resolve(new Response(JSON.stringify({ sid: "SM1" }), { status: 201 }));
const status = (code: number) => () => Promise.resolve(new Response("{}", { status: code }));

async function setPhone(over: Partial<NotificationChannelRow> = {}) {
  const row = { channel: "phone", enabled: true, target: TOKEN, twilioAccountSid: SID, phoneTo: TO, phoneFrom: FROM, phoneMode: "sms", ...over };
  await db.insert(notificationChannelsTable).values(row).onConflictDoUpdate({ target: notificationChannelsTable.channel, set: row });
}

let txSeq = 0;
async function addEvent(): Promise<number> {
  const [row] = await db
    .insert(puzzleEventsTable)
    .values({ puzzleNumber: 71, kind: "pubkey_exposed", severity: "critical", message: "Public key exposed", txid: `ptx${++txSeq}`, notifyStatus: "pending" })
    .returning({ id: puzzleEventsTable.id });
  await db.insert(eventDeliveriesTable).values({ eventId: row!.id, channel: "phone", status: "pending" });
  return row!.id;
}

async function delivery(id: number) {
  const [d] = await db.select().from(eventDeliveriesTable).where(and(eq(eventDeliveriesTable.eventId, id), eq(eventDeliveriesTable.channel, "phone")));
  return d!;
}

beforeEach(async () => {
  await db.delete(puzzleEventsTable);
  await db.delete(notificationChannelsTable);
  const s = { id: 1, enabled: true, channel: "webhook", target: null, includeWarnings: false };
  await db.insert(notificationSettingsTable).values(s).onConflictDoUpdate({ target: notificationSettingsTable.id, set: s });
  await setPhone();
  fetchMock.mockReset();
  fetchMock.mockImplementation(ok);
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

/** Move the clock past a rate-limit wait (Date only; real timers keep running). */
function advanceClock(ms: number) {
  const now = Date.now();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now + ms);
}

afterAll(async () => {
  await pool.end();
});

describe("phone alerts via Twilio", () => {
  it("sends one SMS with basic auth and the alert text", async () => {
    const id = await addEvent();
    await dispatchPending();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Messages.json`);
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from(`${SID}:${TOKEN}`).toString("base64")}`);
    const form = new URLSearchParams(String(init.body));
    expect(form.get("To")).toBe(TO);
    expect(form.get("From")).toBe(FROM);
    expect(form.get("Body")).toContain("CRITICAL: puzzle #71");
    expect((await delivery(id)).status).toBe("sent");
    await dispatchPending();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("places a call that reads the alert aloud in call mode", async () => {
    await setPhone({ phoneMode: "call" });
    await addEvent();
    await dispatchPending();
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${SID}/Calls.json`);
    const twiml = new URLSearchParams(String(init.body)).get("Twiml")!;
    expect(twiml).toMatch(/^<Response><Say>CRITICAL: puzzle number 71/);
    expect(twiml).toContain("Repeating.");
  });

  it("retries a 429 but never resends after another error or a timeout", async () => {
    fetchMock.mockImplementationOnce(status(429));
    const retried = await addEvent();
    await dispatchPending();
    expect((await delivery(retried)).status).toBe("failed");
    await dispatchPending();
    expect(fetchMock).toHaveBeenCalledTimes(1); // still waiting out the rate limit
    advanceClock(120_000);
    await dispatchPending();
    expect((await delivery(retried)).status).toBe("sent");
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockReset();
    fetchMock.mockImplementation(status(500));
    const failed = await addEvent();
    await dispatchPending();
    await dispatchPending();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await delivery(failed)).attempts).toBe(3);
  });

  it("escapes the spoken text so alert content cannot inject TwiML", () => {
    const x = callTwiml({ severity: "critical", title: "T", body: "<Dial>+1</Dial> & more", link: null, event: null });
    expect(x).not.toContain("<Dial>");
    expect(x).toContain("&lt;Dial&gt;");
  });

  it("validates credentials and numbers", () => {
    expect(validateTarget("phone", TOKEN, null)).toBeNull();
    expect(validateTarget("phone", "short", null)).toMatch(/Auth Token/);
    expect(validatePhone(SID, TO, FROM, "sms")).toBeNull();
    expect(validatePhone("XX1", TO, FROM, "sms")).toMatch(/Account SID/);
    expect(validatePhone(SID, "4155550123", FROM, "call")).toMatch(/international/);
    expect(validatePhone(SID, TO, TO, "call")).toMatch(/different/);
    expect(validatePhone(SID, TO, FROM, "fax")).toMatch(/text message or phone call/);
  });
});
