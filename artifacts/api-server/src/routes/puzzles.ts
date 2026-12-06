/*
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 */
import { Router, type IRouter } from "express";
import { db, puzzleStateTable, puzzleEventsTable, scanRunsTable, type PuzzleState, type ScanRun } from "@workspace/db";
import { and, desc, eq, sql } from "drizzle-orm";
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
} from "@workspace/api-zod";
import { PUZZLES, getPuzzle, type PuzzleInfo } from "@workspace/btc-core";
import { getSettings, saveSettings, startScan, riskLevel, isSolved, nextScanAt } from "../lib/monitor";

const router: IRouter = Router();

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
  res.json(ListAlertsResponse.parse(rows));
});

router.post("/monitor/alerts/:id/acknowledge", async (req, res) => {
  const parsed = AcknowledgeAlertParams.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid alert id" });
    return;
  }
  const [row] = await db.update(puzzleEventsTable).set({ acknowledged: true }).where(eq(puzzleEventsTable.id, parsed.data.id)).returning();
  if (!row) {
    res.status(404).json({ error: "Alert not found" });
    return;
  }
  res.json(AcknowledgeAlertResponse.parse(row));
});

router.get("/monitor/runs", async (_req, res) => {
  const rows = await db.select().from(scanRunsTable).orderBy(desc(scanRunsTable.startedAt)).limit(30);
  res.json(ListScanRunsResponse.parse(rows.map(runOut)));
});

router.post("/monitor/scan", async (_req, res) => {
  const id = await startScan();
  const [row] = await db.select().from(scanRunsTable).where(eq(scanRunsTable.id, id));
  res.status(202).json(TriggerScanResponse.parse(runOut(row!)));
});

router.get("/monitor/settings", async (_req, res) => {
  res.json(GetMonitorSettingsResponse.parse(await getSettings()));
});

router.put("/monitor/settings", async (req, res) => {
  const parsed = UpdateMonitorSettingsBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "intervalMinutes must be a whole number between 10 and 1440, enabled must be true/false" });
    return;
  }
  res.json(UpdateMonitorSettingsResponse.parse(await saveSettings(parsed.data)));
});

export default router;
