/*
 * Puzzle Sweep Workbench — btc-core
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 *
 * Private key parsing (every common format), derivation and multi-implementation
 * cross-verification. Pure functions; never touches the network or storage.
 */
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { scryptAsync } from "@noble/hashes/scrypt.js";
import { ecb } from "@noble/ciphers/aes.js";
import * as btc from "@scure/btc-signer";
import { base64 } from "@scure/base";
import type {
  AddressType,
  CheckResult,
  DerivedAddress,
  DerivedKey,
  KeyFormat,
  KeyInterpretation,
  ParseKeyOptions,
  ParseKeyResult,
  PuzzleMatch,
} from "./types";
import { KEY_FORMAT_LABELS } from "./types";
import {
  CURVE_N,
  base58checkDecode,
  base58checkEncode,
  bech32,
  bech32m,
  bigToBytes32,
  bitLength,
  bytesToBig,
  bytesToHex,
  concat,
  equalBytes,
  hash160,
  hexToBytes,
  sha256,
  sha256d,
  utf8,
} from "./util";
import { findPuzzleByAddress } from "./puzzles";

const B58 = /^[1-9A-HJ-NP-Za-km-z]+$/;

export const ADDRESS_TYPE_INFO: Record<AddressType, { label: string; description: string }> = {
  "p2pkh-compressed": {
    label: "Legacy P2PKH (compressed key)",
    description: "Starts with 1. The address type used by every Bitcoin puzzle.",
  },
  "p2pkh-uncompressed": {
    label: "Legacy P2PKH (uncompressed key)",
    description: "Starts with 1. Older wallets (pre-2012) used the 65-byte uncompressed public key.",
  },
  p2wpkh: {
    label: "Native SegWit P2WPKH",
    description: "Starts with bc1q. Lowest fees for a single-key wallet.",
  },
  "p2sh-p2wpkh": {
    label: "Nested SegWit P2SH-P2WPKH",
    description: "Starts with 3. SegWit wrapped inside a script hash for older wallet compatibility.",
  },
  p2tr: {
    label: "Taproot P2TR (BIP86 key path)",
    description: "Starts with bc1p. Schnorr signature key-path spend with the BIP86 tweak.",
  },
};

function taggedHash(tag: string, ...msgs: Uint8Array[]): Uint8Array {
  const t = sha256(utf8(tag));
  return sha256(concat(t, t, ...msgs));
}

/** BIP86 tweaked output key (x-only) computed directly with curve arithmetic. */
export function taprootOutputKey(pubCompressed: Uint8Array): Uint8Array {
  const P = secp256k1.Point.fromBytes(pubCompressed);
  const even = pubCompressed[0] === 0x02 ? P : P.negate();
  const x = pubCompressed.slice(1);
  const t = bytesToBig(taggedHash("TapTweak", x));
  if (t >= CURVE_N) throw new Error("Taproot tweak out of range");
  const Q = even.add(secp256k1.Point.BASE.multiply(t));
  return Q.toBytes(true).slice(1);
}

export function encodeWif(priv: Uint8Array, compressed: boolean): string {
  return base58checkEncode(concat(new Uint8Array([0x80]), priv, compressed ? new Uint8Array([0x01]) : new Uint8Array()));
}

/** Derive everything about a key. Throws if the key is out of range. */
export function deriveKey(privateKeyHex: string): DerivedKey {
  const k = BigInt("0x" + privateKeyHex.replace(/^0x/i, ""));
  if (k <= 0n || k >= CURVE_N) throw new Error("Private key must be between 1 and n−1 (secp256k1 order)");
  const priv = bigToBytes32(k);
  const pubC = secp256k1.getPublicKey(priv, true);
  const pubU = secp256k1.getPublicKey(priv, false);
  const h160c = hash160(pubC);
  const h160u = hash160(pubU);
  const redeem = concat(new Uint8Array([0x00, 0x14]), h160c);
  const outKey = taprootOutputKey(pubC);

  const mk = (type: AddressType, address: string, script: Uint8Array, compressed: boolean): DerivedAddress => ({
    type,
    label: ADDRESS_TYPE_INFO[type].label,
    description: ADDRESS_TYPE_INFO[type].description,
    address,
    scriptPubKeyHex: bytesToHex(script),
    compressed,
  });

  const addresses: DerivedAddress[] = [
    mk(
      "p2pkh-compressed",
      base58checkEncode(concat(new Uint8Array([0x00]), h160c)),
      concat(new Uint8Array([0x76, 0xa9, 0x14]), h160c, new Uint8Array([0x88, 0xac])),
      true,
    ),
    mk(
      "p2pkh-uncompressed",
      base58checkEncode(concat(new Uint8Array([0x00]), h160u)),
      concat(new Uint8Array([0x76, 0xa9, 0x14]), h160u, new Uint8Array([0x88, 0xac])),
      false,
    ),
    mk("p2wpkh", bech32.encode("bc", [0, ...bech32.toWords(h160c)]), redeem, true),
    mk(
      "p2sh-p2wpkh",
      base58checkEncode(concat(new Uint8Array([0x05]), hash160(redeem))),
      concat(new Uint8Array([0xa9, 0x14]), hash160(redeem), new Uint8Array([0x87])),
      true,
    ),
    mk("p2tr", bech32m.encode("bc", [1, ...bech32m.toWords(outKey)]), concat(new Uint8Array([0x51, 0x20]), outKey), true),
  ];

  return {
    privateKeyHex: bytesToHex(priv),
    privateKeyDecimal: k.toString(10),
    privateKeyBinary: k.toString(2),
    bitLength: bitLength(k),
    wifCompressed: encodeWif(priv, true),
    wifUncompressed: encodeWif(priv, false),
    publicKeyCompressed: bytesToHex(pubC),
    publicKeyUncompressed: bytesToHex(pubU),
    xOnlyPublicKey: bytesToHex(pubC.slice(1)),
    hash160Compressed: bytesToHex(h160c),
    hash160Uncompressed: bytesToHex(h160u),
    addresses,
  };
}

/** Cross-check derivation against an independent implementation (@scure/btc-signer) and run ECC self-tests. */
export function crossVerifyKey(key: DerivedKey): CheckResult[] {
  const checks: CheckResult[] = [];
  const priv = hexToBytes(key.privateKeyHex);
  try {
    const pubC = hexToBytes(key.publicKeyCompressed);
    const pubU = hexToBytes(key.publicKeyUncompressed);
    secp256k1.Point.fromBytes(pubC).assertValidity();
    const sameU = equalBytes(secp256k1.Point.fromBytes(pubC).toBytes(false), pubU);
    checks.push({
      id: "point",
      label: "Public key is a valid curve point",
      status: sameU ? "pass" : "fail",
      detail: sameU ? "Point verified on secp256k1; compressed and uncompressed forms agree" : "Compressed/uncompressed forms disagree",
    });
  } catch (e) {
    checks.push({ id: "point", label: "Public key is a valid curve point", status: "fail", detail: String(e) });
  }

  try {
    const msg = sha256(utf8("Puzzle Sweep Workbench key self-test"));
    const sig = secp256k1.sign(msg, priv, { prehash: false });
    const ok = secp256k1.verify(sig, msg, hexToBytes(key.publicKeyCompressed), { prehash: false });
    checks.push({
      id: "sign-verify",
      label: "ECDSA sign / verify self-test",
      status: ok ? "pass" : "fail",
      detail: ok ? "A test signature made with this key verifies against the derived public key" : "Signature did not verify",
    });
  } catch (e) {
    checks.push({ id: "sign-verify", label: "ECDSA sign / verify self-test", status: "fail", detail: String(e) });
  }

  try {
    const indep: Record<AddressType, string> = {
      "p2pkh-compressed": btc.p2pkh(hexToBytes(key.publicKeyCompressed)).address!,
      "p2pkh-uncompressed": btc.p2pkh(hexToBytes(key.publicKeyUncompressed)).address!,
      p2wpkh: btc.p2wpkh(hexToBytes(key.publicKeyCompressed)).address!,
      "p2sh-p2wpkh": btc.p2sh(btc.p2wpkh(hexToBytes(key.publicKeyCompressed))).address!,
      p2tr: btc.p2tr(hexToBytes(key.xOnlyPublicKey)).address!,
    };
    const mismatches = key.addresses.filter((a) => indep[a.type] !== a.address);
    checks.push({
      id: "independent-addresses",
      label: "Addresses match an independent implementation",
      status: mismatches.length === 0 ? "pass" : "fail",
      detail:
        mismatches.length === 0
          ? "All 5 addresses re-derived by a second, separate Bitcoin library and found identical"
          : `Mismatch for: ${mismatches.map((m) => m.type).join(", ")}`,
    });
    const wifIndep = btc.WIF().encode(priv);
    checks.push({
      id: "independent-wif",
      label: "WIF matches an independent implementation",
      status: wifIndep === key.wifCompressed ? "pass" : "fail",
      detail: wifIndep === key.wifCompressed ? "Compressed WIF identical in both libraries" : "WIF encodings differ",
    });
  } catch (e) {
    checks.push({ id: "independent-addresses", label: "Addresses match an independent implementation", status: "fail", detail: String(e) });
  }
  return checks;
}

function puzzleMatchFor(key: DerivedKey): PuzzleMatch | null {
  for (const a of key.addresses) {
    const p = findPuzzleByAddress(a.address);
    if (p) {
      return {
        puzzle: p,
        matchedAddressType: a.type,
        inRange: key.bitLength === p.bits,
        matchesPublishedKey: p.privateKeyHex ? p.privateKeyHex.toLowerCase() === key.privateKeyHex : null,
      };
    }
  }
  return null;
}

/* ---------------- Format detection ---------------- */

function strip(input: string): string {
  return input.trim().replace(/[\s:]/g, "");
}

export function detectKeyFormats(input: string): KeyFormat[] {
  const s = strip(input);
  const out: KeyFormat[] = [];
  if (s === "") return out;
  if (/^0x/i.test(s)) return /^0x[0-9a-f]+$/i.test(s) ? ["hex"] : [];
  if (/^0b/i.test(s)) return /^0b[01]+$/i.test(s) ? ["binary"] : [];
  if (/^6P/.test(s) && B58.test(s) && s.length === 58) out.push("bip38");
  if (B58.test(s) && (s.length === 51 || s.length === 52) && /^[59KLc]/.test(s)) out.push("wif");
  if (/^S[1-9A-HJ-NP-Za-km-z]+$/.test(s) && [22, 23, 26, 30].includes(s.length)) out.push("mini");
  if (/^[0-9a-f]+$/i.test(s) && s.length <= 64) out.push("hex");
  if (/^\d+$/.test(s)) out.push("decimal");
  if (/^[01]+$/.test(s) && s.length <= 256) out.push("binary");
  if (/^[A-Za-z0-9+/]{43}=$/.test(s)) out.push("base64");
  return out;
}

interface RawKey {
  k: bigint;
  compressedFlag: boolean | null;
  network: "mainnet" | "testnet" | null;
  checks: CheckResult[];
  warnings: string[];
}

function rangeCheck(k: bigint): CheckResult {
  const ok = k > 0n && k < CURVE_N;
  return {
    id: "range",
    label: "Key within valid secp256k1 range",
    status: ok ? "pass" : "fail",
    detail: ok ? "1 ≤ key < n" : k === 0n ? "Zero is not a valid private key" : "Key is ≥ the curve order n",
  };
}

async function decode(format: KeyFormat, s: string, passphrase?: string): Promise<RawKey> {
  const checks: CheckResult[] = [];
  const warnings: string[] = [];
  switch (format) {
    case "hex": {
      const h = s.replace(/^0x/i, "");
      if (!/^[0-9a-f]+$/i.test(h)) throw new Error("Not valid hexadecimal");
      if (h.length > 64) throw new Error("Hex keys are at most 64 characters (32 bytes)");
      if (h.length < 64) warnings.push(`Hex input is ${h.length} characters; it was left-padded with zeros to 64.`);
      checks.push({ id: "format", label: "Hexadecimal syntax", status: "pass", detail: `${h.length} hex digits` });
      return { k: BigInt("0x" + h), compressedFlag: null, network: null, checks, warnings };
    }
    case "decimal": {
      if (!/^\d+$/.test(s)) throw new Error("Not a decimal integer");
      checks.push({ id: "format", label: "Decimal syntax", status: "pass", detail: `${s.length} digits` });
      return { k: BigInt(s), compressedFlag: null, network: null, checks, warnings };
    }
    case "binary": {
      const b = s.replace(/^0b/i, "");
      if (!/^[01]+$/.test(b) || b.length > 256) throw new Error("Binary keys contain only 0/1 and are at most 256 bits");
      checks.push({ id: "format", label: "Binary syntax", status: "pass", detail: `${b.length} bits` });
      return { k: BigInt("0b" + b), compressedFlag: null, network: null, checks, warnings };
    }
    case "base64": {
      let bytes: Uint8Array;
      try {
        bytes = base64.decode(s);
      } catch {
        throw new Error("Not valid Base64");
      }
      if (bytes.length !== 32) throw new Error(`Base64 must decode to exactly 32 bytes (got ${bytes.length})`);
      checks.push({ id: "format", label: "Base64 syntax", status: "pass", detail: "Decodes to 32 bytes" });
      return { k: bytesToBig(bytes), compressedFlag: null, network: null, checks, warnings };
    }
    case "wif": {
      const d = base58checkDecode(s);
      if (!d.ok) {
        checks.push({ id: "checksum", label: "WIF Base58Check checksum", status: "fail", detail: d.error });
        throw new Error(d.error);
      }
      checks.push({ id: "checksum", label: "WIF Base58Check checksum", status: "pass", detail: "Double-SHA256 checksum verified" });
      const p = d.payload;
      const ver = p[0];
      if (ver !== 0x80 && ver !== 0xef) throw new Error(`Unexpected WIF version byte 0x${ver!.toString(16)}`);
      const network = ver === 0x80 ? "mainnet" : "testnet";
      checks.push({
        id: "version",
        label: "WIF network byte",
        status: network === "mainnet" ? "pass" : "fail",
        detail: network === "mainnet" ? "0x80 (Bitcoin mainnet)" : "0xef (testnet) — not a mainnet key",
      });
      let compressed: boolean;
      if (p.length === 33) compressed = false;
      else if (p.length === 34 && p[33] === 0x01) compressed = true;
      else throw new Error("WIF payload length/compression flag is invalid");
      checks.push({
        id: "compression",
        label: "Compression flag",
        status: "pass",
        detail: compressed ? "0x01 suffix: compressed public key" : "No suffix: uncompressed public key",
      });
      // round-trip
      const re = encodeWif(p.slice(1, 33), compressed);
      checks.push({
        id: "roundtrip",
        label: "WIF round-trip",
        status: re === s || network === "testnet" ? "pass" : "fail",
        detail: "Re-encoding reproduces the input",
      });
      return { k: bytesToBig(p.slice(1, 33)), compressedFlag: compressed, network, checks, warnings };
    }
    case "mini": {
      const check = sha256(utf8(s + "?"));
      if (check[0] !== 0x00) {
        checks.push({ id: "mini-check", label: "Mini key typo check", status: "fail", detail: "SHA256(key + '?') does not start with 0x00" });
        throw new Error("Mini private key typo check failed");
      }
      checks.push({ id: "mini-check", label: "Mini key typo check", status: "pass", detail: "SHA256(key + '?') begins with 0x00" });
      return { k: bytesToBig(sha256(utf8(s))), compressedFlag: false, network: "mainnet", checks, warnings };
    }
    case "bip38": {
      if (!passphrase) throw new Error("BIP38 encrypted key: enter the passphrase to decrypt it");
      const d = base58checkDecode(s);
      if (!d.ok) throw new Error(d.error);
      const p = d.payload;
      if (p.length !== 39) throw new Error("BIP38 payload must be 39 bytes");
      if (p[0] === 0x01 && p[1] === 0x43)
        throw new Error("EC-multiplied BIP38 keys (from paper-wallet generators using intermediate codes) are not supported. Decrypt it in the generating tool first.");
      if (p[0] !== 0x01 || p[1] !== 0x42) throw new Error("Unrecognised BIP38 prefix");
      const flag = p[2]!;
      const compressed = (flag & 0x20) !== 0;
      const addrHash = p.slice(3, 7);
      const enc1 = p.slice(7, 23);
      const enc2 = p.slice(23, 39);
      const pass = utf8(passphrase.normalize("NFC"));
      const dk = await scryptAsync(pass, addrHash, { N: 16384, r: 8, p: 8, dkLen: 64 });
      const dh1 = dk.slice(0, 32);
      const dh2 = dk.slice(32, 64);
      const aes = ecb(dh2, { disablePadding: true });
      const d1 = aes.decrypt(enc1);
      const d2 = aes.decrypt(enc2);
      const priv = new Uint8Array(32);
      for (let i = 0; i < 16; i++) {
        priv[i] = d1[i]! ^ dh1[i]!;
        priv[16 + i] = d2[i]! ^ dh1[16 + i]!;
      }
      const k = bytesToBig(priv);
      if (k <= 0n || k >= CURVE_N) throw new Error("Wrong passphrase (decrypted value is not a valid key)");
      const pub = secp256k1.getPublicKey(priv, compressed);
      const addr = base58checkEncode(concat(new Uint8Array([0x00]), hash160(pub)));
      const ok = equalBytes(sha256d(utf8(addr)).slice(0, 4), addrHash);
      checks.push({
        id: "bip38-hash",
        label: "BIP38 address hash",
        status: ok ? "pass" : "fail",
        detail: ok ? "Passphrase correct — decrypted key reproduces the embedded address hash" : "Wrong passphrase",
      });
      if (!ok) throw new Error("Wrong passphrase — the address hash does not match");
      return { k, compressedFlag: compressed, network: "mainnet", checks, warnings };
    }
  }
}

const PRIORITY: KeyFormat[] = ["wif", "bip38", "mini", "base64", "hex", "decimal", "binary"];

export async function parsePrivateKey(input: string, opts: ParseKeyOptions = {}): Promise<ParseKeyResult> {
  const errors: string[] = [];
  const warnings: string[] = [];
  const s = strip(input);
  if (s === "") return { ok: false, interpretations: [], recommendedIndex: null, ambiguous: false, detectedFormats: [], errors: ["Enter a private key"], warnings };
  if (/^(bc1|tb1|[13])[a-zA-Z0-9]{25,62}$/.test(s) && !detectKeyFormats(s).length)
    return { ok: false, interpretations: [], recommendedIndex: null, ambiguous: false, detectedFormats: [], errors: ["This looks like an address, not a private key"], warnings };
  if (/^(xprv|tprv|yprv|zprv)/.test(s))
    return { ok: false, interpretations: [], recommendedIndex: null, ambiguous: false, detectedFormats: [], errors: ["Extended (HD) private keys are not supported — export the individual key in WIF instead"], warnings };
  if (s.split(/\s+/).length >= 12 && /^[a-z\s]+$/.test(input.trim()))
    return { ok: false, interpretations: [], recommendedIndex: null, ambiguous: false, detectedFormats: [], errors: ["Seed phrases are not supported — puzzle keys are raw private keys"], warnings };

  const detected = detectKeyFormats(s);
  const formats: KeyFormat[] = !opts.format || opts.format === "auto" ? detected : [opts.format];
  if (formats.length === 0) {
    errors.push("Input does not match any supported private key format (WIF, hex, decimal, binary, mini key, BIP38, Base64).");
    return { ok: false, interpretations: [], recommendedIndex: null, ambiguous: false, detectedFormats: detected, errors, warnings };
  }

  const interpretations: KeyInterpretation[] = [];
  for (const f of formats.sort((a, b) => PRIORITY.indexOf(a) - PRIORITY.indexOf(b))) {
    try {
      const raw = await decode(f, s, opts.bip38Passphrase);
      const rc = rangeCheck(raw.k);
      if (rc.status === "fail") {
        if (formats.length === 1) errors.push(`${KEY_FORMAT_LABELS[f]}: ${rc.detail}`);
        continue;
      }
      const key = deriveKey(raw.k.toString(16));
      const puzzleMatch = puzzleMatchFor(key);
      const checks: CheckResult[] = [...raw.checks, rc, ...crossVerifyKey(key)];
      if (puzzleMatch) {
        checks.push({
          id: "puzzle-match",
          label: "Matches a Bitcoin puzzle address",
          status: "pass",
          detail: `Puzzle #${puzzleMatch.puzzle.number} (${puzzleMatch.puzzle.address}) via ${ADDRESS_TYPE_INFO[puzzleMatch.matchedAddressType].label}`,
        });
        checks.push({
          id: "puzzle-range",
          label: "Key inside the puzzle's bit range",
          status: puzzleMatch.inRange ? "pass" : "warn",
          detail: puzzleMatch.inRange
            ? `${key.bitLength}-bit key, as expected for puzzle #${puzzleMatch.puzzle.number}`
            : `Key is ${key.bitLength} bits but puzzle #${puzzleMatch.puzzle.number} expects ${puzzleMatch.puzzle.bits}`,
        });
        if (puzzleMatch.puzzle.solved)
          checks.push({
            id: "puzzle-solved",
            label: "Puzzle status",
            status: "warn",
            detail: `Puzzle #${puzzleMatch.puzzle.number} was already solved publicly — its funds are most likely gone.`,
          });
        if (raw.compressedFlag === false && puzzleMatch.matchedAddressType === "p2pkh-compressed")
          checks.push({
            id: "wif-compression",
            label: "WIF compression flag vs puzzle address",
            status: "info",
            detail: "The WIF was uncompressed but the puzzle uses the compressed address. That is fine — the tool will sign with the compressed key.",
          });
      } else {
        checks.push({
          id: "puzzle-match",
          label: "Matches a Bitcoin puzzle address",
          status: "info",
          detail: "None of the 5 derived addresses is a puzzle address",
        });
      }
      if (raw.network === "testnet") warnings.push("This WIF is for testnet; the derived mainnet addresses are shown for reference only.");
      warnings.push(...raw.warnings);
      interpretations.push({
        format: f,
        formatLabel: KEY_FORMAT_LABELS[f],
        compressedFlag: raw.compressedFlag,
        network: raw.network,
        key,
        puzzleMatch,
        checks,
      });
    } catch (e) {
      if (formats.length === 1 || f === "wif" || f === "bip38" || f === "mini")
        errors.push(`${KEY_FORMAT_LABELS[f]}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  let recommendedIndex: number | null = null;
  const pm = interpretations.findIndex((i) => i.puzzleMatch && i.puzzleMatch.inRange);
  if (pm >= 0) recommendedIndex = pm;
  else {
    const anyPm = interpretations.findIndex((i) => i.puzzleMatch);
    recommendedIndex = anyPm >= 0 ? anyPm : interpretations.length ? 0 : null;
  }
  // Only warn when the readings actually lead to different keys (e.g. "1" is the same key in hex, decimal and binary).
  const distinctKeys = new Set(interpretations.map((i) => i.key.privateKeyHex));
  const ambiguous = distinctKeys.size > 1;
  if (ambiguous)
    warnings.push(
      `The input is valid in ${interpretations.length} formats (${interpretations.map((i) => i.format).join(", ")}) giving ${distinctKeys.size} DIFFERENT keys — confirm which one you meant.`,
    );
  else if (interpretations.length > 1)
    warnings.push(`The input reads the same in ${interpretations.map((i) => i.format).join(", ")} — all produce the same key.`);
  return {
    ok: interpretations.length > 0 && interpretations.every((i) => i.checks.every((c) => c.status !== "fail")),
    interpretations,
    recommendedIndex,
    ambiguous,
    detectedFormats: detected,
    errors,
    warnings,
  };
}

/** Encrypt a private key with a passphrase (BIP38, non-EC-multiplied). Takes a few seconds (scrypt). */
export async function encryptBip38(privateKeyHex: string, passphrase: string, compressed: boolean): Promise<string> {
  if (!passphrase) throw new Error("Enter a passphrase to encrypt with");
  const priv = hexToBytes(privateKeyHex.replace(/^0x/i, "").padStart(64, "0"));
  const k = bytesToBig(priv);
  if (k <= 0n || k >= CURVE_N) throw new Error("Private key out of range");
  const pub = secp256k1.getPublicKey(priv, compressed);
  const addr = base58checkEncode(concat(new Uint8Array([0x00]), hash160(pub)));
  const addrHash = sha256d(utf8(addr)).slice(0, 4);
  const dk = await scryptAsync(utf8(passphrase.normalize("NFC")), addrHash, { N: 16384, r: 8, p: 8, dkLen: 64 });
  const dh1 = dk.slice(0, 32), dh2 = dk.slice(32, 64);
  const x = new Uint8Array(32);
  for (let i = 0; i < 32; i++) x[i] = priv[i]! ^ dh1[i]!;
  // One cipher instance per block: the library refuses to reuse an instance for encryption.
  const enc = (b: Uint8Array) => ecb(dh2, { disablePadding: true }).encrypt(b);
  return base58checkEncode(concat(new Uint8Array([0x01, 0x42, compressed ? 0xe0 : 0xc0]), addrHash, enc(x.slice(0, 16)), enc(x.slice(16))));
}
