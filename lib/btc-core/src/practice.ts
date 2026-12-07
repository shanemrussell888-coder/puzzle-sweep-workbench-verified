/*
 * Puzzle Sweep Workbench — btc-core
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 *
 * Practice keys and made-up coins for rehearsing a sweep.
 *
 * These private keys are PUBLIC (they are in this source code), so anything sent
 * to their addresses can be taken by anyone. The coins below do not exist on the
 * blockchain: their TXIDs are hashes of a fixed label, so a transaction built from
 * them is correctly signed but will be rejected by every node.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { base64 } from "@scure/base";
import { deriveKey, encodeWif } from "./keys";
import type { AddressType, DerivedKey, KeyFormat } from "./types";
import { bytesToHex, hexToBytes, utf8 } from "./util";

export interface PracticeCoin {
  txid: string;
  vout: number;
  valueSats: string;
  scriptPubKeyHex: string;
  address: string;
}

export interface PracticeKey {
  id: number;
  title: string;
  format: KeyFormat;
  formatLabel: string;
  /** The key exactly as the user would type or paste it */
  value: string;
  /** Only for BIP38 */
  passphrase?: string;
  addressType: AddressType;
  coins: PracticeCoin[];
  lesson: string;
}

const seed = (n: number) => bytesToHex(sha256(utf8("Puzzle Sweep Workbench practice key " + n)));
const coinTxid = (n: number, j: number) => bytesToHex(sha256(utf8(`Puzzle Sweep Workbench practice coin ${n}-${j}`)));

/** Precomputed: SHA256 of this mini key is the private key; SHA256(key + "?") starts with 0x00. */
const MINI = "SvK6eL71RCfUiD6euvPdk3bv1Mqy4B";
/** Precomputed BIP38 encryption of seed(9), compressed, passphrase "practice". */
const BIP38 = "6PYUsU48qesiEeVqLY2xeoHLq6YuAFbpwcpQxrGJcGNsjoe9SEP5DUQyGE";

/** 71-bit key shaped like an unsolved puzzle key (leading 1 bit at position 71). */
const puzzleStyleHex = () => {
  const k = (BigInt("0x" + seed(10)) >> 185n) | (1n << 70n);
  return k.toString(16);
};

interface Spec { id: number; title: string; format: KeyFormat; formatLabel: string; value: () => string; hex: () => string; passphrase?: string; type: AddressType; amounts: string[]; lesson: string }

const SPECS: Spec[] = [
  { id: 1, title: "Native SegWit sweep", format: "wif", formatLabel: "WIF (compressed)", value: () => encodeWif(hexToBytes(seed(1)), true), hex: () => seed(1), type: "p2wpkh", amounts: ["1500000"], lesson: "The most common modern wallet key. Starts with K or L. Coins sit on a bc1q address." },
  { id: 2, title: "Old uncompressed key", format: "wif", formatLabel: "WIF (uncompressed)", value: () => encodeWif(hexToBytes(seed(2)), false), hex: () => seed(2), type: "p2pkh-uncompressed", amounts: ["250000"], lesson: "Starts with 5. Only works with the uncompressed 1… address, which has a bigger signature script." },
  { id: 3, title: "Raw hex key", format: "hex", formatLabel: "Hex (64 characters)", value: () => seed(3), hex: () => seed(3), type: "p2pkh-compressed", amounts: ["50000000"], lesson: "The key as 32 bytes of hexadecimal. Coins sit on a legacy 1… address." },
  { id: 4, title: "Hex with 0x prefix", format: "hex", formatLabel: "Hex (0x prefix)", value: () => "0x" + seed(4), hex: () => seed(4), type: "p2sh-p2wpkh", amounts: ["1200000"], lesson: "Same as hex with a 0x in front. Coins sit on a nested SegWit 3… address." },
  { id: 5, title: "Decimal number", format: "decimal", formatLabel: "Decimal", value: () => BigInt("0x" + seed(5)).toString(10), hex: () => seed(5), type: "p2sh-p2wpkh", amounts: ["75000"], lesson: "The key written as an ordinary (very large) number." },
  { id: 6, title: "Binary bits", format: "binary", formatLabel: "Binary", value: () => BigInt("0x" + seed(6)).toString(2), hex: () => seed(6), type: "p2tr", amounts: ["2000000"], lesson: "The key as 1s and 0s. Coins sit on a Taproot bc1p address, signed with a Schnorr signature." },
  { id: 7, title: "Base64 bytes", format: "base64", formatLabel: "Base64", value: () => base64.encode(hexToBytes(seed(7))), hex: () => seed(7), type: "p2wpkh", amounts: ["333333"], lesson: "The 32 key bytes encoded as Base64 text, ending in =." },
  { id: 8, title: "Casascius mini key", format: "mini", formatLabel: "Mini key", value: () => MINI, hex: () => bytesToHex(sha256(utf8(MINI))), type: "p2pkh-uncompressed", amounts: ["10000000"], lesson: "30-character key from physical coins. The real key is SHA-256 of this text." },
  { id: 9, title: "Password-protected key", format: "bip38", formatLabel: "BIP38 (encrypted)", value: () => BIP38, hex: () => seed(9), passphrase: "practice", type: "p2pkh-compressed", amounts: ["4200000"], lesson: "Encrypted key starting 6P. Needs the passphrase \"practice\" to unlock." },
  { id: 10, title: "Puzzle-style 71-bit key, 2 coins", format: "hex", formatLabel: "Hex (short, puzzle style)", value: puzzleStyleHex, hex: () => puzzleStyleHex().padStart(64, "0"), type: "p2pkh-compressed", amounts: ["710000000", "54600"], lesson: "Shaped like an unsolved puzzle key. Has two coins, so the transaction has two inputs." },
];

let cache: PracticeKey[] | null = null;

/** The 10 practice keys. Derived once, on first use. */
export function getPracticeKeys(): PracticeKey[] {
  if (cache) return cache;
  cache = SPECS.map((s) => {
    const k: DerivedKey = deriveKey(s.hex());
    const a = k.addresses.find((x) => x.type === s.type)!;
    return {
      id: s.id, title: s.title, format: s.format, formatLabel: s.formatLabel, value: s.value(), passphrase: s.passphrase,
      addressType: s.type, lesson: s.lesson,
      coins: s.amounts.map((v, j) => ({ txid: coinTxid(s.id, j), vout: j, valueSats: v, scriptPubKeyHex: a.scriptPubKeyHex, address: a.address })),
    };
  });
  return cache;
}

/** Addresses of a separate practice key, for use as destination and change. */
export function getPracticeDestinations(): { destination: string; change: string } {
  const k = deriveKey(seed(11));
  return {
    destination: k.addresses.find((a) => a.type === "p2wpkh")!.address,
    change: k.addresses.find((a) => a.type === "p2tr")!.address,
  };
}

/** True when a coin is one of the made-up practice coins. */
export function isPracticeTxid(txid: string): boolean {
  return getPracticeKeys().some((p) => p.coins.some((c) => c.txid === txid.toLowerCase()));
}
