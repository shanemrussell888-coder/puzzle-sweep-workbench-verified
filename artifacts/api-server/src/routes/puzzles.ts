/*
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 */
import { Router, type IRouter } from "express";
import { db, puzzleStateTable, puzzleEventsTable, scanRunsTable, monitorAuditTable, notificationSettingsTable, notificationChannelsTable, type PuzzleState, type ScanRun } from "@workspace/db";
import { and, desc, eq, lt, sql } from "drizzle-orm";
import {
  ListPuzzlesResponse,
  GetPuzzleParams,
  GetPuzzleResponse,
  GetMonitorSummaryResponse,
  ListAlertsResponse,
  AcknowledgeAlertParams,
  AcknowledgeAlertResponse,
  ListScanRunsResponse,
  TriggerScanResponse,
  GetMonitorSettingsResponse,
  UpdateMonitorSettingsBody,
  UpdateMonitorSettingsResponse,
  GetNotificationSettingsResponse,
  UpdateNotificationSettingsBody,
  UpdateNotificationSettingsResponse,
  SendTestNotificationBody,
  SendTestNotificationResponse,
} from "@workspace/api-zod";
import { PUZZLES, getPuzzle, type PuzzleInfo } from "@workspace/btc-core";
import { assertPublicHost, getChannelRows, getNotificationRow, publicSettings, sendTest, validateEmail, validatePhone, validateTarget, dispatchPending, deliveriesFor, type Channel } from "../lib/notify";
import { getSettings, saveSettings, startScan, riskLevel, isSolved, nextScanAt } from "../lib/monitor";
import { monitorAccess, requireMonitorOwner, hasMonitorOwnerRole } from "../middlewares/monitor-owner";
import { notificationStatus } from "../lib/notification-visibility";
import { auditMonitorAction } from "../lib/monitor-audit";

const router: IRouter = Router();
router.get("/monitor/access", monitorAccess);
// Protect every monitor mutation, including notification routes restored on main.
router.use("/monitor", (req, res, next) => {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  return requireMonitorOwner(req, res, next);
});

function toStatus(p: PuzzleInfo, s: PuzzleState | undefined) {
  return {
    number: p.number,
    address: p.address,
    bits: p.bits,
    rangeStartHex: p.rangeStartHex,
    rangeEndHex: p.rangeEndHex,
    rewardBtc: p.rewardBtc,
    solved: isSolved(p, s),
    privateKeyHex: p.privateKeyHex,
    pubkeyExposed: (s?.pubkeyExposed ?? false) || p.publicKeyHex !== null,
    publicKeyHex: s?.publicKeyHex ?? p.publicKeyHex,
    balanceSats: s?.balanceSats ?? null,
    txCount: s?.txCount ?? null,
    mempoolActivity: s?.mempoolActivity ?? false,
    lastActivityAt: s?.lastActivityAt ?? null,
    lastCheckedAt: s?.lastCheckedAt ?? null,
    sourcesAgree: s?.sourcesAgree ?? null,
    riskLevel: riskLevel(p, s),
  };
}

function runOut(r: ScanRun) {
  return { ...r, sourcesUsed: r.sourcesUsed ?? [] };
}

async function stateMap() {
  return new Map((await db.select().from(puzzleStateTable)).map((s) => [s.number, s]));
}

router.get("/puzzles", async (_req, res) => {
  const m = await stateMap();
  res.json(ListPuzzlesResponse.parse(PUZZLES.map((p) => toStatus(p, m.get(p.number)))));
});

router.get("/puzzles/:number", async (req, res) => {
  const parsed = GetPuzzleParams.safeParse(req.params);
  const p = parsed.success ? getPuzzle(parsed.data.number) : null;
  if (!p) {
    res.status(404).json({ error: "Puzzle not found (valid numbers are 1–160)" });
    return;
  }
  const [s] = await db.select().from(puzzleStateTable).where(eq(puzzleStateTable.number, p.number));
  const events = await db.select().from(puzzleEventsTable).where(eq(puzzleEventsTable.puzzleNumber, p.number)).orderBy(desc(puzzleEventsTable.createdAt)).limit(100);
  res.json(GetPuzzleResponse.parse({ puzzle: toStatus(p, s), events }));
});

router.get("/monitor/summary", async (_req, res) => {
  const [m, settings, [unack], [crit], [last]] = await Promise.all([
    stateMap(),
    getSettings(),
    db.select({ n: sql<number>`count(*)::int` }).from(puzzleEventsTable).where(eq(puzzleEventsTable.acknowledged, false)),
    db
      .select({ n: sql<number>`count(*)::int` })
      .from(puzzleEventsTable)
      .where(and(eq(puzzleEventsTable.acknowledged, false), eq(puzzleEventsTable.severity, "critical"))),
    db.select().from(scanRunsTable).orderBy(desc(scanRunsTable.startedAt)).limit(1),
  ]);
  const statuses = PUZZLES.map((p) => toStatus(p, m.get(p.number)));
  const unsolved = statuses.filter((s) => !s.solved);
  const remainingTenths = unsolved.reduce((a, s) => a + s.number, 0);
  res.json(
    GetMonitorSummaryResponse.parse({
      totalPuzzles: statuses.length,
      solvedCount: statuses.length - unsolved.length,
      unsolvedCount: unsolved.length,
      exposedUnsolvedCount: unsolved.filter((s) => s.pubkeyExposed).length,
      unacknowledgedAlerts: unack?.n ?? 0,
      criticalAlerts: crit?.n ?? 0,
      remainingRewardBtc: `${Math.floor(remainingTenths / 10)}.${remainingTenths % 10}`,
      lastScan: last ? runOut(last) : null,
      nextScanAt: settings.enabled ? nextScanAt : null,
      monitorEnabled: settings.enabled,
      intervalMinutes: settings.intervalMinutes,
      easiestUnsolved: unsolved[0]?.number ?? null,
    }),
  );
});

router.get("/monitor/alerts", async (req, res) => {
  const limitRaw = Number(req.query["limit"] ?? 100);
  const limit = Number.isInteger(limitRaw) ? Math.min(500, Math.max(1, limitRaw)) : 100;
  const unackOnly = req.query["unacknowledgedOnly"] === "true";
  const rows = await db
    .select()
    .from(puzzleEventsTable)
    .where(unackOnly ? eq(puzzleEventsTable.acknowledged, false) : undefined)
    .orderBy(desc(puzzleEventsTable.createdAt))
    .limit(limit);
  const deliveries = await deliveriesFor(rows.map((r) => r.id));
  // Provider errors can echo recipient addresses, phone numbers or credentials.
  // Alert history is public: expose delivery status, never raw diagnostics.
  res.json(ListAlertsResponse.parse(rows.map((r) => ({ ...r, deliveries: (deliveries.get(r.id) ?? []).map((d) => ({ channel: d.channel, status: d.status, sentAt: d.sentAt })) }))));
});

router.get("/monitor/history", requireMonitorOwner, async (req, res) => {
  const limit = req.query["limit"] === undefined ? 50 : Number(req.query["limit"]);
  const before = req.query["before"] === undefined ? undefined : Number(req.query["before"]);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 ||
      (before !== undefined && (!Number.isSafeInteger(before) || before < 1 || before > 2147483647))) {
    res.status(400).json({ error: "limit must be 1–100; before must be a positive history id." });
    return;
  }
  const rows = await db.select({
    id: monitorAuditTable.id, actorId: monitorAuditTable.actorId,
    action: monitorAuditTable.action, outcome: monitorAuditTable.outcome,
    resourceId: monitorAuditTable.resourceId, createdAt: monitorAuditTable.createdAt,
    finishedAt: monitorAuditTable.finishedAt,
  }).from(monitorAuditTable)
    .where(before === undefined ? undefined : lt(monitorAuditTable.id, before))
    .orderBy(desc(monitorAuditTable.id)).limit(limit);
  res.json(rows);
});

router.post("/monitor/alerts/:id/acknowledge", auditMonitorAction("alert_acknowledged", async (req) => {
  const parsed = AcknowledgeAlertParams.safeParse(req.params);
  if (!parsed.success) {
    return { status: 400, body: { error: "Invalid alert id" } };
  }
  const [row] = await db.update(puzzleEventsTable).set({ acknowledged: true }).where(eq(puzzleEventsTable.id, parsed.data.id)).returning();
  if (!row) {
    return { status: 404, body: { error: "Alert not found" } };
  }
  return { status: 200, body: AcknowledgeAlertResponse.parse(row), resourceId: row.id };
}));

router.get("/monitor/runs", async (_req, res) => {
  const rows = await db.select().from(scanRunsTable).orderBy(desc(scanRunsTable.startedAt)).limit(30);
  res.json(ListScanRunsResponse.parse(rows.map(runOut)));
});

router.post("/monitor/scan", auditMonitorAction("scan_requested", async () => {
  const id = await startScan();
  const [row] = await db.select().from(scanRunsTable).where(eq(scanRunsTable.id, id));
  return { status: 202, body: TriggerScanResponse.parse(runOut(row!)), resourceId: id };
}));

router.get("/monitor/settings", async (_req, res) => {
  res.json(GetMonitorSettingsResponse.parse(await getSettings()));
});

router.put("/monitor/settings", auditMonitorAction("schedule_changed", async (req) => {
  const parsed = UpdateMonitorSettingsBody.safeParse(req.body);
  if (!parsed.success) {
    return { status: 400, body: { error: "intervalMinutes must be a whole number between 10 and 1440, enabled must be true/false" } };
  }
  return { status: 200, body: UpdateMonitorSettingsResponse.parse(await saveSettings(parsed.data)), resourceId: 1 };
}));

router.get("/monitor/notifications", async (req, res) => {
  // Owner responses contain contact information and must never be cached.
  res.set("Cache-Control", "no-store");
  let owner: boolean;
  try {
    owner = await hasMonitorOwnerRole(req);
  } catch {
    res.status(503).json({ error: "Could not verify monitor permissions. Try again.", code: "AUTH_UNAVAILABLE" });
    return;
  }
  const s = await getNotificationRow();
  const settings = publicSettings(s, await getChannelRows());
  res.json(GetNotificationSettingsResponse.parse(owner ? settings : notificationStatus(settings)));
});

router.put("/monitor/notifications", async (req, res) => {
  const parsed = UpdateNotificationSettingsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid notification settings" });
    return;
  }
  const b = parsed.data;
  await getNotificationRow(); // ensures the row exists and legacy settings are migrated
  const existing = await getChannelRows();
  const inputs = b.channels ?? [];
  if (new Set(inputs.map((c) => c.channel)).size !== inputs.length) {
    res.status(400).json({ error: "Each channel may appear only once." });
    return;
  }
  const labels: Record<Channel, string> = { ntfy: "Phone push", telegram: "Telegram", discord: "Discord", slack: "Slack", webhook: "Webhook", email: "Email", phone: "SMS / phone call" };
  const writes: (typeof notificationChannelsTable.$inferInsert)[] = [];
  for (const c of inputs) {
    const cur = existing.get(c.channel);
    const fail = (msg: string) => res.status(400).json({ error: `${labels[c.channel]}: ${msg}` });
    const newTarget = typeof c.target === "string" && c.target.trim() ? c.target.trim() : null;
    const target = c.clear ? null : (newTarget ?? cur?.target ?? null);
    const chatId = c.channel === "telegram" && !c.clear ? (c.telegramChatId?.trim() || null) : null;
    const isEmail = c.channel === "email";
    const emailTo = isEmail && !c.clear ? (c.emailTo?.trim() || null) : null;
    const emailFrom = isEmail && !c.clear ? (c.emailFrom?.trim() || null) : null;
    if (isEmail && (target || emailTo || emailFrom)) {
      const err = validateEmail(emailTo, emailFrom);
      if (err) return void fail(err);
    }
    const isPhone = c.channel === "phone";
    const keep = (v: string | null | undefined) => (isPhone && !c.clear ? (v?.trim() || null) : null);
    const twilioAccountSid = keep(c.twilioAccountSid);
    const phoneTo = keep(c.phoneTo);
    const phoneFrom = keep(c.phoneFrom);
    const phoneMode = isPhone && !c.clear ? (c.phoneMode ?? "sms") : null;
    if (isPhone && (target || twilioAccountSid || phoneTo || phoneFrom)) {
      const err = validatePhone(twilioAccountSid, phoneTo, phoneFrom, phoneMode);
      if (err) return void fail(err);
    }
    if (target) {
      let err = validateTarget(c.channel, target, chatId);
      if (!err && c.channel !== "telegram" && !isEmail && !isPhone && target !== cur?.target) err = await assertPublicHost(target).then(() => null, (e: Error) => e.message);
      if (err) return void fail(err);
    }
    if (c.enabled && !target) return void fail("enter a destination before turning this channel on.");
    const changedDest = target !== (cur?.target ?? null) || chatId !== (cur?.telegramChatId ?? null) || emailTo !== (cur?.emailTo ?? null) || emailFrom !== (cur?.emailFrom ?? null)
      || twilioAccountSid !== (cur?.twilioAccountSid ?? null) || phoneTo !== (cur?.phoneTo ?? null) || phoneFrom !== (cur?.phoneFrom ?? null) || phoneMode !== (cur?.phoneMode ?? null);
    writes.push({
      channel: c.channel,
      enabled: c.enabled,
      target,
      telegramChatId: chatId,
      emailTo,
      emailFrom,
      twilioAccountSid,
      phoneTo,
      phoneFrom,
      phoneMode,
      ...(changedDest ? { lastTestAt: null, lastTestOk: null, lastTestError: null, lastDeliveryError: null } : {}),
    });
  }
  const willHaveActive = [...existing.values()].some((r) => r.enabled && r.target && !writes.some((w) => w.channel === r.channel)) || writes.some((w) => w.enabled && w.target);
  if (b.enabled && !willHaveActive) {
    res.status(400).json({ error: "Turn on at least one channel with a destination before turning alerts on." });
    return;
  }
  const s = await db.transaction(async (tx) => {
    for (const w of writes) {
      const { channel: _c, ...set } = w;
      await tx.insert(notificationChannelsTable).values(w).onConflictDoUpdate({ target: notificationChannelsTable.channel, set });
    }
    const [row] = await tx
      .update(notificationSettingsTable)
      .set({ enabled: b.enabled, includeWarnings: b.includeWarnings })
      .where(eq(notificationSettingsTable.id, 1))
      .returning();
    return row!;
  });
  // Re-enabling only delivers what is already queued; past alerts are never replayed.
  if (s.enabled) void dispatchPending();
  res.json(UpdateNotificationSettingsResponse.parse(publicSettings(s, await getChannelRows())));
});

router.post("/monitor/notifications/test", async (req, res) => {
  const parsed = SendTestNotificationBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Choose a channel to test." });
    return;
  }
  res.json(SendTestNotificationResponse.parse(await sendTest(parsed.data.channel)));
});

export default router;
