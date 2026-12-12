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
import { base58checkDecode, base58checkEncode, bech32, bech32m, bytesToHex, concat, hash160, hexToBytes } from "./util";

/**
 * exact: certainly the same key.
 * same-hash: certainly the same 20-byte key hash or script hash, without
 *            claiming a script hash identifies one key.
 * if-compressed: the same key only if the wallet used a compressed public key (almost every wallet since 2012).
 * unknown: cannot be worked out from this input.
 */
export type ConvertRelation = "input" | "exact" | "same-hash" | "if-compressed" | "unknown";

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

export type ForkAddressId =
  | "ecash-p2pkh"
  | "ecash-p2sh"
  | "bch-cashaddr"
  | "btg-legacy"
  | "ltc-legacy";

export interface ConvertedForkAddress {
  id: ForkAddressId;
  ticker: "XEC" | "BCH" | "BTG" | "LTC";
  label: string;
  address: string | null;
  relation: ConvertRelation;
  /** Plain-language reason for the relation */
  why: string;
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
  /** Bitcoin fork addresses derived from the same 20-byte pubkey hash or script hash */
  forkResults: ConvertedForkAddress[];
  /** Bitcoin Testnet (testnet3/testnet4) address forms for the same key or hash */
  testnetResults: ConvertedAddress[];
  notes: string[];
}

const ORDER: AddressType[] = ["p2pkh-compressed", "p2pkh-uncompressed", "p2wpkh", "p2sh-p2wpkh", "p2tr"];

const CASHADDR_CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const CASHADDR_GENERATORS = [0x98f2bc8e61n, 0x79b76d99e2n, 0xf33e5fb3c4n, 0xae2eabe2a8n, 0x1e4f43e470n];

function cashaddrPolymod(values: number[]): bigint {
  let c = 1n;
  for (const d of values) {
    const c0 = c >> 35n;
    c = ((c & 0x07ffffffffn) << 5n) ^ BigInt(d);
    if (c0 & 0x01n) c ^= CASHADDR_GENERATORS[0]!;
    if (c0 & 0x02n) c ^= CASHADDR_GENERATORS[1]!;
    if (c0 & 0x04n) c ^= CASHADDR_GENERATORS[2]!;
    if (c0 & 0x08n) c ^= CASHADDR_GENERATORS[3]!;
    if (c0 & 0x10n) c ^= CASHADDR_GENERATORS[4]!;
  }
  return c ^ 1n;
}

/** Encode a 20-byte hash as a CashAddr (used by Bitcoin Cash and eCash). */
export function cashaddrEncode(prefix: "bitcoincash" | "ecash", type: "p2pkh" | "p2sh", hash20: Uint8Array): string {
  const versionByte = type === "p2pkh" ? 0x00 : 0x08;
  const payload = bech32.toWords(concat(new Uint8Array([versionByte]), hash20));
  const prefixExpand: number[] = [];
  for (let i = 0; i < prefix.length; i++) prefixExpand.push(prefix.charCodeAt(i) & 0x1f);
  prefixExpand.push(0);
  const mod = cashaddrPolymod([...prefixExpand, ...payload, 0, 0, 0, 0, 0, 0, 0, 0]);
  const checksum: number[] = [];
  for (let i = 7; i >= 0; i--) checksum.push(Number((mod >> BigInt(i * 5)) & 0x1fn));
  let out = prefix + ":";
  for (const d of [...payload, ...checksum]) out += CASHADDR_CHARSET[d];
  return out;
}

/** Decode and checksum-verify a 20-byte CashAddr (Bitcoin Cash or eCash). */
export function cashaddrDecode(
  raw: string,
  expectedPrefix: "bitcoincash" | "ecash",
): { ok: true; prefix: "bitcoincash" | "ecash"; type: "p2pkh" | "p2sh"; hash20: Uint8Array } | { ok: false; error: string } {
  const s = raw.trim();
  const lower = s.toLowerCase();
  if (s !== lower && s !== s.toUpperCase()) return { ok: false, error: "CashAddr must not mix upper and lower case" };
  const parts = lower.split(":");
  if (parts.length !== 2 || parts[0] !== expectedPrefix) {
    return { ok: false, error: `Address must start with ${expectedPrefix}:` };
  }
  const body = parts[1]!;
  if (body.length < 10 || body.length > 90) return { ok: false, error: "Invalid CashAddr length" };
  const data: number[] = [];
  for (let i = 0; i < body.length; i++) {
    const idx = CASHADDR_CHARSET.indexOf(body[i]!);
    if (idx === -1) return { ok: false, error: "Invalid CashAddr character" };
    data.push(idx);
  }
  const prefixExpand: number[] = [];
  for (let i = 0; i < expectedPrefix.length; i++) prefixExpand.push(expectedPrefix.charCodeAt(i) & 0x1f);
  prefixExpand.push(0);
  if (cashaddrPolymod([...prefixExpand, ...data]) !== 0n) {
    return { ok: false, error: "CashAddr checksum is invalid" };
  }
  const payload5 = data.slice(0, -8);
  let bytes: Uint8Array;
  try {
    bytes = bech32.fromWords(payload5);
  } catch {
    return { ok: false, error: "Invalid CashAddr payload padding" };
  }
  if (bytes.length !== 21) return { ok: false, error: `Expected 21-byte CashAddr payload, got ${bytes.length}` };
  const ver = bytes[0]!;
  if (ver !== 0x00 && ver !== 0x08) return { ok: false, error: `Unsupported CashAddr version byte 0x${ver.toString(16)}` };
  return { ok: true, prefix: expectedPrefix, type: ver === 0x00 ? "p2pkh" : "p2sh", hash20: bytes.slice(1) };
}

interface DisplayedForkInput {
  id: ForkAddressId;
  ticker: ConvertedForkAddress["ticker"];
  label: string;
  type: "p2pkh" | "p2sh";
  hash20: Uint8Array;
}

/** Decode only the fork address formats this converter displays. */
function decodeDisplayedForkAddress(input: string): { value: DisplayedForkInput } | { error: string } | null {
  const lower = input.toLowerCase();
  const cashPrefix = lower.startsWith("ecash:") ? "ecash" : lower.startsWith("bitcoincash:") ? "bitcoincash" : null;
  if (cashPrefix) {
    const decoded = cashaddrDecode(input, cashPrefix);
    if (!decoded.ok) return { error: decoded.error };
    return {
      value: {
        id: cashPrefix === "ecash" ? (decoded.type === "p2pkh" ? "ecash-p2pkh" : "ecash-p2sh") : "bch-cashaddr",
        ticker: cashPrefix === "ecash" ? "XEC" : "BCH",
        label: cashPrefix === "ecash" ? `eCash (XEC) CashAddr — ${decoded.type.toUpperCase()}` : `Bitcoin Cash (BCH) CashAddr — ${decoded.type.toUpperCase()}`,
        type: decoded.type,
        hash20: decoded.hash20,
      },
    };
  }

  const base58 = base58checkDecode(input);
  if (!base58.ok) return null;
  if (base58.payload.length !== 21) return null;
  const version = base58.payload[0]!;
  const versionInfo: Record<number, Omit<DisplayedForkInput, "hash20">> = {
    0x26: { id: "btg-legacy", ticker: "BTG", label: "Bitcoin Gold (BTG) Legacy P2PKH", type: "p2pkh" },
    0x17: { id: "btg-legacy", ticker: "BTG", label: "Bitcoin Gold (BTG) P2SH", type: "p2sh" },
    0x30: { id: "ltc-legacy", ticker: "LTC", label: "Litecoin (LTC) Legacy P2PKH", type: "p2pkh" },
    0x32: { id: "ltc-legacy", ticker: "LTC", label: "Litecoin (LTC) P2SH", type: "p2sh" },
  };
  const info = versionInfo[version];
  return info ? { value: { ...info, hash20: base58.payload.slice(1) } } : null;
}

function convertDisplayedForkAddress(input: string, source: DisplayedForkInput): ConvertResult {
  const bitcoinVersion = source.type === "p2pkh" ? 0x00 : 0x05;
  const canonical = base58checkEncode(concat(new Uint8Array([bitcoinVersion]), source.hash20));
  const converted = convertAddress(canonical);
  if (!converted.ok) return converted;

  const sourceNote = source.type === "p2pkh"
    ? "The same 20-byte public-key hash is used across the displayed networks. This does not move coins between networks."
    : "The same 20-byte script hash is used across the displayed networks. A script hash does not identify a single-key wallet, and this does not move coins between networks.";
  const forkResults = converted.forkResults.map((row) => row.id === source.id
    ? { ...row, address: input, relation: "input" as const, why: `The ${source.label} you entered.` }
    : row);
  const results = converted.results.map((row) => row.type === (source.type === "p2pkh" ? "p2pkh-compressed" : "p2sh-p2wpkh")
    ? {
        ...row,
        relation: source.type === "p2pkh" ? "exact" as const : "same-hash" as const,
        label: source.type === "p2pkh" ? "Legacy P2PKH (same key hash)" : "P2SH (same script hash)",
        why: source.type === "p2pkh"
          ? "Uses the exact same 20-byte public-key hash on Bitcoin."
          : "Uses the exact same 20-byte script hash on Bitcoin; the address alone does not identify the redeem script.",
      }
    : row);

  return {
    ...converted,
    inputLabel: source.label,
    results,
    forkResults,
    notes: [sourceNote, ...converted.notes],
  };
}

function forksFromPubkeyHash(
  h: Uint8Array,
  p2shRelation: ConvertRelation,
  sourceNote: string,
): ConvertedForkAddress[] {
  const sh = hash160(p2wpkhScript(h));
  return [
    {
      id: "ecash-p2pkh",
      ticker: "XEC",
      label: "eCash (XEC) CashAddr — P2PKH",
      address: cashaddrEncode("ecash", "p2pkh", h),
      relation: "exact",
      why: `Uses the same 20-byte public key hash (HASH160) on eCash. ${sourceNote}`,
    },
    {
      id: "ecash-p2sh",
      ticker: "XEC",
      label: "eCash (XEC) CashAddr — P2SH",
      address: cashaddrEncode("ecash", "p2sh", sh),
      relation: p2shRelation,
      why: "Encodes the same 20-byte P2SH script hash as Nested SegWit (3…). eCash does not use SegWit, so use this to inspect an existing 3… hash rather than sending eCash to a SegWit-wrapped script.",
    },
    {
      id: "bch-cashaddr",
      ticker: "BCH",
      label: "Bitcoin Cash (BCH) CashAddr",
      address: cashaddrEncode("bitcoincash", "p2pkh", h),
      relation: "exact",
      why: `Uses the same 20-byte public key hash (HASH160) on Bitcoin Cash. ${sourceNote}`,
    },
    {
      id: "btg-legacy",
      ticker: "BTG",
      label: "Bitcoin Gold (BTG) Legacy P2PKH",
      address: base58checkEncode(concat(new Uint8Array([0x26]), h)),
      relation: "exact",
      why: "Uses the same 20-byte public key hash (HASH160) with Bitcoin Gold's G… version byte (0x26).",
    },
    {
      id: "ltc-legacy",
      ticker: "LTC",
      label: "Litecoin (LTC) Legacy P2PKH",
      address: base58checkEncode(concat(new Uint8Array([0x30]), h)),
      relation: "exact",
      why: "Uses the same 20-byte public key hash (HASH160) with Litecoin's L… version byte (0x30).",
    },
  ];
}

function forksFromScriptHash(sh: Uint8Array): ConvertedForkAddress[] {
  return [
    {
      id: "ecash-p2pkh",
      ticker: "XEC",
      label: "eCash (XEC) CashAddr — P2PKH",
      address: null,
      relation: "unknown",
      why: "A 3… address only contains a script hash, not a public key hash. Paste the public key instead to derive eCash P2PKH.",
    },
    {
      id: "ecash-p2sh",
      ticker: "XEC",
      label: "eCash (XEC) CashAddr — P2SH",
      address: cashaddrEncode("ecash", "p2sh", sh),
      relation: "same-hash",
      why: "Uses the exact same 20-byte script hash as this 3… address on eCash.",
    },
    {
      id: "bch-cashaddr",
      ticker: "BCH",
      label: "Bitcoin Cash (BCH) CashAddr (P2SH)",
      address: cashaddrEncode("bitcoincash", "p2sh", sh),
      relation: "same-hash",
      why: "Uses the exact same 20-byte script hash as this 3… address on Bitcoin Cash.",
    },
    {
      id: "btg-legacy",
      ticker: "BTG",
      label: "Bitcoin Gold (BTG) P2SH",
      address: base58checkEncode(concat(new Uint8Array([0x17]), sh)),
      relation: "same-hash",
      why: "Uses the exact same 20-byte script hash with Bitcoin Gold's A… P2SH version byte (0x17).",
    },
    {
      id: "ltc-legacy",
      ticker: "LTC",
      label: "Litecoin (LTC) P2SH",
      address: base58checkEncode(concat(new Uint8Array([0x32]), sh)),
      relation: "same-hash",
      why: "Uses the exact same 20-byte script hash with Litecoin's M… P2SH version byte (0x32).",
    },
  ];
}

function unknownForks(why: string): ConvertedForkAddress[] {
  return [
    { id: "ecash-p2pkh", ticker: "XEC", label: "eCash (XEC) CashAddr — P2PKH", address: null, relation: "unknown", why },
    { id: "ecash-p2sh", ticker: "XEC", label: "eCash (XEC) CashAddr — P2SH", address: null, relation: "unknown", why },
    { id: "bch-cashaddr", ticker: "BCH", label: "Bitcoin Cash (BCH) CashAddr", address: null, relation: "unknown", why },
    { id: "btg-legacy", ticker: "BTG", label: "Bitcoin Gold (BTG) Legacy P2PKH", address: null, relation: "unknown", why },
    { id: "ltc-legacy", ticker: "LTC", label: "Litecoin (LTC) Legacy P2PKH", address: null, relation: "unknown", why },
  ];
}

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

const TESTNET_TYPE_INFO: Record<AddressType, { label: string; description: string }> = {
  "p2pkh-compressed": {
    label: "Testnet Legacy P2PKH (compressed key)",
    description: "Starts with m or n. Bitcoin Testnet P2PKH (version 0x6f).",
  },
  "p2pkh-uncompressed": {
    label: "Testnet Legacy P2PKH (uncompressed key)",
    description: "Starts with m or n. Bitcoin Testnet uncompressed P2PKH (version 0x6f).",
  },
  p2wpkh: {
    label: "Testnet Native SegWit P2WPKH",
    description: "Starts with tb1q. Bitcoin Testnet Bech32 SegWit v0.",
  },
  "p2sh-p2wpkh": {
    label: "Testnet Nested SegWit P2SH-P2WPKH",
    description: "Starts with 2. Bitcoin Testnet P2SH-wrapped SegWit (version 0xc4).",
  },
  p2tr: {
    label: "Testnet Taproot P2TR (BIP86 key path)",
    description: "Starts with tb1p. Bitcoin Testnet Bech32m Taproot.",
  },
};

function encodeTestnet(type: AddressType, data: Uint8Array): { address: string; script: Uint8Array } {
  switch (type) {
    case "p2pkh-compressed":
    case "p2pkh-uncompressed":
      return { address: base58checkEncode(concat(new Uint8Array([0x6f]), data)), script: p2pkhScript(data) };
    case "p2wpkh":
      return { address: bech32.encode("tb", [0, ...bech32.toWords(data)]), script: p2wpkhScript(data) };
    case "p2sh-p2wpkh": {
      const sh = hash160(p2wpkhScript(data));
      return { address: base58checkEncode(concat(new Uint8Array([0xc4]), sh)), script: p2shScript(sh) };
    }
    case "p2tr":
      return { address: bech32m.encode("tb", [1, ...bech32m.toWords(data)]), script: concat(new Uint8Array([0x51, 0x20]), data) };
  }
}

function testnetRow(type: AddressType, relation: ConvertRelation, why: string, data?: Uint8Array): ConvertedAddress {
  const e = data ? encodeTestnet(type, data) : null;
  return {
    type,
    label: TESTNET_TYPE_INFO[type].label,
    description: TESTNET_TYPE_INFO[type].description,
    address: e?.address ?? null,
    scriptPubKeyHex: e ? bytesToHex(e.script) : null,
    relation,
    why,
    puzzleNumber: null,
  };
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
  ok: false, error, inputKind: null, inputLabel: null, hash160: null, publicKeyCompressed: null, publicKeyUncompressed: null, results: [], forkResults: [], testnetResults: [], notes: [],
});

const NEEDS_PUBKEY = "Needs the public key itself. An address only contains a one-way hash of it, which can't be reversed.";
const TAPROOT_WHY = "Taproot addresses are built from the public key itself (with a tweak), not from its hash, so they can't be worked out from a hash-based address.";
const TAPROOT_FORK_WHY = "A Taproot address contains a tweaked public key rather than a 20-byte HASH160. Paste the public key instead to derive fork addresses.";

/** Convert a Bitcoin mainnet or testnet address, or a public key in hex, into every address form of the same key. */
export function convertAddress(raw: string): ConvertResult {
  const input = raw.trim();
  if (!input) return empty("Enter an address or a public key.");

  const displayedFork = decodeDisplayedForkAddress(input);
  if (displayedFork && "error" in displayedFork) return empty(displayedFork.error);
  if (displayedFork && "value" in displayedFork) return convertDisplayedForkAddress(input, displayedFork.value);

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
    const tapKey = taprootOutputKey(pubC);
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
        row("p2tr", "exact", why + " Uses the standard BIP86 tweak used by single-key wallets.", tapKey),
      ],
      forkResults: forksFromPubkeyHash(hc, "exact", "Calculated from the compressed public key."),
      testnetResults: [
        testnetRow("p2pkh-compressed", "exact", why, hc),
        testnetRow("p2pkh-uncompressed", "exact", why, hu),
        testnetRow("p2wpkh", "exact", why, hc),
        testnetRow("p2sh-p2wpkh", "exact", why, hc),
        testnetRow("p2tr", "exact", why + " Uses the standard BIP86 tweak used by single-key wallets.", tapKey),
      ],
      notes: ["From a public key, all five mainnet and five testnet address forms are certain. A coin can be sitting on any of them."],
    };
  }

  if (/^[0-9a-fA-F]{64}$/.test(input)) {
    return empty("This looks like a private key (64 hex characters), not an address or public key. Clear it from here, and use Verify key for private keys.");
  }
  if (/^[0-9a-fA-F]+$/.test(input) && input.length >= 60) {
    return empty("This looks like hex but isn't a public key. A public key is 66 hex characters starting with 02 or 03, or 130 starting with 04.");
  }

  const v = validateAddress(input);
  const isTestnet = v.network === "testnet" && v.type !== null && v.scriptPubKeyHex !== null && v.errors.length === 1 && !/^bcrt1/i.test(input);
  if (v.network === "testnet" && !isTestnet) {
    return empty(v.errors[0] ?? "This testnet/regtest address could not be converted.");
  }
  if (!isTestnet && (!v.valid || !v.type || !v.scriptPubKeyHex)) {
    return empty(v.errors[0] ?? "Not a valid Bitcoin address or public key.");
  }
  const spk = hexToBytes(v.scriptPubKeyHex!);
  const base = { ok: true, error: null, inputKind: "address" as const, publicKeyCompressed: null, publicKeyUncompressed: null };
  const testnetNote = isTestnet
    ? ["You entered a Bitcoin Testnet address. Testnet coins have no mainnet value; matching mainnet and fork forms for the same hash are shown for comparison."]
    : [];

  switch (v.type) {
    case "p2pkh": {
      const h = spk.slice(3, 23);
      return {
        ...base,
        inputLabel: isTestnet ? "Testnet Legacy P2PKH address (starts with m or n)" : "Legacy P2PKH address (starts with 1)",
        hash160: bytesToHex(h),
        results: sort([
          isTestnet
            ? row("p2pkh-compressed", "exact", "Same 20-byte key hash on Bitcoin mainnet.", h)
            : { ...row("p2pkh-compressed", "input", "The address you entered. A legacy address looks the same whether its key is compressed or uncompressed."), address: input, scriptPubKeyHex: v.scriptPubKeyHex, puzzleNumber: v.puzzleNumber, label: "Legacy P2PKH (the address you entered)" },
          row("p2wpkh", "if-compressed", "Uses the same 20-byte key hash. It belongs to the same key if that key is compressed, which almost every wallet since 2012 uses, and all puzzle keys do.", h),
          row("p2sh-p2wpkh", "if-compressed", "Wraps the same 20-byte key hash. Same key if it is compressed.", h),
          row("p2pkh-uncompressed", "unknown", "The other legacy form (compressed vs. uncompressed) uses a different hash. " + NEEDS_PUBKEY),
          row("p2tr", "unknown", TAPROOT_WHY),
        ]),
        forkResults: forksFromPubkeyHash(h, "if-compressed", "Matches this P2PKH address whether the key is compressed or uncompressed."),
        testnetResults: sort([
          isTestnet
            ? { ...testnetRow("p2pkh-compressed", "input", "The testnet address you entered."), address: input, scriptPubKeyHex: v.scriptPubKeyHex, label: "Testnet Legacy P2PKH (the address you entered)" }
            : testnetRow("p2pkh-compressed", "exact", "Same 20-byte key hash encoded with Bitcoin Testnet's m/n… version byte (0x6f).", h),
          testnetRow("p2wpkh", "if-compressed", "Uses the same 20-byte key hash with Testnet's tb1q… Bech32 prefix (if compressed).", h),
          testnetRow("p2sh-p2wpkh", "if-compressed", "Wraps the same 20-byte key hash with Testnet's 2… P2SH version byte (0xc4, if compressed).", h),
          testnetRow("p2pkh-uncompressed", "unknown", "The other legacy form (compressed vs. uncompressed) uses a different hash. " + NEEDS_PUBKEY),
          testnetRow("p2tr", "unknown", TAPROOT_WHY),
        ]),
        notes: [
          ...testnetNote,
          "Legacy, native SegWit and nested SegWit addresses for one key all share the same 20-byte public key hash (HASH160), which is what makes this conversion possible.",
          "If the key has ever spent coins, its public key is visible on the blockchain. Paste that public key here to get all five forms with certainty.",
        ],
      };
    }
    case "p2wpkh": {
      const h = spk.slice(2, 22);
      return {
        ...base,
        inputLabel: isTestnet ? "Testnet Native SegWit P2WPKH address (starts with tb1q)" : "Native SegWit P2WPKH address (starts with bc1q)",
        hash160: bytesToHex(h),
        results: sort([
          isTestnet
            ? row("p2wpkh", "exact", "Same 20-byte key hash on Bitcoin mainnet.", h)
            : { ...row("p2wpkh", "input", "The address you entered."), address: input.toLowerCase(), scriptPubKeyHex: v.scriptPubKeyHex, puzzleNumber: v.puzzleNumber },
          row("p2pkh-compressed", "exact", "Same 20-byte key hash. SegWit only allows compressed keys, so this is certainly the same key.", h),
          row("p2sh-p2wpkh", "exact", "Wraps the same key hash in a script hash. Certainly the same key.", h),
          row("p2pkh-uncompressed", "unknown", "Uses the hash of the uncompressed key, which is different. " + NEEDS_PUBKEY),
          row("p2tr", "unknown", TAPROOT_WHY),
        ]),
        forkResults: forksFromPubkeyHash(h, "exact", "SegWit keys are always compressed, so this matches the same key."),
        testnetResults: sort([
          isTestnet
            ? { ...testnetRow("p2wpkh", "input", "The testnet address you entered."), address: input.toLowerCase(), scriptPubKeyHex: v.scriptPubKeyHex }
            : testnetRow("p2wpkh", "exact", "Same 20-byte key hash encoded with Testnet's tb1q… Bech32 prefix.", h),
          testnetRow("p2pkh-compressed", "exact", "Same 20-byte key hash encoded with Testnet's m/n… version byte (0x6f).", h),
          testnetRow("p2sh-p2wpkh", "exact", "Wraps the same key hash with Testnet's 2… P2SH version byte (0xc4).", h),
          testnetRow("p2pkh-uncompressed", "unknown", "Uses the hash of the uncompressed key, which is different. " + NEEDS_PUBKEY),
          testnetRow("p2tr", "unknown", TAPROOT_WHY),
        ]),
        notes: [
          ...testnetNote,
          "If the key has ever spent coins, its public key is visible on the blockchain. Paste that public key here to get all five forms.",
        ],
      };
    }
    case "p2sh": {
      const sh = spk.slice(2, 22);
      const mainnetP2shAddr = base58checkEncode(concat(new Uint8Array([0x05]), sh));
      const testnetP2shAddr = base58checkEncode(concat(new Uint8Array([0xc4]), sh));
      const p2shUnknownWhy = "A P2SH address is a hash of a script, and the script contains the key hash. Hashes can't be reversed, so nothing else can be worked out. Paste the public key instead if you have it.";
      return {
        ...base,
        inputLabel: isTestnet ? "Testnet P2SH script-hash address (starts with 2)" : "P2SH script-hash address (starts with 3)",
        hash160: null,
        results: [
          isTestnet
            ? { ...row("p2sh-p2wpkh", "same-hash", "Uses the exact same 20-byte script hash on Bitcoin mainnet (version 0x05)."), address: mainnetP2shAddr, scriptPubKeyHex: v.scriptPubKeyHex, puzzleNumber: findPuzzleByAddress(mainnetP2shAddr)?.number ?? null, label: "P2SH (same script hash)" }
            : { ...row("p2sh-p2wpkh", "input", "The address you entered."), address: input, scriptPubKeyHex: v.scriptPubKeyHex, puzzleNumber: v.puzzleNumber, label: "P2SH (the address you entered)" },
          ...ORDER.filter((t) => t !== "p2sh-p2wpkh").map((t) => row(t, "unknown", p2shUnknownWhy)),
        ],
        forkResults: forksFromScriptHash(sh),
        testnetResults: [
          isTestnet
            ? { ...testnetRow("p2sh-p2wpkh", "input", "The testnet P2SH address you entered."), address: input, scriptPubKeyHex: v.scriptPubKeyHex, label: "Testnet P2SH (the address you entered)" }
            : { ...testnetRow("p2sh-p2wpkh", "same-hash", "Uses the exact same 20-byte script hash with Testnet's 2… version byte (0xc4)."), address: testnetP2shAddr, scriptPubKeyHex: v.scriptPubKeyHex, label: "Testnet P2SH (same script hash)" },
          ...ORDER.filter((t) => t !== "p2sh-p2wpkh").map((t) => testnetRow(t, "unknown", p2shUnknownWhy)),
        ],
        notes: [
          ...testnetNote,
          "A P2SH address (3… on mainnet or 2… on testnet) could be nested SegWit, a multisig wallet or another script. The address alone doesn't say which.",
        ],
      };
    }
    case "p2tr": {
      const prog = spk.slice(2, 34);
      const tapUnknownWhy = "A Taproot address contains a tweaked public key. Undoing the tweak needs the original public key, so the other forms can't be worked out. Paste the public key instead if you have it.";
      return {
        ...base,
        inputLabel: isTestnet ? "Testnet Taproot P2TR address (starts with tb1p)" : "Taproot P2TR address (starts with bc1p)",
        hash160: null,
        results: [
          isTestnet
            ? row("p2tr", "exact", "Uses the exact same 32-byte Taproot output key program on Bitcoin mainnet (bc1p…).", prog)
            : { ...row("p2tr", "input", "The address you entered."), address: input.toLowerCase(), scriptPubKeyHex: v.scriptPubKeyHex, puzzleNumber: v.puzzleNumber },
          ...ORDER.filter((t) => t !== "p2tr").map((t) => row(t, "unknown", tapUnknownWhy)),
        ],
        forkResults: unknownForks(TAPROOT_FORK_WHY),
        testnetResults: [
          isTestnet
            ? { ...testnetRow("p2tr", "input", "The testnet Taproot address you entered."), address: input.toLowerCase(), scriptPubKeyHex: v.scriptPubKeyHex }
            : testnetRow("p2tr", "exact", "Uses the exact same 32-byte Taproot output key program with Testnet's tb1p… Bech32m prefix.", prog),
          ...ORDER.filter((t) => t !== "p2tr").map((t) => testnetRow(t, "unknown", tapUnknownWhy)),
        ],
        notes: testnetNote,
      };
    }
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
