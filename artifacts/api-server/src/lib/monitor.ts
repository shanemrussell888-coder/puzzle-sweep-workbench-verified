/*
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 *
 * Puzzle activity monitor. Periodically checks all 160 puzzle addresses against
 * three independent sources and raises alerts on any change — especially a
 * public key being revealed for an unsolved puzzle.
 */
import { db, puzzleStateTable, puzzleEventsTable, scanRunsTable, monitorSettingsTable, type PuzzleState } from "@workspace/db";
import { eq, desc } from "drizzle-orm";
import { PUZZLES, assessFrontRunRisk, hash160, hexToBytes, base58checkEncode, concat, type PuzzleInfo } from "@workspace/btc-core";
import { logger } from "./logger";
import { bciMultiAddr, esploraAddress, esploraFindPubkey, esploraLatestTx, type AddressSummary } from "./sources";
import { mapLimit, sleep, errMsg } from "./http";
import { dispatchPending, insertEvents, recoverInterrupted } from "./notify";

export const DEFAULT_INTERVAL_MINUTES = 30;
let running: Promise<void> | null = null;
let currentRunId: number | null = null;
let timer: NodeJS.Timeout | null = null;
export let nextScanAt: Date | null = null;

export async function getSettings(): Promise<{ enabled: boolean; intervalMinutes: number }> {
  const [row] = await db.select().from(monitorSettingsTable).where(eq(monitorSettingsTable.id, 1));
  if (row) return { enabled: row.enabled, intervalMinutes: row.intervalMinutes };
  await db.insert(monitorSettingsTable).values({ id: 1, enabled: true, intervalMinutes: DEFAULT_INTERVAL_MINUTES }).onConflictDoNothing();
  return { enabled: true, intervalMinutes: DEFAULT_INTERVAL_MINUTES };
}

export async function saveSettings(s: { enabled: boolean; intervalMinutes: number }) {
  await db
    .insert(monitorSettingsTable)
    .values({ id: 1, ...s })
    .onConflictDoUpdate({ target: monitorSettingsTable.id, set: s });
  schedule(s);
  return s;
}

/** Seed one row per puzzle from the embedded, self-verified dataset. */
export async function seedPuzzleState() {
  const existing = await db.select({ n: puzzleStateTable.number }).from(puzzleStateTable);
  const have = new Set(existing.map((r) => r.n));
  const missing = PUZZLES.filter((p) => !have.has(p.number));
  if (missing.length)
    await db.insert(puzzleStateTable).values(
      missing.map((p) => ({ number: p.number, address: p.address, pubkeyExposed: p.publicKeyHex !== null, publicKeyHex: p.publicKeyHex })),
    );
}

function pubkeyMatches(pub: string, address: string): boolean {
  try {
    return base58checkEncode(concat(new Uint8Array([0]), hash160(hexToBytes(pub)))) === address;
  } catch {
    return false;
  }
}

export function isSolved(p: PuzzleInfo, s: PuzzleState | undefined): boolean {
  return p.privateKeyHex !== null || !!s?.sweptOnChain;
}

export function riskLevel(p: PuzzleInfo, s: PuzzleState | undefined): "solved" | "critical" | "high" | "elevated" | "normal" {
  if (isSolved(p, s)) return "solved";
  if (s?.mempoolActivity) return "critical";
  const exposed = s?.pubkeyExposed || p.publicKeyHex !== null;
  if (exposed) {
    const lvl = assessFrontRunRisk(p.bits).level;
    return lvl === "extreme" || lvl === "high" ? "critical" : "high";
  }
  if (s?.lastActivityAt && Date.now() - s.lastActivityAt.getTime() < 7 * 86400_000) return "elevated";
  return "normal";
}

type NewEvent = typeof puzzleEventsTable.$inferInsert;

async function scanOnce(runId: number) {
  const states = new Map((await db.select().from(puzzleStateTable)).map((s) => [s.number, s]));
  const addresses = PUZZLES.map((p) => p.address);
  const sourcesUsed = new Set<string>();

  // Source 1: Blockchain.com multiaddr (all addresses in two requests)
  let bci: Map<string, AddressSummary> | null = null;
  try {
    bci = await bciMultiAddr(addresses);
    sourcesUsed.add("blockchain_info");
  } catch (e) {
    logger.warn({ err: errMsg(e) }, "monitor: blockchain.info failed");
  }

  // Sources 2 & 3: mempool.space and Blockstream, per address with bounded concurrency
  // Circuit breaker: a source that fails 4 times in a row is skipped for the rest of this scan,
  // so one unreachable provider cannot stall the whole scan.
  const failStreak: Record<"mempool" | "blockstream", number> = { mempool: 0, blockstream: 0 };
  const per = await mapLimit(PUZZLES, 2, async (p) => {
    const get = async (s: "mempool" | "blockstream") => {
      for (let attempt = 0; attempt < 2; attempt++) {
        if (failStreak[s] >= 4) return null;
        try {
          const r = await esploraAddress(s, p.address);
          failStreak[s] = 0;
          sourcesUsed.add(s);
          return r;
        } catch (e) {
          const msg = errMsg(e);
          failStreak[s]++;
          if (failStreak[s] === 4) logger.warn({ source: s, err: msg }, "monitor: source unavailable, skipping it for this scan");
          // Only rate limits are worth retrying; timeouts and network errors are not.
          if (attempt === 1 || !/429/.test(msg)) return null;
          await sleep(8000);
        }
      }
      return null;
    };
    const [m, b] = await Promise.all([get("mempool"), get("blockstream")]);
    await sleep(300);
    if (p.number % 40 === 0) logger.info({ runId, upTo: p.number }, "monitor: scan progress");
    return { m, b };
  });

  let alerts = 0;
  let checked = 0;
  const events: NewEvent[] = [];
  for (let i = 0; i < PUZZLES.length; i++) {
    const p = PUZZLES[i]!;
    const prev = states.get(p.number);
    const { m, b } = per[i]!;
    const c = bci?.get(p.address) ?? null;
    const views = [m, b, c].filter((x): x is AddressSummary => x !== null);
    if (!views.length) continue;
    checked++;
    const key = (v: AddressSummary) => `${v.confirmedBalance}:${v.txCount}`;
    const agreeCount = new Map<string, number>();
    views.forEach((v) => agreeCount.set(key(v), (agreeCount.get(key(v)) ?? 0) + 1));
    const [bestKey, bestN] = [...agreeCount].sort((a, b) => b[1] - a[1])[0]!;
    const sourcesAgree = views.length >= 2 ? bestN === views.length : null;
    // Use the majority view (or the esplora view if no majority)
    const chosen = bestN >= 2 ? views.find((v) => key(v) === bestKey)! : (m ?? b ?? c)!;
    const esplora = m ?? b;
    const balance = chosen.confirmedBalance;
    const txCount = chosen.txCount;
    const spent = esplora?.spentOutputs ?? prev?.spentCount ?? null;
    const mempoolSpend = (esplora?.mempoolSpends ?? 0) > 0;
    const mempoolActivity = mempoolSpend || (esplora ? esplora.mempoolDelta !== 0n : false);
    const baseline = !prev?.lastCheckedAt;
    const solvedKnown = p.privateKeyHex !== null;
    const sev = (critical: boolean) => (solvedKnown ? "info" : critical ? "critical" : "warning");

    let pubkeyExposed = prev?.pubkeyExposed ?? p.publicKeyHex !== null;
    let publicKeyHex = prev?.publicKeyHex ?? p.publicKeyHex;
    let lastTxid = prev?.lastTxid ?? null;
    let lastActivityAt = prev?.lastActivityAt ?? null;
    const changed = !baseline && prev && (prev.txCount !== txCount || prev.balanceSats !== balance.toString());

    if (changed || (mempoolSpend && !prev?.mempoolActivity)) {
      // Detail lookups go to Blockstream first to spread load across providers.
      const src = b ? "blockstream" : "mempool";
      try {
        const latest = await esploraLatestTx(src, p.address);
        if (latest.txid) lastTxid = latest.txid;
        if (latest.blockTime) lastActivityAt = new Date(latest.blockTime * 1000);
        if (changed && !latest.blockTime) lastActivityAt = new Date();
      } catch (e) {
        logger.warn({ err: errMsg(e), puzzle: p.number }, "monitor: latest tx lookup failed");
      }
    }

    // Public key discovery for anything that has ever been spent from (or is being spent now).
    if (!publicKeyHex && esplora && ((spent ?? 0) > 0 || mempoolSpend)) {
      try {
        const found = await esploraFindPubkey(b ? "blockstream" : "mempool", p.address, mempoolSpend ? "mempool" : "chain");
        if (found.pubkey && pubkeyMatches(found.pubkey, p.address)) {
          publicKeyHex = found.pubkey;
          pubkeyExposed = true;
          if (!baseline && !solvedKnown) {
            events.push({
              puzzleNumber: p.number,
              kind: "pubkey_exposed",
              severity: "critical",
              message: `Puzzle #${p.number}'s PUBLIC KEY was just revealed${mempoolSpend ? " in the mempool" : ""}. The key can now be found with Pollard's kangaroo (${assessFrontRunRisk(p.bits).humanTime} at the assumed attacker speed).`,
              txid: found.txid,
            });
          }
        }
      } catch (e) {
        logger.warn({ err: errMsg(e), puzzle: p.number }, "monitor: pubkey lookup failed");
      }
    }

    if (!baseline && prev) {
      if (mempoolSpend && !prev.mempoolActivity)
        events.push({ puzzleNumber: p.number, kind: "mempool_spend", severity: sev(true), message: `Someone is spending puzzle #${p.number} RIGHT NOW (unconfirmed transaction in the mempool).`, txid: lastTxid });
      if (prev.txCount !== null && txCount > prev.txCount)
        events.push({ puzzleNumber: p.number, kind: "new_transaction", severity: sev(false), message: `Puzzle #${p.number}: ${txCount - prev.txCount} new transaction(s) (total ${txCount}).`, txid: lastTxid });
      if (prev.balanceSats !== null && prev.balanceSats !== balance.toString()) {
        const before = BigInt(prev.balanceSats);
        events.push({ puzzleNumber: p.number, kind: "balance_change", severity: sev(balance < before), message: `Puzzle #${p.number} balance changed from ${before} to ${balance} sats.`, txid: lastTxid });
        if (balance === 0n && before > 0n && !solvedKnown)
          events.push({ puzzleNumber: p.number, kind: "solved", severity: "critical", message: `Puzzle #${p.number} was SWEPT — its ${before} sats left the address. It has most likely been solved.`, txid: lastTxid });
      }
      if (sourcesAgree === false && prev.sourcesAgree !== false)
        events.push({ puzzleNumber: p.number, kind: "source_conflict", severity: "info", message: `Data sources disagree about puzzle #${p.number} (often a brief propagation delay).`, txid: null });
    }

    const swept = !solvedKnown && (prev?.sweptOnChain || (prev?.balanceSats ? BigInt(prev.balanceSats) > 0n && balance === 0n : false));
    const row = {
      number: p.number,
      address: p.address,
      balanceSats: balance.toString(),
      txCount,
      spentCount: spent,
      pubkeyExposed,
      publicKeyHex,
      mempoolActivity,
      sweptOnChain: !!swept,
      lastTxid,
      lastActivityAt,
      lastCheckedAt: new Date(),
      sourcesAgree,
    };
    await db.insert(puzzleStateTable).values(row).onConflictDoUpdate({ target: puzzleStateTable.number, set: row });
  }
  if (events.length) {
    await insertEvents(events);
    alerts = events.length;
  }
  // Also retries earlier failed deliveries.
  void dispatchPending();
  await db
    .update(scanRunsTable)
    .set({ status: "completed", finishedAt: new Date(), addressesChecked: checked, alertsRaised: alerts, sourcesUsed: [...sourcesUsed] })
    .where(eq(scanRunsTable.id, runId));
  logger.info({ runId, checked, alerts, sources: [...sourcesUsed] }, "monitor: scan completed");
}

/** Start a scan unless one is running. Returns the run row id. */
export async function startScan(): Promise<number> {
  if (running && currentRunId !== null) return currentRunId;
  const [run] = await db.insert(scanRunsTable).values({ status: "running" }).returning();
  currentRunId = run!.id;
  running = scanOnce(run!.id)
    .catch(async (e) => {
      logger.error({ err: errMsg(e) }, "monitor: scan failed");
      await db.update(scanRunsTable).set({ status: "failed", finishedAt: new Date(), error: errMsg(e).slice(0, 500) }).where(eq(scanRunsTable.id, run!.id));
    })
    .finally(() => {
      running = null;
      currentRunId = null;
    });
  return run!.id;
}

function schedule(s: { enabled: boolean; intervalMinutes: number }, firstDelayMs?: number) {
  if (timer) clearTimeout(timer);
  timer = null;
  nextScanAt = null;
  if (!s.enabled) return;
  const delay = firstDelayMs ?? s.intervalMinutes * 60_000;
  nextScanAt = new Date(Date.now() + delay);
  timer = setTimeout(async () => {
    try {
      await startScan();
      await running;
    } catch (e) {
      logger.error({ err: errMsg(e) }, "monitor: scheduled scan error");
    }
    schedule(await getSettings().catch(() => s));
  }, delay);
  timer.unref?.();
}

export async function startMonitor() {
  // Any run left "running" by a previous process is stale.
  await db.update(scanRunsTable).set({ status: "failed", finishedAt: new Date(), error: "Server restarted during scan" }).where(eq(scanRunsTable.status, "running"));
  await seedPuzzleState();
  await recoverInterrupted();
  void dispatchPending();
  const s = await getSettings();
  const [last] = await db.select().from(scanRunsTable).where(eq(scanRunsTable.status, "completed")).orderBy(desc(scanRunsTable.startedAt)).limit(1);
  const since = last ? Date.now() - last.startedAt.getTime() : Infinity;
  const firstDelay = Math.max(20_000, s.intervalMinutes * 60_000 - since);
  schedule(s, Number.isFinite(firstDelay) ? firstDelay : 20_000);
  logger.info({ nextScanAt }, "monitor: scheduler started");
}
