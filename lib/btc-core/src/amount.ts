/*
 * Puzzle Sweep Workbench — btc-core
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 *
 * Exact integer (BigInt) amount handling. Floating point is never used for money.
 */
import type { AmountParse, FeeRateParse } from "./types";
import { MAX_MONEY_SATS, groupDigits } from "./util";

function clean(s: string): string {
  return s.trim().replace(/[,_\s]/g, "");
}

/** Parse a BTC amount like "0.5", "1", "0.00012345" into exact satoshis. */
export function parseBtcAmount(s: string): AmountParse {
  const v = clean(s);
  if (v === "") return { ok: false, sats: null, error: "Amount is required" };
  if (!/^\d+(\.\d*)?$|^\.\d+$/.test(v))
    return { ok: false, sats: null, error: "Use digits and an optional decimal point only (e.g. 0.12345678)" };
  const [whole = "0", frac = ""] = v.split(".");
  if (frac.length > 8)
    return { ok: false, sats: null, error: `Bitcoin has at most 8 decimal places (you entered ${frac.length})` };
  const sats = BigInt(whole || "0") * 100_000_000n + BigInt((frac || "").padEnd(8, "0") || "0");
  return finish(sats);
}

/** Parse a satoshi integer amount. */
export function parseSatsAmount(s: string): AmountParse {
  const v = clean(s);
  if (v === "") return { ok: false, sats: null, error: "Amount is required" };
  if (!/^\d+$/.test(v)) return { ok: false, sats: null, error: "Satoshi amounts must be whole numbers" };
  return finish(BigInt(v));
}

function finish(sats: bigint): AmountParse {
  if (sats <= 0n) return { ok: false, sats: null, error: "Amount must be greater than zero" };
  if (sats > MAX_MONEY_SATS)
    return { ok: false, sats: null, error: "Amount exceeds the 21,000,000 BTC supply cap" };
  return { ok: true, sats: sats.toString(), error: null };
}

/** 8-decimal BTC string from satoshis, e.g. 123456789 -> "1.23456789" */
export function formatBtc(sats: string | bigint): string {
  let n = typeof sats === "bigint" ? sats : BigInt(sats);
  const neg = n < 0n;
  if (neg) n = -n;
  const whole = n / 100_000_000n;
  const frac = (n % 100_000_000n).toString().padStart(8, "0");
  return `${neg ? "-" : ""}${groupDigits(whole.toString())}.${frac}`;
}

/** Grouped satoshi string, e.g. 1234567 -> "1,234,567" */
export function formatSats(sats: string | bigint): string {
  const n = typeof sats === "bigint" ? sats : BigInt(sats);
  return (n < 0n ? "-" : "") + groupDigits((n < 0n ? -n : n).toString());
}

/** Parse a fee rate in sat/vB (up to 3 decimal places). */
export function parseFeeRate(s: string): FeeRateParse {
  const v = clean(s);
  const warnings: string[] = [];
  if (v === "") return { ok: false, satPerVb: null, error: "Fee rate is required", warnings };
  if (!/^\d+(\.\d{1,3})?$/.test(v))
    return { ok: false, satPerVb: null, error: "Enter a number in sat/vB with up to 3 decimals (e.g. 25 or 12.5)", warnings };
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return { ok: false, satPerVb: null, error: "Fee rate must be greater than zero", warnings };
  if (n < 0.1)
    return { ok: false, satPerVb: null, error: "Below the 0.1 sat/vB minimum relay fee — nodes will reject it", warnings };
  if (n < 1) warnings.push("Below 1 sat/vB: many nodes running older software will not relay this transaction.");
  if (n > 10_000) return { ok: false, satPerVb: null, error: "Fee rate above 10,000 sat/vB is almost certainly a mistake", warnings };
  if (n > 1000) warnings.push("Extremely high fee rate. Only intended for deliberately outbidding front-running bots.");
  return { ok: true, satPerVb: n, error: null, warnings };
}
