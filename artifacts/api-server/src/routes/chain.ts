/*
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 *
 * Public blockchain data, cross-validated across independent sources.
 * SECURITY: nothing here accepts or handles private keys.
 */
import { Router, type IRouter } from "express";
import {
  GetChainSourcesResponse,
  GetAddressDataParams,
  GetAddressDataResponse,
  GetRawTransactionParams,
  GetRawTransactionResponse,
  GetFeeEstimatesResponse,
  BroadcastTransactionBody,
  BroadcastTransactionResponse,
  GetTransactionStatusParams,
  GetTransactionStatusResponse,
} from "@workspace/api-zod";
import { validateAddress, findPuzzleByAddress, parseTx, txidOf, hexToBytes, hash160, bytesToHex, scriptHexToAddress } from "@workspace/btc-core";
import {
  SOURCE_LABELS,
  type SourceId,
  type SourceUtxo,
  type AddressSummary,
  tipHeight,
  esploraAddress,
  esploraUtxos,
  esploraFindPubkey,
  bciMultiAddr,
  bciUtxos,
  bcyAddress,
  rawTxHex,
  fees,
  mempoolStats,
  broadcast,
  txStatus,
} from "../lib/sources";
import { timed, errMsg } from "../lib/http";
import { createRequestRateLimiter } from "../middlewares/request-rate-limit";
import { lookupForkAddress, validateForkAddress, type ForkTicker } from "../lib/fork-sources";

const router: IRouter = Router();
const ALL: SourceId[] = ["mempool", "blockstream", "blockchain_info", "blockcypher"];
const TXID = /^[0-9a-f]{64}$/;
const sourcesLimit = createRequestRateLimiter({ name: "chain sources", limit: 30, windowMs: 60_000 });
const addressLimit = createRequestRateLimiter({ name: "address lookups", limit: 20, windowMs: 60_000 });
const rawTransactionLimit = createRequestRateLimiter({ name: "raw transaction lookups", limit: 30, windowMs: 60_000 });
const feeLimit = createRequestRateLimiter({ name: "fee estimates", limit: 30, windowMs: 60_000 });
const broadcastLimit = createRequestRateLimiter({ name: "transaction broadcasts", limit: 3, windowMs: 15 * 60_000 });
const transactionStatusLimit = createRequestRateLimiter({ name: "transaction status lookups", limit: 20, windowMs: 60_000 });

async function heights() {
  const rows = await Promise.all(
    ALL.map(async (s) => {
      const r = await timed(() => tipHeight(s));
      const ok = r.value !== null && Number.isFinite(r.value) && r.value > 0;
      return { source: s, label: SOURCE_LABELS[s], ok, latencyMs: r.ms, blockHeight: ok ? r.value : null, error: ok ? null : r.error ?? "Invalid response" };
    }),
  );
  const hs = rows.filter((r) => r.ok).map((r) => r.blockHeight!) as number[];
  const consensusHeight = hs.length ? hs.sort((a, b) => a - b)[Math.floor((hs.length - 1) / 2)]! : null;
  const heightsAgree = hs.length >= 2 && Math.max(...hs) - Math.min(...hs) <= 1;
  return { sources: rows, consensusHeight, heightsAgree, checkedAt: new Date() };
}

router.get("/chain/sources", sourcesLimit, async (_req, res) => {
  res.json(GetChainSourcesResponse.parse(await heights()));
});

router.get("/chain/address/:address", addressLimit, async (req, res) => {
  const { address } = GetAddressDataParams.parse(req.params);
  const v = validateAddress(address);
  if (!v.valid || !v.scriptPubKeyHex) {
    res.status(400).json({ error: v.errors[0] ?? "Invalid address" });
    return;
  }
  const a = address.trim();

  type View = { source: SourceId; summary: AddressSummary | null; utxos: SourceUtxo[] | null; error: string | null };
  const views: View[] = await Promise.all([
    ...(["mempool", "blockstream"] as const).map(async (s): Promise<View> => {
      const [sum, ut] = await Promise.all([timed(() => esploraAddress(s, a)), timed(() => esploraUtxos(s, a))]);
      return { source: s, summary: sum.value, utxos: ut.value, error: sum.error ?? ut.error };
    }),
    (async (): Promise<View> => {
      const [sum, ut] = await Promise.all([timed(() => bciMultiAddr([a])), timed(() => bciUtxos(a))]);
      return { source: "blockchain_info", summary: sum.value?.get(a) ?? null, utxos: ut.value, error: sum.error ?? ut.error ?? (sum.value && !sum.value.get(a) ? "Address missing from response" : null) };
    })(),
    (async (): Promise<View> => {
      const r = await timed(() => bcyAddress(a));
      return { source: "blockcypher", summary: r.value?.summary ?? null, utxos: r.value?.utxos ?? null, error: r.error };
    })(),
  ]);

  const okViews = views.filter((x) => x.summary && x.utxos && !x.error);
  // UTXO consensus: key → value → sources
  const tally = new Map<string, { u: SourceUtxo; bySource: Set<string>; values: Set<string> }>();
  for (const vw of okViews)
    for (const u of vw.utxos!) {
      const k = `${u.txid}:${u.vout}`;
      const t = tally.get(k) ?? { u, bySource: new Set(), values: new Set() };
      t.bySource.add(vw.source);
      t.values.add(u.value.toString());
      if (u.confirmed && !t.u.confirmed) t.u = { ...t.u, confirmed: true };
      if (u.blockHeight && !t.u.blockHeight) t.u = { ...t.u, blockHeight: u.blockHeight };
      tally.set(k, t);
    }
  const discrepancies: string[] = [];
  const utxos = [];
  for (const [k, t] of tally) {
    if (t.values.size > 1) {
      discrepancies.push(`Sources report different values for ${k}: ${[...t.values].join(" vs ")} sats`);
      continue;
    }
    if (t.bySource.size < 2) {
      discrepancies.push(`${k} reported only by ${[...t.bySource].map((s) => SOURCE_LABELS[s as SourceId]).join(", ")} — excluded until a second source confirms it`);
      continue;
    }
    if (t.bySource.size < okViews.length)
      discrepancies.push(`${k} not reported by ${okViews.filter((x) => !t.bySource.has(x.source)).map((x) => SOURCE_LABELS[x.source]).join(", ")} (may be propagation delay)`);
    utxos.push({
      txid: t.u.txid,
      vout: t.u.vout,
      valueSats: t.u.value.toString(),
      confirmed: t.u.confirmed,
      blockHeight: t.u.blockHeight,
      scriptPubKey: v.scriptPubKeyHex,
      sources: [...t.bySource],
    });
  }
  const balances = new Map<string, string[]>();
  for (const vw of okViews) {
    const k = vw.summary!.confirmedBalance.toString();
    balances.set(k, [...(balances.get(k) ?? []), SOURCE_LABELS[vw.source]]);
  }
  if (balances.size > 1)
    discrepancies.push(`Confirmed balance differs: ${[...balances].map(([b, s]) => `${s.join(", ")} = ${b} sats`).join("; ")}`);
  const txCounts = new Map<number, string[]>();
  for (const vw of okViews) txCounts.set(vw.summary!.txCount, [...(txCounts.get(vw.summary!.txCount) ?? []), SOURCE_LABELS[vw.source]]);
  if (txCounts.size > 1)
    discrepancies.push(`Transaction counts differ: ${[...txCounts].map(([n, s]) => `${s.join(", ")} = ${n}`).join("; ")}. A source that reports fewer may be behind or missing history.`);
  const fingerprints = okViews.map((vw) => [vw.summary!.confirmedBalance.toString(), ...vw.utxos!.filter((u) => u.confirmed).map((u) => `${u.txid}:${u.vout}:${u.value}`).sort()].join("|"));
  const counts = new Map<string, number>();
  fingerprints.forEach((f) => counts.set(f, (counts.get(f) ?? 0) + 1));
  const best = Math.max(0, ...counts.values());
  const agreement = okViews.length < 2 ? "insufficient" : best === okViews.length ? "full" : best >= 2 ? "majority" : "conflict";

  // public key exposure
  const puzzle = findPuzzleByAddress(a);
  let exposedPubkey: string | null = puzzle?.publicKeyHex ?? null;
  const esp = views.find((x) => x.source === "mempool" && x.summary) ?? views.find((x) => x.source === "blockstream" && x.summary);
  const mempoolSpendDetected = views.some((x) => (x.summary?.mempoolSpends ?? 0) > 0);
  if (!exposedPubkey && esp && ((esp.summary!.spentOutputs ?? 0) > 0 || mempoolSpendDetected)) {
    const src = esp.source as "mempool" | "blockstream";
    const r = await timed(() => esploraFindPubkey(src, a, (esp.summary!.spentOutputs ?? 0) > 0 ? "chain" : "mempool"));
    const pk = r.value?.pubkey;
    if (pk && v.type === "p2pkh" && scriptHexToAddress("76a914" + bytesToHex(hash160(hexToBytes(pk))) + "88ac") === a) exposedPubkey = pk;
    else if (pk && v.type !== "p2pkh") exposedPubkey = pk;
  }

  const totalSats = utxos.reduce((s, u) => s + BigInt(u.valueSats), 0n).toString();
  res.json(
    GetAddressDataResponse.parse({
      address: a,
      sources: views.map((x) => ({
        source: x.source,
        label: SOURCE_LABELS[x.source],
        ok: !!(x.summary && x.utxos && !x.error),
        error: x.error,
        confirmedBalanceSats: x.summary?.confirmedBalance.toString() ?? null,
        mempoolBalanceDeltaSats: x.summary?.mempoolDelta.toString() ?? null,
        txCount: x.summary?.txCount ?? null,
        utxoCount: x.utxos?.length ?? null,
        spentOutputCount: x.summary?.spentOutputs ?? null,
        mempoolSpendCount: x.summary?.mempoolSpends ?? null,
      })),
      utxos,
      agreement,
      discrepancies,
      totalSats,
      pubkeyExposed: exposedPubkey !== null,
      exposedPubkey,
      mempoolSpendDetected,
      checkedAt: new Date(),
    }),
  );
});

const FORK_TICKERS = new Set<ForkTicker>(["XEC", "BCH", "BTG", "LTC"]);

router.get("/chain/fork/:ticker/address/:address", addressLimit, async (req, res) => {
  const rawTicker = String(req.params.ticker ?? "").trim().toUpperCase() as ForkTicker;
  if (!FORK_TICKERS.has(rawTicker)) {
    res.status(400).json({ error: "Unsupported fork network. Expected XEC, BCH, BTG, or LTC." });
    return;
  }
  const rawAddress = String(req.params.address ?? "");
  const v = validateForkAddress(rawTicker, rawAddress);
  if (!v.ok) {
    res.status(400).json({ error: v.error });
    return;
  }
  const report = await lookupForkAddress(rawTicker, v.normalized, v.scriptType, v.hash160Hex);
  res.json(report);
});

router.get("/chain/tx/:txid/hex", rawTransactionLimit, async (req, res) => {
  const { txid: raw } = GetRawTransactionParams.parse(req.params);
  const txid = raw.trim().toLowerCase();
  if (!TXID.test(txid)) {
    res.status(400).json({ error: "TXID must be 64 hexadecimal characters" });
    return;
  }
  const rows = await Promise.all(
    ALL.map(async (s) => {
      const r = await timed(() => rawTxHex(s, txid));
      let hashMatches = false;
      let error = r.error;
      const hex = r.value?.trim().toLowerCase() ?? null;
      if (hex) {
        try {
          hashMatches = txidOf(parseTx(hexToBytes(hex))) === txid;
          if (!hashMatches) error = "Returned bytes do not hash to this TXID";
        } catch (e) {
          error = `Unparseable transaction: ${errMsg(e)}`;
        }
      }
      return { source: s, label: SOURCE_LABELS[s], ok: hashMatches, hashMatches, error, hex: hashMatches ? hex : null };
    }),
  );
  const good = rows.filter((r) => r.hashMatches);
  const identical = good.length >= 2 && good.every((r) => r.hex === good[0]!.hex);
  res.json(
    GetRawTransactionResponse.parse({
      txid,
      hex: good[0]?.hex ?? null,
      verified: identical,
      sources: rows.map(({ hex: _h, ...r }) => r),
    }),
  );
});

router.get("/chain/fees", feeLimit, async (_req, res) => {
  const [rows, stats] = await Promise.all([
    Promise.all(
      ALL.map(async (s) => {
        const r = await timed(() => fees(s));
        const v = r.value;
        // A source may report 0 for the slower tiers when the mempool is nearly empty; that is real data, not an error.
        const ok = !!v && v.fastest > 0 && [v.fastest, v.halfHour, v.hour, v.economy].every((n) => Number.isFinite(n) && n >= 0 && n < 100_000);
        return { source: s, label: SOURCE_LABELS[s], ok, error: ok ? null : r.error ?? "Invalid fee data", fastest: ok ? v!.fastest : null, halfHour: ok ? v!.halfHour : null, hour: ok ? v!.hour : null, economy: ok ? v!.economy : null };
      }),
    ),
    timed(() => mempoolStats()),
  ]);
  const ok = rows.filter((r) => r.ok);
  const med = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b);
    return s.length ? (s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2) : 1;
  };
  // Presets never go below 1 sat/vB: many nodes still refuse to relay anything cheaper.
  const r2 = (n: number) => Math.max(1, Math.round(n * 100) / 100);
  const fastestAll = ok.map((r) => r.fastest!);
  const consensus = {
    fastest: r2(fastestAll.length ? Math.max(...fastestAll) : 1),
    halfHour: r2(med(ok.map((r) => r.halfHour!))),
    hour: r2(med(ok.map((r) => r.hour!))),
    economy: r2(med(ok.map((r) => r.economy!))),
  };
  let spread: "tight" | "moderate" | "wide" | "insufficient" = "insufficient";
  if (ok.length >= 2) {
    const ratio = (Math.max(...fastestAll) - Math.min(...fastestAll)) / Math.max(...fastestAll);
    spread = ratio < 0.25 ? "tight" : ratio < 0.6 ? "moderate" : "wide";
  }
  res.json(
    GetFeeEstimatesResponse.parse({
      sources: rows,
      consensus,
      spread,
      mempoolVsize: stats.value?.vsize ?? null,
      mempoolTxCount: stats.value?.count ?? null,
      nextBlockMinFee: stats.value?.nextMin ?? null,
      nextBlockMedianFee: stats.value?.nextMedian ?? null,
      checkedAt: new Date(),
    }),
  );
});

router.post("/chain/broadcast", broadcastLimit, async (req, res) => {
  const parsed = BroadcastTransactionBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid request body" });
    return;
  }
  const { hex: rawHex, targets, acknowledgePublicMempoolRisk } = parsed.data;
  if (!acknowledgePublicMempoolRisk) {
    res.status(400).json({ error: "You must acknowledge that public broadcast exposes the public key to front-running bots" });
    return;
  }
  const hex = rawHex.trim().replace(/\s+/g, "").toLowerCase();
  let txid: string;
  try {
    txid = txidOf(parseTx(hexToBytes(hex)));
  } catch (e) {
    res.status(400).json({ error: `Not a valid signed transaction: ${errMsg(e)}` });
    return;
  }
  if (!targets.length) {
    res.status(400).json({ error: "Choose at least one broadcast endpoint" });
    return;
  }
  const unique = [...new Set(targets)];
  req.log.info({ txid, targets: unique }, "Broadcasting transaction");
  const results = await Promise.all(
    unique.map(async (t) => {
      try {
        const id = (await broadcast(t, hex)).toLowerCase();
        const ok = id === txid;
        return { target: t, label: SOURCE_LABELS[t], ok, txid: id, error: ok ? null : `Endpoint returned unexpected TXID ${id}` };
      } catch (e) {
        return { target: t, label: SOURCE_LABELS[t], ok: false, txid: null, error: errMsg(e).slice(0, 400) };
      }
    }),
  );
  res.json(BroadcastTransactionResponse.parse({ txid, results, anyAccepted: results.some((r) => r.ok) }));
});

router.get("/chain/tx/:txid/status", transactionStatusLimit, async (req, res) => {
  const { txid: raw } = GetTransactionStatusParams.parse(req.params);
  const txid = raw.trim().toLowerCase();
  if (!TXID.test(txid)) {
    res.status(400).json({ error: "TXID must be 64 hexadecimal characters" });
    return;
  }
  const [rows, h] = await Promise.all([
    Promise.all(
      ALL.map(async (s) => {
        const r = await timed(() => txStatus(s, txid));
        return { source: s, label: SOURCE_LABELS[s], ok: !!r.value, state: r.value?.state ?? "unknown", blockHeight: r.value?.blockHeight ?? null, error: r.error };
      }),
    ),
    heights(),
  ]);
  const okRows = rows.filter((r) => r.ok);
  const conf = okRows.filter((r) => r.state === "confirmed");
  const state = conf.length ? "confirmed" : okRows.some((r) => r.state === "mempool") ? "mempool" : okRows.length && okRows.every((r) => r.state === "not_found") ? "not_found" : "unknown";
  const bh = conf.find((r) => r.blockHeight)?.blockHeight ?? null;
  res.json(
    GetTransactionStatusResponse.parse({
      txid,
      state,
      confirmations: state === "confirmed" && bh && h.consensusHeight ? Math.max(1, h.consensusHeight - bh + 1) : state === "mempool" ? 0 : null,
      sources: rows,
      checkedAt: new Date(),
    }),
  );
});

export default router;
