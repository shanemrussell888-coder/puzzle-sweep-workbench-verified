/*
 * Puzzle Sweep Workbench — btc-core
 * Copyright (c) 2026 The Puzzle Sweep Workbench Authors. All rights reserved.
 * Proprietary and confidential. See LICENSE.md at the repository root.
 */

/** Result of a single validation / integrity check. Rendered as a color-coded row in the UI. */
export interface CheckResult {
  id: string;
  label: string;
  /** pass = green, fail = red (blocks progress), warn = amber (needs attention), info = blue/neutral */
  status: "pass" | "fail" | "warn" | "info";
  detail: string;
}

export type KeyFormat =
  | "wif"
  | "hex"
  | "decimal"
  | "binary"
  | "mini"
  | "bip38"
  | "base64";

export const KEY_FORMAT_LABELS: Record<KeyFormat, string> = {
  wif: "WIF (Wallet Import Format)",
  hex: "Hexadecimal",
  decimal: "Decimal integer",
  binary: "Binary (bits)",
  mini: "Mini private key (Casascius)",
  bip38: "BIP38 encrypted key",
  base64: "Base64 (32 raw bytes)",
};

export type AddressType =
  | "p2pkh-compressed"
  | "p2pkh-uncompressed"
  | "p2wpkh"
  | "p2sh-p2wpkh"
  | "p2tr";

export interface DerivedAddress {
  type: AddressType;
  label: string;
  /** One-line plain-English description of the address type */
  description: string;
  address: string;
  scriptPubKeyHex: string;
  compressed: boolean;
}

export interface DerivedKey {
  privateKeyHex: string; // 64 hex chars, zero padded
  privateKeyDecimal: string;
  privateKeyBinary: string; // without leading zeros
  bitLength: number; // position of the highest set bit (puzzle #n keys have bitLength n)
  wifCompressed: string;
  wifUncompressed: string;
  publicKeyCompressed: string; // 33 bytes hex
  publicKeyUncompressed: string; // 65 bytes hex
  xOnlyPublicKey: string; // 32 bytes hex (BIP340)
  hash160Compressed: string;
  hash160Uncompressed: string;
  addresses: DerivedAddress[];
}

export interface PuzzleInfo {
  number: number;
  address: string;
  bits: number;
  /** Inclusive start of key range = 2^(bits-1) as 64-char hex */
  rangeStartHex: string;
  /** Inclusive end of key range = 2^bits - 1 as 64-char hex */
  rangeEndHex: string;
  /** Current prize per creator's 2023 top-up: number × 0.1 BTC */
  rewardBtc: string;
  /** Publicly known as solved at the time the embedded dataset was compiled */
  solved: boolean;
  privateKeyHex: string | null;
  /** Publicly exposed compressed public key (from an earlier outgoing tx), if any */
  publicKeyHex: string | null;
}

export interface PuzzleMatch {
  puzzle: PuzzleInfo;
  matchedAddressType: AddressType;
  /** Key lies inside the puzzle's designated bit range */
  inRange: boolean;
  /** For already-solved puzzles: does the key equal the published key? null if unsolved */
  matchesPublishedKey: boolean | null;
}

export interface KeyInterpretation {
  format: KeyFormat;
  formatLabel: string;
  /** From WIF suffix byte; null when format does not carry it */
  compressedFlag: boolean | null;
  network: "mainnet" | "testnet" | null;
  key: DerivedKey;
  puzzleMatch: PuzzleMatch | null;
  checks: CheckResult[];
}

export interface ParseKeyResult {
  ok: boolean;
  /** Every plausible reading of the input (e.g. "1010" could be binary, decimal or hex) */
  interpretations: KeyInterpretation[];
  /** Index into interpretations of the best candidate (puzzle match first), or null */
  recommendedIndex: number | null;
  ambiguous: boolean;
  detectedFormats: KeyFormat[];
  errors: string[];
  warnings: string[];
}

export interface ParseKeyOptions {
  /** Force a specific format; default "auto" tries every format */
  format?: KeyFormat | "auto";
  /** Required to decrypt BIP38 keys */
  bip38Passphrase?: string;
}

export type OutputScriptType =
  | "p2pkh"
  | "p2sh"
  | "p2wpkh"
  | "p2wsh"
  | "p2tr"
  | "unknown";

export interface AddressValidation {
  input: string;
  valid: boolean;
  type: OutputScriptType | null;
  typeLabel: string | null;
  encoding: "base58check" | "bech32" | "bech32m" | null;
  network: "mainnet" | "testnet" | null;
  witnessVersion: number | null;
  scriptPubKeyHex: string | null;
  /** Minimum non-dust output value for this script type, in sats (decimal string) */
  dustLimitSats: string | null;
  /** If this address is one of the puzzle addresses, its number */
  puzzleNumber: number | null;
  checks: CheckResult[];
  errors: string[];
  warnings: string[];
}

export interface AmountParse {
  ok: boolean;
  sats: string | null; // decimal string
  error: string | null;
}

export interface FeeRateParse {
  ok: boolean;
  satPerVb: number | null;
  error: string | null;
  warnings: string[];
}

export interface UtxoInput {
  txid: string; // display (big-endian) hex
  vout: number;
  valueSats: string; // decimal string
  /** scriptPubKey of the output being spent (hex). Required unless prevTxHex is given. */
  scriptPubKeyHex?: string;
  /** Full previous transaction hex. When provided it is hash-verified and used to confirm value + script. */
  prevTxHex?: string;
  confirmed?: boolean;
  /** Where this UTXO came from */
  origin?: "online" | "manual";
}

export interface UtxoValidation {
  ok: boolean;
  /** Which of the key's addresses this UTXO pays to */
  matchedAddressType: AddressType | null;
  checks: CheckResult[];
  errors: string[];
}

export interface SweepParams {
  privateKeyHex: string;
  utxos: UtxoInput[];
  /** "sweep": everything minus fee goes to destination. "send": fixed amount + change. */
  mode: "sweep" | "send";
  destinationAddress: string;
  /** Required in send mode */
  amountSats?: string;
  /** Required in send mode when change would be above dust */
  changeAddress?: string;
  feeMode: "rate" | "absolute";
  feeRateSatVb?: number;
  absoluteFeeSats?: string;
  /** Signal BIP125 replace-by-fee (lets YOU bump the fee later; see front-running guide) */
  rbf: boolean;
  /** nLockTime; 0 = none. A recent block height discourages fee sniping. */
  locktime?: number;
  /** Allow fees above the absurd-fee guard (e.g. deliberately outbidding front-running bots) */
  allowHighFee?: boolean;
}

export interface TxOutputSummary {
  index: number;
  address: string;
  valueSats: string;
  role: "destination" | "change";
}

export interface BuiltTransaction {
  hex: string;
  txid: string;
  wtxid: string;
  sizeBytes: number;
  vsize: number;
  weight: number;
  feeSats: string;
  /** Actual fee rate achieved (fee / vsize), sat/vB */
  feeRateSatVb: number;
  totalInSats: string;
  totalOutSats: string;
  outputs: TxOutputSummary[];
  rbf: boolean;
  locktime: number;
  breakdown: TxBreakdown;
}

export interface BuildResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  /** Every integrity check performed, including independent signature verification */
  checks: CheckResult[];
  tx: BuiltTransaction | null;
}

export type TxFieldCategory =
  | "version"
  | "segwit-flag"
  | "count"
  | "outpoint"
  | "script"
  | "sequence"
  | "value"
  | "witness"
  | "locktime";

export interface TxField {
  id: string;
  /** Group id this field belongs to (see TxBreakdown.groups) */
  groupId: string;
  category: TxFieldCategory;
  label: string;
  /** Brief plain-English explanation of what this field is for */
  description: string;
  /** Raw bytes exactly as they appear in the serialized tx */
  hex: string;
  /** Byte offset in the serialized tx */
  offset: number;
  length: number;
  /** Human readable interpretation (e.g. "2", "0.5 BTC (50,000,000 sats)", "RBF enabled") */
  decoded: string;
  /** Sub-parts, e.g. signature + sighash byte + pubkey inside a scriptSig */
  children?: TxField[];
}

export interface TxGroup {
  id: string;
  label: string;
  kind: "header" | "input" | "output" | "witness" | "footer";
}

export interface TxBreakdown {
  ok: boolean;
  error: string | null;
  groups: TxGroup[];
  fields: TxField[];
  summary: {
    txid: string;
    wtxid: string;
    segwit: boolean;
    sizeBytes: number;
    vsize: number;
    weight: number;
    version: number;
    locktime: number;
    locktimeMeaning: string;
    inputCount: number;
    outputCount: number;
    rbfSignaled: boolean;
    totalOutSats: string;
  } | null;
  inputs: {
    index: number;
    prevTxid: string;
    prevVout: number;
    sequence: number;
    publicKeyHex: string | null;
    sighashType: string | null;
  }[];
  outputs: {
    index: number;
    valueSats: string;
    address: string | null;
    scriptType: OutputScriptType;
    scriptPubKeyHex: string;
  }[];
}

export type FrontRunLevel = "extreme" | "high" | "moderate" | "low";

export interface FrontRunAssessment {
  bits: number;
  /** log2 of expected group operations for a Pollard kangaroo search once the pubkey is known */
  expectedOpsLog2: number;
  attackerOpsPerSec: number;
  expectedSecondsToCrack: number;
  humanTime: string;
  level: FrontRunLevel;
  summary: string;
  recommendations: string[];
}

export interface FeeSuggestion {
  satPerVb: number;
  label: string;
  rationale: string;
}
