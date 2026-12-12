/*
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 *
 * Public on-chain address lookup clients for Bitcoin fork networks:
 * eCash (XEC), Bitcoin Cash (BCH), Bitcoin Gold (BTG), and Litecoin (LTC).
 * SECURITY: read-only public address lookups only; never handles private keys.
 */
import { base58checkDecode, bytesToHex, cashaddrDecode } from "@workspace/btc-core";
import { fetchWithTimeout, getJson, HttpError, timed } from "./http";

export type ForkTicker = "XEC" | "BCH" | "BTG" | "LTC";

export interface ForkUtxo {
  txid: string;
  vout: number;
  valueUnits: string;
  confirmed: boolean;
  blockHeight: number | null;
}

export interface ForkSourceSummary {
  source: string;
  label: string;
  ok: boolean;
  error: string | null;
  confirmedBalanceUnits: string | null;
  unconfirmedBalanceUnits: string | null;
  txCount: number | null;
  utxoCount: number | null;
}

export interface ForkAddressReport {
  ticker: ForkTicker;
  networkName: string;
  decimals: number;
  address: string;
  agreement: "full" | "majority" | "conflict" | "single" | "unavailable";
  discrepancies: string[];
  confirmedBalanceUnits: string | null;
  unconfirmedBalanceUnits: string | null;
  utxoCount: number | null;
  txCount: number | null;
  sources: ForkSourceSummary[];
  utxos: ForkUtxo[];
  checkedAt: string;
}

interface RawForkView {
  source: string;
  label: string;
  confirmedUnits: bigint;
  unconfirmedUnits: bigint;
  txCount: number | null;
  utxoCount: number;
  utxos: ForkUtxo[];
}

export const FORK_META: Record<ForkTicker, { networkName: string; decimals: number }> = {
  XEC: { networkName: "eCash", decimals: 2 },
  BCH: { networkName: "Bitcoin Cash", decimals: 8 },
  BTG: { networkName: "Bitcoin Gold", decimals: 8 },
  LTC: { networkName: "Litecoin", decimals: 8 },
};

export function validateForkAddress(
  ticker: ForkTicker,
  rawAddress: string,
): { ok: true; normalized: string; scriptType?: "p2pkh" | "p2sh"; hash160Hex?: string } | { ok: false; error: string } {
  const addr = rawAddress.trim();
  if (!addr || /\s/.test(addr) || addr.length > 96) {
    return { ok: false, error: "Invalid fork address format" };
  }
  if (ticker === "XEC" || ticker === "BCH") {
    const prefix = ticker === "XEC" ? "ecash" : "bitcoincash";
    const dec = cashaddrDecode(addr, prefix);
    if (!dec.ok) return { ok: false, error: dec.error };
    return { ok: true, normalized: addr.toLowerCase(), scriptType: dec.type, hash160Hex: bytesToHex(dec.hash20) };
  }
  const dec = base58checkDecode(addr);
  if (!dec.ok) return { ok: false, error: dec.error };
  if (dec.payload.length !== 21) return { ok: false, error: "Expected 21-byte Base58Check address payload" };
  const ver = dec.payload[0]!;
  if (ticker === "BTG" && ver !== 0x26 && ver !== 0x17) {
    return { ok: false, error: "Bitcoin Gold addresses must start with G (P2PKH) or A (P2SH)" };
  }
  if (ticker === "LTC" && ver !== 0x30 && ver !== 0x32) {
    return { ok: false, error: "Litecoin addresses must start with L (P2PKH) or M (P2SH)" };
  }
  return { ok: true, normalized: addr };
}

// ---------------------------------------------------------------------------
// Minimal protobuf reader for Bitcoin ABC Chronik (eCash XEC)
// ---------------------------------------------------------------------------

function readVarint(buf: Uint8Array, pos: number): [bigint, number] {
  let val = 0n;
  let shift = 0n;
  let i = pos;
  while (i < buf.length) {
    const b = buf[i++]!;
    val |= BigInt(b & 0x7f) << shift;
    if ((b & 0x80) === 0) return [val, i];
    shift += 7n;
    if (shift > 70n) throw new Error("Protobuf varint overflow");
  }
  throw new Error("Truncated protobuf varint");
}

function skipField(buf: Uint8Array, pos: number, wireType: number): number {
  if (wireType === 0) return readVarint(buf, pos)[1];
  if (wireType === 1) return pos + 8;
  if (wireType === 2) {
    const [len, next] = readVarint(buf, pos);
    return next + Number(len);
  }
  if (wireType === 5) return pos + 4;
  throw new Error(`Unsupported protobuf wire type ${wireType}`);
}

function parseChronikOutpoint(buf: Uint8Array): { txid: string; vout: number } {
  let txid = "";
  let vout = 0;
  let pos = 0;
  while (pos < buf.length) {
    const [tag, next] = readVarint(buf, pos);
    pos = next;
    const field = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    if (field === 1 && wire === 2) {
      const [len, start] = readVarint(buf, pos);
      const raw = buf.slice(start, start + Number(len));
      // Chronik returns txid in internal byte order; reverse for display txid
      txid = bytesToHex(Uint8Array.from(raw).reverse());
      pos = start + Number(len);
    } else if (field === 2 && wire === 0) {
      const [v, after] = readVarint(buf, pos);
      vout = Number(v);
      pos = after;
    } else {
      pos = skipField(buf, pos, wire);
    }
  }
  return { txid, vout };
}

function parseChronikUtxo(buf: Uint8Array): { txid: string; vout: number; blockHeight: number; sats: bigint } {
  let txid = "";
  let vout = 0;
  let blockHeight = -1;
  let sats = 0n;
  let pos = 0;
  while (pos < buf.length) {
    const [tag, next] = readVarint(buf, pos);
    pos = next;
    const field = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    if (field === 1 && wire === 2) {
      const [len, start] = readVarint(buf, pos);
      const op = parseChronikOutpoint(buf.slice(start, start + Number(len)));
      txid = op.txid;
      vout = op.vout;
      pos = start + Number(len);
    } else if (field === 2 && wire === 0) {
      const [v, after] = readVarint(buf, pos);
      // int32 -1 is encoded as 10-byte two's complement varint
      blockHeight = v > 0x7fffffffn ? -1 : Number(v);
      pos = after;
    } else if (field === 4 && wire === 0) {
      const [v, after] = readVarint(buf, pos);
      sats = v;
      pos = after;
    } else {
      pos = skipField(buf, pos, wire);
    }
  }
  return { txid, vout, blockHeight, sats };
}

function parseChronikScriptUtxos(buf: Uint8Array): ForkUtxo[] {
  const out: ForkUtxo[] = [];
  let pos = 0;
  while (pos < buf.length) {
    const [tag, next] = readVarint(buf, pos);
    pos = next;
    const field = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    if (field === 2 && wire === 2) {
      const [len, start] = readVarint(buf, pos);
      const u = parseChronikUtxo(buf.slice(start, start + Number(len)));
      out.push({
        txid: u.txid,
        vout: u.vout,
        valueUnits: u.sats.toString(),
        confirmed: u.blockHeight >= 0,
        blockHeight: u.blockHeight >= 0 ? u.blockHeight : null,
      });
      pos = start + Number(len);
    } else {
      pos = skipField(buf, pos, wire);
    }
  }
  return out;
}

function parseChronikHistoryTxCount(buf: Uint8Array): number {
  let pos = 0;
  let numTxs = 0;
  while (pos < buf.length) {
    const [tag, next] = readVarint(buf, pos);
    pos = next;
    const field = Number(tag >> 3n);
    const wire = Number(tag & 7n);
    if (field === 3 && wire === 0) {
      const [v, after] = readVarint(buf, pos);
      numTxs = Number(v);
      pos = after;
    } else {
      pos = skipField(buf, pos, wire);
    }
  }
  return numTxs;
}

async function fetchBinary(url: string, timeoutMs = 10_000): Promise<Uint8Array> {
  const r = await fetchWithTimeout(url, {}, timeoutMs);
  if (!r.ok) {
    r.body?.cancel().catch(() => {});
    throw new HttpError(r.status, `HTTP ${r.status}${r.status === 429 ? " (rate limited)" : ""}`);
  }
  return new Uint8Array(await r.arrayBuffer());
}

async function fetchChronikXec(
  source: string,
  label: string,
  baseUrl: string,
  scriptType: "p2pkh" | "p2sh",
  hash160Hex: string,
): Promise<RawForkView> {
  const [utxosBuf, histBuf] = await Promise.all([
    fetchBinary(`${baseUrl}/script/${scriptType}/${hash160Hex}/utxos`),
    fetchBinary(`${baseUrl}/script/${scriptType}/${hash160Hex}/history?page=0&page_size=1`),
  ]);
  const utxos = parseChronikScriptUtxos(utxosBuf);
  const txCount = parseChronikHistoryTxCount(histBuf);
  let confirmedUnits = 0n;
  let unconfirmedUnits = 0n;
  for (const u of utxos) {
    if (u.confirmed) confirmedUnits += BigInt(u.valueUnits);
    else unconfirmedUnits += BigInt(u.valueUnits);
  }
  return {
    source,
    label,
    confirmedUnits,
    unconfirmedUnits,
    txCount,
    utxoCount: utxos.length,
    utxos: utxos.slice(0, 50),
  };
}

// ---------------------------------------------------------------------------
// Blockbook (Zelcore: BCH, BTG, LTC)
// ---------------------------------------------------------------------------

interface BlockbookAddressResp {
  balance?: string;
  unconfirmedBalance?: string;
  txs?: number;
}

interface BlockbookUtxoItem {
  txid: string;
  vout: number;
  value: string;
  height?: number;
  confirmations?: number;
}

async function fetchBlockbook(source: string, label: string, baseUrl: string, address: string): Promise<RawForkView> {
  const enc = encodeURIComponent(address);
  const [addr, utxosRaw] = await Promise.all([
    getJson<BlockbookAddressResp>(`${baseUrl}/api/v2/address/${enc}?details=basic`, 10_000),
    getJson<BlockbookUtxoItem[]>(`${baseUrl}/api/v2/utxo/${enc}`, 10_000),
  ]);
  const utxos: ForkUtxo[] = (Array.isArray(utxosRaw) ? utxosRaw : []).slice(0, 50).map((u) => ({
    txid: u.txid,
    vout: u.vout,
    valueUnits: String(u.value ?? "0"),
    confirmed: (u.confirmations ?? 0) > 0,
    blockHeight: typeof u.height === "number" && u.height > 0 ? u.height : null,
  }));
  return {
    source,
    label,
    confirmedUnits: BigInt(addr.balance ?? "0"),
    unconfirmedUnits: BigInt(addr.unconfirmedBalance ?? "0"),
    txCount: typeof addr.txs === "number" ? addr.txs : null,
    utxoCount: Array.isArray(utxosRaw) ? utxosRaw.length : 0,
    utxos,
  };
}

// ---------------------------------------------------------------------------
// Blockchain.com Haskoin (BCH)
// ---------------------------------------------------------------------------

interface HaskoinBalanceResp {
  confirmed?: number;
  unconfirmed?: number;
  utxo?: number;
  txs?: number;
}

interface HaskoinUnspentItem {
  txid: string;
  index: number;
  value: number;
  block?: { height?: number };
}

async function fetchHaskoinBch(address: string): Promise<RawForkView> {
  const enc = encodeURIComponent(address);
  const base = "https://api.blockchain.info/haskoin-store/bch";
  const [bal, unspent] = await Promise.all([
    getJson<HaskoinBalanceResp>(`${base}/address/${enc}/balance`, 10_000),
    getJson<HaskoinUnspentItem[]>(`${base}/address/${enc}/unspent?limit=50`, 10_000),
  ]);
  const utxos: ForkUtxo[] = (Array.isArray(unspent) ? unspent : []).map((u) => {
    const h = u.block?.height;
    const confirmed = typeof h === "number" && h > 0;
    return {
      txid: u.txid,
      vout: u.index,
      valueUnits: BigInt(Math.round(u.value)).toString(),
      confirmed,
      blockHeight: confirmed ? h : null,
    };
  });
  return {
    source: "haskoin_bch",
    label: "Blockchain.com (Haskoin)",
    confirmedUnits: BigInt(Math.round(bal.confirmed ?? 0)),
    unconfirmedUnits: BigInt(Math.round(bal.unconfirmed ?? 0)),
    txCount: typeof bal.txs === "number" ? bal.txs : null,
    utxoCount: typeof bal.utxo === "number" ? bal.utxo : utxos.length,
    utxos,
  };
}

// ---------------------------------------------------------------------------
// Litecoinspace Esplora (LTC)
// ---------------------------------------------------------------------------

interface EsploraAddrResp {
  chain_stats?: { funded_txo_sum?: number; spent_txo_sum?: number; tx_count?: number };
  mempool_stats?: { funded_txo_sum?: number; spent_txo_sum?: number; tx_count?: number };
}

interface EsploraUtxoItem {
  txid: string;
  vout: number;
  value: number;
  status?: { confirmed?: boolean; block_height?: number };
}

async function fetchLitecoinspace(address: string): Promise<RawForkView> {
  const enc = encodeURIComponent(address);
  const base = "https://litecoinspace.org/api";
  const [addr, utxosRaw] = await Promise.all([
    getJson<EsploraAddrResp>(`${base}/address/${enc}`, 10_000),
    getJson<EsploraUtxoItem[]>(`${base}/address/${enc}/utxo`, 10_000),
  ]);
  const cs = addr.chain_stats ?? {};
  const ms = addr.mempool_stats ?? {};
  const confirmedUnits = BigInt(cs.funded_txo_sum ?? 0) - BigInt(cs.spent_txo_sum ?? 0);
  const unconfirmedUnits = BigInt(ms.funded_txo_sum ?? 0) - BigInt(ms.spent_txo_sum ?? 0);
  const utxos: ForkUtxo[] = (Array.isArray(utxosRaw) ? utxosRaw : []).slice(0, 50).map((u) => ({
    txid: u.txid,
    vout: u.vout,
    valueUnits: BigInt(u.value).toString(),
    confirmed: !!u.status?.confirmed,
    blockHeight: typeof u.status?.block_height === "number" ? u.status.block_height : null,
  }));
  return {
    source: "litecoinspace",
    label: "Litecoinspace (Esplora)",
    confirmedUnits,
    unconfirmedUnits,
    txCount: (cs.tx_count ?? 0) + (ms.tx_count ?? 0),
    utxoCount: Array.isArray(utxosRaw) ? utxosRaw.length : 0,
    utxos,
  };
}

// ---------------------------------------------------------------------------
// Aggregator
// ---------------------------------------------------------------------------

export async function lookupForkAddress(
  ticker: ForkTicker,
  normalizedAddress: string,
  scriptType?: "p2pkh" | "p2sh",
  hash160Hex?: string,
): Promise<ForkAddressReport> {
  type Task = { source: string; label: string; run: () => Promise<RawForkView> };
  const tasks: Task[] = [];

  if (ticker === "XEC" && scriptType && hash160Hex) {
    tasks.push(
      {
        source: "chronik_ecash",
        label: "Chronik (chronik.e.cash)",
        run: () => fetchChronikXec("chronik_ecash", "Chronik (chronik.e.cash)", "https://chronik.e.cash", scriptType, hash160Hex),
      },
      {
        source: "chronik_fabien",
        label: "Chronik (fabien.cash)",
        run: () => fetchChronikXec("chronik_fabien", "Chronik (fabien.cash)", "https://chronik-native1.fabien.cash", scriptType, hash160Hex),
      },
    );
  } else if (ticker === "BCH") {
    tasks.push(
      {
        source: "haskoin_bch",
        label: "Blockchain.com (Haskoin)",
        run: () => fetchHaskoinBch(normalizedAddress),
      },
      {
        source: "zelcore_bch",
        label: "Zelcore Blockbook",
        run: () => fetchBlockbook("zelcore_bch", "Zelcore Blockbook", "https://blockbook.bch.zelcore.io", normalizedAddress),
      },
    );
  } else if (ticker === "BTG") {
    tasks.push({
      source: "zelcore_btg",
      label: "Zelcore Blockbook",
      run: () => fetchBlockbook("zelcore_btg", "Zelcore Blockbook", "https://blockbook.btg.zelcore.io", normalizedAddress),
    });
  } else if (ticker === "LTC") {
    tasks.push(
      {
        source: "litecoinspace",
        label: "Litecoinspace (Esplora)",
        run: () => fetchLitecoinspace(normalizedAddress),
      },
      {
        source: "zelcore_ltc",
        label: "Zelcore Blockbook",
        run: () => fetchBlockbook("zelcore_ltc", "Zelcore Blockbook", "https://blockbook.ltc.zelcore.io", normalizedAddress),
      },
    );
  }

  const settled = await Promise.all(
    tasks.map(async (t) => {
      const r = await timed(t.run);
      return { source: t.source, label: t.label, view: r.value, error: r.error };
    }),
  );

  const okViews = settled.filter((s) => s.view && !s.error).map((s) => s.view!);
  const discrepancies: string[] = [];

  if (okViews.length >= 2) {
    const balances = new Map<string, string[]>();
    for (const v of okViews) {
      const k = v.confirmedUnits.toString();
      balances.set(k, [...(balances.get(k) ?? []), v.label]);
    }
    if (balances.size > 1) {
      discrepancies.push(
        `Confirmed balance differs across sources: ${[...balances].map(([b, ls]) => `${ls.join(", ")} = ${b} base units`).join("; ")}`,
      );
    }
  }

  let agreement: ForkAddressReport["agreement"];
  if (okViews.length === 0) {
    agreement = "unavailable";
  } else if (okViews.length === 1) {
    agreement = "single";
  } else if (discrepancies.length === 0) {
    agreement = "full";
  } else {
    agreement = "conflict";
  }

  const primary = okViews[0] ?? null;
  const meta = FORK_META[ticker];

  return {
    ticker,
    networkName: meta.networkName,
    decimals: meta.decimals,
    address: normalizedAddress,
    agreement,
    discrepancies,
    confirmedBalanceUnits: primary ? primary.confirmedUnits.toString() : null,
    unconfirmedBalanceUnits: primary ? primary.unconfirmedUnits.toString() : null,
    utxoCount: primary ? primary.utxoCount : null,
    txCount: primary ? primary.txCount : null,
    sources: settled.map((s) => ({
      source: s.source,
      label: s.label,
      ok: !!s.view && !s.error,
      error: s.error,
      confirmedBalanceUnits: s.view ? s.view.confirmedUnits.toString() : null,
      unconfirmedBalanceUnits: s.view ? s.view.unconfirmedUnits.toString() : null,
      txCount: s.view ? s.view.txCount : null,
      utxoCount: s.view ? s.view.utxoCount : null,
    })),
    utxos: primary ? primary.utxos : [],
    checkedAt: new Date().toISOString(),
  };
}
