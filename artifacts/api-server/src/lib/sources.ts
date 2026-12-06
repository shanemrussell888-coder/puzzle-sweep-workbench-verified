/*
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 *
 * Clients for independent public blockchain data sources. Every value the app
 * relies on is fetched from several of these and cross-checked.
 */
import { getJson, getText, fetchWithTimeout, HttpError } from "./http";

export type SourceId = "mempool" | "blockstream" | "blockchain_info" | "blockcypher";

export const SOURCE_LABELS: Record<SourceId, string> = {
  mempool: "mempool.space",
  blockstream: "Blockstream Esplora",
  blockchain_info: "Blockchain.com",
  blockcypher: "BlockCypher",
};

const ESPLORA: Record<"mempool" | "blockstream", string> = {
  mempool: "https://mempool.space/api",
  blockstream: "https://blockstream.info/api",
};
const BCI = "https://blockchain.info";
const BCY = "https://api.blockcypher.com/v1/btc/main";

export interface AddressSummary {
  confirmedBalance: bigint;
  mempoolDelta: bigint;
  txCount: number;
  spentOutputs: number | null;
  mempoolSpends: number | null;
}

export interface SourceUtxo {
  txid: string;
  vout: number;
  value: bigint;
  confirmed: boolean;
  blockHeight: number | null;
}

/* ---------------- heights ---------------- */

export async function tipHeight(s: SourceId): Promise<number> {
  switch (s) {
    case "mempool":
    case "blockstream":
      return Number(await getText(`${ESPLORA[s]}/blocks/tip/height`));
    case "blockchain_info":
      return Number(await getText(`${BCI}/q/getblockcount`));
    case "blockcypher":
      return (await getJson<{ height: number }>(BCY)).height;
  }
}

/* ---------------- addresses ---------------- */

interface EsploraStats {
  funded_txo_count: number;
  funded_txo_sum: number;
  spent_txo_count: number;
  spent_txo_sum: number;
  tx_count: number;
}
interface EsploraAddress {
  chain_stats: EsploraStats;
  mempool_stats: EsploraStats;
}

export async function esploraAddress(s: "mempool" | "blockstream", address: string): Promise<AddressSummary> {
  const a = await getJson<EsploraAddress>(`${ESPLORA[s]}/address/${address}`);
  return {
    confirmedBalance: BigInt(a.chain_stats.funded_txo_sum) - BigInt(a.chain_stats.spent_txo_sum),
    mempoolDelta: BigInt(a.mempool_stats.funded_txo_sum) - BigInt(a.mempool_stats.spent_txo_sum),
    txCount: a.chain_stats.tx_count + a.mempool_stats.tx_count,
    spentOutputs: a.chain_stats.spent_txo_count,
    mempoolSpends: a.mempool_stats.spent_txo_count,
  };
}

export async function esploraUtxos(s: "mempool" | "blockstream", address: string): Promise<SourceUtxo[]> {
  const u = await getJson<{ txid: string; vout: number; value: number; status: { confirmed: boolean; block_height?: number } }[]>(
    `${ESPLORA[s]}/address/${address}/utxo`,
  );
  return u.map((x) => ({ txid: x.txid, vout: x.vout, value: BigInt(x.value), confirmed: x.status.confirmed, blockHeight: x.status.block_height ?? null }));
}

interface EsploraTx {
  txid: string;
  vin: { txid: string; vout: number; prevout: { scriptpubkey_address?: string } | null; scriptsig_asm?: string; witness?: string[] }[];
  status: { confirmed: boolean; block_time?: number };
}

/** Find a public key revealed by any spend from the address (confirmed or in the mempool). */
export async function esploraFindPubkey(
  s: "mempool" | "blockstream",
  address: string,
  where: "chain" | "mempool",
): Promise<{ pubkey: string | null; txid: string | null; blockTime: number | null }> {
  const url = where === "mempool" ? `${ESPLORA[s]}/address/${address}/txs/mempool` : `${ESPLORA[s]}/address/${address}/txs`;
  const txs = await getJson<EsploraTx[]>(url);
  for (const tx of txs) {
    for (const vin of tx.vin) {
      if (vin.prevout?.scriptpubkey_address !== address) continue;
      let pub: string | null = null;
      if (vin.witness && vin.witness.length >= 2) pub = vin.witness[vin.witness.length - 1]!;
      else if (vin.scriptsig_asm) {
        const parts = vin.scriptsig_asm.split(" ");
        pub = parts[parts.length - 1] ?? null;
      }
      if (pub && /^(02|03)[0-9a-f]{64}$|^04[0-9a-f]{128}$/i.test(pub)) return { pubkey: pub.toLowerCase(), txid: tx.txid, blockTime: tx.status.block_time ?? null };
      return { pubkey: null, txid: tx.txid, blockTime: tx.status.block_time ?? null };
    }
  }
  return { pubkey: null, txid: null, blockTime: null };
}

export async function esploraLatestTx(s: "mempool" | "blockstream", address: string): Promise<{ txid: string | null; blockTime: number | null }> {
  const txs = await getJson<EsploraTx[]>(`${ESPLORA[s]}/address/${address}/txs`);
  const t = txs[0];
  return { txid: t?.txid ?? null, blockTime: t?.status.block_time ?? null };
}

export async function bciMultiAddr(addresses: string[]): Promise<Map<string, AddressSummary>> {
  const out = new Map<string, AddressSummary>();
  for (let i = 0; i < addresses.length; i += 80) {
    const batch = addresses.slice(i, i + 80);
    const j = await getJson<{ addresses: { address: string; final_balance: number; n_tx: number }[] }>(
      `${BCI}/multiaddr?active=${batch.join("|")}&n=0`,
      25_000,
    );
    for (const a of j.addresses)
      out.set(a.address, { confirmedBalance: BigInt(a.final_balance), mempoolDelta: 0n, txCount: a.n_tx, spentOutputs: null, mempoolSpends: null });
  }
  return out;
}

export async function bciUtxos(address: string): Promise<SourceUtxo[]> {
  const r = await fetchWithTimeout(`${BCI}/unspent?active=${address}`);
  // blockchain.info returns 500 "No free outputs to spend" for empty addresses
  if (r.status === 500) {
    const t = await r.text();
    if (/no free outputs/i.test(t)) return [];
    throw new HttpError(500, "HTTP 500");
  }
  if (!r.ok) throw new HttpError(r.status, `HTTP ${r.status}`);
  const j = (await r.json()) as { unspent_outputs: { tx_hash_big_endian: string; tx_output_n: number; value: number; confirmations: number }[] };
  return j.unspent_outputs.map((u) => ({ txid: u.tx_hash_big_endian, vout: u.tx_output_n, value: BigInt(u.value), confirmed: u.confirmations > 0, blockHeight: null }));
}

export async function bcyAddress(address: string): Promise<{ summary: AddressSummary; utxos: SourceUtxo[] }> {
  type Ref = { tx_hash: string; tx_output_n: number; value: number; confirmations: number; block_height: number; spent?: boolean };
  const j = await getJson<{ balance: number; unconfirmed_balance: number; final_n_tx: number; txrefs?: Ref[]; unconfirmed_txrefs?: Ref[] }>(
    `${BCY}/addrs/${address}?unspentOnly=true&limit=200`,
  );
  const utxos = [...(j.txrefs ?? []), ...(j.unconfirmed_txrefs ?? [])]
    .filter((r) => r.tx_output_n >= 0 && !r.spent)
    .map((r) => ({ txid: r.tx_hash, vout: r.tx_output_n, value: BigInt(r.value), confirmed: r.confirmations > 0, blockHeight: r.block_height > 0 ? r.block_height : null }));
  return {
    summary: { confirmedBalance: BigInt(j.balance), mempoolDelta: BigInt(j.unconfirmed_balance), txCount: j.final_n_tx, spentOutputs: null, mempoolSpends: null },
    utxos,
  };
}

/* ---------------- raw transactions ---------------- */

export async function rawTxHex(s: SourceId, txid: string): Promise<string> {
  switch (s) {
    case "mempool":
    case "blockstream":
      return await getText(`${ESPLORA[s]}/tx/${txid}/hex`);
    case "blockchain_info":
      return await getText(`${BCI}/rawtx/${txid}?format=hex`);
    case "blockcypher":
      return (await getJson<{ hex: string }>(`${BCY}/txs/${txid}?includeHex=true&limit=1`)).hex;
  }
}

/* ---------------- fees ---------------- */

export interface FeeView {
  fastest: number;
  halfHour: number;
  hour: number;
  economy: number;
}

export async function fees(s: SourceId): Promise<FeeView> {
  switch (s) {
    case "mempool": {
      const j = await getJson<{ fastestFee: number; halfHourFee: number; hourFee: number; economyFee: number }>(`${ESPLORA.mempool}/v1/fees/recommended`);
      return { fastest: j.fastestFee, halfHour: j.halfHourFee, hour: j.hourFee, economy: j.economyFee };
    }
    case "blockstream": {
      const j = await getJson<Record<string, number>>(`${ESPLORA.blockstream}/fee-estimates`);
      return { fastest: j["1"] ?? j["2"]!, halfHour: j["3"]!, hour: j["6"]!, economy: j["144"]! };
    }
    case "blockchain_info": {
      const j = await getJson<{ regular: number; priority: number; limits: { min: number } }>("https://api.blockchain.info/mempool/fees");
      return { fastest: j.priority, halfHour: j.regular, hour: j.regular, economy: Math.max(j.limits.min, Math.min(1, j.regular)) };
    }
    case "blockcypher": {
      const j = await getJson<{ high_fee_per_kb: number; medium_fee_per_kb: number; low_fee_per_kb: number }>(BCY);
      return { fastest: j.high_fee_per_kb / 1000, halfHour: j.medium_fee_per_kb / 1000, hour: j.medium_fee_per_kb / 1000, economy: j.low_fee_per_kb / 1000 };
    }
  }
}

export async function mempoolStats(): Promise<{ count: number; vsize: number; nextMin: number | null; nextMedian: number | null }> {
  const [m, blocks] = await Promise.all([
    getJson<{ count: number; vsize: number }>(`${ESPLORA.mempool}/mempool`),
    getJson<{ medianFee: number; feeRange: number[] }[]>(`${ESPLORA.mempool}/v1/fees/mempool-blocks`),
  ]);
  const b = blocks[0];
  return { count: m.count, vsize: m.vsize, nextMin: b?.feeRange[0] ?? null, nextMedian: b?.medianFee ?? null };
}

/* ---------------- broadcast ---------------- */

export type BroadcastTarget = "mempool" | "blockstream" | "blockcypher";

export async function broadcast(t: BroadcastTarget, hex: string): Promise<string> {
  if (t === "blockcypher") {
    const r = await fetchWithTimeout(`${BCY}/txs/push`, { method: "POST", body: JSON.stringify({ tx: hex }), headers: { "Content-Type": "application/json" } });
    const j = (await r.json().catch(() => ({}))) as { tx?: { hash: string }; error?: string };
    if (!r.ok || !j.tx) throw new Error(j.error ?? `HTTP ${r.status}`);
    return j.tx.hash;
  }
  const r = await fetchWithTimeout(`${ESPLORA[t]}/tx`, { method: "POST", body: hex, headers: { "Content-Type": "text/plain" } });
  const text = (await r.text()).trim();
  if (!r.ok) throw new Error(text || `HTTP ${r.status}`);
  return text;
}

/* ---------------- tx status ---------------- */

export type TxState = "unknown" | "mempool" | "confirmed" | "not_found";

export async function txStatus(s: SourceId, txid: string): Promise<{ state: TxState; blockHeight: number | null }> {
  try {
    switch (s) {
      case "mempool":
      case "blockstream": {
        const j = await getJson<{ confirmed: boolean; block_height?: number }>(`${ESPLORA[s]}/tx/${txid}/status`);
        return { state: j.confirmed ? "confirmed" : "mempool", blockHeight: j.block_height ?? null };
      }
      case "blockchain_info": {
        const j = await getJson<{ block_height?: number | null }>(`${BCI}/rawtx/${txid}`);
        return j.block_height ? { state: "confirmed", blockHeight: j.block_height } : { state: "mempool", blockHeight: null };
      }
      case "blockcypher": {
        const j = await getJson<{ block_height: number; confirmations: number }>(`${BCY}/txs/${txid}?limit=1`);
        return j.block_height > 0 ? { state: "confirmed", blockHeight: j.block_height } : { state: "mempool", blockHeight: null };
      }
    }
  } catch (e) {
    if (e instanceof HttpError && (e.status === 404 || e.status === 400)) return { state: "not_found", blockHeight: null };
    throw e;
  }
}
