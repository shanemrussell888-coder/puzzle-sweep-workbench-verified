/* Real SQL regressions for bounded notification maintenance; outbound delivery is forbidden. */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  db, pool, eventDeliveriesTable, notificationSettingsTable, notificationChannelsTable,
  puzzleEventsTable, scanRunsTable,
} from "@workspace/db";
import { eq, sql } from "drizzle-orm";
import {
  cancelScheduledRetry, dispatchPending, migrateLegacyEvents, recoverInterrupted,
  refreshEventStatus, summarizeDeliveries,
} from "./notify";

beforeEach(async () => {
  await db.delete(eventDeliveriesTable);
  await db.delete(puzzleEventsTable);
  await db.delete(notificationChannelsTable);
  await db.delete(notificationSettingsTable);
  await db.insert(notificationSettingsTable).values({ id: 1, enabled: false, channel: "webhook" });
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("No HTTP expected"); }));
});

afterEach(() => {
  cancelScheduledRetry();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
afterAll(() => pool.end());

async function events(count: number, status = "pending", old = false) {
  return db.insert(puzzleEventsTable).values(Array.from({ length: count }, () => ({
    puzzleNumber: 71, kind: "pubkey_exposed", severity: "critical", message: "Test",
    notifyStatus: status, createdAt: new Date(Date.now() - (old ? 7 * 3600_000 : 0)),
  }))).returning({ id: puzzleEventsTable.id });
}

async function marker() {
  const [row] = await db.select().from(notificationSettingsTable).where(eq(notificationSettingsTable.id, 1));
  return row!.legacyDeliveriesV1At;
}

describe("startup-only legacy delivery backfill", () => {
  it("commits once even when disabled and remembers completion across module reloads", async () => {
    const [legacy] = await events(1, "sent");
    await migrateLegacyEvents();
    const completedAt = await marker();
    expect(completedAt).toBeInstanceOf(Date);
    const [later] = await events(1, "sent");
    vi.resetModules();
    const reloaded = await import("./notify");
    await reloaded.migrateLegacyEvents();
    expect(await marker()).toEqual(completedAt);
    expect((await db.select().from(eventDeliveriesTable)).map((r) => r.eventId)).toEqual([legacy!.id]);
    expect(later!.id).not.toBe(legacy!.id);
  });

  it("never backfills during normal dispatch, disabled or enabled", async () => {
    await events(1, "sent");
    await dispatchPending();
    await db.update(notificationSettingsTable).set({ enabled: true });
    await db.insert(notificationChannelsTable).values({ channel: "webhook", enabled: true, target: "https://93.184.216.34/hook" });
    await dispatchPending();
    expect(await marker()).toBeNull();
    expect(await db.select().from(eventDeliveriesTable)).toEqual([]);
  });

  it("rolls back the backfill if writing the marker fails and retries safely", async () => {
    await events(1, "sent");
    // The marker update is the only UPDATE issued by this transaction.
    const original = db.transaction.bind(db);
    const spy = vi.spyOn(db, "transaction").mockImplementationOnce((action) =>
      original(async (tx) => {
        vi.spyOn(tx, "update").mockImplementationOnce(() => { throw new Error("marker write failed"); });
        return action(tx);
      }),
    );
    await expect(migrateLegacyEvents()).rejects.toThrow("marker write failed");
    spy.mockRestore();
    expect(await marker()).toBeNull();
    expect(await db.select().from(eventDeliveriesTable)).toEqual([]);
    await migrateLegacyEvents();
    expect(await marker()).not.toBeNull();
    expect(await db.select().from(eventDeliveriesTable)).toHaveLength(1);
  });

  it("serializes simultaneous startup backfills", async () => {
    await events(20, "sent");
    await Promise.all([migrateLegacyEvents(), migrateLegacyEvents(), migrateLegacyEvents()]);
    expect(await marker()).not.toBeNull();
    expect(await db.select().from(eventDeliveriesTable)).toHaveLength(20);
  });
});

describe("batched status reconciliation", () => {
  it("uses two reads and one write for 50 events, ignoring repeated and missing IDs", async () => {
    const rows = await events(50);
    await db.insert(eventDeliveriesTable).values(rows.map(({ id }) => ({ eventId: id, channel: "webhook", status: "sent" })));
    const select = vi.spyOn(db, "select");
    const execute = vi.spyOn(db, "execute");
    const update = vi.spyOn(db, "update");
    await refreshEventStatus([...rows.map((r) => r.id), ...rows.map((r) => r.id), -1]);
    expect(select).toHaveBeenCalledTimes(2);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(update).not.toHaveBeenCalled();
    select.mockRestore();
    expect((await db.select().from(puzzleEventsTable)).every((e) => e.notifyStatus === "sent")).toBe(true);
  });

  it("preserves all summary precedence, counts retryable failures as pending, and skips unchanged rows", async () => {
    const cases = [
      ["sent", "sent"], ["sent", "failed"], ["sending", "pending"], ["pending", "sent"],
      ["failed", "failed"], ["duplicate", "skipped"], ["skipped", "skipped"], [],
    ];
    const rows = await events(cases.length + 1);
    const deliveries = cases.flatMap((statuses, i) => statuses.map((status, j) => ({
      eventId: rows[i]!.id, channel: j ? "ntfy" : "webhook", status, attempts: 3,
    })));
    deliveries.push({ eventId: rows.at(-1)!.id, channel: "webhook", status: "failed", attempts: 1 });
    await db.insert(eventDeliveriesTable).values(deliveries);
    await refreshEventStatus(rows.map((r) => r.id));
    const result = await db.select().from(puzzleEventsTable).orderBy(puzzleEventsTable.id);
    expect(result.map((r) => r.notifyStatus)).toEqual([
      ...cases.map((statuses) => summarizeDeliveries(statuses, "pending")), "pending",
    ]);
    const write = vi.spyOn(db, "execute");
    await refreshEventStatus(rows.map((r) => r.id));
    await refreshEventStatus([]);
    expect(write).not.toHaveBeenCalled();
  });

  it("chunks more than 500 distinct events instead of issuing per-event statements", async () => {
    const rows = await events(1001);
    await db.insert(eventDeliveriesTable).values(rows.map(({ id }) => ({ eventId: id, channel: "webhook", status: "sent" })));
    const select = vi.spyOn(db, "select");
    const execute = vi.spyOn(db, "execute");
    await refreshEventStatus(rows.map((r) => r.id));
    expect(select).toHaveBeenCalledTimes(6);
    expect(execute).toHaveBeenCalledTimes(3);
  });

  it.each(["expiry", "recovery"])("drains a large %s backlog in bounded transactions without sending", async (mode) => {
    const rows = await events(1001, mode === "expiry" ? "pending" : "sending", true);
    await db.insert(eventDeliveriesTable).values(rows.map(({ id }) => ({
      eventId: id, channel: "webhook", status: mode === "expiry" ? "pending" : "sending", attempts: 1,
    })));
    if (mode === "expiry") {
      await db.update(notificationSettingsTable).set({ enabled: true });
      await db.insert(notificationChannelsTable).values({ channel: "webhook", enabled: true, target: "https://93.184.216.34/hook" });
    } else {
      await migrateLegacyEvents();
    }
    const sizes: number[] = [];
    const original = db.transaction.bind(db);
    vi.spyOn(db, "transaction").mockImplementation((action) => original(async (tx) => {
      const select = vi.spyOn(tx, "select");
      const result = await action(tx);
      // Each nonempty maintenance batch reconciles with exactly two reads.
      if (select.mock.calls.length === 2) sizes.push(result as number);
      return result;
    }));
    await (mode === "expiry" ? dispatchPending() : recoverInterrupted());
    expect(sizes).toEqual([500, 500, 1]);
    const state = mode === "expiry" ? "skipped" : "failed";
    expect((await db.select().from(eventDeliveriesTable)).every((d) => d.status === state && (mode === "expiry" || (d.attempts === 3 && d.mayHaveArrived)))).toBe(true);
    expect((await db.select().from(puzzleEventsTable)).every((e) => e.notifyStatus === state)).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });
});

it("defines a usable started_at B-tree index for newest scan queries", async () => {
  // Empty test tables can favor seq scans; force index eligibility, not artificial latency claims.
  await db.transaction(async (tx) => {
    await tx.execute(sql`set local enable_seqscan = off`);
    for (const limit of [1, 30]) {
      const plan = await tx.execute(sql`explain select * from ${scanRunsTable} order by started_at desc limit ${limit}`);
      expect(JSON.stringify(plan.rows)).toContain("scan_runs_started_idx");
      expect(JSON.stringify(plan.rows)).not.toContain('"Sort');
    }
  });
});
