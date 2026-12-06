/*
 * Puzzle Sweep Workbench — btc-core
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 *
 * Strict validation of every coin (UTXO) before it is used in a transaction.
 */
import type { CheckResult, DerivedKey, UtxoInput, UtxoValidation } from "./types";
import { parseTx, txidOf } from "./decode";
import { MAX_MONEY_SATS, bytesToHex, hexToBytes } from "./util";

export interface ResolvedUtxo {
  txid: string;
  vout: number;
  value: bigint;
  script: Uint8Array;
  prevTx: Uint8Array | null;
}

/**
 * Validate a UTXO against the key. Returns the resolved script/value
 * (taken from the hash-verified previous transaction when supplied).
 */
export function resolveUtxo(u: UtxoInput, key: DerivedKey): { validation: UtxoValidation; resolved: ResolvedUtxo | null } {
  const checks: CheckResult[] = [];
  const errors: string[] = [];
  const fail = (id: string, label: string, detail: string) => {
    checks.push({ id, label, status: "fail", detail });
    errors.push(`${label}: ${detail}`);
  };

  const txid = (u.txid ?? "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(txid)) fail("txid", "Transaction ID", "Must be exactly 64 hexadecimal characters");
  else checks.push({ id: "txid", label: "Transaction ID", status: "pass", detail: "64 hex characters" });

  if (!Number.isInteger(u.vout) || u.vout < 0 || u.vout > 0xffffffff)
    fail("vout", "Output index", "Must be a whole number ≥ 0");
  else checks.push({ id: "vout", label: "Output index", status: "pass", detail: String(u.vout) });

  let value: bigint | null = null;
  if (!/^\d+$/.test((u.valueSats ?? "").trim())) fail("value", "Amount (sats)", "Must be a whole number of satoshis");
  else {
    value = BigInt(u.valueSats.trim());
    if (value <= 0n) fail("value", "Amount (sats)", "Must be greater than zero");
    else if (value > MAX_MONEY_SATS) fail("value", "Amount (sats)", "Exceeds 21 million BTC");
    else checks.push({ id: "value", label: "Amount (sats)", status: "pass", detail: `${value.toString()} sats` });
  }

  let script: Uint8Array | null = null;
  let prevTx: Uint8Array | null = null;

  if (u.prevTxHex && u.prevTxHex.trim()) {
    try {
      prevTx = hexToBytes(u.prevTxHex.replace(/\s+/g, ""));
      const parsed = parseTx(prevTx);
      const computed = txidOf(parsed);
      if (computed !== txid) {
        fail("prevtx-hash", "Previous transaction hash", `Hash of the supplied raw tx is ${computed}, not ${txid}. The data is wrong or tampered with.`);
      } else {
        checks.push({ id: "prevtx-hash", label: "Previous transaction hash", status: "pass", detail: "Double-SHA256 of the raw transaction equals the TXID" });
        const out = parsed.outputs[u.vout];
        if (!out) fail("prevtx-vout", "Output exists", `The previous transaction has only ${parsed.outputs.length} outputs`);
        else {
          script = out.script;
          if (value !== null && out.value !== value)
            fail("prevtx-value", "Amount matches the blockchain", `Raw transaction says ${out.value} sats, you entered ${value}`);
          else checks.push({ id: "prevtx-value", label: "Amount matches the blockchain", status: "pass", detail: "Value confirmed from the hash-verified raw transaction" });
          if (u.scriptPubKeyHex && u.scriptPubKeyHex.trim().toLowerCase() !== bytesToHex(out.script))
            fail("prevtx-script", "Locking script matches", "The scriptPubKey you entered differs from the raw transaction");
        }
      }
    } catch (e) {
      fail("prevtx-parse", "Previous transaction", e instanceof Error ? e.message : String(e));
    }
  } else if (u.scriptPubKeyHex && u.scriptPubKeyHex.trim()) {
    try {
      script = hexToBytes(u.scriptPubKeyHex.trim());
      checks.push({ id: "script", label: "Locking script", status: "pass", detail: `${script.length} bytes` });
    } catch (e) {
      fail("script", "Locking script", e instanceof Error ? e.message : String(e));
    }
  } else {
    fail("script", "Locking script", "Provide either the scriptPubKey or the full previous transaction hex");
  }

  let matched: UtxoValidation["matchedAddressType"] = null;
  if (script) {
    const hex = bytesToHex(script);
    const m = key.addresses.find((a) => a.scriptPubKeyHex === hex);
    if (m) {
      matched = m.type;
      checks.push({ id: "owner", label: "Coin belongs to this key", status: "pass", detail: `Pays to ${m.address} (${m.label})` });
    } else fail("owner", "Coin belongs to this key", "This output is not locked to any address derived from the loaded private key");
  }

  if (u.confirmed === false)
    checks.push({ id: "confirmed", label: "Confirmed", status: "warn", detail: "Unconfirmed coin: if its parent is replaced, this sweep becomes invalid" });
  else if (u.confirmed === true) checks.push({ id: "confirmed", label: "Confirmed", status: "pass", detail: "Included in a block" });

  if (matched && matched.startsWith("p2pkh") && !prevTx)
    checks.push({
      id: "legacy-noprev",
      label: "Legacy input amount proof",
      status: "warn",
      detail: "Legacy signatures do not commit to the amount. The fee is only as correct as the amount you supplied — it was cross-checked by 3+ sources online, or must be checked by you offline.",
    });

  const ok = errors.length === 0 && matched !== null && value !== null && script !== null;
  return {
    validation: { ok, matchedAddressType: matched, checks, errors },
    resolved: ok ? { txid, vout: u.vout, value: value!, script: script!, prevTx } : null,
  };
}

export function validateUtxo(u: UtxoInput, key: DerivedKey): UtxoValidation {
  return resolveUtxo(u, key).validation;
}
