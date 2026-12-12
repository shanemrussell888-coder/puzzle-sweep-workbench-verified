/*
 * Puzzle Sweep Workbench — btc-core
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { ripemd160 } from "@noble/hashes/legacy.js";
import { base58, bech32, bech32m } from "@scure/base";

/** secp256k1 group order */
export const CURVE_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
export const MAX_MONEY_SATS = 2_100_000_000_000_000n;

export function bytesToHex(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i++) s += b[i]!.toString(16).padStart(2, "0");
  return s;
}

export function hexToBytes(hex: string): Uint8Array {
  const h = hex.trim().toLowerCase();
  if (h.length % 2 !== 0) throw new Error("Hex string has an odd number of characters");
  if (!/^[0-9a-f]*$/.test(h)) throw new Error("Hex string contains non-hex characters");
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function isHex(s: string): boolean {
  return /^[0-9a-fA-F]*$/.test(s) && s.length % 2 === 0;
}

export function concat(...arrs: Uint8Array[]): Uint8Array {
  const len = arrs.reduce((a, b) => a + b.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const a of arrs) {
    out.set(a, o);
    o += a.length;
  }
  return out;
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

export function reverseHex(hex: string): string {
  return bytesToHex(hexToBytes(hex).reverse());
}

export const sha256d = (b: Uint8Array): Uint8Array => sha256(sha256(b));
export const hash160 = (b: Uint8Array): Uint8Array => ripemd160(sha256(b));
export { sha256, ripemd160 };

export function bigToBytes32(n: bigint): Uint8Array {
  return hexToBytes(n.toString(16).padStart(64, "0"));
}

export function bytesToBig(b: Uint8Array): bigint {
  return b.length === 0 ? 0n : BigInt("0x" + bytesToHex(b));
}

export function bitLength(n: bigint): number {
  return n === 0n ? 0 : n.toString(2).length;
}

/** Base58Check encode with an explicit, independently computed checksum. */
export function base58checkEncode(payload: Uint8Array): string {
  const checksum = sha256d(payload).slice(0, 4);
  return base58.encode(concat(payload, checksum));
}

export type Base58CheckDecode =
  | { ok: true; payload: Uint8Array }
  | { ok: false; error: string };

export function base58checkDecode(s: string): Base58CheckDecode {
  let raw: Uint8Array;
  try {
    raw = base58.decode(s);
  } catch {
    return { ok: false, error: "Contains characters outside the Base58 alphabet (0, O, I and l are not allowed)" };
  }
  if (raw.length < 5) return { ok: false, error: "Too short to contain a Base58Check checksum" };
  const payload = raw.slice(0, -4);
  const checksum = raw.slice(-4);
  const expected = sha256d(payload).slice(0, 4);
  if (!equalBytes(checksum, expected))
    return { ok: false, error: `Base58Check checksum mismatch (expected ${bytesToHex(expected)}, found ${bytesToHex(checksum)}) — likely a typo` };
  return { ok: true, payload };
}

export { base58, bech32, bech32m };

/* ---------------- Bitcoin wire encoding helpers ---------------- */

export function encodeVarInt(n: number | bigint): Uint8Array {
  const v = BigInt(n);
  if (v < 0xfdn) return new Uint8Array([Number(v)]);
  if (v <= 0xffffn) return concat(new Uint8Array([0xfd]), le(v, 2));
  if (v <= 0xffffffffn) return concat(new Uint8Array([0xfe]), le(v, 4));
  return concat(new Uint8Array([0xff]), le(v, 8));
}

export function le(v: bigint | number, bytes: number): Uint8Array {
  let n = BigInt(v);
  const out = new Uint8Array(bytes);
  for (let i = 0; i < bytes; i++) {
    out[i] = Number(n & 0xffn);
    n >>= 8n;
  }
  if (n !== 0n) throw new Error(`Value does not fit in ${bytes} bytes`);
  return out;
}

export function readLE(b: Uint8Array, off: number, bytes: number): bigint {
  let n = 0n;
  for (let i = bytes - 1; i >= 0; i--) {
    const byte = b[off + i];
    if (byte === undefined) throw new Error("Unexpected end of data");
    n = (n << 8n) | BigInt(byte);
  }
  return n;
}

export function pushData(data: Uint8Array): Uint8Array {
  if (data.length < 0x4c) return concat(new Uint8Array([data.length]), data);
  if (data.length <= 0xff) return concat(new Uint8Array([0x4c, data.length]), data);
  if (data.length <= 0xffff) return concat(new Uint8Array([0x4d]), le(data.length, 2), data);
  return concat(new Uint8Array([0x4e]), le(data.length, 4), data);
}

export function groupDigits(s: string): string {
  return s.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** UTF-8 encode (avoids depending on DOM/Node lib typings for TextEncoder). */
export function utf8(s: string): Uint8Array {
  const enc = (globalThis as unknown as { TextEncoder: new () => { encode(s: string): Uint8Array } }).TextEncoder;
  return new enc().encode(s);
}
