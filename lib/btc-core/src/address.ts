/*
 * Puzzle Sweep Workbench — btc-core
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 *
 * Independent address codec (does not rely on the signing library) so that
 * address handling is cross-checked by two separate implementations.
 */
import type { AddressValidation, CheckResult, OutputScriptType } from "./types";
import {
  base58checkDecode,
  base58checkEncode,
  bech32,
  bech32m,
  bytesToHex,
  concat,
  hexToBytes,
} from "./util";
import { findPuzzleByAddress } from "./puzzles";

export const DUST_LIMITS: Record<Exclude<OutputScriptType, "unknown">, bigint> = {
  p2pkh: 546n,
  p2sh: 540n,
  p2wpkh: 294n,
  p2wsh: 330n,
  p2tr: 330n,
};

export const SCRIPT_TYPE_LABELS: Record<OutputScriptType, string> = {
  p2pkh: "P2PKH — Legacy (pay to public key hash)",
  p2sh: "P2SH — Script hash (incl. wrapped SegWit)",
  p2wpkh: "P2WPKH — Native SegWit v0 (bech32)",
  p2wsh: "P2WSH — Native SegWit v0 script hash",
  p2tr: "P2TR — Taproot SegWit v1 (bech32m)",
  unknown: "Non-standard / unknown script",
};

interface Decoded {
  type: OutputScriptType;
  network: "mainnet" | "testnet";
  encoding: "base58check" | "bech32" | "bech32m";
  witnessVersion: number | null;
  script: Uint8Array;
}

function decodeAny(input: string, checks: CheckResult[], errors: string[]): Decoded | null {
  const a = input.trim();
  const lower = a.toLowerCase();
  if (/^(bc1|tb1|bcrt1)/.test(lower)) {
    if (a !== lower && a !== a.toUpperCase()) {
      errors.push("Bech32 addresses must not mix upper and lower case");
      checks.push({ id: "case", label: "Character case", status: "fail", detail: "Mixed case is invalid in bech32/bech32m" });
      return null;
    }
    let dec: { prefix: string; words: number[] } | null = null;
    let encoding: "bech32" | "bech32m" | null = null;
    try {
      dec = bech32.decode(lower as `${string}1${string}`, 90);
      encoding = "bech32";
    } catch {
      try {
        dec = bech32m.decode(lower as `${string}1${string}`, 90);
        encoding = "bech32m";
      } catch {
        dec = null;
      }
    }
    if (!dec || !encoding) {
      errors.push("Bech32/Bech32m checksum is invalid — the address has a typo or was truncated");
      checks.push({ id: "checksum", label: "Bech32 checksum", status: "fail", detail: "Neither bech32 nor bech32m checksum verifies" });
      return null;
    }
    checks.push({ id: "checksum", label: `${encoding} checksum`, status: "pass", detail: "Checksum verified" });
    const network = dec.prefix === "bc" ? "mainnet" : "testnet";
    const version = dec.words[0];
    if (version === undefined || version > 16) {
      errors.push("Invalid witness version");
      return null;
    }
    let program: Uint8Array;
    try {
      program = bech32.fromWords(dec.words.slice(1));
    } catch {
      errors.push("Invalid witness program padding");
      return null;
    }
    if (version === 0 && encoding !== "bech32") {
      errors.push("SegWit v0 addresses must use bech32, not bech32m (BIP350)");
      return null;
    }
    if (version !== 0 && encoding !== "bech32m") {
      errors.push("SegWit v1+ addresses must use bech32m, not bech32 (BIP350)");
      return null;
    }
    checks.push({ id: "encoding-version", label: "Encoding matches witness version", status: "pass", detail: `v${version} with ${encoding}` });
    const opVersion = version === 0 ? 0x00 : 0x50 + version;
    const script = concat(new Uint8Array([opVersion, program.length]), program);
    if (version === 0 && program.length === 20)
      return { type: "p2wpkh", network, encoding, witnessVersion: 0, script };
    if (version === 0 && program.length === 32)
      return { type: "p2wsh", network, encoding, witnessVersion: 0, script };
    if (version === 0) {
      errors.push(`SegWit v0 program must be 20 or 32 bytes (got ${program.length})`);
      return null;
    }
    if (version === 1 && program.length === 32)
      return { type: "p2tr", network, encoding, witnessVersion: 1, script };
    errors.push(
      `Witness v${version} with a ${program.length}-byte program is not a standard, spendable output type today. Refusing to send funds to it.`,
    );
    return null;
  }

  const res = base58checkDecode(a);
  if (!res.ok) {
    errors.push(res.error);
    checks.push({ id: "checksum", label: "Base58Check checksum", status: "fail", detail: res.error });
    return null;
  }
  checks.push({ id: "checksum", label: "Base58Check checksum", status: "pass", detail: "Double-SHA256 checksum verified" });
  const p = res.payload;
  if ((p[0] === 0x80 || p[0] === 0xef) && (p.length === 33 || p.length === 34)) {
    errors.push("This is a private key (WIF), not an address. Never paste a private key into an address field.");
    return null;
  }
  if (p.length !== 21) {
    errors.push(`Decoded payload must be 21 bytes (version + 20-byte hash); got ${p.length}`);
    return null;
  }
  const ver = p[0];
  const h = p.slice(1);
  const p2pkh = (n: "mainnet" | "testnet"): Decoded => ({
    type: "p2pkh",
    network: n,
    encoding: "base58check",
    witnessVersion: null,
    script: concat(new Uint8Array([0x76, 0xa9, 0x14]), h, new Uint8Array([0x88, 0xac])),
  });
  const p2sh = (n: "mainnet" | "testnet"): Decoded => ({
    type: "p2sh",
    network: n,
    encoding: "base58check",
    witnessVersion: null,
    script: concat(new Uint8Array([0xa9, 0x14]), h, new Uint8Array([0x87])),
  });
  if (ver === 0x00) return p2pkh("mainnet");
  if (ver === 0x05) return p2sh("mainnet");
  if (ver === 0x6f) return p2pkh("testnet");
  if (ver === 0xc4) return p2sh("testnet");
  errors.push(`Unknown Base58 version byte 0x${ver!.toString(16).padStart(2, "0")}`);
  return null;
}

export function validateAddress(address: string): AddressValidation {
  const input = address;
  const checks: CheckResult[] = [];
  const errors: string[] = [];
  const warnings: string[] = [];
  const trimmed = address.trim();
  const base: AddressValidation = {
    input,
    valid: false,
    type: null,
    typeLabel: null,
    encoding: null,
    network: null,
    witnessVersion: null,
    scriptPubKeyHex: null,
    dustLimitSats: null,
    puzzleNumber: null,
    checks,
    errors,
    warnings,
  };
  if (trimmed === "") {
    errors.push("Address is required");
    return base;
  }
  if (trimmed !== address) warnings.push("Leading/trailing whitespace was ignored");
  if (/\s/.test(trimmed)) {
    errors.push("Address contains whitespace inside it");
    return base;
  }
  if (trimmed.length < 26 || trimmed.length > 90) {
    errors.push(`Length ${trimmed.length} is outside the valid range for Bitcoin addresses`);
    return base;
  }
  const d = decodeAny(trimmed, checks, errors);
  if (!d) return base;

  // Round-trip: re-encode from the script and compare with the input.
  const re = scriptToAddress(d.script, d.network);
  const roundTrip = re !== null && re.toLowerCase() === trimmed.toLowerCase();
  checks.push({
    id: "roundtrip",
    label: "Round-trip re-encoding",
    status: roundTrip ? "pass" : "fail",
    detail: roundTrip ? "Re-encoded script reproduces the exact address" : `Re-encoding produced ${re ?? "nothing"}`,
  });
  if (!roundTrip) {
    errors.push("Address failed round-trip re-encoding");
    return base;
  }
  if (d.network !== "mainnet") {
    errors.push("This is a TESTNET address. Puzzle funds are on Bitcoin mainnet — sending there would be lost.");
    checks.push({ id: "network", label: "Network", status: "fail", detail: "Testnet / regtest address" });
  } else {
    checks.push({ id: "network", label: "Network", status: "pass", detail: "Bitcoin mainnet" });
  }
  const puzzle = findPuzzleByAddress(trimmed);
  if (puzzle) {
    warnings.push(
      `This is Bitcoin puzzle #${puzzle.number}'s address. Sending a sweep here would hand the funds straight back to the puzzle (and to whoever cracks it).`,
    );
    checks.push({ id: "puzzle", label: "Not a puzzle address", status: "warn", detail: `Matches puzzle #${puzzle.number}` });
  } else {
    checks.push({ id: "puzzle", label: "Not a puzzle address", status: "pass", detail: "Not one of the 160 puzzle addresses" });
  }
  if (d.type === "p2sh")
    checks.push({
      id: "p2sh-note",
      label: "P2SH destination",
      status: "info",
      detail: "Valid, but confirm you control the redeem script behind this address (e.g. a wrapped-SegWit wallet).",
    });

  return {
    ...base,
    valid: errors.length === 0,
    type: d.type,
    typeLabel: SCRIPT_TYPE_LABELS[d.type],
    encoding: d.encoding,
    network: d.network,
    witnessVersion: d.witnessVersion,
    scriptPubKeyHex: bytesToHex(d.script),
    dustLimitSats: d.type === "unknown" ? null : DUST_LIMITS[d.type].toString(),
    puzzleNumber: puzzle?.number ?? null,
  };
}

/** Classify a scriptPubKey. */
export function classifyScript(script: Uint8Array): OutputScriptType {
  const s = script;
  if (s.length === 25 && s[0] === 0x76 && s[1] === 0xa9 && s[2] === 0x14 && s[23] === 0x88 && s[24] === 0xac) return "p2pkh";
  if (s.length === 23 && s[0] === 0xa9 && s[1] === 0x14 && s[22] === 0x87) return "p2sh";
  if (s.length === 22 && s[0] === 0x00 && s[1] === 0x14) return "p2wpkh";
  if (s.length === 34 && s[0] === 0x00 && s[1] === 0x20) return "p2wsh";
  if (s.length === 34 && s[0] === 0x51 && s[1] === 0x20) return "p2tr";
  return "unknown";
}

/** Encode a standard scriptPubKey back into an address (null for non-standard). */
export function scriptToAddress(script: Uint8Array, network: "mainnet" | "testnet" = "mainnet"): string | null {
  const t = classifyScript(script);
  const main = network === "mainnet";
  switch (t) {
    case "p2pkh":
      return base58checkEncode(concat(new Uint8Array([main ? 0x00 : 0x6f]), script.slice(3, 23)));
    case "p2sh":
      return base58checkEncode(concat(new Uint8Array([main ? 0x05 : 0xc4]), script.slice(2, 22)));
    case "p2wpkh":
    case "p2wsh":
      return bech32.encode(main ? "bc" : "tb", [0, ...bech32.toWords(script.slice(2))]);
    case "p2tr":
      return bech32m.encode(main ? "bc" : "tb", [1, ...bech32m.toWords(script.slice(2))]);
    default:
      return null;
  }
}

export function scriptHexToAddress(hex: string): string | null {
  try {
    return scriptToAddress(hexToBytes(hex));
  } catch {
    return null;
  }
}
