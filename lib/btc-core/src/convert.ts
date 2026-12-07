/*
 * Puzzle Sweep Workbench — btc-core
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 * Proprietary and confidential. See LICENSE.md at the repository root.
 *
 * Address converter: from one address (or a public key) work out every other
 * address form that belongs to the same key, and say plainly which forms
 * cannot be worked out and why. Pure; no network.
 */
import { secp256k1 } from "@noble/curves/secp256k1.js";
import type { AddressType } from "./types";
import { ADDRESS_TYPE_INFO, taprootOutputKey } from "./keys";
import { validateAddress } from "./address";
import { findPuzzleByAddress } from "./puzzles";
import { base58checkEncode, bech32, bech32m, bytesToHex, concat, hash160, hexToBytes } from "./util";

/**
 * exact: certainly the same key.
 * if-compressed: the same key only if the wallet used a compressed public key (almost every wallet since 2012).
 * unknown: cannot be worked out from this input.
 */
export type ConvertRelation = "input" | "exact" | "if-compressed" | "unknown";

export interface ConvertedAddress {
  type: AddressType;
  label: string;
  description: string;
  address: string | null;
  scriptPubKeyHex: string | null;
  relation: ConvertRelation;
  /** Plain-language reason for the relation */
  why: string;
  puzzleNumber: number | null;
}

export interface ConvertResult {
  ok: boolean;
  error: string | null;
  inputKind: "address" | "pubkey" | null;
  /** Human label of what was entered, e.g. "Native SegWit P2WPKH address" */
  inputLabel: string | null;
  /** The 20-byte public key hash shared by P2PKH and P2WPKH, when known */
  hash160: string | null;
  publicKeyCompressed: string | null;
  publicKeyUncompressed: string | null;
  results: ConvertedAddress[];
  notes: string[];
}

const ORDER: AddressType[] = ["p2pkh-compressed", "p2pkh-uncompressed", "p2wpkh", "p2sh-p2wpkh", "p2tr"];

const p2pkhScript = (h: Uint8Array) => concat(new Uint8Array([0x76, 0xa9, 0x14]), h, new Uint8Array([0x88, 0xac]));
const p2wpkhScript = (h: Uint8Array) => concat(new Uint8Array([0x00, 0x14]), h);
const p2shScript = (h: Uint8Array) => concat(new Uint8Array([0xa9, 0x14]), h, new Uint8Array([0x87]));

function encode(type: AddressType, data: Uint8Array): { address: string; script: Uint8Array } {
  switch (type) {
    case "p2pkh-compressed":
    case "p2pkh-uncompressed":
      return { address: base58checkEncode(concat(new Uint8Array([0x00]), data)), script: p2pkhScript(data) };
    case "p2wpkh":
      return { address: bech32.encode("bc", [0, ...bech32.toWords(data)]), script: p2wpkhScript(data) };
    case "p2sh-p2wpkh": {
      const sh = hash160(p2wpkhScript(data));
      return { address: base58checkEncode(concat(new Uint8Array([0x05]), sh)), script: p2shScript(sh) };
    }
    case "p2tr":
      return { address: bech32m.encode("bc", [1, ...bech32m.toWords(data)]), script: concat(new Uint8Array([0x51, 0x20]), data) };
  }
}

function row(type: AddressType, relation: ConvertRelation, why: string, data?: Uint8Array): ConvertedAddress {
  const e = data ? encode(type, data) : null;
  return {
    type,
    label: ADDRESS_TYPE_INFO[type].label,
    description: ADDRESS_TYPE_INFO[type].description,
    address: e?.address ?? null,
    scriptPubKeyHex: e ? bytesToHex(e.script) : null,
    relation,
    why,
    puzzleNumber: e ? findPuzzleByAddress(e.address)?.number ?? null : null,
  };
}

const sort = (rows: ConvertedAddress[]) => [...rows].sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type));

const empty = (error: string): ConvertResult => ({
  ok: false, error, inputKind: null, inputLabel: null, hash160: null, publicKeyCompressed: null, publicKeyUncompressed: null, results: [], notes: [],
});

const NEEDS_PUBKEY = "Needs the public key itself. An address only contains a one-way hash of it, which can't be reversed.";
const TAPROOT_WHY = "Taproot addresses are built from the public key itself (with a tweak), not from its hash, so they can't be worked out from a hash-based address.";

/** Convert a Bitcoin mainnet address, or a public key in hex, into every address form of the same key. */
export function convertAddress(raw: string): ConvertResult {
  const input = raw.trim();
  if (!input) return empty("Enter an address or a public key.");

  // Public key (hex): every form can be derived exactly.
  if (/^(0[23][0-9a-fA-F]{64}|04[0-9a-fA-F]{128})$/.test(input)) {
    let pubC: Uint8Array, pubU: Uint8Array;
    try {
      const P = secp256k1.Point.fromBytes(hexToBytes(input));
      P.assertValidity();
      pubC = P.toBytes(true);
      pubU = P.toBytes(false);
    } catch {
      return empty("This looks like a public key, but it is not a valid point on the secp256k1 curve.");
    }
    const hc = hash160(pubC), hu = hash160(pubU);
    const why = "Calculated directly from the public key.";
    return {
      ok: true, error: null, inputKind: "pubkey",
      inputLabel: input.length === 66 ? "Compressed public key" : "Uncompressed public key",
      hash160: bytesToHex(hc), publicKeyCompressed: bytesToHex(pubC), publicKeyUncompressed: bytesToHex(pubU),
      results: [
        row("p2pkh-compressed", "exact", why, hc),
        row("p2pkh-uncompressed", "exact", why, hu),
        row("p2wpkh", "exact", why, hc),
        row("p2sh-p2wpkh", "exact", why, hc),
        row("p2tr", "exact", why + " Uses the standard BIP86 tweak used by single-key wallets.", taprootOutputKey(pubC)),
      ],
      notes: ["From a public key, all five address forms are certain. A coin can be sitting on any of them."],
    };
  }

  if (/^[0-9a-fA-F]{64}$/.test(input)) {
    return empty("This looks like a private key (64 hex characters), not an address or public key. Clear it from here, and use Verify key for private keys.");
  }
  if (/^[0-9a-fA-F]+$/.test(input) && input.length >= 60) {
    return empty("This looks like hex but isn't a public key. A public key is 66 hex characters starting with 02 or 03, or 130 starting with 04.");
  }

  const v = validateAddress(input);
  if (v.network === "testnet") return empty("This is a testnet address. Only Bitcoin mainnet addresses are supported.");
  if (!v.valid || !v.type || !v.scriptPubKeyHex) return empty(v.errors[0] ?? "Not a valid Bitcoin address or public key.");
  const spk = hexToBytes(v.scriptPubKeyHex);
  const base = { ok: true, error: null, inputKind: "address" as const, publicKeyCompressed: null, publicKeyUncompressed: null };

  switch (v.type) {
    case "p2pkh": {
      const h = spk.slice(3, 23);
      return {
        ...base, inputLabel: "Legacy P2PKH address (starts with 1)", hash160: bytesToHex(h),
        results: sort([
          { ...row("p2pkh-compressed", "input", "The address you entered. A legacy address looks the same whether its key is compressed or uncompressed."), address: input, scriptPubKeyHex: v.scriptPubKeyHex, puzzleNumber: v.puzzleNumber, label: "Legacy P2PKH (the address you entered)" },
          row("p2wpkh", "if-compressed", "Uses the same 20-byte key hash. It belongs to the same key if that key is compressed, which almost every wallet since 2012 uses, and all puzzle keys do.", h),
          row("p2sh-p2wpkh", "if-compressed", "Wraps the same 20-byte key hash. Same key if it is compressed.", h),
          row("p2pkh-uncompressed", "unknown", "The other legacy form (compressed vs. uncompressed) uses a different hash. " + NEEDS_PUBKEY),
          row("p2tr", "unknown", TAPROOT_WHY),
        ]),
        notes: [
          "Legacy, native SegWit and nested SegWit addresses for one key all share the same 20-byte public key hash (HASH160), which is what makes this conversion possible.",
          "If the key has ever spent coins, its public key is visible on the blockchain. Paste that public key here to get all five forms with certainty.",
        ],
      };
    }
    case "p2wpkh": {
      const h = spk.slice(2, 22);
      return {
        ...base, inputLabel: "Native SegWit P2WPKH address (starts with bc1q)", hash160: bytesToHex(h),
        results: sort([
          { ...row("p2wpkh", "input", "The address you entered."), address: input.toLowerCase(), scriptPubKeyHex: v.scriptPubKeyHex, puzzleNumber: v.puzzleNumber },
          row("p2pkh-compressed", "exact", "Same 20-byte key hash. SegWit only allows compressed keys, so this is certainly the same key.", h),
          row("p2sh-p2wpkh", "exact", "Wraps the same key hash in a script hash. Certainly the same key.", h),
          row("p2pkh-uncompressed", "unknown", "Uses the hash of the uncompressed key, which is different. " + NEEDS_PUBKEY),
          row("p2tr", "unknown", TAPROOT_WHY),
        ]),
        notes: ["If the key has ever spent coins, its public key is visible on the blockchain. Paste that public key here to get all five forms."],
      };
    }
    case "p2sh":
      return {
        ...base, inputLabel: "P2SH script-hash address (starts with 3)", hash160: null,
        results: [{ ...row("p2sh-p2wpkh", "input", "The address you entered."), address: input, scriptPubKeyHex: v.scriptPubKeyHex, puzzleNumber: v.puzzleNumber, label: "P2SH (the address you entered)" },
          ...ORDER.filter((t) => t !== "p2sh-p2wpkh").map((t) => row(t, "unknown", "A 3… address is a hash of a script, and the script contains the key hash. Hashes can't be reversed, so nothing else can be worked out. Paste the public key instead if you have it."))],
        notes: ["A 3… address could be nested SegWit, a multisig wallet or another script. The address alone doesn't say which."],
      };
    case "p2tr":
      return {
        ...base, inputLabel: "Taproot P2TR address (starts with bc1p)", hash160: null,
        results: [{ ...row("p2tr", "input", "The address you entered."), address: input.toLowerCase(), scriptPubKeyHex: v.scriptPubKeyHex, puzzleNumber: v.puzzleNumber },
          ...ORDER.filter((t) => t !== "p2tr").map((t) => row(t, "unknown", "A Taproot address contains a tweaked public key. Undoing the tweak needs the original public key, so the other forms can't be worked out. Paste the public key instead if you have it."))],
        notes: [],
      };
    default:
      return empty(`${v.typeLabel ?? "This address type"} is a hash of a script, not of a single key, so there are no other single-key address forms to derive.`);
  }
}

export interface PublicKeyForms {
  ok: boolean;
  error: string | null;
  /** What was entered */
  inputForm: "compressed" | "uncompressed" | "x-only" | null;
  compressed: string;
  uncompressed: string;
  xOnly: string;
  x: string;
  y: string;
  yParity: "even" | "odd";
  hash160Compressed: string;
  hash160Uncompressed: string;
  notes: string[];
}

/** Convert a public key between compressed (33 bytes), uncompressed (65 bytes) and x-only (32 bytes, BIP340) forms. */
export function convertPublicKey(raw: string): PublicKeyForms {
  const s = raw.trim().replace(/^0x/i, "");
  const fail = (error: string): PublicKeyForms => ({
    ok: false, error, inputForm: null, compressed: "", uncompressed: "", xOnly: "", x: "", y: "", yParity: "even", hash160Compressed: "", hash160Uncompressed: "", notes: [],
  });
  if (!s) return fail("Enter a public key.");
  if (!/^[0-9a-fA-F]+$/.test(s)) return fail("A public key is written in hex: digits 0-9 and letters a-f only.");
  let inputForm: PublicKeyForms["inputForm"];
  let bytes: Uint8Array;
  if (s.length === 66 && /^0[23]/.test(s)) { inputForm = "compressed"; bytes = hexToBytes(s); }
  else if (s.length === 130 && /^04/.test(s)) { inputForm = "uncompressed"; bytes = hexToBytes(s); }
  else if (s.length === 64) { inputForm = "x-only"; bytes = hexToBytes("02" + s); }
  else return fail(`Length ${s.length} doesn't match a public key: 66 hex characters (starts 02/03), 130 (starts 04), or 64 (x-only).`);
  let P;
  try {
    P = secp256k1.Point.fromBytes(bytes);
    P.assertValidity();
  } catch {
    return fail("This is not a valid point on the secp256k1 curve, so it can't be a Bitcoin public key.");
  }
  const c = P.toBytes(true), u = P.toBytes(false);
  const notes: string[] = [];
  if (inputForm === "x-only") notes.push("An x-only key doesn't say whether Y is even or odd. BIP340 (Taproot) always uses the even Y, so that is what's shown. The odd-Y twin has compressed form 03" + s.toLowerCase() + ".");
  return {
    ok: true, error: null, inputForm,
    compressed: bytesToHex(c), uncompressed: bytesToHex(u), xOnly: bytesToHex(c.slice(1)),
    x: bytesToHex(u.slice(1, 33)), y: bytesToHex(u.slice(33)), yParity: c[0] === 2 ? "even" : "odd",
    hash160Compressed: bytesToHex(hash160(c)), hash160Uncompressed: bytesToHex(hash160(u)), notes,
  };
}
